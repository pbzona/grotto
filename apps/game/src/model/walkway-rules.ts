import { crosses, wingCrossing } from "./passages.ts";
import { houseLocal, housePoint, N, WATER_Y, DECK_Y, PATH_SHOULDER, PATH_FEATHER, PATH_CUT_DEPTH, pathFade, type World, type House, type WalkNode, type WalkStyle } from "./world.ts";
import { isLandmark, isShop, shopEntrance, landmarkSamples } from "./shop-rules.ts";

export { WALK_W } from "./world.ts";
export const defaultDeckY = (world: World, x: number, z: number) => {
  const g = world.height(Math.min(N, Math.max(0, x)), Math.min(N, Math.max(0, z)));
  return g < WATER_Y + 0.3 ? DECK_Y : Math.round((g + 0.2) * 20) / 20;
};
/** Rise over run of the stretch between two posts. */
export const slopeOf = (a: WalkNode, b: WalkNode) => Math.abs(b.y - a.y) / Math.max(0.1, Math.hypot(b.x - a.x, b.z - a.z));
/** Sandstone needs treads sooner than a timber ramp. Ignore tiny grading seams. */
export function needsSteps(style: WalkStyle, rise: number, run: number) {
  if (style === "rope") return false;
  if (style === "path") return rise > 0.12 && rise > run * 0.2 + 1e-6;
  return rise > run * 0.42;
}
export const isStairs = (a: WalkNode, b: WalkNode, style: WalkStyle = "deck") =>
  needsSteps(style, Math.abs(b.y - a.y), Math.max(0.1, Math.hypot(b.x - a.x, b.z - a.z)));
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
/** Fit a free deck post, ignoring the moving tip when updating an extension. */
export function deckRunY(world: World, x: number, z: number, from: WalkNode, endId?: string) {
  const target = defaultDeckY(world, x, z), floor = Math.max(world.height(x, z), WATER_Y) + 0.2;
  const dx = x - from.x, dz = z - from.z, run = Math.hypot(dx, dz);
  // Continue the grade of a straight approach only when the destination agrees.
  // An already elevated level pier can keep going over a drop on stilts.
  for (const edge of world.edgesOf(from.id)) {
    if (edge.style !== "deck" || edge.tavern) continue;
    const id = edge.a === from.id ? edge.b : edge.a;
    if (id === endId) continue;
    const back = world.nodes.get(id);
    if (!back) continue;
    const ax = from.x - back.x, az = from.z - back.z, length = Math.hypot(ax, az);
    if (length < 0.1 || ax * dx + az * dz < 0.95 * length * run) continue;
    const rise = from.y - back.y;
    if (Math.abs(rise) < 0.06) {
      if (run < 8 && from.y >= floor && from.y - target <= 1.25) return from.y;
      continue;
    }
    if (rise * (target - from.y) <= 0 || Math.abs(rise) > length * MAX_STAIR) continue;
    const projected = from.y + rise * run / length;
    if (projected >= floor && Math.abs(projected - target) < 0.6) return projected;
  }
  if (from.y >= floor && Math.abs(target - from.y) < 0.6) return from.y;
  return Math.max(floor, target, from.y - MAX_STAIR * run);
}

type PathPoint = Pick<WalkNode, "x" | "y" | "z"> & { pad?: number };

/** Follow the destination unless the path runs along a bank. Sample uncut
 * terrain so neither the last segment nor an extension preview biases the fit. */
