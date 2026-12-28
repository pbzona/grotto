import * as THREE from "three/webgpu";
import { houseLocal, housePoint, type House, type Prop, type RoofType, type Volume, type WalkNode } from "../../model/world.ts";
import { grottoDims } from "../../model/grotto.ts";
import { BOATYARD_SLIP, SHOP_DIMS, hullDims, isShop } from "../../model/shop-rules.ts";
import type { V3 } from "../../geometry/mesh.ts";
import type { TerrainOp, WalkTarget } from "../../model/world-ops.ts";
import type { DoorEnd } from "../../model/house-ops.ts";

export type { TerrainOp };
export type Foot = ({ circle: [number, number, number] } | { rect: [number, number, number, number] } | { poly: [number, number][] }) & { y?: number; portals?: V3[][] };
export type WalkPlan = WalkTarget & { x: number; y: number; z: number; pad: number; snap?: "node" | "edge" | "quay" | "door" };
export type ToolId = "select" | "house" | "walk" | "terrain" | "paint" | "prop" | "erase";
export type Selection =
  | { kind: "house"; id: string; vi: number }
  | { kind: "node"; id: string }
  | { kind: "edge"; id: string }
  | { kind: "prop"; id: string };
export type Reveal = { side: number } | { roof: true } | null;

export const HOUSE_PRESETS: Record<string, { label: string; w: number; d: number; floors: number; roof: RoofType; kind?: Volume["kind"] }> = {
  cottage: { label: "Cottage", w: 3, d: 2.5, floors: 1, roof: "gable" },
  townhouse: { label: "Townhouse", w: 2.5, d: 3, floors: 2, roof: "gable" },
  terrace: { label: "Flat-roof", w: 3, d: 2.5, floors: 1, roof: "flat" },
  longhouse: { label: "Longhouse", w: 5, d: 2.5, floors: 1, roof: "hip" },
  lookout: { label: "Lookout", w: 2, d: 2, floors: 3, roof: "hip", kind: "lookout" },
  tower: { label: "Tower", w: 2, d: 2, floors: 3, roof: "hip", kind: "tower" },
};

/** Classify a placed house volume back to its closest catalog preset key. */
export function volumePreset(v: Volume): keyof typeof HOUSE_PRESETS {
  const kind = v.kind ?? "room";
  return kind !== "room" ? kind : v.roof === "flat" ? "terrace" : v.floors > 1 ? "townhouse" : "cottage";
}

export type Drag =
  | { t: "side"; side: number; grab: number; plane: number; orig: House; doors: DoorEnd[] }
  | { t: "move"; start: THREE.Vector3; orig: House; doors: DoorEnd[] }
  | { t: "floors"; y0: number; floors0: number }
  | { t: "rect"; a: THREE.Vector3; b: THREE.Vector3; moved: boolean }
  | { t: "stroke"; last: number; flat?: number; changed: boolean }
  | { t: "nodeMove"; id: string; start: THREE.Vector3; ox: number; oz: number; changed: boolean }
  | { t: "nodeY"; id: string; y0: number; oy: number; changed: boolean }
  | { t: "propMove"; id: string; start: THREE.Vector3; ox: number; oz: number; changed: boolean }
  | { t: "walk"; down: THREE.Vector3; segment: boolean }
  | { t: "seg"; side: number; a: number; b: number; orig: House; vi: number; wall: number; plane: number; shift: boolean }
  | { t: "lift"; alongX: boolean; a: number; b: number; orig: House; vi: number; y0: number; df: number }
  | { t: "extend"; from: string; node: WalkNode | null; changed: boolean };

