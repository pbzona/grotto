import { DECK_Y, WATER_Y, type Prop, type WalkEdge, type WalkNode, type World } from "../../model/world.ts";
import { QUAY_HALF, grottoTies } from "../../model/grotto.ts";
import { shopDoorAt } from "../../model/shop-rules.ts";
import { tavernAt } from "../../model/hull-access.ts";
import { nearestWallDock } from "../../model/house-snap.ts";
import { landingRadius } from "../../model/walk-profile.ts";
import { defaultDeckY, defaultPathY } from "../../model/walkway-rules.ts";
import type { WalkPlan } from "./types.ts";

/** The tie point of the grotto quay p is on or just beside, if any. */
export function quayAt(world: World, p: { x: number; z: number }, margin = 0.6): { x: number; z: number; prop: Prop; half: number } | null {
  for (const g of world.props.values()) {
    if (g.type !== "grotto" || Math.hypot(g.x - p.x, g.z - p.z) > 10) continue;
    const ties = grottoTies(g);
    for (const t of ties) {
      const dx = p.x - t.x, dz = p.z - t.z, c = Math.cos(g.rot), s = Math.sin(g.rot);
      if (Math.max(Math.abs(dx * c + dz * s), Math.abs(-dx * s + dz * c)) < QUAY_HALF + margin) return { x: t.x, z: t.z, prop: g, half: QUAY_HALF };
    }
  }
  return null;
}

/** Magnetic snapping for walkways: an existing post nearby wins, then a point along an existing stretch. */
export function snapWalk(
  w: World,
  p: { x: number; z: number },
  bypassSnap: boolean,
  chainTemp: WalkNode | null,
  skip?: WalkNode | null,
  splitEdge?: string,
):
  | { kind: "node"; node: WalkNode; x: number; z: number; y: number }
  | { kind: "edge"; edge: WalkEdge; a: WalkNode; b: WalkNode; t: number; x: number; z: number; y: number }
  | null {
  if (bypassSnap) return null;
  let best: WalkNode | null = null, bd = Infinity;
  for (const n of w.nodes.values()) {
    if (n === skip || !(w.edgesOf(n.id).length || n === chainTemp)) continue;
    const d = Math.hypot(n.x - p.x, n.z - p.z);
    if (d < Math.max(1.25, landingRadius(w, n) + 0.5) && d < bd) { bd = d; best = n; }
  }
  if (best) return { kind: "node", node: best, x: best.x, z: best.z, y: best.y };
  let be: { e: WalkEdge; a: WalkNode; b: WalkNode; t: number; d: number } | null = null;
  for (const e of w.edges.values()) {
    const a = w.nodes.get(e.a), b = w.nodes.get(e.b); if (!a || !b) continue;
    if (e.id === splitEdge || (skip && (a === skip || b === skip))) continue;
    const dx = b.x - a.x, dz = b.z - a.z, L2 = dx * dx + dz * dz; if (L2 < 1e-3) continue;
    const t = ((p.x - a.x) * dx + (p.z - a.z) * dz) / L2;
    if (t < 0.08 || t > 0.92) continue;
    const d = Math.abs((p.x - a.x) * dz - (p.z - a.z) * dx) / Math.sqrt(L2);
    if (d > e.width / 2 + 0.45 || (be && d >= be.d)) continue;
    be = { e, a, b, t, d };
  }
  if (be) { const { a, b, t } = be; return { kind: "edge", edge: be.e, a, b, t, x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, y: a.y + (b.y - a.y) * t }; }
  return null;
}

export interface WalkPlanOpts {
  bypassSnap: boolean;
  chain: WalkNode | null;
  chainTemp: WalkNode | null;
  walkStyle: WalkEdge["style"];
  walkPad: boolean;
  walkLevel: boolean;
  walkLift: number;
}

/** Resolve snapping once for both the model target and its exact preview position. During
 *  a drag the starting edge hasn't split yet; its two halves won't be snap candidates. */
export function planWalkPoint(w: World, p: { x: number; z: number }, prev: WalkNode | null, opts: WalkPlanOpts, splitEdge?: string): WalkPlan {
  const sn = snapWalk(w, p, opts.bypassSnap, opts.chainTemp, prev, splitEdge);
  const stair = opts.bypassSnap ? null : tavernAt(w, p.x, p.z);
  if (stair && (!prev || Math.hypot(prev.x - stair.x, prev.z - stair.z) > 0.06)) {
    const post = [...w.nodes.values()].find(n => Math.hypot(n.x - stair.x, n.z - stair.z) < 0.06);
    if (post) return { kind: "node", ...post, snap: "door" };
    if (sn?.kind !== "node" || Math.hypot(p.x - stair.x, p.z - stair.z) < Math.hypot(p.x - sn.x, p.z - sn.z))
      return { kind: "new", ...stair, pad: 0, snap: "door" };
  }
  if (sn?.kind === "node") return { kind: "node", ...sn.node, snap: "node" };
  const q = opts.bypassSnap ? null : quayAt(w, p);
  if (q) return { kind: "new", x: q.x, z: q.z, y: DECK_Y, pad: 0, snap: "quay" };
  const shop = opts.bypassSnap ? null : shopDoorAt(w, p.x, p.z);
  if (shop) return { kind: "new", x: shop.x, z: shop.z, y: shop.y, pad: 0, snap: "door" };
  if (sn?.kind === "edge") return { kind: "edge", id: sn.edge.id, t: sn.t, x: sn.x, y: sn.y, z: sn.z, pad: 0, snap: "edge" };
  // Level runs start at the chosen cut depth. During the first drag, that offset
  // is already on the start point, not a second rise to apply at the far end.
  const level = opts.walkStyle === "path" && opts.walkLevel && prev;
  const lift = level && !opts.chain ? 0 : opts.walkLift;
  const dock = opts.bypassSnap ? null : nearestWallDock(w, p, base => (prev?.y ?? base) + lift);
  if (dock) return { kind: "new", x: dock.x, z: dock.z, y: dock.y, pad: 0, snap: "door" };
  const { x, z } = p, pad = opts.walkPad ? 1.2 : 0;
  if (opts.walkStyle === "path") return { kind: "new", x, z, y: (level ? level.y : defaultPathY(w, x, z)) + lift, pad };
  let y = defaultDeckY(w, x, z) + opts.walkLift;
  if (prev && Math.abs(opts.walkLift) < 1e-3 && prev.y > y && Math.hypot(prev.x - x, prev.z - z) < 8 && opts.walkStyle === "rope") y = prev.y;
  return { kind: "new", x, z, y: Math.max(y, Math.max(w.height(x, z), WATER_Y) + 0.2), pad };
}