export function defaultPathY(world: World, x: number, z: number, from?: PathPoint | null) {
  const ground = world.uncutHeight(x, z), target = ground + 0.12;
  if (!from || ground <= WATER_Y) return target;
  const dx = x - from.x, dz = z - from.z, run = Math.hypot(dx, dz);
  if (run < 0.1) return target;
  const rise = target - from.y;
  if (Math.abs(rise) <= 0.12) return from.y;
  // Descend to lower ground rather than projecting a shelf out into thin air.
  if (rise < 0) return target;

  // Compare the grade across the path with the climb along it. Average the
  // last half so a lone terrace step doesn't steer the whole run, and turning
  // inland from an existing cut can climb back onto the plateau.
  const nx = -dz / run, nz = dx / run;
  let cross = 0;
  for (const t of [0.5, 0.75, 1]) {
    const px = from.x + dx * t, pz = from.z + dz * t;
    cross += world.uncutHeight(px + nx, pz + nz) - world.uncutHeight(px - nx, pz - nz);
  }
  const crossGrade = Math.abs(cross) / 6; // three samples, two units apart
  // The depth of an existing shelf isn't a change in the hillside's grade.
  const alongGrade = Math.abs(ground - world.uncutHeight(from.x, from.z)) / run;
  return crossGrade > Math.max(0.3, 2 * alongGrade) ? from.y : target;
}

/** Shared by the ghost and model edits. Uphill ground may be cut away and the downhill
 * edge can be exposed if the uphill side is bedded into the cliff. */
export function pathProblem(world: World, a: PathPoint, b: PathPoint, width: number): string | null {
  const dx = b.x - a.x, dz = b.z - a.z, length = Math.hypot(dx, dz);
  if (![length, width, a.y, b.y].every(Number.isFinite) || width < 0.1 || width > 5 || length < 0.1) return "Invalid path";
  if (length > 14) return "That's a long way — add a post in between";
  if (Math.min(a.y, b.y, world.uncutHeight(a.x, a.z), world.uncutHeight(b.x, b.z)) <= WATER_Y) return "Use a dock to cross water";
  if (Math.abs(a.y - b.y) > MAX_STAIR * length + 1e-6) return "Too steep for a path — make a longer run or lower the high end";
  const margin = PATH_SHOULDER + PATH_FEATHER;
  const reach = width / 2 + margin;
  const endReach = (n: PathPoint) => Math.max(reach, (n.pad ?? 0) * Math.SQRT2 + margin);
  // At grade the paving only beds into the surface by two centimetres. A threshold
  // may touch that shallow bedding, but never a trench cut into a foundation.
  const undermines = (x: number, z: number, y: number) => world.uncutHeight(x, z) > y - PATH_CUT_DEPTH + 0.025;
  // Exempt only the traversed wing. The parent and adjacent foundations still
  // need the normal shoulder/undercut checks, even for a side-open passage.
  const obstacles = [...world.houses.values()].flatMap(h => h.volumes
    .filter(v => !wingCrossing(world, h, v, a, b, width))
    .map(v => ({ h, v })));
  const count = Math.ceil(length / 0.2);
  for (let i = 0; i <= count; i++) {
    const t = i / count, x = a.x + dx * t, z = a.z + dz * t, y = a.y + (b.y - a.y) * t;
    const ground = world.uncutHeight(x, z);
    if (ground <= WATER_Y || y <= WATER_Y) return "Use a dock to cross water";
    if (y - ground > 1.5 + 1e-6) {
      // A retaining wall can stand on the inside of a dry cliff lip, not span a ravine.
      const k = width * 0.4 / length;
      const support = Math.max(world.uncutHeight(x - dz * k, z + dx * k), world.uncutHeight(x + dz * k, z - dx * k));
      if (y - support > 1.5 + 1e-6) return "Too high above the ground for a stone path — use a deck";
    }
    const radius = i === 0 ? endReach(a) : i === count ? endReach(b) : reach;
    for (const { h, v } of obstacles) {
      const q = houseLocal(h, x, z);
      const px = Math.max(v.x0, Math.min(v.x1, q.x)), pz = Math.max(v.z0, Math.min(v.z1, q.z));
      if (Math.hypot(q.x - px, q.z - pz) >= radius) continue;
      const inside = q.x > v.x0 + 0.15 && q.x < v.x1 - 0.15 && q.z > v.z0 + 0.15 && q.z < v.z1 - 0.15;
      const foot = housePoint(h, px, pz);
      const foundation = h.benchY !== undefined ? y < h.benchY - 0.025 : undermines(foot.x, foot.z, y);
      if (inside || foundation) return "That path would cut into a house";
    }
  }
  for (const p of world.props.values()) if (isLandmark(p.type)) {
    const door = isShop(p.type) ? shopEntrance(p) : null;
    const atDoor = (node: PathPoint) => door && !node.pad && Math.hypot(node.x - door.x, node.z - door.z) < 0.35;
    for (const [x, z] of landmarkSamples(p)) {
      const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / (length * length)));
      const d = Math.hypot(x - a.x - dx * t, z - a.z - dz * t);
      // Only the feathered portion of a shoulder reaches a nearby foundation.
      // The lighthouse has a buried stone skirt; exposing its side is not undercutting it.
      const cutsBase = (distance: number, radius: number, y: number) => {
        if (distance >= radius) return false;
        const depth = world.uncutHeight(x, z) - y + PATH_CUT_DEPTH;
        return depth * (1 - pathFade(radius - PATH_FEATHER, distance)) > (p.type === "lighthouse" ? 0.4 : 0.025);
      };
      const cut = cutsBase(d, reach, a.y + (b.y - a.y) * t);
      const landing = (n: PathPoint) => cutsBase(Math.hypot(n.x - x, n.z - z), endReach(n), n.y);
      if (cut || landing(a) || landing(b)) return "That path would cut into a landmark";
      // Shop samples include the doorstep out in front of the facade.
      if (d < width / 2 && !(atDoor(a) && t * length < 0.5) && !(atDoor(b) && (1 - t) * length < 0.5)) return "A landmark is in the way";
    }
  }
  return null;
}

