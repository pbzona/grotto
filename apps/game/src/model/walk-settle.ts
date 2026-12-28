import { N, WALK_W, uid, World, type Prop, type WalkEdge, type WalkNode } from "./world.ts";
import { grottoTieAt } from "./grotto.ts";
import { isLandmark, shopDoorAt } from "./shop-rules.ts";
import { defaultDeckY, isStairs, MAX_STAIR, pathProblem, slopeOf, walkwayHouseProblem } from "./walkway-rules.ts";
import { junctionProblem, walkProfile } from "./walk-profile.ts";
import { doorOf } from "./house-model.ts";
import { tavernTie } from "./hull-access.ts";
import { passageChangeProblem } from "./passages.ts";
import { landmarkClash } from "./placement.ts";

export type WalkTarget =
  | { kind: "node"; id: string }
  | { kind: "edge"; id: string; t: number }
  | { kind: "new"; x: number; z: number; y: number; pad: number };

export function addWalkNode(world: World, x: number, z: number, y?: number, pad = 0): WalkNode {
  const n: WalkNode = { id: uid("n"), x, z, y: y ?? defaultDeckY(world, x, z), pad };
  world.nodes.set(n.id, n);
  return n;
}

export function addWalkEdge(world: World, a: WalkNode, b: WalkNode, style: WalkEdge["style"] = "deck", width = WALK_W, rail = false): WalkEdge {
  const e: WalkEdge = { id: uid("e"), a: a.id, b: b.id, width, style, rail };
  world.edges.set(e.id, e);
  return e;
}

export function onPath(world: World, id: string) {
  return world.edgesOf(id).some(e => e.style === "path");
}

/** Landmarks whose placement is currently clear of walkways and other structures. */
export function clearLandmarks(world: World): Prop[] {
  return [...world.props.values()].filter(p => isLandmark(p.type) && !landmarkClash(world, p));
}

/** First previously clear landmark that a walkway edit now clashes with. */
export function walkwayClash(world: World, clear: Prop[]): string | null {
  for (const p of clear) {
    const why = landmarkClash(world, p);
    if (why) return why;
  }
  return null;
}

/** Lightweight graph/house overlay sharing terrain and carving state from `world`. */
export function shallowWorld(
  world: World,
  overrides: Partial<Pick<World, "houses" | "nodes" | "edges" | "props">> = {},
): World {
  return Object.assign(Object.create(world), overrides);
}

/** Keep derived terrain and graph changes in the preview. Existing records are immutable
 * except for the grotto's transient list of capped cells. */
export function previewWorld(world: World, carve = true): World {
  const w = new World(world.paint);
  w.heights.set(world.heights);
  w.houses = new Map(world.houses);
  w.nodes = new Map(world.nodes);
  w.edges = new Map(world.edges);
  for (const [id, p] of world.props) w.props.set(id, p.type === "grotto" ? { ...p } : p);
  if (carve) w.rebuildCarving();
  return w;
}

export function resolveWalkTarget(world: World, target: WalkTarget): WalkNode | null {
  if (target.kind === "node") return world.nodes.get(target.id) ?? null;
  if (target.kind === "edge") {
    const edge = world.edges.get(target.id);
    const a = edge && world.nodes.get(edge.a), b = edge && world.nodes.get(edge.b);
    if (!a || !b || !Number.isFinite(target.t) || target.t < 0.08 || target.t > 0.92) return null;
    const x = a.x + (b.x - a.x) * target.t, z = a.z + (b.z - a.z) * target.t, y = a.y + (b.y - a.y) * target.t;
    if (edge?.style === "path" && (pathProblem(world, a, { x, z, y }, edge.width) || pathProblem(world, { x, z, y }, b, edge.width))) return null;
    const n = addWalkNode(world, x, z, y);
    world.splitEdge(edge!.id, n);
    return n;
  }
  const { x, z, y, pad } = target;
  if (![x, z, y, pad].every(Number.isFinite) || x < -1 || z < -1 || x > N + 1 || z > N + 1 || y < -3 || y > 20 || pad < 0 || pad > 5) return null;
  return addWalkNode(world, x, z, y, pad);
}

export function fixedLanding(w: World, n: WalkNode) {
  return n.pad > 0 || !!doorOf(w, n) || !!grottoTieAt(w, n.x, n.z) || !!shopDoorAt(w, n.x, n.z, 0.3) || !!tavernTie(w, n.x, n.z, 0.06);
}

