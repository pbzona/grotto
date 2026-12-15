import * as THREE from "three/webgpu";
import type { World } from "../model/world.ts";
import { buildBoat, updateBoat, type Boat } from "../geometry/boats.ts";
import { planSloop, sloopAt, type SloopPlan, type SloopPose } from "../model/voyages.ts";

/** The village's own sloop (not a prop, so it can't be picked): see planSloop / sloopAt. */
export class VillageSloop {
  group = new THREE.Group();
  plan: SloopPlan | null = null;
  pose: SloopPose | null = null;
  private boat: Boat;

  constructor(buildingMat: THREE.Material, private wake: THREE.Vector4) {
    this.boat = buildBoat({ id: "village-sloop", type: "sloop", x: 0, z: 0, rot: 0, seed: 0.37 }, buildingMat);
    this.boat.vis = 0; this.boat.mesh.visible = false;
    this.group.add(this.boat.mesh);
  }
  replan(world: World) { this.plan = planSloop(world); }
  /** Where she lies overnight (the smugglers keep clear of it). */
  get berth(): [number, number][] { return this.plan ? [[this.plan.berth.x, this.plan.berth.z]] : []; }
  /** Under way right now (for the soundscape). */
  get moving() { return !!this.pose?.moving && this.pose.vis > 0.05; }
  update(hour: number, t: number) {
    const b = this.boat, p = this.pose = this.plan ? sloopAt(this.plan, hour) : null;
    if (p) { b.x = p.x; b.z = p.z; b.rot = p.rot; b.vis = p.vis; b.moving = p.moving; }
    else b.vis = 0;
    updateBoat(b, t);
    // Match the sail-away scale and ease the wake off as she swings into her berth.
    const berth = this.plan?.berth;
    const strength = p?.moving && berth ? p.vis * THREE.MathUtils.smoothstep(Math.hypot(p.x - berth.x, p.z - berth.z), 0, 2) : 0;
    this.wake.set(b.x, b.z, -Math.sin(b.rot) * strength, Math.cos(b.rot) * strength);
  }
}