/** Decks and rope bridges keep out of house volumes too. Room wings defer to the
 * passage rules so a valid arcade can still span the walk. */
export function walkwayHouseProblem(world: World, a: { x: number; z: number; id?: string }, b: { x: number; z: number; id?: string }, style: WalkStyle, width: number): string | null {
  if (style === "path") return null; // pathProblem checks the stone shelf against houses itself
  if (![a.x, a.z, b.x, b.z, width].every(Number.isFinite) || width <= 0) return null;
  for (const h of world.houses.values()) {
    const la = houseLocal(h, a.x, a.z), lb = houseLocal(h, b.x, b.z);
    for (const v of h.volumes) {
      if (wingCrossing(world, h, v, a, b, width)) continue;
      if (crosses(v, la, lb, width / 2)) return "The walkway would pass through a house";
    }
  }
  return null;
}

/** The reverse check for placing or reshaping a house over an existing deck or rope. */
export function houseWalkProblem(world: World, h: House): string | null {
  for (const e of world.edges.values()) {
    if (e.style === "path") continue;
    const a = world.nodes.get(e.a), b = world.nodes.get(e.b);
    if (!a || !b) continue;
    const la = houseLocal(h, a.x, a.z), lb = houseLocal(h, b.x, b.z);
    for (const v of h.volumes) {
      if (wingCrossing(world, h, v, a, b, e.width)) continue;
      if (crosses(v, la, lb, e.width / 2)) return "A walkway passes through this house";
    }
  }
  return null;
}

/** Check candidate endpoints before publishing a node move, including mixed path/deck junctions. */
export function pathMoveProblem(world: World, node: WalkNode): string | null {
  for (const e of world.edgesOf(node.id)) {
    const other = world.nodes.get(e.a === node.id ? e.b : e.a)!;
    if (e.style === "path") {
      const why = pathProblem(world, node, other, e.width);
      if (why) return why;
    } else if (slopeOf(node, other) > MAX_STAIR + 1e-6) return "That would make the adjoining walkway too steep";
  }
  return null;
}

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
