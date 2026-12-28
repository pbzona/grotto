import * as THREE from "three/webgpu";
import { WATER_Y, housePoint, type House, type Prop, type WalkNode, type World } from "../model/world.ts";
import { PROP_INFO, surfaceAt } from "../model/prop-rules.ts";
import { deckAt } from "../model/walk-profile.ts";
import { FEEL, reducedMotion } from "../feel.ts";

const puff = new THREE.IcosahedronGeometry(1);
const ripple = new THREE.RingGeometry(0.955, 1, 48).rotateX(-Math.PI / 2);
const glint = new THREE.SphereGeometry(1, 12, 6);

/** Short-lived overlays, separate from the merged structure mesh and its picking owners. */
export class PlacementEffects {
  private active: { age: number; duration: number; animate: (t: number) => void; dispose: () => void }[] = [];
  private lastCarveMs = -Infinity;
  constructor(private scene: THREE.Scene) {}

  private play(geometry: THREE.BufferGeometry, color: number, count: number, animate: (mesh: THREE.InstancedMesh, t: number) => void, durationMs = FEEL.effectDurationMs) {
    if (!FEEL.switches.layeredEffects || reducedMotion()) return;
    const material = new THREE.MeshBasicMaterial({ color, transparent: true, depthWrite: false });
    const mesh = new THREE.InstancedMesh(geometry, material, count);
    mesh.frustumCulled = false;
    mesh.renderOrder = 3; // after transparent water
    const frame = (t: number) => {
      material.opacity = 0.5 * (1 - t * t);
      animate(mesh, t);
      mesh.instanceMatrix.needsUpdate = true;
    };
    frame(0);
    this.scene.add(mesh);
    this.active.push({ age: 0, duration: Math.max(0.05, durationMs / 1000), animate: frame, dispose: () => {
      mesh.removeFromParent();
      mesh.dispose();
      material.dispose();
    } });
  }

  update(dt: number) {
    for (let i = this.active.length - 1; i >= 0; i--) {
      const effect = this.active[i];
      effect.age += dt;
      if (effect.age < effect.duration) effect.animate(effect.age / effect.duration);
      else {
        effect.dispose();
        this.active.splice(i, 1);
      }
    }
  }
  clear() {
    for (const effect of this.active) effect.dispose();
    this.active.length = 0;
  }

  house(world: World, house: House) {
    const v = house.volumes[0];
    const c = housePoint(house, (v.x0 + v.x1) / 2, (v.z0 + v.z1) / 2);
    this.burst(world, c.x, c.z, (v.x1 - v.x0) / 2, (v.z1 - v.z0) / 2, house.frame?.rot ?? 0);
  }
  prop(world: World, p: Prop) {
    const r = PROP_INFO[p.type].r * (p.scale ?? 1);
    this.burst(world, p.x, p.z, r, r, 0);
  }
  private burst(world: World, x: number, z: number, rx: number, rz: number, rot = 0) {
    const y = surfaceAt(world, x, z), m = new THREE.Matrix4(), c = Math.cos(rot), sn = Math.sin(rot);
    if (y < WATER_Y) {
      const rMat = new THREE.Matrix4().makeRotationY(-rot);
      this.play(ripple, 0xbff9ef, 1, (mesh, t) => {
        const spread = 0.1 + 0.95 * t * (2 - t);
        mesh.setMatrixAt(0, m.makeScale(rx + spread, 1, rz + spread).premultiply(rMat).setPosition(x, WATER_Y + 0.035, z));
      });
    } else {
      this.play(puff, 0xf8dcac, 8, (mesh, t) => {
        for (let i = 0; i < mesh.count; i++) {
          const a = i * Math.PI / 4, spread = 0.06 + 0.42 * t * (2 - t);
          const s = (0.12 + 0.04 * (i % 3)) * (1 - t * t);
          const lx = Math.cos(a) * (rx + spread), lz = Math.sin(a) * (rz + spread);
          mesh.setMatrixAt(i, m.makeScale(s, s * 0.8, s).setPosition(
            x + lx * c - lz * sn, y + 0.08 + t * (0.24 + 0.12 * (i % 3)), z + lx * sn + lz * c));
        }
      });
    }
  }

  dock(world: World, a: WalkNode, b: WalkNode, width: number) {
    const dx = b.x - a.x, dz = b.z - a.z;
    const m = new THREE.Matrix4().makeRotationY(Math.atan2(dx, dz)).scale(new THREE.Vector3(width * 0.46, 0.035, 0.16));
    this.play(glint, 0xffe5a0, 1, (mesh, t) => {
      const x = a.x + dx * t, z = a.z + dz * t, deck = deckAt(world, x, z);
      const y = Number.isFinite(deck) ? deck : a.y + (b.y - a.y) * t;
      mesh.setMatrixAt(0, m.setPosition(x, y + 0.045, z));
    });
  }

  /** Soft receding puff or ripple when a structure or prop is removed. */
  erase(world: World, x: number, z: number, radius = 0.8) {
    const y = surfaceAt(world, x, z), m = new THREE.Matrix4();
    if (y < WATER_Y) {
      this.play(ripple, 0xbff9ef, 1, (mesh, t) => {
        const r = Math.max(0.25, radius * (0.65 + 0.65 * t));
        mesh.setMatrixAt(0, m.makeScale(r, 1, r).setPosition(x, WATER_Y + 0.035, z));
      }, FEEL.eraseEffectDurationMs);
    } else {
      this.play(puff, 0xe8cfb0, 6, (mesh, t) => {
        for (let i = 0; i < mesh.count; i++) {
          const a = i * Math.PI / 3 + 0.3, r = radius * (0.45 + 0.4 * t * (2 - t));
          const s = (0.1 + 0.03 * (i % 2)) * (1 - t);
          mesh.setMatrixAt(i, m.makeScale(s, s * 0.85, s).setPosition(
            x + Math.cos(a) * r, y + 0.12 + t * 0.28, z + Math.sin(a) * r));
        }
      }, FEEL.eraseEffectDurationMs);
    }
  }

  /** Subtle sandstone dust motes during terrain sculpting, rate-limited so drags stay calm. */
  carve(world: World, x: number, z: number, radius: number, nowMs = performance.now()) {
    if (nowMs - this.lastCarveMs < FEEL.carveDustIntervalMs) return;
    this.lastCarveMs = nowMs;
    const y = world.height(x, z), m = new THREE.Matrix4();
    if (y < WATER_Y - 0.05) return;
    const seed = (x * 7.3 + z * 13.1) % (Math.PI * 2);
    this.play(puff, 0xe6c79a, 4, (mesh, t) => {
      for (let i = 0; i < mesh.count; i++) {
        const a = seed + i * Math.PI / 2, r = radius * (0.28 + 0.35 * t);
        const s = 0.09 * (1 - t * t);
        mesh.setMatrixAt(i, m.makeScale(s, s * 0.75, s).setPosition(
          x + Math.cos(a) * r, y + 0.05 + t * 0.22, z + Math.sin(a) * r));
      }
    }, FEEL.eraseEffectDurationMs);
  }
}
