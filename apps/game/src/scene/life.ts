import * as THREE from "three/webgpu";
import { N, WATER_Y, type World } from "../model/world.ts";
import { MAX_VILLAGERS, type Villager } from "../model/villagers.ts";
import { FEEL, expBlend } from "../feel.ts";

const SHIRTS = [0xe8dcc4, 0x3f6f8f, 0xb5523b, 0x6d8a5a, 0xd9a441, 0x2f3d55, 0xf2efe8, 0x8c5a7a];
const SKIN = [0xe9c4a2, 0xc99a74, 0x9a6b4a, 0x6e4a33];
const PANTS = [0x4a4038, 0x3b4656, 0x6b5a45, 0x2e2e33];

/**
 * Villagers drawn as tiny low-poly figures: three instanced meshes (body, head, legs) for everyone,
 * so the cost is a few draw calls however many there are. Appearing and leaving is a quick scale.
 */
/** What a figure needs to be drawn: villagers and the night's carriers both fit. */
export type Figure = Pick<Villager, "vis" | "seed" | "phase" | "stride" | "x" | "y" | "z" | "heading"> & { loaded?: boolean };

export const figureScale = (seed: number) => 0.92 + (Math.floor(seed * 1e4) % 7) * 0.025;
export const EYE_HEIGHT = 0.91;

