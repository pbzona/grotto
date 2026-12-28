import { DECK_Y, WATER_Y, uid, type Prop, type PropType, type World } from "./world.ts";
import { grottoTieAt } from "./grotto.ts";
import { isLandmark, isShop, shopDoorAt } from "./shop-rules.ts";
import { doorOf } from "./house-model.ts";
import { boardingRoutes, clearApproach, hullAccess, hullPlan, tavernTie } from "./hull-access.ts";
import { fitLandmark, landmarkClash, siteScore, type Fit } from "./placement.ts";
import { fitPalm, propProblem } from "./prop-rules.ts";
import { junctionProblem } from "./walk-profile.ts";
import { passageChangeProblem } from "./passages.ts";
import { addWalkEdge, addWalkNode, clearLandmarks, mergeInline, previewWorld, resolveWalkTarget, walkwayClash } from "./walk-settle.ts";
import type { EditResult, WorldChange } from "./world-ops.ts";

export const propChange = (type: PropType): WorldChange => type === "grotto" ? { terrain: true, structures: true } : { structures: true };

/** Validate and add a free-placed prop or boat using the same rules as the placement ghost. */
export function placePropOp(world: World, type: PropType, x: number, z: number, rot = 0, seed = Math.random(), scale = 1): EditResult<Prop> {
  if (isLandmark(type) || ![x, z, rot, seed, scale].every(Number.isFinite) || scale < 0.1 || scale > 5)
    return { ok: false, why: "Invalid prop" };
  const candidate: Prop = { id: uid("p"), type, x, z, rot, seed, ...(scale === 1 ? {} : { scale }) };
  const prop = type === "palm" ? fitPalm(world, candidate) : candidate;
  const why = propProblem(world, prop);
  if (why) return { ok: false, why };
  world.props.set(prop.id, prop);
  return { ok: true, value: prop, change: propChange(type) };
}

/** Build and validate a candidate world with a tavern boarding spur along `route`. */
function buildBoardingGraph(base: World, id: string, prop: Prop, route: ReturnType<typeof boardingRoutes>[number], clear: Prop[]): World | null {
  if (!clearApproach(base, route.points, route.join, route.target)) return null;
  const graph = previewWorld(base);
  const junction = resolveWalkTarget(graph, route.target);
  if (!junction) return null;
  const nodes = route.points.map(q => addWalkNode(graph, q.x, q.z, q.y));
  nodes.push(junction);
  for (let i = 1; i < nodes.length; i++) addWalkEdge(graph, nodes[i - 1], nodes[i], "deck", 0.85).tavern = id;
  graph.props.set(id, prop);
  if (junctionProblem(graph, nodes.map(n => n.id), base) || landmarkClash(graph, prop) || walkwayClash(graph, clear) || passageChangeProblem(base, graph)) return null;
  return graph;
}

/** Remove only the auto-built spur. Keep player branches and their posts. */
export function detachTavern(w: World, id: string) {
  const ends = new Set<string>();
  for (const e of w.edges.values()) if (e.tavern === id) {
    ends.add(e.a); ends.add(e.b); w.edges.delete(e.id);
  }
  for (const key of ends) if (!w.edgesOf(key).length && !w.nodes.get(key)?.pad) w.nodes.delete(key);
  mergeInline(w, ends);
}

