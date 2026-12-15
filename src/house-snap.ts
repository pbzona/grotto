import { BENCH_REACH, FLOOR_H, PLINTH, WATER_Y, houseLocal, housePoint, houseRoofReach, isLandmark, landmarkSamples, shopDoorAt, grottoTieAt, type House, type Volume, type WalkEdge, type WalkNode, type World } from "./world.ts";
import { DOOR_REACH, MAX_SITE_DROP, doorOf, houseLayout, nearWalls, nodeWall, sideLine, siteDrop, walledFloors } from "./house-model.ts";
import { pathProblem } from "./walkway-rules.ts";

export interface HouseSnap {
  house: House;
  target: { kind: "node"; id: string } | { kind: "edge"; id: string; t: number };
  x: number; z: number; y: number;
}

type Point = { x: number; z: number };
const REACH = 1.1, THRESHOLD = 0.6;
const clamp = (value: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, value));

/** Keep a half bay on either side of the door, even when aiming near a corner. */
function project(h: House, v: Volume, side: number, p: Point) {
  const { a, b, n: [nx, nz] } = sideLine(v, side, h);
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const margin = Math.min(length / 2, 0.5);
  const t = clamp((p.x - a[0]) * nz - (p.z - a[1]) * nx, margin, length - margin);
  return { x: a[0] + nz * t, z: a[1] - nx * t, nx, nz };
}

/** Reverse direction: a walkway approaches the closest exposed wall, not the first house in the map. */
export function nearestWallDock(world: World, p: Point, want: (base: number) => number) {
  let best: { x: number; z: number; y: number; house: House } | null = null, distance = REACH;
  const under = world.houseAt(p.x, p.z);
  for (const h of world.houses.values()) {
    if ((under && under !== h) || !nearWalls(h, p.x, p.z, REACH + 1e-6)) continue;
    const base = h.benchY ?? houseLayout(world, h).base;
    const local = houseLocal(h, p.x, p.z);
    const floor = Math.round((want(base) - base) / FLOOR_H);
    for (const [vi, v] of h.volumes.entries()) for (let side = 0; side < 4; side++) {
      const wall = project(h, v, side, p);
      const d = Math.hypot(p.x - wall.x, p.z - wall.z);
      if (d > distance + 1e-6) continue;
      const behind = (p.x - wall.x) * wall.nx + (p.z - wall.z) * wall.nz < 0;
      if (behind && (local.x < v.x0 || local.x > v.x1 || local.z < v.z0 || local.z > v.z1)) continue;
      const x = wall.x + THRESHOLD * wall.nx, z = wall.z + THRESHOLD * wall.nz;
      const y = base + clamp(floor, 0, walledFloors(v) - 1) * FLOOR_H;
      if (world.houseAt(x, z) || world.houseAt((wall.x + x) / 2, (wall.z + z) / 2)) continue;
      const door = doorOf(world, { x, z, y, id: "", pad: 0 });
      if (door?.house !== h || door.hit.vi !== vi || door.hit.side !== side) continue;
      best = { x, z, y, house: h }; distance = d;
    }
  }
  return best;
}

/** Clip the neighbour in bench coordinates. Include the clipped vertices so even a
 * corner narrower than the terrain sample spacing is checked. */
