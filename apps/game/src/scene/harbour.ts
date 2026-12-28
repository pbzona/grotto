import * as THREE from "three/webgpu";
import { attribute, length, smoothstep, uv } from "three/tsl";
import { WATER_Y, type World } from "../model/world.ts";
import type { V3 } from "../geometry/mesh.ts";
import { LIGHTHOUSE_LAMP_Y } from "../geometry/props.ts";
import { propBase } from "../model/prop-rules.ts";
import { hsh } from "../model/random.ts";
import { MAX_VILLAGERS, villagerVisits, type Villager } from "../model/villagers.ts";
import { villagerHomes } from "../model/house-model.ts";
import { shopVenues, venueIntensity, type VenueCue } from "../model/shop-life.ts";
import type { School } from "./life.ts";

const MAX_SPRINGS = 16, MAX_VENUES = 24, PUFFS = 7, MAX_BEACONS = 16, MAX_SCHOOLS = 6;

/** A fixed instance pool. Fade independently without allocating materials or sorting particles. */
export function fadingBatch(geometry: THREE.BufferGeometry, capacity: number, color: number, soft = false, additive = false) {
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
  private smoke = fadingBatch(new THREE.PlaneGeometry(), (MAX_VILLAGERS + MAX_SPRINGS + MAX_VENUES) * PUFFS, 0xfff4dd, true);
  private rings = fadingBatch(new THREE.RingGeometry(0.94, 1, 32).rotateX(-Math.PI / 2), MAX_SCHOOLS * 2, 0xd2fff4);
  private glow = fadingBatch(new THREE.PlaneGeometry(), MAX_BEACONS + MAX_VENUES, 0xffdc94, true, true);
  private beams = fadingBatch(new THREE.CylinderGeometry(1.25, 0.24, 15, 12, 1, true).translate(0, 7.5, 0), MAX_BEACONS, 0xffe2a1, false, true);
  private batches = [this.smoke, this.rings, this.glow, this.beams];
  private pose = new THREE.Object3D();
  private vents: { x: number; y: number; z: number; phase: number; steam?: boolean; venue?: VenueCue }[] = [];
  private venueGlows: { venue: VenueCue; x: number; y: number; z: number; radius: number; phase: number }[] = [];
  private lamps: { x: number; y: number; z: number; phase: number; scale: number }[] = [];
  private schools: School[] = [];
  venues: VenueCue[] = [];

  constructor() {
    for (const b of this.batches) this.group.add(b.mesh);
    const beam = this.beams.mesh.material;
    beam.opacityNode = attribute("fade", "float").mul(uv().y.oneMinus().pow(2));
  }

  plan(world: World, people: readonly Villager[], schools: School[], chimney: (id: string) => V3 | undefined, homes = villagerHomes(world), visits = villagerVisits(world)) {
    this.schools = schools.slice(0, MAX_SCHOOLS);
    this.vents.length = this.venueGlows.length = this.lamps.length = 0;
    const occupied = new Set(people.filter(v => !v.gone).map(v => v.house));
    for (const id of occupied) {
      const vent = chimney(id);
      if (vent) this.vents.push({ x: vent[0], y: vent[1], z: vent[2], phase: hsh(vent[0] + vent[2] * 3) });
      if (this.vents.length >= MAX_VILLAGERS) break;
    }
    this.venues = shopVenues(world, homes, visits);
    let springs = 0, bakeries = 0;
    for (const venue of this.venues) {
      if (venue.steam && springs <= MAX_SPRINGS - 2) {
        venue.steam.forEach(([x, y, z], i) => {
          this.vents.push({ x, y, z, phase: hsh(i * 1.7 + venue.seed), steam: true, venue });
          springs++;
        });
      }
      if (venue.chimney && venue.connected && bakeries < MAX_VENUES) {
        const [x, y, z] = venue.chimney;
        this.vents.push({ x, y, z, phase: hsh(venue.seed * 5.3 + x), venue });
        bakeries++;
      }
      if (venue.glow && venue.connected && this.venueGlows.length < MAX_VENUES) {
        this.venueGlows.push({ venue, ...venue.glow, phase: hsh(venue.seed * 7.1) * Math.PI * 2 });
      }
    }
    for (const p of world.props.values()) {
      if (p.type !== "lighthouse" || this.lamps.length >= MAX_BEACONS) continue;
      const scale = p.scale ?? 1;
      this.lamps.push({ x: p.x, y: propBase(world, p) + LIGHTHOUSE_LAMP_Y * scale, z: p.z, phase: p.rot, scale });
    }
  }

  update(t: number, night: number, camera: THREE.Camera, hour = 16.4) {
    for (const b of this.batches) b.mesh.count = 0;
    const p = this.pose;
    p.quaternion.copy(camera.quaternion);
    for (const v of this.vents) {
      const activity = v.venue ? venueIntensity(v.venue, hour) : 1;
      if (v.venue && !v.steam && activity < 0.02) continue;
      for (let i = 0; i < PUFFS; i++) {
        const age = (t * 0.24 + v.phase + i / PUFFS) % 1;
        const wind = age * (0.16 + 0.86 * age + 0.13 * Math.sin(t * 1.1 - age * 6));
        if (v.steam) {
          const boost = v.venue ? 0.55 + 0.55 * activity : 1;
          p.position.set(v.x + 0.16 * wind, v.y + age * (1.15 + 0.32 * boost), v.z + 0.08 * Math.sin(6 * age + t));
          p.scale.set(0.22 + age * 0.61 * boost, 0.32 + age * 0.82 * boost, 1);
          this.smoke.add(p, 0.36 * boost * (1 - age) * Math.min(1, age * 10));
          continue;
        }
        const scale = v.venue ? 0.24 + age * (0.75 + 0.55 * activity) : 0.19 + age * 0.98;
        const opacity = v.venue
          ? (0.42 - 0.12 * night) * activity * (1 - age) * Math.min(1, age * 12)
          : (0.32 - 0.21 * night) * (1 - age) * Math.min(1, age * 12);
        p.position.set(v.x + wind, v.y + age * (v.venue ? 2.15 : 1.95), v.z - wind * 0.33);
        p.scale.setScalar(scale);
        this.smoke.add(p, opacity);
      }
    }
    for (const g of this.venueGlows) {
      const activity = venueIntensity(g.venue, hour);
      if (activity < 0.02) continue;
      const dusk = g.venue.type === "hull" ? 0.22 + 0.78 * night : night;
      const strength = activity * dusk;
      if (strength < 0.02) continue;
      const flicker = 0.92 + 0.08 * Math.sin(t * 2.7 + g.phase);
      p.position.set(g.x, g.y, g.z);
      p.scale.setScalar(g.radius * (0.85 + 0.2 * strength) * flicker);
      this.glow.add(p, 0.34 * strength * flicker);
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
