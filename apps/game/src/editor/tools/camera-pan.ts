import * as THREE from "three/webgpu";
import type { App } from "../app.ts";
import { N } from "../../model/world.ts";
import { DirectionStack, FEEL, reducedMotion, stepVelocity } from "../../feel.ts";
import { PAN_KEYS, typingIn } from "./types.ts";

const LEFT_KEYS = ["KeyA", "ArrowLeft"] as const;
const RIGHT_KEYS = ["KeyD", "ArrowRight"] as const;
const UP_KEYS = ["KeyW", "ArrowUp"] as const;
const DOWN_KEYS = ["KeyS", "ArrowDown"] as const;
const LEFT_WASD = ["KeyA"] as const;
const RIGHT_WASD = ["KeyD"] as const;
const UP_WASD = ["KeyW"] as const;
const DOWN_WASD = ["KeyS"] as const;

/** Tracks keyboard pan state and modifier keys (macOS Cmd-chord and focus-loss safe). */
export class CameraPan {
  private keys = new DirectionStack();
  private vx = 0;
  private vz = 0;
  private fwd = new THREE.Vector3();
  private right = new THREE.Vector3();
  private mv = new THREE.Vector3();

  constructor(onBypassSnap: (bypass: boolean) => void) {
    // Held pan keys, by physical code. macOS never sends keyup for keys
    // released while Cmd is down, and Cmd+Tab swallows Cmd's own keyup, so
    // a chord never latches a key and losing focus forgets everything.
    window.addEventListener("keydown", e => {
      onBypassSnap(e.metaKey || e.ctrlKey || e.key === "Meta" || e.key === "Control");
      if (e.metaKey || e.ctrlKey || e.altKey) { this.keys.clear(); this.vx = this.vz = 0; return; }
      // A range can rebuild its panel on change. Never queue its arrow for a
      // later frame after focus has moved away from the original input.
      if (e.code.startsWith("Arrow") && typingIn(document.activeElement)) { this.keys.release(e.code); return; }
      if (PAN_KEYS.has(e.code)) this.keys.press(e.code);
    });
    window.addEventListener("keyup", e => {
      onBypassSnap(e.metaKey || e.ctrlKey);
      if (e.key === "Meta" || e.key === "Control" || e.key === "Alt") { this.keys.clear(); this.vx = this.vz = 0; }
      else this.keys.release(e.code);
    });
    const forget = () => { this.keys.clear(); this.vx = this.vz = 0; onBypassSnap(false); };
    window.addEventListener("blur", forget);
    document.addEventListener("visibilitychange", () => { if (document.hidden) forget(); });
  }

  /** WASD / arrow keys pan the camera target; called every frame. */
  pan(app: App, dt: number) {
    const typing = typingIn(document.activeElement);
    let tx = 0, tz = 0;
    if (typing !== "text" && this.keys.size) {
      // A focused slider or dial keeps its arrow keys; WASD still pans.
      const arrows = typing === null;
      const newest = FEEL.switches.newestDirectionWins;
      tx = this.keys.axis(arrows ? LEFT_KEYS : LEFT_WASD, arrows ? RIGHT_KEYS : RIGHT_WASD, newest);
      tz = this.keys.axis(arrows ? UP_KEYS : UP_WASD, arrows ? DOWN_KEYS : DOWN_WASD, newest);
    }
    if (FEEL.switches.easedPan && !reducedMotion()) {
      this.vx = stepVelocity(this.vx, tx, dt, FEEL.panAccelSec, FEEL.panDecelSec, FEEL.panTurnMultiplier);
      this.vz = stepVelocity(this.vz, tz, dt, FEEL.panAccelSec, FEEL.panDecelSec, FEEL.panTurnMultiplier);
    } else {
      this.vx = tx;
      this.vz = tz;
    }
    if (Math.abs(this.vx) < 1e-4 && Math.abs(this.vz) < 1e-4) return;
    const cam = app.d.camera, ctl = app.d.controls;
    this.fwd.subVectors(ctl.target, cam.position); this.fwd.y = 0; this.fwd.normalize();
    this.right.set(-this.fwd.z, 0, this.fwd.x);
    const dist = cam.position.distanceTo(ctl.target);
    const mag = Math.hypot(this.vx, this.vz);
    const scale = (mag > 1 ? 1 / mag : 1) * dt * (6 + dist * 0.5);
    this.mv.set(0, 0, 0).addScaledVector(this.right, this.vx * scale).addScaledVector(this.fwd, -this.vz * scale);
    const nx = Math.min(N + 4, Math.max(-4, ctl.target.x + this.mv.x));
    const nz = Math.min(N + 4, Math.max(-4, ctl.target.z + this.mv.z));
    cam.position.x += nx - ctl.target.x;
    cam.position.z += nz - ctl.target.z;
    ctl.target.x = nx;
    ctl.target.z = nz;
  }
}