function* benchOverlap(h: House, v: Volume, other: House, o: Volume) {
  let points = [0, 1, 2, 3].map(side => {
    const [x, z] = sideLine(o, side, other).a;
    return houseLocal(h, x, z);
  });
  for (const side of [0, 1, 2, 3]) {
    const { a, n } = sideLine(v, side);
    const depth = (p: Point) => BENCH_REACH - (p.x - a[0]) * n[0] - (p.z - a[1]) * n[1];
    const clipped: Point[] = [];
    for (const [i, p] of points.entries()) {
      const q = points[(i + 1) % points.length], dp = depth(p), dq = depth(q);
      if (dp > 0) clipped.push(p);
      if ((dp > 0) !== (dq > 0)) {
        const t = dp / (dp - dq);
        clipped.push({ x: p.x + (q.x - p.x) * t, z: p.z + (q.z - p.z) * t });
      }
    }
    points = clipped;
    if (!points.length) return;
  }
  // The intersection is convex. Sample a fan of triangles at quarter-cell spacing.
  const a = points[0];
  for (let k = 2; k < points.length; k++) {
    const b = points[k - 1], c = points[k];
    const length = (p: Point, q: Point) => Math.hypot(p.x - q.x, p.z - q.z);
    const steps = Math.max(1, Math.ceil(4 * Math.max(length(a, b), length(b, c), length(c, a))));
    for (let i = 0; i <= steps; i++) for (let j = 0; j <= steps - i; j++) {
      yield housePoint(h, a.x + ((b.x - a.x) * i + (c.x - a.x) * j) / steps,
        a.z + ((b.z - a.z) * i + (c.z - a.z) * j) / steps);
    }
  }
}

/** A bench is a local cut into a hillside, not an elevated platform. Always assess the
 * original hillside so that moving an existing bench cannot use its old cut as support. */
export function benchProblem(world: World, h: House): string | null {
  const y = h.benchY;
  if (y === undefined) return null;
  if (!Number.isFinite(y) || y < WATER_Y + 0.05 || y > 12) return "Invalid bench height";
  const cap = y - PLINTH;
  for (const v of h.volumes) {
    const nx = Math.ceil((v.x1 - v.x0) / 0.4), nz = Math.ceil((v.z1 - v.z0) / 0.4);
    let supported = 0;
    for (let i = 0; i <= nx; i++) for (let j = 0; j <= nz; j++) {
      const point = housePoint(h, v.x0 + (v.x1 - v.x0) * i / nx, v.z0 + (v.z1 - v.z0) * j / nz);
      const ground = world.uncutHeight(point.x, point.z);
      if (ground - y > 3.5) return "Too much cliff to cut away";
      if (y - ground > 1.5) return "Too far above the ground for a stone bench";
      if (ground > WATER_Y && ground >= cap - 0.5) supported++;
    }
    if (supported * 2 < (nx + 1) * (nz + 1)) return "Not enough hillside to support the house";

    // Match the square falloff of the bench cutter, including its feather outside the walls.
    for (const other of world.houses.values()) {
      if (other.id === h.id || (other.benchY !== undefined && other.benchY <= y)) continue;
      for (const o of other.volumes) for (const { x, z } of benchOverlap(h, v, other, o)) {
        if (world.uncutHeight(x, z) > cap) return "The bench would undermine a neighbouring house";
      }
    }
    for (const p of world.props.values()) if (isLandmark(p.type)) {
      for (const [x, z] of landmarkSamples(p)) {
        const local = houseLocal(h, x, z);
        if (Math.max(v.x0 - local.x, local.x - v.x1, v.z0 - local.z, local.z - v.z1) < BENCH_REACH && world.uncutHeight(x, z) > cap) return "The bench would undermine a landmark";
      }
    }
  }
  return null;
}

/** Separating axes of an axis-aligned footprint and a strip of decking. Touching the
 * long edge is intentional; a diagonal stretch that cuts across a corner is not. */