/** Does a deck from A to B clear the ground across its width? */
function clears(w: World, A: { x: number; z: number; y: number }, B: { x: number; z: number; y: number }, width: number) {
  const Hc = (x: number, z: number) => w.height(Math.min(N - 0.01, Math.max(0.01, x)), Math.min(N - 0.01, Math.max(0.01, z)));
  const L = Math.hypot(B.x - A.x, B.z - A.z) || 1, ux = (B.x - A.x) / L, uz = (B.z - A.z) / L, hw = width / 2;
  for (let t = 0.06; t < 0.95; t += 0.04) {
    const x = A.x + (B.x - A.x) * t, z = A.z + (B.z - A.z) * t, y = A.y + (B.y - A.y) * t;
    for (const o of [-hw, -hw / 2, 0, hw / 2, hw]) if (Hc(x - uz * o, z + ux * o) + 0.1 - y >= 0.06) return false;
  }
  return true;
}

/**
 * Keep walkways out of the ground. Samples each stretch across its full width; where the ground rises through the deck,
 * a post goes in at the worst point, lifted clear (recursively). Posts buried on a side slope are raised.
 * Returns true if anything changed.
 */
export function settleWalks(w: World, only?: Set<string>): boolean {
  let changed = false;
  const touched = new Set<string>();
  const Hc = (x: number, z: number) => w.height(Math.min(N - 0.01, Math.max(0.01, x)), Math.min(N - 0.01, Math.max(0.01, z)));
  const nearHouse = (n: WalkNode) => !!doorOf(w, n) || !!grottoTieAt(w, n.x, n.z) || !!shopDoorAt(w, n.x, n.z, 0.3) || !!tavernTie(w, n.x, n.z, 0.06);
  // posts: a deck sitting in a side slope comes up to clear the ground under its footprint
  for (const n of w.nodes.values()) {
    if (only && !only.has(n.id)) continue;
    if (!w.edgesOf(n.id).length || onPath(w, n.id) || nearHouse(n)) continue;
    const r = Math.max(0.5, w.edgesOf(n.id).reduce((m, e) => Math.max(m, e.width), 0.6) / 2);
    let g = -Infinity;
    for (let k = 0; k < 8; k++) g = Math.max(g, Hc(n.x + Math.cos(k * 0.785) * r, n.z + Math.sin(k * 0.785) * r));
    g = Math.max(g, Hc(n.x, n.z));
    if (g + 0.1 > n.y) { w.nodes.set(n.id, { ...n, y: Math.round((g + 0.16) * 20) / 20 }); changed = true; touched.add(n.id); }
  }
  const settle = (e: WalkEdge, depth: number) => {
    const A = w.nodes.get(e.a), B = w.nodes.get(e.b); if (!A || !B || e.style !== "deck") return;
    const L = Math.hypot(B.x - A.x, B.z - A.z); if (L < 0.9 || depth > 5) return;
    const ux = (B.x - A.x) / L, uz = (B.z - A.z) / L, hw = e.width / 2;
    let worst = 0, wt = 0, wg = 0;
    const ground = (t: number) => {
      const x = A.x + (B.x - A.x) * t, z = A.z + (B.z - A.z) * t;
      let g = -Infinity;
      for (const o of [-hw, -hw / 2, 0, hw / 2, hw]) g = Math.max(g, Hc(x - uz * o, z + ux * o));
      return g;
    };
    for (let t = 0.06; t < 0.95; t += 0.04) {
      const g = ground(t), over = g + 0.1 - (A.y + (B.y - A.y) * t);
      if (over > worst) { worst = over; wt = t; wg = g; }
    }
    if (worst < 0.06) return;
    // A small lip may sit entirely beneath the higher end of each tread. Check
    // before splitting, but keep the original ridge position for real obstructions.
    const { steps, s0, s1, yAt } = walkProfile(w, e, A, B);
    if (steps && worst < 0.06 + Math.abs(A.y - B.y) / steps) {
      let clear = true;
      for (let i = 0; i < steps && clear; i++) {
        const start = s0 + (s1 - s0) * i / steps, end = s0 + (s1 - s0) * (i + 1) / steps;
        const top = Math.max(yAt(start), yAt(end));
        for (const d of [start, (start + end) / 2, end]) {
          if (d >= 0 && d <= L && ground(d / L) + 0.04 >= top) clear = false;
        }
      }
      if (clear) return;
    }
    // never right against an end: that makes stubby sawtooth steps (or a post on top of a post)
    const t = Math.min(1 - 0.4 / L, Math.max(0.4 / L, wt));
    const q = (a: number, b: number) => Math.abs(a - b) < 1e-6 ? a : Math.round((a + (b - a) * t) * 4) / 4; // a straight run stays on its line
    const x = q(A.x, B.x), z = q(A.z, B.z);
    if (Math.hypot(x - A.x, z - A.z) < 0.24 || Math.hypot(x - B.x, z - B.z) < 0.24) return;
    let g = wg;
    for (const o of [-hw, 0, hw]) g = Math.max(g, Hc(x - uz * o, z + ux * o));
    const m = addWalkNode(w, x, z, Math.round((g + 0.18) * 20) / 20);
    const [e1, e2] = w.splitEdge(e.id, m);
    changed = true; touched.add(m.id);
    settle(e1, depth + 1); settle(e2, depth + 1);
  };
  for (const e of [...w.edges.values()]) if (!only || only.has(e.a) || only.has(e.b)) settle(e, 0);
  if (changed) easeStairs(w, touched);
  return changed;
}

