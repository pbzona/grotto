import * as THREE from "three/webgpu";
import { attribute, length, smoothstep, uv } from "three/tsl";
import { WATER_Y, type World } from "../model/world.ts";
import { shopBase } from "../model/shop-rules.ts";
import type { V3 } from "../geometry/mesh.ts";
import { propBase } from "../model/prop-rules.ts";
import { hsh } from "../model/random.ts";
import { MAX_VILLAGERS, type Villager } from "../model/villagers.ts";
import type { School } from "./life.ts";

const MAX_SPRINGS = 16, PUFFS = 7, MAX_BEACONS = 16, MAX_SCHOOLS = 6;

/** A fixed instance pool. Fade independently without allocating materials or sorting particles. */
function batch(geometry: THREE.BufferGeometry, capacity: number, color: number, soft = false, additive = false) {
  const material = new THREE.MeshBasicNodeMaterial({ color, transparent: true, depthWrite: false });
  material.allowOverride = false; // don't turn wisps into solid geometry in the AO pass
  if (additive) material.blending = THREE.AdditiveBlending;
  const alpha = new THREE.InstancedBufferAttribute(new Float32Array(capacity), 1);
  geometry.setAttribute("fade", alpha);
  const fade = attribute("fade", "float");
  material.opacityNode = soft ? fade.mul(smoothstep(0, 0.5, length(uv().sub(0.5))).oneMinus()) : fade;
  const mesh = new THREE.InstancedMesh(geometry, material, capacity);
  mesh.count = 0;
  mesh.frustumCulled = false;
  mesh.renderOrder = 3; // after the transparent sea
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  alpha.setUsage(THREE.DynamicDrawUsage);
  return {
    mesh,
    add(pose: THREE.Object3D, opacity: number) {
      pose.updateMatrix();
      alpha.setX(mesh.count, opacity);
      mesh.setMatrixAt(mesh.count++, pose.matrix);
    },
    flush() {
      mesh.visible = mesh.count > 0;
      if (!mesh.visible) return;
      mesh.instanceMatrix.needsUpdate = alpha.needsUpdate = true;
    },
  };
}

export class Harbour {
  readonly group = new THREE.Group();
  private smoke = batch(new THREE.PlaneGeometry(), (MAX_VILLAGERS + MAX_SPRINGS) * PUFFS, 0xfff4dd, true);
  private rings = batch(new THREE.RingGeometry(0.94, 1, 32).rotateX(-Math.PI / 2), MAX_SCHOOLS * 2, 0xd2fff4);
  private glow = batch(new THREE.PlaneGeometry(), MAX_BEACONS, 0xffdc94, true, true);
  private beams = batch(new THREE.CylinderGeometry(1.25, 0.24, 15, 12, 1, true).translate(0, 7.5, 0), MAX_BEACONS, 0xffe2a1, false, true);
  private batches = [this.smoke, this.rings, this.glow, this.beams];
  private pose = new THREE.Object3D();
  private vents: { x: number; y: number; z: number; phase: number; steam?: boolean }[] = [];
  private lamps: { x: number; y: number; z: number; phase: number; scale: number }[] = [];
  private schools: School[] = [];

  constructor() {
    for (const b of this.batches) this.group.add(b.mesh);
    const beam = this.beams.mesh.material;
    beam.opacityNode = attribute("fade", "float").mul(uv().y.oneMinus().pow(2));
  }

