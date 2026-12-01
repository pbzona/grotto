import { N, WATER_Y, DECK_Y, type World, type WalkNode } from "./world.ts";

export const WALK_W = 1.1;
export const defaultDeckY = (world: World, x: number, z: number) => {
  const g = world.height(Math.min(N, Math.max(0, x)), Math.min(N, Math.max(0, z)));
  return g < WATER_Y + 0.3 ? DECK_Y : Math.round((g + 0.2) * 20) / 20;
};
/** Rise over run of the stretch between two posts. */
export const slopeOf = (a: WalkNode, b: WalkNode) => Math.abs(b.y - a.y) / Math.max(0.1, Math.hypot(b.x - a.x, b.z - a.z));
export const isStairs = (a: WalkNode, b: WalkNode) => slopeOf(a, b) > 0.42;
/** A rope bridge keeps the lowest point of its deck this far above the sea. */
export const ROPE_CLEAR = 0.3;
/**
 * How far a rope bridge of length `L` hangs below the straight line between its posts at heights
 * `ay` and `by`: more on a longer span, but never so much that the deck dips towards the water.
 */
export function ropeSag(L: number, ay: number, by: number) {
  let sag = Math.min(0.9, 0.06 * L + 0.05);
  const floor = WATER_Y + ROPE_CLEAR;
  // the deck hangs sag·sin(πt) below the line, so each point along it allows this much
  for (let i = 1; i < 24; i++) { const t = i / 24; sag = Math.min(sag, (ay + (by - ay) * t - floor) / Math.sin(Math.PI * t)); }
  return Math.max(0, sag);
}
/** The steepest a staircase may climb (about 37°): rickety, but still something you'd walk up. */
export const MAX_STAIR = 0.75;
/** Clamp a new height for post `n` so none of its stretches gets steeper than MAX_STAIR (left alone if they already are). */
export function clampStair(world: World, n: WalkNode, y: number) {
  let lo = -Infinity, hi = Infinity;
  for (const e of world.edgesOf(n.id)) {
    const o = world.nodes.get(e.a === n.id ? e.b : e.a); if (!o) continue;
    const r = MAX_STAIR * Math.max(0.1, Math.hypot(o.x - n.x, o.z - n.z));
    lo = Math.max(lo, o.y - r); hi = Math.min(hi, o.y + r);
  }
  return lo <= hi ? Math.max(lo, Math.min(hi, y)) : y;
}
