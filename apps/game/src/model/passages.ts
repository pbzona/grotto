import { DOOR_REACH, FLOOR_H, houseLocal, type WalkEdge, type WalkNode, type House, type Volume, type World } from "./world.ts";
import { houseFoundation } from "./house-foundation.ts";

type Point = { x: number; z: number };
/** Reserve the height of a carrier with a crate (1.22), plus bob and daylight. */
export const PASSAGE_CLEAR = 1.32;
export interface Passage {
  alongX: boolean; lo: number; hi: number; ceiling: number; edge: string;
  /** Additional collinear edges in a straight multi-segment run through the wing. */
  edges?: string[];
  /** Inline nodes belonging to the spanned straight run (exempt from the landing check). */
  inline?: string[];
  /** A front door splits a continuous lane at the threshold node. */
  threshold?: string;
}
export const passageLift = (p: Passage, base: number) => Math.max(0, p.ceiling + 0.2 - base - FLOOR_H);

/** Separating axes of an axis-aligned footprint and a strip of decking. Touching the
 * long edge is intentional; a diagonal stretch that cuts across a corner is not. */
export function crosses(v: Volume, a: Point, b: Point, half: number) {
  const dx = b.x - a.x, dz = b.z - a.z, length = Math.hypot(dx, dz);
  if (!length) return false;
  const ux = dx / length, uz = dz / length;
  const x = (v.x0 + v.x1 - a.x - b.x) / 2, z = (v.z0 + v.z1 - a.z - b.z) / 2;
  const hw = (v.x1 - v.x0) / 2, hd = (v.z1 - v.z0) / 2;
  return Math.abs(x) + 1e-6 < hw + Math.abs(dx) / 2 + half * Math.abs(uz) &&
    Math.abs(z) + 1e-6 < hd + Math.abs(dz) / 2 + half * Math.abs(ux) &&
    Math.abs(x * ux + z * uz) + 1e-6 < length / 2 + hw * Math.abs(ux) + hd * Math.abs(uz) &&
    Math.abs(x * uz - z * ux) + 1e-6 < half + hw * Math.abs(uz) + hd * Math.abs(ux);
}

/** Older v2 saves did not mark extensions. Recognize a projecting room attached
 * by a shorter face, never an aligned strip produced by splitting a roof. */
export function isWing(h: House, v: Volume) {
  if (v.wing !== undefined) return v.wing;
  if (v === h.volumes[0] || (v.kind ?? "room") !== "room") return false;
  const meets = (a: number, b: number) => Math.abs(a - b) < 1e-4;
  return h.volumes.some(o => o !== v && (
    ((meets(o.x0, v.x1) || meets(o.x1, v.x0)) && v.z0 >= o.z0 && v.z1 <= o.z1 && v.z1 - v.z0 < o.z1 - o.z0 - 0.01) ||
    ((meets(o.z0, v.z1) || meets(o.z1, v.z0)) && v.x0 >= o.x0 && v.x1 <= o.x1 && v.x1 - v.x0 < o.x1 - o.x0 - 0.01)));
}

/** True when `node` is a seamless collinear joint between two matching spans (no corner, no landing). */
function inlineStep(world: World, node: WalkNode, incoming: WalkEdge, prev: WalkNode): { edge: WalkEdge; node: WalkNode } | null {
  if (node.pad) return null;
  const legs = world.edgesOf(node.id);
  if (legs.length !== 2) return null;
  const next = legs.find(e => e !== incoming);
  if (!next || next.style !== incoming.style || next.width !== incoming.width) return null;
  const other = world.nodes.get(next.a === node.id ? next.b : next.a);
  if (!other) return null;
  const dx = other.x - prev.x, dz = other.z - prev.z, length = Math.hypot(dx, dz);
  if (!length || Math.abs((node.x - prev.x) * dz - (node.z - prev.z) * dx) > length * 1e-4 ||
      (node.x - prev.x) * (node.x - other.x) + (node.z - prev.z) * (node.z - other.z) >= 0) return null;
  return { edge: next, node: other };
}

function isInlineNode(world: World, node: WalkNode) {
  if (node.pad) return false;
  const legs = world.edgesOf(node.id);
  if (legs.length !== 2) return false;
  const [e0] = legs;
  const prev = world.nodes.get(e0.a === node.id ? e0.b : e0.a);
  return !!prev && !!inlineStep(world, node, e0, prev);
}