export class People {
  group = new THREE.Group();
  private body: THREE.InstancedMesh;
  private head: THREE.InstancedMesh;
  private legs: THREE.InstancedMesh;
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private e = new THREE.Euler();
  private p = new THREE.Vector3();
  private s = new THREE.Vector3();
  private c = new THREE.Color();
  private leg = new THREE.Matrix4();
  private lastSeeds: number[] = [];
  private glances = new WeakMap<Figure, number>();
  private lastT = 0;
  constructor(private cap = MAX_VILLAGERS, private dress?: { shirt: number; pants: number }) {
    const mat = new THREE.MeshStandardNodeMaterial({ roughness: 0.85 });
    const bodyG = new THREE.CylinderGeometry(0.095, 0.13, 0.44, 7); bodyG.translate(0, 0.6, 0);
    const headG = new THREE.IcosahedronGeometry(0.085, 1); headG.translate(0, EYE_HEIGHT, 0);
    const legG = new THREE.BoxGeometry(0.075, 0.4, 0.08); legG.translate(0, -0.2, 0);
    this.body = new THREE.InstancedMesh(bodyG, mat, cap);
    this.head = new THREE.InstancedMesh(headG, mat, cap);
    this.legs = new THREE.InstancedMesh(legG, mat, cap * 2);
    for (const im of [this.body, this.head, this.legs]) {
      im.count = 0; im.castShadow = true; im.frustumCulled = false;
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      for (let i = 0; i < im.instanceMatrix.count; i++) im.setColorAt(i, this.c.set(0xffffff));
      this.group.add(im);
    }
  }
  update(people: Figure[], t: number, hidden?: Figure) {
    const dt = Math.max(0, Math.min(0.1, t - this.lastT));
    this.lastT = t;
    const doGlance = FEEL.switches.villagerGlance && people.length > 1;
    const glanceR2 = FEEL.villagerGlanceRadiusM * FEEL.villagerGlanceRadiusM;
    const glanceBlend = dt > 0 ? expBlend(FEEL.villagerGlanceRatePerSec, dt) : 1;
    let n = 0;
    let colorDirty = false;
    for (const v of people) {
      if (v === hidden || v.vis <= 0.001 || n >= this.cap) continue;
      const k = Math.floor(v.seed * 1e4);
      const ease = v.vis * v.vis * (3 - 2 * v.vis);
      const walking = v.phase === "walk";
      const swing = walking ? Math.sin(v.stride * 9) * (v.loaded ? 0.3 : 0.5) : 0;
      const bob = walking ? Math.abs(Math.cos(v.stride * 9)) * 0.025 : Math.sin(t * 1.3 + k) * 0.004;
      let targetGlance = 0;
      if (doGlance && (v.phase === "idle" || v.phase === "visit")) {
        let bestD2 = glanceR2, bestAngle = 0, found = false;
        for (const o of people) {
          if (o === v || o.vis < 0.4) continue;
          const dx = o.x - v.x, dz = o.z - v.z, d2 = dx * dx + dz * dz;
          if (d2 > 0.04 && d2 < bestD2) { bestD2 = d2; bestAngle = Math.atan2(dx, dz); found = true; }
        }
        if (found) {
          let delta = (bestAngle - v.heading) % (Math.PI * 2);
          if (delta > Math.PI) delta -= Math.PI * 2;
          if (delta < -Math.PI) delta += Math.PI * 2;
          // Limit attentive turn angle so figures never twist unnaturally.
          targetGlance = Math.max(-0.55, Math.min(0.55, delta));
        }
      }
      const prevGlance = this.glances.get(v) ?? 0;
      const glance = prevGlance + (targetGlance - prevGlance) * glanceBlend;
      this.glances.set(v, glance);
      const sway = v.phase === "idle" ? Math.sin(t * 0.7 + k) * 0.25 : 0;
      this.p.set(v.x, v.y + bob, v.z);
      this.q.setFromEuler(this.e.set(0, v.heading + sway + glance, 0));
      const sc = figureScale(v.seed);
      this.s.set(sc * (0.6 + 0.4 * ease), sc * ease, sc * (0.6 + 0.4 * ease));
      this.m.compose(this.p, this.q, this.s);
      this.body.setMatrixAt(n, this.m);
      this.head.setMatrixAt(n, this.m);
      const recolor = this.lastSeeds[n] !== v.seed;
      if (recolor) {
        this.lastSeeds[n] = v.seed;
        colorDirty = true;
        this.body.setColorAt(n, this.c.set(this.dress?.shirt ?? SHIRTS[k % SHIRTS.length]));
        this.head.setColorAt(n, this.c.set(SKIN[(k >> 3) % SKIN.length]));
      }
      for (let side = 0; side < 2; side++) {
        // hip pivot: offset sideways, swing about local x
        this.leg.makeRotationX(side ? swing : -swing).setPosition((side ? 1 : -1) * 0.05, 0.4, 0);
        this.legs.setMatrixAt(n * 2 + side, this.leg.premultiply(this.m));
        if (recolor) this.legs.setColorAt(n * 2 + side, this.c.set(this.dress?.pants ?? PANTS[(k >> 5) % PANTS.length]));
      }
      n++;
    }
    if (n === 0 && this.body.count === 0) return;
    if (n < this.lastSeeds.length) this.lastSeeds.length = n;
    this.body.count = this.head.count = n; this.legs.count = n * 2;
    this.group.visible = n > 0;
    if (n > 0) {
      for (const im of [this.body, this.head, this.legs]) {
        im.instanceMatrix.needsUpdate = true;
        if (colorDirty && im.instanceColor) im.instanceColor.needsUpdate = true;
      }
    }
  }
}

