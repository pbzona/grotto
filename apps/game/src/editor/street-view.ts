import * as THREE from "three/webgpu";
import type { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { edgeBetween, type Paths, type Villager } from "../model/villagers.ts";
import type { WalkStyle } from "../model/world.ts";
import { startStroll, stepStroll, type StrollState } from "../model/stroll.ts";
import { EYE_HEIGHT, figureScale } from "../scene/life.ts";
import { DirectionStack, FEEL, StrideTracker, reducedMotion, stepVelocity } from "../feel.ts";
import { PAN_KEYS } from "./tools/types.ts";

const WALK_BACK = ["KeyS", "ArrowDown"] as const;
const WALK_FWD = ["KeyW", "ArrowUp"] as const;
const WALK_LEFT = ["KeyA", "ArrowLeft"] as const;
const WALK_RIGHT = ["KeyD", "ArrowRight"] as const;
const STREET_FOV = 70;
const STREET_FOV_START = 56;

/** Own the perspective camera only for the duration of a walk (following a villager or strolling freely). */
export class StreetView {
  private map?: { position: THREE.Vector3; target: THREE.Vector3; rotation: THREE.Quaternion; fov: number; near: number };
  private overlay = document.createElement("div");
  private prompt!: HTMLSpanElement;
  private drag?: { id: number; x: number; y: number };
  private keys = new DirectionStack();
  private stride = new StrideTracker();
  private fwdVel = 0;
  private strafeVel = 0;
  private fovGlide = 1;
  private heading = 0;
  private yaw = 0;
  private pitch = 0;
  private linger = 0;
  following?: Villager;
  stroll?: StrollState;
  onStep?: (style: WalkStyle) => void;

  get active() { return !!(this.following || this.stroll); }

  constructor(private camera: THREE.PerspectiveCamera, private controls: OrbitControls) {
    const el = this.overlay;
    el.id = "street-view";
    el.innerHTML = `<div class="card"><span></span> <button class="chip">Back to map · Esc</button></div>`;
    this.prompt = el.querySelector("span")!;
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
      if (!this.active) return;
      if (e.metaKey || e.ctrlKey || e.altKey) { this.keys.clear(); this.fwdVel = this.strafeVel = 0; return; }
      e.stopImmediatePropagation();
      if (e.key === "Escape") { e.preventDefault(); this.exit(); return; }
      if (PAN_KEYS.has(e.code)) { e.preventDefault(); this.keys.press(e.code); }
    }, true);
    window.addEventListener("keyup", e => {
      if (this.keys.size) this.keys.release(e.code);
    }, true);
    const clearKeys = () => { this.keys.clear(); this.fwdVel = this.strafeVel = 0; };
    window.addEventListener("blur", clearKeys);
    document.addEventListener("visibilitychange", () => { if (document.hidden) clearKeys(); });
  }

  private captureCamera() {
    const { camera, controls } = this;
    this.map = { position: camera.position.clone(), target: controls.target.clone(), rotation: camera.quaternion.clone(), fov: camera.fov, near: camera.near };
    // Consume residual orbit inertia before taking over, not after restoring the map.
    const damping = controls.enableDamping;
    controls.enableDamping = false;
    controls.update(0);
    controls.enableDamping = damping;
    controls.enabled = false;
    const glide = FEEL.switches.streetViewGlide && !reducedMotion();
    this.fovGlide = glide ? 0 : 1;
    camera.fov = glide ? STREET_FOV_START : STREET_FOV;
    camera.near = 0.035; camera.updateProjectionMatrix();
    document.body.classList.add("walking");
    document.body.append(this.overlay);
  }

  enter(v: Villager) {
    if (this.active || v.gone || !v.vis) return;
    this.captureCamera();
    this.following = v;
    this.stroll = undefined;
    this.heading = v.heading;
    this.yaw = this.pitch = this.linger = 0;
    this.prompt.textContent = "Drag to look around · WASD to walk freely";
    this.update(0);
  }

  enterWalk(paths: Paths, target: { kind: "node" | "edge"; id: string }) {
    const start = startStroll(paths, target);
    if (!start) return false;
    if (!this.active) this.captureCamera();
    this.following = undefined;
    this.stroll = start;
    this.yaw = start.yaw;
    this.pitch = this.linger = 0;
    this.prompt.textContent = "WASD / arrows to walk · Drag to look around";
    this.update(0, paths);
    return true;
  }

  update(dt: number, paths?: Paths) {
    const c = this.camera;
    if (this.fovGlide < 1 && dt > 0) {
      this.fovGlide = Math.min(1, this.fovGlide + (dt * 1000) / Math.max(1, FEEL.streetBlendMs));
      const e = 1 - Math.pow(1 - this.fovGlide, 3);
      c.fov = STREET_FOV_START + (STREET_FOV - STREET_FOV_START) * e;
      c.updateProjectionMatrix();
    }
    const v = this.following;
    if (v) {
      // Pressing a movement key while following a resident steps off onto their current walkway position.
      if (this.keys.size && paths) {
        const yaw = this.heading + this.yaw;
        const nextId = v.path[0];
        const a = paths.nodes.get(v.from), b = nextId ? paths.nodes.get(nextId) : undefined;
        const edge = a && b ? edgeBetween(paths, a.id, b.id) : undefined;
        let start: StrollState | null = null;
        if (a && b && edge) {
          const len = Math.max(1e-4, Math.hypot(b.x - a.x, b.z - a.z));
          const t = Math.max(0, Math.min(1, v.d / len));
          start = stepStroll(paths, { a: a.id, b: b.id, t, yaw, x: v.x, y: v.y, z: v.z }, 0, 0, 0);
        }
        start ??= startStroll(paths, { kind: "node", id: v.from }, yaw);
        if (start) {
          this.following = undefined;
          this.stroll = start;
          this.yaw = start.yaw;
          this.prompt.textContent = "WASD / arrows to walk · Drag to look around";
        }
      }
      if (this.following) {
        const turn = v.heading - this.heading;
        this.heading += Math.atan2(Math.sin(turn), Math.cos(turn)) * (1 - Math.exp(-6 * dt));
        if (!this.drag && (this.linger -= dt) <= 0) {
          this.yaw = Math.atan2(Math.sin(this.yaw), Math.cos(this.yaw)) * Math.exp(-4 * dt);
          this.pitch *= Math.exp(-4 * dt);
        }
        c.position.set(v.x, v.y + EYE_HEIGHT * figureScale(v.seed), v.z);
        // Villagers face local +Z, whereas a Three camera looks down -Z.
        c.rotation.set(this.pitch - 0.075, this.heading + Math.PI + this.yaw, 0, "YXZ");
        c.getWorldDirection(this.controls.target).add(c.position);
        return;
      }
    }
    if (!this.stroll || !paths) return;
    const newest = FEEL.switches.newestDirectionWins;
    const tFwd = this.keys.axis(WALK_BACK, WALK_FWD, newest);
    const tStrafe = this.keys.axis(WALK_LEFT, WALK_RIGHT, newest);
    if (FEEL.switches.easedPan && !reducedMotion()) {
      this.fwdVel = stepVelocity(this.fwdVel, tFwd, dt, FEEL.strollAccelSec, FEEL.strollDecelSec, FEEL.panTurnMultiplier);
      this.strafeVel = stepVelocity(this.strafeVel, tStrafe, dt, FEEL.strollAccelSec, FEEL.strollDecelSec, FEEL.panTurnMultiplier);
    } else {
      this.fwdVel = tFwd;
      this.strafeVel = tStrafe;
    }
    this.stroll.yaw = this.yaw;
    const prevX = this.stroll.x, prevZ = this.stroll.z;
    const next = stepStroll(paths, this.stroll, this.fwdVel, this.strafeVel, dt);
    if (!next) { this.exit(); return; }
    this.stroll = next;
    const moved = Math.hypot(next.x - prevX, next.z - prevZ);
    const speedMag = Math.min(1, Math.hypot(this.fwdVel, this.strafeVel));
    let bob = 0;
    if (FEEL.switches.streetFootsteps && dt > 0) {
      if (this.stride.advance(moved, FEEL.streetStepDistanceM)) {
        const edge = next.b ? edgeBetween(paths, next.a, next.b) : undefined;
        this.onStep?.(edge?.style ?? "deck");
      }
      if (!reducedMotion()) bob = Math.abs(Math.sin(this.stride.phase * Math.PI)) * FEEL.streetBobAmplitudeM * speedMag;
    }
    c.position.set(next.x, next.y + EYE_HEIGHT + bob, next.z);
    c.rotation.set(this.pitch - 0.05, next.yaw + Math.PI, 0, "YXZ");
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
    this.map = this.drag = this.following = this.stroll = undefined;
    this.keys.clear();
    this.stride.reset();
    this.fwdVel = this.strafeVel = 0;
    this.fovGlide = 1;
    this.overlay.remove();
    document.body.classList.remove("walking");
  }
}