/** True when a non-wing house wall backs the `edge` flank of `v` across its run. */
function wallBacked(h: House, v: Volume, alongX: boolean, face: number) {
  const [a0, a1] = alongX ? [v.x0, v.x1] : [v.z0, v.z1];
  return h.volumes.some(o => {
    if (o === v || isWing(h, o)) return false;
    const [o0, o1, lo, hi] = alongX ? [o.x0, o.x1, o.z0, o.z1] : [o.z0, o.z1, o.x0, o.x1];
    return (Math.abs(hi - face) < 1e-4 || Math.abs(lo - face) < 1e-4) && Math.min(a1, o1) - Math.max(a0, o0) > 0.25;
  });
}

/** Intersect a full-width strip with two opposite faces in house coordinates.
 * Project the width onto those faces (wider on the diagonal), not just the centreline. */
function corridor(h: House, v: Volume, a: Point, b: Point, width: number, flush = false) {
  for (const alongX of [true, false]) {
    const [x0, x1, z0, z1] = alongX ? [v.x0, v.x1, v.z0, v.z1] : [v.z0, v.z1, v.x0, v.x1];
    const [ax, az, bx, bz] = alongX ? [a.x, a.z, b.x, b.z] : [a.z, a.x, b.z, b.x];
    if (Math.min(ax, bx) > x0 - 0.15 || Math.max(ax, bx) < x1 + 0.15) continue;
    const slope = (bz - az) / (bx - ax), half = width / 2 * Math.hypot(1, slope);
    const first = az + (x0 - ax) * slope, last = az + (x1 - ax) * slope;
    const min = Math.min(first, last) - half, max = Math.max(first, last) + half;
    // One flank can be the supporting parent wall. The other must have room for posts.
    const inLo = flush || wallBacked(h, v, alongX, z0) ? -1e-6 : 0.035;
    const inHi = flush || wallBacked(h, v, alongX, z1) ? -1e-6 : 0.035;
    if (min < z0 + inLo || max > z1 - inHi) continue;
    const lo = Math.max(z0, min - 0.09), hi = Math.min(z1, max + 0.09);
    if (Math.max(lo - z0, z1 - hi) < 0.24) continue;
    return { alongX, lo, hi };
  }
  return null;
}

/** Trace a continuous straight run across any inline collinear joints overlapping `v`
 * (including snapped front-door thresholds and multi-segment straight walkways). */
function straightRun(world: World, h: House, v: Volume, edge: WalkEdge): Passage | null {
  const start = world.nodes.get(edge.a)!, end = world.nodes.get(edge.b)!;
  const reach = edge.width / 2 + 0.2;
  const near = (n: WalkNode) => {
    const q = houseLocal(h, n.x, n.z);
    return q.x >= v.x0 - reach && q.x <= v.x1 + reach && q.z >= v.z0 - reach && q.z <= v.z1 + reach;
  };
  const edges = [edge.id];
  const inline: WalkNode[] = [];
  const seen = new Set<string>([edge.id]);

  let farA = start, prevA = end, curEdgeA = edge;
  while (near(farA)) {
    const step = inlineStep(world, farA, curEdgeA, prevA);
    if (!step || seen.has(step.edge.id)) break;
    inline.push(farA);
    seen.add(step.edge.id);
    edges.push(step.edge.id);
    prevA = farA; farA = step.node; curEdgeA = step.edge;
  }

  let farB = end, prevB = start, curEdgeB = edge;
  while (near(farB)) {
    const step = inlineStep(world, farB, curEdgeB, prevB);
    if (!step || seen.has(step.edge.id)) break;
    inline.push(farB);
    seen.add(step.edge.id);
    edges.push(step.edge.id);
    prevB = farB; farB = step.node; curEdgeB = step.edge;
  }

  if (!inline.length) return null;
  const a = houseLocal(h, farA.x, farA.z), b = houseLocal(h, farB.x, farB.z);
  const cut = corridor(h, v, a, b, edge.width, true);
  if (!cut) return null;
  if (h.volumes.some(o => o !== v && !isWing(h, o) && crosses(o, a, b, edge.width / 2))) return null;

  const [b0, b1] = cut.alongX ? [v.z0, v.z1] : [v.x0, v.x1];
  const threshold = inline.find(node => {
    const q = houseLocal(h, node.x, node.z);
    const along = cut.alongX ? q.x : q.z, across = cut.alongX ? q.z : q.x;
    return h.volumes.some(o => {
      if (o === v || isWing(h, o)) return false;
      const [lo, hi, low, high] = cut.alongX ? [o.x0, o.x1, o.z0, o.z1] : [o.z0, o.z1, o.x0, o.x1];
      if (along < lo + 0.25 || along > hi - 0.25) return false;
      return (Math.abs(high - b0) < 1e-5 && across - high <= DOOR_REACH + 1e-6) ||
        (Math.abs(low - b1) < 1e-5 && low - across <= DOOR_REACH + 1e-6);
    });
  })?.id;

  const high = Math.max(farA.y, farB.y, ...inline.map(n => n.y));
  return {
    ...cut, edge: edge.id, edges, inline: inline.map(n => n.id),
    ...(threshold ? { threshold } : {}),
    ceiling: high + PASSAGE_CLEAR,
  };
}

