import * as THREE from "three/webgpu";
import type { App } from "../app.ts";
import { N } from "../../model/world.ts";
import { PAN_KEYS, typingIn } from "./types.ts";

/** Tracks keyboard pan state and modifier keys (macOS Cmd-chord and focus-loss safe). */
export class CameraPan {
  private keys = new Set<string>();
  shift = false;

  constructor(onBypassSnap: (bypass: boolean) => void) {
    // Held pan keys, by physical code. macOS never sends keyup for keys
    // released while Cmd is down, and Cmd+Tab swallows Cmd's own keyup, so
    // a chord never latches a key and losing focus forgets everything.
    window.addEventListener("keydown", e => {
      this.shift = e.shiftKey;
      onBypassSnap(e.metaKey || e.ctrlKey || e.key === "Meta" || e.key === "Control");
      if (e.metaKey || e.ctrlKey || e.altKey) { this.keys.clear(); return; }
      // A range can rebuild its panel on change. Never queue its arrow for a
      // later frame after focus has moved away from the original input.
      if (e.code.startsWith("Arrow") && typingIn(document.activeElement)) { this.keys.delete(e.code); return; }
      if (PAN_KEYS.has(e.code)) this.keys.add(e.code);
    });
    window.addEventListener("keyup", e => {
      this.shift = e.shiftKey;
      onBypassSnap(e.metaKey || e.ctrlKey);
      if (e.key === "Meta" || e.key === "Control" || e.key === "Alt") this.keys.clear();
      else this.keys.delete(e.code);
    });
    const forget = () => { this.keys.clear(); this.shift = false; onBypassSnap(false); };
    window.addEventListener("blur", forget);
    document.addEventListener("visibilitychange", () => { if (document.hidden) forget(); });
  }

  /** WASD / arrow keys pan the camera target; called every frame. */
  pan(app: App, dt: number) {
    const k = this.keys;
    if (!k.size) return;
    const typing = typingIn(document.activeElement);
    if (typing === "text") return;
    // A focused slider or dial keeps its arrow keys; WASD still pans.
    const arrows = typing === null;
    let fx = 0, fz = 0;
    if (k.has("KeyW") || (arrows && k.has("ArrowUp"))) fz -= 1;
    if (k.has("KeyS") || (arrows && k.has("ArrowDown"))) fz += 1;
    if (k.has("KeyA") || (arrows && k.has("ArrowLeft"))) fx -= 1;
    if (k.has("KeyD") || (arrows && k.has("ArrowRight"))) fx += 1;
    if (!fx && !fz) return;
    const cam = app.d.camera, ctl = app.d.controls;
    const fwd = new THREE.Vector3().subVectors(ctl.target, cam.position); fwd.y = 0; fwd.normalize();
    const right = new THREE.Vector3(-fwd.z, 0, fwd.x);
    const dist = cam.position.distanceTo(ctl.target);
    const mv = new THREE.Vector3().addScaledVector(right, fx).addScaledVector(fwd, -fz).multiplyScalar(dt * (6 + dist * 0.5));
    ctl.target.add(mv); cam.position.add(mv);
    ctl.target.x = Math.min(N + 4, Math.max(-4, ctl.target.x));
    ctl.target.z = Math.min(N + 4, Math.max(-4, ctl.target.z));
  }
}