  plan(world: World, people: readonly Villager[], schools: School[], chimney: (id: string) => V3 | undefined) {
    this.schools = schools.slice(0, MAX_SCHOOLS);
    this.vents.length = this.lamps.length = 0;
    const occupied = new Set(people.filter(v => !v.gone).map(v => v.house));
    for (const id of occupied) {
      const vent = chimney(id);
      if (vent) this.vents.push({ x: vent[0], y: vent[1], z: vent[2], phase: hsh(vent[0] + vent[2] * 3) });
      if (this.vents.length >= MAX_VILLAGERS) break;
    }
    for (const p of world.props.values()) {
      if (p.type === "bathhouse" && this.vents.length <= MAX_VILLAGERS + MAX_SPRINGS - 2) {
        const c = Math.cos(p.rot), s = Math.sin(p.rot), y = shopBase(world, p) + 0.4;
        for (const x of [-1.29, 1.29]) this.vents.push({ x: p.x + x * c - 0.97 * s, y, z: p.z + x * s + 0.97 * c, phase: hsh(x + p.seed), steam: true });
      }
      if (p.type !== "lighthouse" || this.lamps.length >= MAX_BEACONS) continue;
      const scale = p.scale ?? 1;
      this.lamps.push({ x: p.x, y: propBase(world, p) + 6.76 * scale, z: p.z, phase: p.rot, scale });
    }
  }

  update(t: number, night: number, camera: THREE.Camera) {
    for (const b of this.batches) b.mesh.count = 0;
    const p = this.pose;
    p.quaternion.copy(camera.quaternion);
    for (const v of this.vents) {
      for (let i = 0; i < PUFFS; i++) {
        const age = (t * 0.24 + v.phase + i / PUFFS) % 1;
        const wind = age * (0.16 + 0.86 * age + 0.13 * Math.sin(t * 1.1 - age * 6));
        if (v.steam) {
          p.position.set(v.x + 0.16 * wind, v.y + age * 1.36, v.z + 0.08 * Math.sin(6 * age + t));
          p.scale.set(0.22 + age * 0.61, 0.32 + age * 0.82, 1);
          this.smoke.add(p, 0.36 * (1 - age) * Math.min(1, age * 10));
          continue;
        }
        p.position.set(v.x + wind, v.y + age * 1.95, v.z - wind * 0.33);
        p.scale.setScalar(0.19 + age * 0.98);
        this.smoke.add(p, (0.32 - 0.21 * night) * (1 - age) * Math.min(1, age * 12));
      }
    }
    if (night > 0.01) for (const l of this.lamps) {
      const a = t * 0.53 + l.phase, x = Math.cos(a), z = Math.sin(a);
      p.position.set(l.x, l.y, l.z);
      p.rotation.set(0, -a, -Math.PI / 2, "YXZ");
      p.scale.setScalar(l.scale);
      this.beams.add(p, 0.16 * night);
      // A brief flare as the lantern turns towards the viewer.
      const dx = camera.position.x - l.x, dz = camera.position.z - l.z;
      const flash = Math.max(0, (x * dx + z * dz) / Math.max(0.01, Math.hypot(dx, dz))) ** 36;
      p.position.x += x * 0.5 * l.scale; p.position.z += z * 0.5 * l.scale;
      p.quaternion.copy(camera.quaternion);
      p.scale.setScalar((1.6 + flash * 1.25) * l.scale);
      this.glow.add(p, night * (0.24 + flash * 1.8));
    }
    p.quaternion.identity();
    if (night < 0.7) for (const s of this.schools) {
      const age = (t + s.ph) % 8;
      if (age > 1.8) continue;
      // Sample the lead fish at surfacing time (life.ts:Fish), then leave the rings behind.
      const start = t - age;
      const a = start * s.sp + s.ph + Math.max(0, Math.sin(start * 0.23 + s.ph)) ** 6 * 1.5;
      const r = s.rad * (0.85 + 0.15 * Math.sin(start * 0.7));
      p.position.set(s.x + Math.cos(a) * r, WATER_Y + 0.025, s.z + Math.sin(a) * r * 0.8);
      for (let i = 0; i < 2; i++) {
        const u = (age - i * 0.3) / 1.5;
        if (u < 0 || u >= 1) continue;
        p.scale.setScalar(0.09 + 0.59 * u);
        this.rings.add(p, 0.52 * (1 - u) * (1 - night / 0.7));
      }
    }
    for (const b of this.batches) b.flush();
  }
}