/** A handful of gulls wheeling over the cove: two instanced meshes (bodies + flapping wings). */
export class Gulls {
  group = new THREE.Group();
  private bodies: THREE.InstancedMesh;
  private wings: THREE.InstancedMesh;
  private rootM = new THREE.Matrix4();
  private wingM = new THREE.Matrix4();
  private wingR = new THREE.Matrix4();
  private p = new THREE.Vector3();
  private q = new THREE.Quaternion();
  private e = new THREE.Euler();
  private s = new THREE.Vector3(1.3, 1.3, 1.3);
  private birds: { cx: number; cz: number; rad: number; h: number; sp: number; ph: number }[] = [];
  constructor(count = 7) {
    const bodyMat = new THREE.MeshStandardNodeMaterial({ color: 0xf2ece0, roughness: 0.8 });
    const wingMat = new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.8, side: THREE.DoubleSide });
    const body = new THREE.CapsuleGeometry(0.05, 0.22, 3, 6); body.rotateX(Math.PI / 2);
    const wing = new THREE.BufferGeometry();
    wing.setAttribute("position", new THREE.Float32BufferAttribute([
      0, 0, 0.06, 0, 0, -0.07, 0.34, 0.02, -0.05,
      0.34, 0.02, -0.05, 0.52, 0.0, -0.12, 0, 0, 0.06,
      0.34, 0.02, -0.05, 0.52, 0.0, -0.12, 0.44, 0.01, -0.02,
    ], 3));
    const wCol = new THREE.Color(0xf2ece0), tCol = new THREE.Color(0x3a3a3e);
    wing.setAttribute("color", new THREE.Float32BufferAttribute([
      wCol.r, wCol.g, wCol.b, wCol.r, wCol.g, wCol.b, wCol.r, wCol.g, wCol.b,
      wCol.r, wCol.g, wCol.b, wCol.r, wCol.g, wCol.b, wCol.r, wCol.g, wCol.b,
      tCol.r, tCol.g, tCol.b, tCol.r, tCol.g, tCol.b, tCol.r, tCol.g, tCol.b,
    ], 3));
    wing.computeVertexNormals();
    this.bodies = new THREE.InstancedMesh(body, bodyMat, count);
    this.wings = new THREE.InstancedMesh(wing, wingMat, count * 2);
    for (const im of [this.bodies, this.wings]) {
      im.frustumCulled = false;
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.group.add(im);
    }
    for (let i = 0; i < count; i++) {
      this.birds.push({ cx: N / 2 + (Math.random() - 0.5) * 10, cz: N * 0.6 + (Math.random() - 0.5) * 10, rad: 7 + Math.random() * 10, h: 7 + Math.random() * 6, sp: (0.12 + Math.random() * 0.1) * (Math.random() < 0.5 ? 1 : -1), ph: Math.random() * 10 });
    }
  }
  update(t: number, night: number) {
    this.group.visible = night < 0.6;
    if (!this.group.visible) return;
    for (let i = 0; i < this.birds.length; i++) {
      const b = this.birds[i];
      const a = t * b.sp + b.ph;
      const x = b.cx + Math.cos(a) * b.rad, z = b.cz + Math.sin(a) * b.rad * 0.8;
      const y = b.h + Math.sin(t * 0.4 + b.ph) * 0.8;
      const dx = -Math.sin(a) * Math.sign(b.sp), dz = Math.cos(a) * 0.8 * Math.sign(b.sp);
      this.p.set(x, y, z);
      this.q.setFromEuler(this.e.set(0, Math.atan2(dx, dz), -0.35 * Math.sign(b.sp), "YXZ"));
      this.rootM.compose(this.p, this.q, this.s);
      this.bodies.setMatrixAt(i, this.rootM);
      // flap in bursts, glide in between
      const burst = Math.max(0, Math.sin(t * 0.7 + b.ph * 3));
      const flap = Math.sin(t * 9 + b.ph) * 0.55 * burst + 0.12;
      this.wingM.makeRotationZ(flap).premultiply(this.rootM);
      this.wings.setMatrixAt(i * 2, this.wingM);
      this.wingM.makeScale(-1, 1, 1).premultiply(this.wingR.makeRotationZ(-flap)).premultiply(this.rootM);
      this.wings.setMatrixAt(i * 2 + 1, this.wingM);
    }
    this.bodies.instanceMatrix.needsUpdate = true;
    this.wings.instanceMatrix.needsUpdate = true;
  }
}

/** A school of fish circling over a seagrass meadow. */
export interface School { x: number; z: number; rad: number; sp: number; ph: number; n: number }