/**
 * Where a stretch next to one of `from` climbs steeper than MAX_STAIR, lift its lower post until it doesn't,
 * and carry on along the walkway from there. Dead ends at a house (doors) keep their height.
 * With no `from`, every stretch is checked.
 */
export function easeStairs(w: World, from?: Set<string>) {
  const live = from ? new Set(from) : new Set(w.nodes.keys());
  for (let pass = 0; pass < 40 && live.size; pass++) {
    const next = new Set<string>();
    for (const id of live) for (const e of w.edgesOf(id)) {
      const A = w.nodes.get(e.a), B = w.nodes.get(e.b); if (!A || !B) continue;
      const L = Math.hypot(B.x - A.x, B.z - A.z);
      if (slopeOf(A, B) <= MAX_STAIR + 1e-6) continue;
      const [lo, hi] = A.y < B.y ? [A, B] : [B, A];
      if (onPath(w, lo.id) || fixedLanding(w, lo)) continue; // doors, pads and shop quays set their own height
      w.nodes.set(lo.id, { ...lo, y: Math.ceil((hi.y - MAX_STAIR * L) * 20 - 1e-6) / 20 });
      next.add(lo.id);
    }
    live.clear(); for (const id of next) live.add(id);
  }
}

/**
 * Smooth out stubby flights: a post partway along a walkway that sits off the even grade between its neighbours
 * (so one short stretch takes the whole climb as a few stairs) drops or rises onto that grade, if the deck still clears the ground.
 */
export function fairStairs(w: World, only?: Iterable<string>): boolean {
  const Hc = (x: number, z: number) => w.height(Math.min(N - 0.01, Math.max(0.01, x)), Math.min(N - 0.01, Math.max(0.01, z)));
  let changed = false;
  const ids = only ? [...only] : [...w.nodes.keys()];
  for (let pass = 0; pass < 3; pass++) for (const id of ids) {
    const n = w.nodes.get(id); if (!n || fixedLanding(w, n)) continue;
    const es = w.edgesOf(id); if (es.length !== 2 || es.some(e => e.style !== "deck")) continue;
    const A = w.nodes.get(es[0].a === id ? es[0].b : es[0].a)!, B = w.nodes.get(es[1].a === id ? es[1].b : es[1].a)!;
    const la = Math.hypot(n.x - A.x, n.z - A.z), lb = Math.hypot(n.x - B.x, n.z - B.z);
    const stub = (o: WalkNode, l: number) => l < 1.6 && isStairs(n, o);
    if (!stub(A, la) && !stub(B, lb)) continue;
    const y = Math.round((A.y + (B.y - A.y) * la / (la + lb)) * 20) / 20;
    const m = { ...n, y };
    if (isStairs(m, A) || isStairs(m, B)) continue;
    let g = Hc(n.x, n.z);
    for (let k = 0; k < 8; k++) g = Math.max(g, Hc(n.x + Math.cos(k * 0.785) * 0.55, n.z + Math.sin(k * 0.785) * 0.55));
    if (g + 0.1 > y || !clears(w, A, m, es[0].width) || !clears(w, m, B, es[1].width)) continue;
    w.nodes.set(n.id, { ...n, y }); changed = true;
  }
  return changed;
}

/**
 * Fold away posts a walkway doesn't need: a post with two stretches that carry on in a straight line, at an even grade,
 * when the joined stretch would still clear the ground. Doors, grotto docks and landings stay.
 * With no `only`, every post is considered. Returns true if anything was removed.
 */
