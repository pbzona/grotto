import * as THREE from "three/webgpu";
import { attribute } from "three/tsl";
import { WATER_Y, type World } from "../model/world.ts";
import { buildBoat, updateBoat, type Boat } from "../geometry/boats.ts";
import { MAX_SKIFFS, planSkiffs, skiffAt, type SkiffPlan, type SkiffPose } from "../model/skiffs.ts";

const WAKE_RINGS = 4;

/** Daytime fishing skiffs (derived, unpickable) with subtle instanced wakes while under way. */
export class FishingSkiffs {
  readonly group = new THREE.Group();
  plans: SkiffPlan[] = [];
  poses: SkiffPose[] = [];
  private boats: Boat[] = [];
  private wakes: THREE.InstancedMesh;
  private wakeFade: THREE.InstancedBufferAttribute;
  private pose = new THREE.Object3D();

  constructor(buildingMat: THREE.Material) {
    for (let i = 0; i < MAX_SKIFFS; i++) {
      const b = buildBoat({ id: `fishing-skiff-${i}`, type: "rowboat", x: 0, z: 0, rot: 0, seed: 0.21 + i * 0.37 }, buildingMat);
      b.vis = 0; b.mesh.visible = false;
      this.boats.push(b);
      this.group.add(b.mesh);
    }
    const cap = MAX_SKIFFS * WAKE_RINGS;
    const geo = new THREE.RingGeometry(0.75, 1, 16).rotateX(-Math.PI / 2);
    this.wakeFade = new THREE.InstancedBufferAttribute(new Float32Array(cap), 1);
    this.wakeFade.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute("fade", this.wakeFade);
    const mat = new THREE.MeshBasicNodeMaterial({ color: 0xe6fff8, transparent: true, depthWrite: false });
    mat.allowOverride = false;
    mat.opacityNode = attribute("fade", "float");
    this.wakes = new THREE.InstancedMesh(geo, mat, cap);
    this.wakes.count = 0;
    this.wakes.frustumCulled = false;
    this.wakes.renderOrder = 3;
    this.wakes.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.group.add(this.wakes);
  }

  replan(world: World, avoid?: readonly [number, number][]) {
    this.plans = planSkiffs(world, avoid);
  }

  /** Overnight berth positions so the smuggler boat keeps clear of moored skiffs. */
  get berths(): [number, number][] {
    return this.plans.map(p => [p.berth.x, p.berth.z]);
  }

  /** Count of fishing skiffs currently under way inside the cove. */
  get moving(): number {
    return this.poses.filter(p => p.moving && p.vis > 0.05).length;
  }

  update(hour: number, t: number) {
    this.poses = [];
    this.wakes.count = 0;
    for (let i = 0; i < this.boats.length; i++) {
      const b = this.boats[i], plan = this.plans[i];
      if (!plan) { b.vis = 0; updateBoat(b, t); continue; }
      const p = skiffAt(plan, hour);
      this.poses.push(p);
      b.x = p.x; b.z = p.z; b.rot = p.rot; b.vis = p.vis; b.moving = p.moving;
      updateBoat(b, t);
      if (!p.moving || p.vis <= 0.05) continue;
      const fx = -Math.sin(p.rot), fz = Math.cos(p.rot);
      const strength = p.vis * THREE.MathUtils.smoothstep(Math.hypot(p.x - plan.berth.x, p.z - plan.berth.z), 0, 1.5);
      if (strength <= 0.02) continue;
      for (let k = 0; k < WAKE_RINGS; k++) {
        const age = ((t * 0.9 + i * 0.35 + k / WAKE_RINGS) % 1);
        const back = 0.65 + age * 1.9;
        this.pose.position.set(p.x - fx * back, WATER_Y + 0.02, p.z - fz * back);
        this.pose.scale.setScalar(0.16 + age * 0.42);
        this.pose.updateMatrix();
        this.wakeFade.setX(this.wakes.count, 0.38 * strength * (1 - age));
        this.wakes.setMatrixAt(this.wakes.count++, this.pose.matrix);
      }
    }
    this.wakes.visible = this.wakes.count > 0;
    if (this.wakes.visible) this.wakes.instanceMatrix.needsUpdate = this.wakeFade.needsUpdate = true;
  }
}