/** Pick a few meadows far apart and fit a circle that stays in water deep enough to swim. */
export function planSchools(world: World, cells: [number, number][], max = 6): School[] {
  const out: School[] = [];
  const order = cells.map(c => ({ c, h: frac(Math.sin(c[0] * 12.9898 + c[1] * 78.233) * 43758.5453) })).sort((a, b) => a.h - b.h);
  for (const { c: [x, z], h } of order) {
    if (out.length >= max) break;
    if (out.some(s => Math.hypot(s.x - x, s.z - z) < 6)) continue;
    let rad = 1.8;
    const ok = (r: number) => { for (let k = 0; k < 10; k++) { const a = (k / 10) * Math.PI * 2; if (WATER_Y - world.height(x + Math.cos(a) * r, z + Math.sin(a) * r * 0.8) < 0.22) return false; } return true; };
    while (rad >= 0.6 && !ok(rad)) rad -= 0.3;
    if (rad < 0.6) continue;
    out.push({ x, z, rad, sp: (0.35 + h * 0.3) * (h < 0.5 ? 1 : -1), ph: h * 40, n: 4 + Math.floor(h * 3) });
  }
  return out;
}
const frac = (v: number) => v - Math.floor(v);

/** Fish shadows: small dark darts just under the surface. Drawn opaque, so the water tints them. */
export class Fish {
  group = new THREE.Group();
  private mesh: THREE.InstancedMesh;
  private schools: School[] = [];
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private e = new THREE.Euler();
  private p = new THREE.Vector3();
  private s = new THREE.Vector3();
  private flank = new THREE.Color(0x1c3a3c);
  private silver = new THREE.Color(0xbde9dd);
  private tint = new THREE.Color();
  constructor(cap = 40) {
    const g = new THREE.BufferGeometry();
    // flat dart pointing +z: nose, flanks, tail fork
    g.setAttribute("position", new THREE.Float32BufferAttribute([
      0, 0, 0.13, 0.04, 0, 0, -0.04, 0, 0,
      0.04, 0, 0, 0, 0, -0.08, -0.04, 0, 0,
      0, 0, -0.07, 0.045, 0, -0.14, -0.045, 0, -0.14,
    ], 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(Array(27).fill(0).map((_, k) => (k % 3 === 1 ? 1 : 0)), 3));
    const mat = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide });
    this.mesh = new THREE.InstancedMesh(g, mat, cap);
    this.mesh.count = 0; this.mesh.frustumCulled = false;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < cap; i++) this.mesh.setColorAt(i, this.flank);
    this.group.add(this.mesh);
  }
  get state() { return { schools: this.schools.length, fish: this.mesh.count }; }
  plan(schools: School[]) { this.schools = schools; }
  update(t: number, night: number) {
    this.group.visible = night < 0.7;
    if (!this.group.visible) return;
    let k = 0;
    const cap = this.mesh.instanceMatrix.count;
    for (const s of this.schools) {
      // the school drifts round the meadow, now and then darting
      const a0 = t * s.sp + s.ph + Math.max(0, Math.sin(t * 0.23 + s.ph)) ** 6 * 1.5;
      for (let f = 0; f < s.n && k < cap; f++, k++) {
        const a = a0 - f * 0.32 * Math.sign(s.sp);
        const r = s.rad * (0.85 + 0.15 * Math.sin(f * 2.1 + t * 0.7));
        const x = s.x + Math.cos(a) * r, z = s.z + Math.sin(a) * r * 0.8;
        const dx = -Math.sin(a) * Math.sign(s.sp), dz = Math.cos(a) * 0.8 * Math.sign(s.sp);
        this.p.set(x, WATER_Y - 0.12 - (f % 2) * 0.04, z);
        this.e.set(0, Math.atan2(dx, dz) + Math.sin(t * 9 + f * 1.7) * 0.18, 0);
        this.q.setFromEuler(this.e);
        const sc = 1.1 + ((f * 37) % 5) * 0.08;
        this.s.set(sc, 1, sc);
        // A passing glint down the school as each flank turns into the sun.
        const glint = Math.max(0, Math.cos(a + 0.3)) ** 72 * (1 - night);
        this.mesh.setColorAt(k, this.tint.copy(this.flank).lerp(this.silver, glint));
        this.mesh.setMatrixAt(k, this.m.compose(this.p, this.q, this.s));
      }
    }
    this.mesh.count = k;
    if (k > 0) {
      if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
      this.mesh.instanceMatrix.needsUpdate = true;
    }
  }
}
