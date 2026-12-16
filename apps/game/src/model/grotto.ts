import { N, STEP, WATER_Y, DECK_Y, levelY, propOpt, sstep, toWorld, type Prop } from "./schema.ts";
import type { World } from "./world.ts";

export const GROTTO_OPTS = { size: [0, 1, 2], arch: ["round", "tall", "wide"], dock: ["left", "right", "both"] } as const;
/** The vault's feet sit this far below the waterline. */
export const GROTTO_SINK = 0.8;
/** Height of the hidden dock over the water (same as a walkway deck). */
export const GROTTO_DECK = DECK_Y - WATER_Y;
export interface GrottoDims {
  size: number; /** half width at the waterline */ W: number; /** crown height over the water */ H: number;
  D: number; T: number; /** superellipse semi-axes and exponent of the inner vault */ a: number; b: number; n: number;
  /** half width of the open channel between docks */ chan: number;
}
/**
 * Vaults are sized for use: S and M float a rowboat and let a person stand on the dock,
 * L is a sea cave a masted sloop can lie in. The arch only changes the profile, never the headroom.
 */
export function grottoDims(p: Pick<Prop, "seed" | "opts">): GrottoDims {
  const size = propOpt(p, "size", GROTTO_OPTS.size), arch = propOpt(p, "arch", GROTTO_OPTS.arch);
  const [kw, kh, n] = arch === "wide" ? [1.2, 0.88, 4] : arch === "tall" ? [0.88, 1.2, 2.4] : [1, 1, 3];
  const W = [2.0, 2.5, 3.1][size] * kw, H = Math.max([2.6, 3.3, 5.2][size] * kh, size === 2 ? 5.0 : 0);
  const b = H + GROTTO_SINK, sw = Math.pow(GROTTO_SINK / b, n / 2), a = W / Math.pow(Math.sqrt(1 - sw * sw), 2 / n);
  return { size, W, H, D: [4.4, 5.2, 6.6][size], T: 1.1, a, b, n, chan: size === 2 ? 1.1 : 0.75 };
}
/** Inner vault ceiling over the water at lateral offset x (negative where the wall is). */
export function grottoCeiling(g: GrottoDims, x: number) { const t = Math.abs(x) / g.a; return t >= 1 ? -GROTTO_SINK : g.b * Math.pow(1 - Math.pow(t, g.n), 1 / g.n) - GROTTO_SINK; }
/** Lateral offset of the inner wall at height y over the water. */
export function grottoWall(g: GrottoDims, y: number) { const t = (y + GROTTO_SINK) / g.b; return t >= 1 ? 0 : g.a * Math.pow(1 - Math.pow(Math.max(0, t), g.n), 1 / g.n); }
/** How the vault swells mid-way and narrows toward the back, at depth fraction v (0 mouth, 1 back). */
export function grottoProfile(v: number) { return (1 + 0.08 * Math.sin(v * Math.PI)) * (1 - 0.3 * sstep(0.72, 1, v)); }
/**
 * Height over the water of the middle of the rock shell at local (lx, lz): terrain above it covers the vault,
 * terrain below it is cut away so the shell shows. -SINK outside the shell's reach.
 */
export function grottoDome(g: GrottoDims, lx: number, lz: number) {
  const v = Math.min(1, Math.max(0, -lz / g.D)), k = grottoProfile(v);
  const am = (1.03 * g.a + 0.3 * g.T) * k, bm = (1.03 * g.b + 0.3 * g.T) * k;
  const t = Math.abs(lx) / am;
  return t >= 1 ? -GROTTO_SINK : bm * Math.pow(1 - Math.pow(t, g.n), 1 / g.n) - GROTTO_SINK;
}
/** Local x of each dock's centre line, and where a walkway can tie on in front of the mouth. */
export const GROTTO_TIE_Z = 1.0;
export function grottoDocks(p: Pick<Prop, "seed" | "opts">): number[] {
  const g = grottoDims(p), dock = propOpt(p, "dock", GROTTO_OPTS.dock);
  const mid = (grottoWall(g, GROTTO_DECK) - 0.08 + g.chan) / 2;
  return dock === "both" ? [-mid, mid] : dock === "left" ? [-mid] : [mid];
}
/**
 * Each dock carries out of the mouth and along the cliff foot to a small quay beside it, clear of the boats'
 * channel: walkways tie on there, from whichever side suits them. Local frame: lx across, lz out of the mouth.
 */
