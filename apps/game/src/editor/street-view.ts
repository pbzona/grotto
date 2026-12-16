import * as THREE from "three/webgpu";
import type { OrbitControls } from "three/addons/controls/OrbitControls.js";
import type { Villager } from "../model/villagers.ts";
import { EYE_HEIGHT, figureScale } from "../scene/life.ts";

/** Own the perspective camera only for the duration of a walk. */
export class StreetView {
  private map?: { position: THREE.Vector3; target: THREE.Vector3; rotation: THREE.Quaternion; fov: number; near: number };
  private overlay = document.createElement("div");
  private drag?: { id: number; x: number; y: number };
  private heading = 0;
  private yaw = 0;
  private pitch = 0;
  private linger = 0;
  following?: Villager;

  constructor(private camera: THREE.PerspectiveCamera, private controls: OrbitControls) {
    const el = this.overlay;
    el.id = "street-view";
    el.innerHTML = `<div class="card">Drag to look around <button class="chip">Back to map · Esc</button></div>`;
    el.querySelector("button")!.onclick = () => this.exit();
    el.onpointerdown = e => {
      if (e.target !== el || this.drag) return;
      el.setPointerCapture(e.pointerId);
      this.drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
    };
    el.onpointermove = e => {
      const d = this.drag;
      if (!d || d.id !== e.pointerId) return;
      this.yaw -= (e.clientX - d.x) * 0.005;
      this.pitch = THREE.MathUtils.clamp(this.pitch - (e.clientY - d.y) * 0.005, -1.2, 1.2);
      d.x = e.clientX; d.y = e.clientY;
    };
    el.onlostpointercapture = e => {
      if (this.drag?.id === e.pointerId) { this.drag = undefined; this.linger = 1; }
    };
    window.addEventListener("keydown", e => {
      if (!this.following) return;
      e.stopImmediatePropagation();
      if (e.key === "Escape") { e.preventDefault(); this.exit(); }
    }, true);
  }

  enter(v: Villager) {
    if (this.following || v.gone || !v.vis) return;
    const { camera, controls } = this;
    this.map = { position: camera.position.clone(), target: controls.target.clone(), rotation: camera.quaternion.clone(), fov: camera.fov, near: camera.near };
    // Consume residual orbit inertia before taking over, not after restoring the map.
    const damping = controls.enableDamping;
    controls.enableDamping = false;
    controls.update(0);
    controls.enableDamping = damping;
    controls.enabled = false;
    camera.fov = 70; camera.near = 0.035; camera.updateProjectionMatrix();
    this.following = v;
    this.heading = v.heading;
    this.yaw = this.pitch = this.linger = 0;
    document.body.classList.add("walking");
    document.body.append(this.overlay);
    this.update(0);
  }

  update(dt: number) {
    const v = this.following;
    if (!v) return;
    const turn = v.heading - this.heading;
    this.heading += Math.atan2(Math.sin(turn), Math.cos(turn)) * (1 - Math.exp(-6 * dt));
    if (!this.drag && (this.linger -= dt) <= 0) {
      this.yaw = Math.atan2(Math.sin(this.yaw), Math.cos(this.yaw)) * Math.exp(-4 * dt);
      this.pitch *= Math.exp(-4 * dt);
    }
    const c = this.camera;
    c.position.set(v.x, v.y + EYE_HEIGHT * figureScale(v.seed), v.z);
    // Villagers face local +Z, whereas a Three camera looks down -Z.
    c.rotation.set(this.pitch - 0.075, this.heading + Math.PI + this.yaw, 0, "YXZ");
    c.getWorldDirection(this.controls.target).add(c.position);
  }

  exit() {
    const m = this.map;
    if (!m) return;
    const { camera, controls } = this;
    camera.position.copy(m.position); camera.quaternion.copy(m.rotation);
    camera.updateMatrixWorld();
    camera.fov = m.fov; camera.near = m.near; camera.updateProjectionMatrix();
    controls.target.copy(m.target); controls.enabled = true;
    this.map = this.drag = this.following = undefined;
    this.overlay.remove();
    document.body.classList.remove("walking");
  }
}