export function mergeInline(w: World, only?: Iterable<string>): boolean {
  let changed = fairStairs(w, only);
  for (const id of only ? [...only] : [...w.nodes.keys()]) {
    const n = w.nodes.get(id); if (!n || fixedLanding(w, n)) continue;
    const es = w.edgesOf(id); if (es.length !== 2) continue;
    const [e1, e2] = es;
    if (e1.tavern || e2.tavern) continue;
    if (e1.style !== e2.style || e1.style !== "deck" || Math.abs(e1.width - e2.width) > 1e-3 || e1.rail !== e2.rail) continue;
    const A = w.nodes.get(e1.a === id ? e1.b : e1.a)!, B = w.nodes.get(e2.a === id ? e2.b : e2.a)!;
    if (A === B || w.edgesOf(A.id).some(e => e.a === B.id || e.b === B.id)) continue;
    const L = Math.hypot(B.x - A.x, B.z - A.z), la = Math.hypot(n.x - A.x, n.z - A.z);
    if (L > 14 || L < 0.1) continue;
    // in line: n sits within a few centimetres of the straight run from A to B
    const off = Math.abs((B.x - A.x) * (n.z - A.z) - (B.z - A.z) * (n.x - A.x)) / L;
    if (off > 0.05 || la <= 0 || la >= L) continue;
    // even grade: the joined deck passes through n's height
    if (Math.abs(A.y + (B.y - A.y) * la / L - n.y) > 0.06) continue;
    if (slopeOf(A, B) > MAX_STAIR + 1e-6) continue;
    if (!clears(w, A, B, e1.width)) continue;
    w.edges.delete(e2.id); w.nodes.delete(id);
    w.edges.set(e1.id, { ...e1, a: A.id, b: B.id });
    changed = true;
  }
  return changed;
}

/** A mid-run post can go without breaking its walkway: the stretch that takes over, and the posts it will join. */
export function bridgeOver(w: World, id: string) {
  const es = w.edgesOf(id);
  if (es.length !== 2 || es[0].style !== es[1].style || es[0].tavern !== es[1].tavern) return null;
  const [e1, e2] = es, a = e1.a === id ? e1.b : e1.a, b = e2.a === id ? e2.b : e2.a;
  const A = w.nodes.get(a), B = w.nodes.get(b);
  if (!A || !B || a === b || w.edgesOf(a).some(e => e.a === b || e.b === b) || Math.hypot(B.x - A.x, B.z - A.z) > 14) return null;
  if (e1.style === "path" && pathProblem(w, A, B, e1.width)) return null;
  const nodes = new Map(w.nodes);
  nodes.delete(id);
  const candidate = shallowWorld(w, { nodes, edges: new Map(w.edges) });
  candidate.edges.delete(e2.id);
  candidate.edges.set(e1.id, { ...e1, a, b });
  if (walkwayHouseProblem(candidate, A, B, e1.style, e1.width)) return null;
  if (junctionProblem(candidate, [a, b], w) || passageChangeProblem(w, candidate)) return null;
  for (const p of clearLandmarks(w)) if (landmarkClash(candidate, p)) return null;
  return { keep: e1, drop: e2, a, b };
}

/** A new lower post can stand a little taller on a slope. Use the actual
 * stair run, not centre distance, and leave deliberately set heights alone. */
export function seatFreeEnd(w: World, id: string) {
  const n = w.nodes.get(id), edges = w.edgesOf(id);
  if (!n || edges.length !== 1 || edges[0].style !== "deck" || fixedLanding(w, n)) return;
  const e = edges[0], high = w.nodes.get(e.a === id ? e.b : e.a)!;
  const base = defaultDeckY(w, n.x, n.z);
  if (high.y <= n.y || n.y < base - 0.01 || n.y > base + 0.65) return;
  const { s0, s1 } = walkProfile(w, e, n, high);
  const y = Math.ceil((high.y - MAX_STAIR * (s1 - s0) - 1e-6) * 20) / 20;
  if (y > n.y && y <= base + 1.25) w.nodes.set(id, { ...n, y });
}

/** A new turn trims the bottom tread off a previously legal staircase.
 * Borrow just that rise from the outgoing span. Never raise a connected
 * building, propagate a lift uphill, or change the player's explicit pads. */
export function seatTurn(w: World, id: string, before: World) {
  const post = w.nodes.get(id), old = before.nodes.get(id);
  if (!post || !old || fixedLanding(w, post)) return;
  const legs = w.edgesOf(id), prior = before.edgesOf(id);
  if (prior.length !== 1 || legs.length !== 2 || legs.some(e => e.style !== "deck" || e.tavern)) return;
  const flight = legs.find(e => e.id === prior[0].id);
  if (!flight) return;
  const high = w.nodes.get(flight.a === id ? flight.b : flight.a)!;
  if (high.y <= post.y || !isStairs(post, high)) return;
  const { s0, s1 } = walkProfile(w, flight, post, high);
  const y = Math.ceil((high.y - MAX_STAIR * (s1 - s0) - 1e-6) * 20) / 20;
  if (y <= post.y || y - post.y > 0.6 + 1e-6) return;
  w.nodes.set(id, { ...post, y });
}