export const QUAY_HALF = 0.7, QUAY_Z = 0.8, ARM_Z0 = 0.35, ARM_Z1 = 1.05;
export interface GrottoQuay { lx: number; qx: number; qz: number; half: number }
export function grottoQuays(p: Pick<Prop, "seed" | "opts">): GrottoQuay[] {
  const g = grottoDims(p);
  return grottoDocks(p).map(lx => ({ lx, qx: Math.sign(lx) * (g.W + g.T + 0.45), qz: QUAY_Z, half: QUAY_HALF }));
}
/** World positions where walkways meet the grotto: the middle of each quay. */
export function grottoTies(p: Prop): { x: number; z: number }[] {
  return grottoQuays(p).map(q => toWorld(p, q.qx, q.qz));
}
/** Ground points a grotto's quays and their arms cover (world x,z). */
export function quaySamples(p: Prop): [number, number][] {
  const out: [number, number][] = [];
  for (const q of grottoQuays(p)) {
    for (let a = -q.half; a <= q.half + 1e-6; a += q.half / 2) for (let b = -q.half; b <= q.half + 1e-6; b += q.half / 2) { const w = toWorld(p, q.qx + a, q.qz + b); out.push([w.x, w.z]); }
    const sd = Math.sign(q.lx);
    for (let x = Math.abs(q.lx); x < Math.abs(q.qx) - q.half; x += 0.5) { const w = toWorld(p, sd * x, (ARM_Z0 + ARM_Z1) / 2); out.push([w.x, w.z]); }
  }
  return out;
}
/** A grotto tie point: its quay (world centre, half size, heading) and the dock it serves. */
export interface GrottoTie { prop: Prop; lx: number; x: number; z: number; half: number; rot: number; ox: number; oz: number; legacy: boolean }
export function grottoTieAt(world: World, x: number, z: number, r = 0.35): GrottoTie | null {
  for (const p of world.props.values()) {
    if (p.type !== "grotto" || Math.hypot(p.x - x, p.z - z) > 10) continue;
    const c = Math.cos(p.rot), s = Math.sin(p.rot);
    for (const q of grottoQuays(p)) {
      const t = toWorld(p, q.qx, q.qz), old = toWorld(p, q.lx, GROTTO_TIE_Z);
      // walkways saved before quays tied on at the end of the dock itself
      const legacy = Math.hypot(old.x - x, old.z - z) < r;
      if (legacy || Math.hypot(t.x - x, t.z - z) < r) return { prop: p, lx: q.lx, x: legacy ? old.x : t.x, z: legacy ? old.z : t.z, half: q.half, rot: p.rot, ox: -s, oz: c, legacy };
    }
  }
  return null;
}
/** Where someone walking in from a tie point goes: across the quay arm, in under the arch, then halfway back. */
export function grottoDockWalk(t: GrottoTie): { x: number; z: number }[] {
  const g = grottoDims(t.prop), sd = Math.sign(t.lx), lx = sd * (g.chan + (Math.abs(t.lx) - g.chan) * 0.7);
  const pts: [number, number][] = [[lx, 0.15], [lx, -g.D * 0.36]];
  if (!t.legacy) pts.unshift([t.lx, (ARM_Z0 + ARM_Z1) / 2]);
  return pts.map(([a, b]) => toWorld(t.prop, a, b));
}
/** Flooded channel and lowered lip; these caps never overwrite editable base terrain. */
export function grottoCells(p: Prop): { i: number; j: number; cap: number; under: boolean }[] {
  const { a: R, H, D, T } = grottoDims(p);
  const c = Math.cos(p.rot), s = Math.sin(p.rot), out: { i: number; j: number; cap: number; under: boolean }[] = [];
  const lip = Math.round((H + T + WATER_Y - levelY(0)) / STEP);
  const ledge = Math.floor((DECK_Y - 0.3 - levelY(0)) / STEP), quays = grottoQuays(p);
  for (let j = Math.floor(p.z - D - 5); j <= Math.ceil(p.z + D + 5); j++) for (let i = Math.floor(p.x - D - 5); i <= Math.ceil(p.x + D + 5); i++) {
    if (i < 0 || j < 0 || i >= N || j >= N) continue;
    const dx = i + 0.5 - p.x, dz = j + 0.5 - p.z;
    const lx = dx * c + dz * s, lz = -dx * s + dz * c, ax = Math.abs(lx);
    if (lz > 5 || lz < -D - 0.6) continue;
    let cap = Infinity, under = false;
    if (ax < R + T * 0.8 + Math.min(Math.max(0, lz), 2.5) * 0.4) { cap = 3; under = lz < -0.3; }
    else if (ax < R + T + 0.9 && lz > -0.9 && lz < 0.7) cap = lip;
    // a ledge cut at the cliff foot for each quay and its arm
    for (const q of quays) {
      const sx = lx * Math.sign(q.lx), qx = Math.abs(q.qx);
      const onQuay = Math.abs(sx - qx) < q.half + 0.55 && lz > 0 && lz < q.qz + q.half + 0.55;
      const onArm = sx > Math.abs(q.lx) - 0.3 && sx < qx && lz > 0 && lz < ARM_Z1 + 0.5;
      if (onQuay || onArm) cap = Math.min(cap, ledge);
    }
    if (cap < Infinity) out.push({ i, j, cap, under });
  }
  return out;
}