/** Rank only legal shore sites. All graph writes, including span splits, are provisional. */
export function planTavern(world: World, x: number, z: number, seed: number, opts: Prop["opts"], flip: boolean, bypass: boolean, id = "ghost"): Fit {
  const sites: Fit[] = [];
  let standalone: Fit;
  if (flip) {
    const original = planTavern(world, x, z, seed, opts, false, bypass, id);
    const turned = { x: original.x, z: original.z, rot: original.rot + Math.PI };
    const why = landmarkClash(world, { ...turned, id, type: "hull", seed, opts });
    if (!original.ok || why) return { ...turned, ok: false, why: why ?? original.why };
    standalone = { ...turned, ok: true }; sites.push(standalone);
  } else {
    standalone = fitLandmark(world, "hull", x, z, seed, opts, false, id, undefined, false, bypass || !world.edges.size ? undefined : sites);
  }
  // Without a boarding walk, put the stair on the bank rather than in the
  // water when the same beach can take the hull facing the other way.
  function fallback(): Fit {
    if (flip || !standalone.ok) return standalone;
    const p: Prop = { x: standalone.x, z: standalone.z, rot: standalone.rot, id, type: "hull", seed, opts };
    const { landing } = hullAccess(world, p);
    if (world.height(landing.x, landing.z) >= WATER_Y) return standalone;
    p.rot += Math.PI;
    const foot = hullAccess(world, p).landing;
    const ground = world.height(foot.x, foot.z);
    if (ground < WATER_Y || ground > DECK_Y + 1 || landmarkClash(world, p)) return standalone;
    return { ...standalone, rot: p.rot };
  }
  if (bypass || !world.edges.size) return fallback();
  let best = standalone, cost = Infinity;
  // Solve backwards from actual pier tips, rather than hoping a half-cell
  // search lands inside the tiny gap between a valid join and a clash.
  const { footLx, dz } = hullPlan({ seed, opts });
  if (!flip) for (const n of world.nodes.values()) {
    if (n.pad || Math.hypot(n.x - x, n.z - z) > 8) continue;
    const edges = world.edgesOf(n.id);
    if (edges.length !== 1 || edges[0].tavern || edges[0].style !== "deck" || doorOf(world, n) ||
        grottoTieAt(world, n.x, n.z) || shopDoorAt(world, n.x, n.z, 0.35) || tavernTie(world, n.x, n.z, 0.1)) continue;
    const e = edges[0], other = world.nodes.get(e.a === n.id ? e.b : e.a)!;
    const heading = Math.atan2(n.z - other.z, n.x - other.x);
    for (const turn of [0, -1, 1, -2, 2, -3, 3, -4, 4]) {
      const rot = heading + turn * Math.PI / 12, c = Math.cos(rot), s = Math.sin(rot);
      const px = n.x - footLx * c + dz * s, pz = n.z - footLx * s - dz * c;
      const d = Math.hypot(px - x, pz - z);
      if (d > 4.25) continue;
      const p: Prop = { id, type: "hull", seed, opts, x: px, z: pz, rot };
      const terrain = siteScore(world, p).s;
      const score = d + 0.12 * Math.abs(turn) - 0.16 * terrain;
      if (score >= cost || landmarkClash(world, p)) continue;
      const graph = previewWorld(world); graph.props.set(id, p);
      if (junctionProblem(graph, [n.id], world)) continue;
      best = { x: px, z: pz, rot, ok: true, boarding: { graph, join: n } };
      cost = score;
    }
  }
  const clear = clearLandmarks(world);
  for (const site of sites) {
    const p: Prop = { id, type: "hull", seed, opts, x: site.x, z: site.z, rot: site.rot };
    // Price either end of the same beach equally, regardless of search order.
    const base = Math.hypot(x - p.x, z - p.z) - 0.16 * siteScore(world, p).s;
    if (base >= cost) continue;
    for (const route of boardingRoutes(world, p)) {
      const { points, join, length } = route;
      const lowerBound = length * 0.65 + base;
      if (lowerBound >= cost) break;
      const start = points[0], next = points[1] ?? join;
      const approach = Math.atan2(start.z - next.z, start.x - next.x);
      const turn = Math.acos(Math.cos(approach - p.rot)) / (Math.PI / 12);
      const score = lowerBound + 0.12 * turn;
      if (score >= cost) continue;
      const graph = buildBoardingGraph(world, id, p, route, clear);
      if (!graph) continue;
      best = { ...site, boarding: { graph, join } }; cost = score;
    }
  }
  return best.boarding ? best : fallback();
}

/** Fit, validate and add a landmark using the same solver as the placement ghost. */
export function placeLandmarkOp(world: World, type: PropType, x: number, z: number, seed: number, opts?: Prop["opts"], flip = false, heading?: number, bypass = false): EditResult<Prop> {
  if (!isLandmark(type) || ![x, z, seed].every(Number.isFinite)) return { ok: false, why: "Invalid landmark" };
  const id = uid("p");
  const fit = type === "hull" ? planTavern(world, x, z, seed, opts, flip, bypass, id)
    : fitLandmark(world, type, x, z, seed, opts, flip, "ghost", heading);
  if (!fit.ok) return { ok: false, why: fit.why ?? "Won't fit here" };
  if (fit.boarding) {
    world.nodes = fit.boarding.graph.nodes;
    world.edges = fit.boarding.graph.edges;
  }
  const resolved = fit.opts ?? opts;
  const p: Prop = { id, type, x: fit.x, z: fit.z, rot: fit.rot, seed, ...(resolved && Object.keys(resolved).length ? { opts: { ...resolved } } : {}) };
  world.props.set(p.id, p);
  if (type === "grotto" || fit.boarding) world.rebuildCarving();
  return { ok: true, value: p, change: fit.boarding ? { structures: true, terrain: true } : propChange(type) };
}

/** Rebuild a hull's boarding spur from its current landing to nearby walkways.
 * `base` already has the old spur detached and the hull prop removed. */