export const PAN_KEYS = new Set(["KeyW", "KeyA", "KeyS", "KeyD", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"]);

/** Split a span into segments of about a unit each (multiples of 0.5). */
export function segments(lo: number, hi: number): [number, number][] {
  const len = hi - lo;
  const k = Math.max(1, Math.floor(len / 1.0 + 1e-6));
  const halves = Math.round(len * 2);
  const out: [number, number][] = [];
  let at = lo, used = 0;
  for (let i = 0; i < k; i++) {
    const rest = halves - used, left = k - i;
    const w = Math.max(1, Math.round(rest / left));
    out.push([at, at + w * 0.5]); at += w * 0.5; used += w;
  }
  out[out.length - 1][1] = hi;
  return out;
}

export function houseOutline(h: House, v: Volume, pad = 0): [number, number][] {
  const x0 = v.x0 - pad, x1 = v.x1 + pad, z0 = v.z0 - pad, z1 = v.z1 + pad;
  return [[x0, z0], [x1, z0], [x1, z1], [x0, z1]].map(([x, z]) => {
    const p = housePoint(h, x, z);
    return [p.x, p.z];
  });
}

export function houseBounds(h: House, v: Volume) {
  const corners = houseOutline(h, v), xs = corners.map(p => p[0]), zs = corners.map(p => p[1]);
  return { x0: Math.min(...xs), z0: Math.min(...zs), x1: Math.max(...xs), z1: Math.max(...zs) };
}

/** Clip world-space roof triangles to the local interval the lift gesture edits. */
export function clipStrip(h: House, face: THREE.Vector3[], axis: "x" | "z", lo: number, hi: number) {
  const coord = (p: THREE.Vector3) => houseLocal(h, p.x, p.z)[axis];
  const clip = (points: THREE.Vector3[], bound: number, sign: number) => {
    const out: THREE.Vector3[] = [];
    for (let i = 0; i < points.length; i++) {
      const a = points[(i + points.length - 1) % points.length], b = points[i];
      const da = (coord(a) - bound) * sign, db = (coord(b) - bound) * sign;
      if (da * db < 0) out.push(a.clone().lerp(b, da / (da - db)));
      if (db >= 0) out.push(b);
    }
    return out;
  };
  return clip(clip(face, lo, 1), hi, -1);
}

/** What the focused element does with keys: "text" swallows everything,
 *  "control" (sliders, the dial) swallows arrows, null leaves them to us. */
export function typingIn(el: Element | null): "text" | "control" | null {
  if (!el || el === document.body) return null;
  const h = el as HTMLElement;
  if (h.isContentEditable || h.tagName === "TEXTAREA" || h.tagName === "SELECT") return "text";
  if (h.tagName === "INPUT") {
    const t = (h as HTMLInputElement).type;
    return t === "range" || t === "checkbox" || t === "button" || t === "color" ? "control" : "text";
  }
  return h.getAttribute("role") === "slider" ? "control" : null;
}

/** Outline of a landmark's footprint for the placement ghost. */
export function landmarkOutline(p: Prop): [number, number][] {
  const c = Math.cos(p.rot), s = Math.sin(p.rot), out: [number, number][] = [];
  const W = (lx: number, lz: number): [number, number] => [p.x + lx * c - lz * s, p.z + lx * s + lz * c];
  if (p.type === "hull") {
    const { len, wid } = hullDims(p);
    for (let k = 0; k < 32; k++) { const a = (k / 32) * Math.PI * 2; out.push(W(Math.cos(a) * wid * 0.55, Math.sin(a) * len * 0.52)); }
  } else if (p.type === "grotto") {
    const { a: R, D, T } = grottoDims(p);
    for (const [lx, lz] of [[-R - T, 0.8], [-R - 0.6, 0.8], [-R - 0.6, 5], [R + 0.6, 5], [R + 0.6, 0.8], [R + T, 0.8], [R + T, -D], [-R - T, -D]]) out.push(W(lx, lz));
  } else if (isShop(p.type)) {
    const { w, d } = SHOP_DIMS[p.type];
    for (const [x, z] of [[-w / 2, -d / 2], [w / 2, -d / 2], ...(p.type === "bakery" ? [[w / 2 + 0.8, -d / 2], [w / 2 + 0.8, 0]] : []), [w / 2, d / 2], ...(p.type === "boatyard" ? [[0.85, d / 2], [0.85, d / 2 + BOATYARD_SLIP], [-0.85, d / 2 + BOATYARD_SLIP], [-0.85, d / 2]] : p.type !== "bakery" ? [[0.56, d / 2], [0.56, d / 2 + 0.75], [-0.56, d / 2 + 0.75], [-0.56, d / 2]] : [[w / 2 + 0.3, d / 2 + 0.76], [-w / 2 - 0.1, d / 2 + 0.76]]), [-w / 2, d / 2]]) out.push(W(x, z));
  } else for (let k = 0; k < 24; k++) { const a = (k / 24) * Math.PI * 2; out.push(W(Math.cos(a) * 1.25, Math.sin(a) * 1.25)); }
  return out;
}