function crosses(v: Volume, a: Point, b: Point, half: number) {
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

function fits(world: World, h: House) {
  const v = h.volumes[0];
  if (!world.footprintFree(v.x0, v.z0, v.x1, v.z1, undefined, 1, houseRoofReach(v), h)) return false;
  const local = (p: Point) => houseLocal(h, p.x, p.z);
  const distance = (p: Point) => {
    const { x, z } = local(p);
    return Math.hypot(x - clamp(x, v.x0, v.x1), z - clamp(z, v.z0, v.z1));
  };
  for (const n of world.nodes.values()) if (n.pad > 0 && distance(n) < n.pad * Math.SQRT2) return false;
  for (const p of world.props.values()) {
    if ((p.type === "rowboat" || p.type === "sloop") && distance(p) < (p.type === "rowboat" ? 1 : 1.9)) return false;
  }
  for (const e of world.edges.values()) {
    const a = world.nodes.get(e.a), b = world.nodes.get(e.b);
    if (a && b && crosses(v, local(a), local(b), e.width / 2)) return false;
  }
  return true;
}

/** Plan only: the caller inserts a post on the chosen span when the house is committed. */
export function planHouseSnap(world: World, proposal: House): HouseSnap | null {
  if (proposal.volumes.length !== 1) return null;
  const v = proposal.volumes[0];
  let best: HouseSnap | null = null, distance = REACH;
  function consider(side: number, node: WalkNode, e: WalkEdge, target: HouseSnap["target"]) {
    const wall = project(proposal, v, side, node);
    const offset = target.kind === "edge" ? clamp(e.width / 2, THRESHOLD, DOOR_REACH - 1e-7) : THRESHOLD;
    const { x, y, z } = node;
    const dx = x - wall.x - wall.nx * offset, dz = z - wall.z - wall.nz * offset;
    const d = Math.hypot(dx, dz);
    if (d > distance + 1e-6 || (best && d >= distance - 1e-6)) return;
    const moved = { ...v, x0: v.x0 + dx, x1: v.x1 + dx, z0: v.z0 + dz, z1: v.z1 + dz };
    const house: House = { ...proposal, volumes: [moved] };
    const frame = proposal.frame;
    if (frame) house.frame = { ...frame, x: frame.x + dx, z: frame.z + dz };
    if (!fits(world, house) || doorOf(world, node) || shopDoorAt(world, x, z) || grottoTieAt(world, x, z)) return;
    if (e.style === "path") {
      // A split must be accepted by the walkway model as well as by the house.
      if (target.kind === "edge" && (pathProblem(world, world.nodes.get(e.a)!, node, e.width) || pathProblem(world, node, world.nodes.get(e.b)!, e.width))) return;
      house.benchY = y;
      if (benchProblem(world, house)) return;
    } else if (siteDrop(world, house) > MAX_SITE_DROP) return;
    const base = house.benchY ?? houseLayout(world, house).base;
    const hit = nodeWall(house, node, base);
    if (!hit || hit.side !== side || hit.floor >= walledFloors(v)) return;
    best = { house, target, x, z, y }; distance = d;
  }

  // Existing ends win ties; a span is only useful if a real section remains on both sides.
  for (const n of world.nodes.values()) {
    if (n.pad > DOOR_REACH || !nearWalls(proposal, n.x, n.z, REACH + DOOR_REACH)) continue;
    const es = world.edgesOf(n.id);
    if (es.length !== 1) continue;
    for (let side = 0; side < 4; side++) consider(side, n, es[0], { kind: "node", id: n.id });
  }
  for (const e of world.edges.values()) {
    const a = world.nodes.get(e.a), b = world.nodes.get(e.b);
    if (!a || !b || e.width / 2 > DOOR_REACH) continue;
    const dx = b.x - a.x, dz = b.z - a.z, length = Math.hypot(dx, dz);
    if (length < 1.6) continue;
    for (let side = 0; side < 4; side++) {
      const { a: start, b: end, n } = sideLine(v, side, proposal);
      const x = (start[0] + end[0]) / 2 + n[0] * THRESHOLD, z = (start[1] + end[1]) / 2 + n[1] * THRESHOLD;
      const t = ((x - a.x) * dx + (z - a.z) * dz) / (length * length);
      if (t < 0.08 || t > 0.92 || t * length < a.pad + 0.8 || (1 - t) * length < b.pad + 0.8) continue;
      const node = { id: "", x: a.x + dx * t, z: a.z + dz * t, y: a.y + (b.y - a.y) * t, pad: 0 };
      consider(side, node, e, { kind: "edge", id: e.id, t });
    }
  }
  return best;
}