/** Allow the path cutter to bed into the wing only, never through the parent. */
export function wingCrossing(world: World, h: House, v: Volume, a: Point, b: Point, width: number) {
  if (!isWing(h, v) || (v.kind ?? "room") !== "room") return false;
  if (corridor(h, v, houseLocal(h, a.x, a.z), houseLocal(h, b.x, b.z), width)) return true;
  // A split straight run is only exempt when checking one of its existing legs.
  if (!("id" in a) || !("id" in b)) return false;
  const cut = wingPlan(world, h, v);
  if (!cut || typeof cut === "string" || !cut.edges) return false;
  return cut.edges.some(id => {
    const e = world.edges.get(id)!;
    return width === e.width && ((e.a === a.id && e.b === b.id) || (e.a === b.id && e.b === a.id));
  });
}

function wingPlan(world: World, h: House, v: Volume): Passage | string | null {
  let result: Passage | null = null;
  for (const e of world.edges.values()) {
    if (result?.edges?.includes(e.id)) continue;
    const start = world.nodes.get(e.a)!, end = world.nodes.get(e.b)!;
    const a = houseLocal(h, start.x, start.z), b = houseLocal(h, end.x, end.z);
    if (!crosses(v, a, b, e.width / 2)) continue;
    if ((v.kind ?? "room") !== "room") return "Only room wings can span a walk";
    if (result) return "Leave one straight walk through the wing";
    if (e.style === "rope") return "Use a deck or cliff path beneath a wing";
    const run = straightRun(world, h, v, e);
    if (run) { result = run; continue; }
    const cut = corridor(h, v, a, b, e.width);
    if (!cut) return "Run the walk right through the wing and leave space for supports";
    if (h.volumes.some(o => o !== v && !isWing(h, o) && crosses(o, a, b, e.width / 2)))
      return "The walk must clear the main house";
    // A deck or stone flight never exceeds its highest endpoint, even with landing
    // trims and raised treads. Use that bound so the frame also clears both rails.
    const high = Math.max(start.y, end.y);
    result = { ...cut, ceiling: high + PASSAGE_CLEAR, edge: e.id };
  }
  for (const n of world.nodes.values()) {
    if (n.id === result?.threshold || result?.inline?.includes(n.id) || (!n.pad && !result)) continue;
    if (isInlineNode(world, n)) continue;
    const { x, z } = houseLocal(h, n.x, n.z);
    const distance = Math.hypot(Math.max(0, v.x0 - x, x - v.x1), Math.max(0, v.z0 - z, z - v.z1));
    if (!n.pad && distance > 2.5) continue; // maximum half-width of a saved walk
    const legs = world.edgesOf(n.id);
    const radius = n.pad ? n.pad * Math.SQRT2 : legs.length > 1 ? Math.max(...legs.map(e => e.width / 2)) : 0;
    if (distance < radius - 1e-6)
      return "Keep the landing outside the wing";
  }
  return result;
}

/** Derived only: removing a span restores the original walls and player openings. */
export function passages(world: World, h: House) {
  const openings = new Map<number, Passage>();
  h.volumes.forEach((v, vi) => {
    if (!isWing(h, v)) return;
    const p = wingPlan(world, h, v);
    if (p && typeof p !== "string") openings.set(vi, p);
  });
  return openings;
}

function wingProblem(world: World, h: House, v: Volume): string | null {
  const p = wingPlan(world, h, v);
  if (typeof p === "string") return p;
  // Refuse a new high crossing, but never close an existing passage merely
  // because the player sculpted away some ground under the house.
  if (p && p.ceiling - PASSAGE_CLEAR > houseFoundation(world, h).base + 0.65 + 1e-6)
    return "Lower the walk to pass beneath the wing";
  return null;
}

export function passageProblem(world: World, h: House): string | null {
  for (const v of h.volumes) if (isWing(h, v)) {
    const why = wingProblem(world, h, v);
    if (why) return why;
  }
  return null;
}

export function passageChangeProblem(before: World, after: World): string | null {
  for (const h of after.houses.values()) for (const v of h.volumes) {
    if (!isWing(h, v)) continue;
    const why = wingProblem(after, h, v);
    // A pre-existing conflict elsewhere must not prevent a repair, nor exempt
    // another wing of the same building from the new crossing rules.
    if (why && (before.houses.get(h.id) !== h || wingProblem(before, h, v) !== why)) return why;
  }
  return null;
}