function reboardTavern(base: World, id: string, p: Prop): World | null {
  const clear = clearLandmarks(base), { landing } = hullAccess(base, p);
  // An existing walkway tip already under the landing needs no spur.
  for (const n of base.nodes.values()) {
    if (base.edgesOf(n.id).length !== 1) continue;
    if (Math.hypot(n.x - landing.x, n.z - landing.z) < 0.06 && Math.abs(n.y - landing.y) < 0.45) {
      const graph = previewWorld(base);
      graph.props.set(id, p);
      if (!landmarkClash(graph, p) && !walkwayClash(graph, clear)) return graph;
      return null;
    }
  }
  for (const route of boardingRoutes(base, p)) {
    const graph = buildBoardingGraph(base, id, p, route, clear);
    if (graph) return graph;
  }
  return null;
}

/** A rejected revision leaves the live prop untouched, including its grotto carving. */
export function revisePropOp(world: World, id: string, patch: Partial<Pick<Prop, "x" | "z" | "rot" | "seed" | "scale" | "opts">>, bypass = false): EditResult<Prop> {
  const current = world.props.get(id);
  if (!current) return { ok: false, why: "Prop no longer exists" };
  const candidate = { ...current, ...patch };
  if (![candidate.x, candidate.z, candidate.rot, candidate.seed].every(Number.isFinite)) return { ok: false, why: "Invalid prop position or variant" };
  const scratch = current.type === "hull" && [...world.edges.values()].some(e => e.tavern === id) ? previewWorld(world) : null;
  if (scratch) detachTavern(scratch, id);
  if (candidate.scale !== undefined && (!Number.isFinite(candidate.scale) || candidate.scale < 0.1 || candidate.scale > 5)) return { ok: false, why: "Invalid prop size" };
  if (candidate.type === "hull" && (patch.x !== undefined || patch.z !== undefined)) {
    const graph = scratch ?? previewWorld(world);
    graph.props.delete(id);
    const fit = planTavern(graph, candidate.x, candidate.z, candidate.seed, candidate.opts, false, bypass, id);
    if (!fit.ok) return { ok: false, why: fit.why ?? "No beach here" };
    const next = { ...candidate, x: fit.x, z: fit.z, rot: fit.rot };
    world.nodes = (fit.boarding?.graph ?? graph).nodes;
    world.edges = (fit.boarding?.graph ?? graph).edges;
    world.props.set(id, next);
    world.rebuildCarving();
    return { ok: true, value: next, change: { structures: true, terrain: true } };
  }
  if (isLandmark(candidate.type)) {
    const moving = patch.x !== undefined || patch.z !== undefined;
    // Cosmetic/rotation edits validate in place. Only an already-clashing legacy site may search nearby to repair.
    const conflicted = !moving && !!landmarkClash(world, current);
    // A pier-aligned pose need not lie on the tenth-unit placement grid.
    // Cosmetic changes must retain its exact heading and point of contact.
    const fit = candidate.type === "hull" && !conflicted
      ? { ...candidate, ok: Number.isFinite(siteScore(scratch ?? world, candidate).s), why: "That hull won't fit this beach" }
      : fitLandmark(scratch ?? world, candidate.type, candidate.x, candidate.z, candidate.seed, candidate.opts, false, id, candidate.rot, moving || !conflicted);
    if (!fit.ok) return { ok: false, why: fit.why ?? "Won't fit here" };
    if (isShop(candidate.type) && patch.rot !== undefined && Math.cos(fit.rot - candidate.rot) < 0.99) return { ok: false, why: "That entrance won't fit here" };
    candidate.x = moving || conflicted ? fit.x : current.x;
    candidate.z = moving || conflicted ? fit.z : current.z;
    const flipped = candidate.type === "hull" && Math.cos(fit.rot - candidate.rot) < 0;
    if (candidate.type !== "lighthouse") candidate.rot = fit.rot + (flipped ? Math.PI : 0);
    if ((!moving && !conflicted) || flipped) {
      const clash = landmarkClash(scratch ?? world, candidate);
      if (clash) return { ok: false, why: clash };
    }
  } else {
    const why = propProblem(world, candidate);
    if (why) return { ok: false, why };
  }
  let change: WorldChange = propChange(candidate.type);
  if (scratch) {
    if (landmarkClash(scratch, candidate)) return { ok: false, why: "That approach is blocked" };
    const a = hullAccess(world, current).landing, b = hullAccess(scratch, candidate).landing;
    if (Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) > 0.01) {
      scratch.props.delete(id);
      const graph = reboardTavern(scratch, id, candidate);
      if (!graph) return { ok: false, why: "That change would disconnect the boarding walk" };
      world.nodes = graph.nodes; world.edges = graph.edges;
      world.rebuildCarving();
      change = { structures: true, terrain: true };
    } else if (landmarkClash(world, candidate)) return { ok: false, why: "That change would block the boarding walk" };
  }
  world.props.set(id, candidate);
  if (candidate.type === "grotto") world.rebuildCarving();
  return { ok: true, value: candidate, change };
}
