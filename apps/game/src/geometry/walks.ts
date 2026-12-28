import { landingAngle, WATER_Y, N, type World, type WalkEdge, type WalkNode } from "../model/world.ts";
import { grottoTieAt } from "../model/grotto.ts";
import { shopDoorAt } from "../model/shop-rules.ts";
import { tavernTie } from "../model/hull-access.ts";
import { MeshBuilder, M, hexRGB, hsh, scl, lerp3, type V3, type Light } from "./mesh.ts";
import { doorOf } from "../model/house-model.ts";

/**
 * The walkway network: nodes joined by edges. One system covers docks and piers on posts, beach
 * boardwalks, ramps, stairs up the cliffs (any steep edge becomes a staircase) and rope bridges
 * (rope-style edges sag between tall end posts). Junctions get rounded landings; dead ends over
 * water get bollards, a ladder and often a lantern.
 */

import { bendKite, clipOutline, groundRopeJoint, jointHalf, jointOf, landingRadius, platformOutline, walkProfile } from "../model/walk-profile.ts";
import { WALK_W } from "../model/walkway-rules.ts";
const DECK = "#a58461", TAR = "#4c3b2e";
export interface WalkBuild { lights: Light[]; foam: { x: number; z: number; r: number }[] }

export function buildWalks(world: World, mb: MeshBuilder, out: WalkBuild) {
  for (const e of world.edges.values()) {
    const a = world.nodes.get(e.a), b = world.nodes.get(e.b);
    if (!a || !b) continue;
    mb.setOwner(`w:e:${e.id}`);
    edgeMesh(world, mb, e, a, b, out);
  }
  const seats = platformSeats(world);
  for (const n of world.nodes.values()) {
    mb.setOwner(`w:n:${n.id}`);
    const entry = seats.get(n.id);
    nodeMesh(world, mb, n, out, entry?.seat ?? 0, undefined, entry?.plan);
  }
}

/** Only redraw the stretches and junctions the pending edit would change. */
export function buildWalkPreview(before: World, next: World, mb: MeshBuilder) {
  const out: WalkBuild = { lights: [], foam: [] }, affected = new Set<string>();
  for (const e of next.edges.values()) {
    const a = next.nodes.get(e.a)!, b = next.nodes.get(e.b)!;
    if (before.edges.get(e.id) === e && before.nodes.get(e.a) === a && before.nodes.get(e.b) === b) continue;
    edgeMesh(next, mb, e, a, b, out);
    affected.add(e.a); affected.add(e.b);
  }
  // Snapping a house onto an existing end changes its threshold without editing the graph.
  if (next.houses.size > before.houses.size) for (const n of next.nodes.values()) {
    const door = doorOf(next, n);
    if (door && !before.houses.has(door.house.id)) affected.add(n.id);
  }
  for (const id of affected) nodeMesh(next, mb, next.nodes.get(id)!, out, SEAT, before);
}

/**
 * Two decks overlapping at exactly the same height flicker (z-fighting). A post's own decking (platform,
 * landing, corner or door threshold) therefore sits a hair below the boards of the walkways that run onto it
 * and below a house's floor rim, and platforms that overlap each other take different levels. The steps are
 * a centimetre or so: enough for the depth buffer at any zoom, too small to see.
 */
interface NodePlan {
  es: WalkEdge[];
  skip: boolean;
  stone: boolean;
  groundRope: boolean;
  joint: ReturnType<typeof jointOf> | null;
  kite?: ReturnType<typeof bendKite>["pts"];
  half?: number;
  radius?: number;
  outline?: [number, number][] | null;
  reach: number;
}

const SEAT = 0.012, SEAT_STEP = 0.008;
function platformSeats(world: World) {
  const placed: { n: WalkNode; r: number; level: number }[] = [];
  const seats = new Map<string, { seat: number; plan: NodePlan }>();
  for (const n of world.nodes.values()) {
    const plan = planNode(world, n);
    if (plan.reach <= 0) { seats.set(n.id, { seat: 0, plan }); continue; }
    const taken = new Set<number>();
    for (const p of placed) if (Math.abs(p.n.y - n.y) < 0.1 && Math.hypot(p.n.x - n.x, p.n.z - n.z) < p.r + plan.reach) taken.add(p.level);
    let level = 0;
    while (taken.has(level)) level++;
    placed.push({ n, r: plan.reach, level });
    seats.set(n.id, { seat: SEAT + level * SEAT_STEP, plan });
  }
  return seats;
}
/** Compute a post's joint classification, outline, and reach once for both `platformSeats` and `nodeMesh`. */
function planNode(world: World, n: WalkNode): NodePlan {
  const es = world.edgesOf(n.id);
  const stone = stoneLanding(es);
  if ((!es.length && n.pad <= 0) || grottoTieAt(world, n.x, n.z) || tavernTie(world, n.x, n.z)) {
    return { es, skip: true, stone, groundRope: false, joint: null, reach: 0 };
  }
  if (stone) {
    const outline = platformOutline(world, n);
    const reach = outline ? Math.max(...outline.map(([x, z]) => Math.hypot(x - n.x, z - n.z))) : 0;
    return { es, skip: false, stone, groundRope: false, joint: null, outline, reach };
  }
  if (n.pad > 0) return { es, skip: false, stone: false, groundRope: false, joint: null, reach: n.pad * Math.SQRT2 };
  if (groundRopeJoint(world, n)) return { es, skip: false, stone: false, groundRope: true, joint: null, reach: 0 };
  const joint = jointOf(world, n);
  if (joint === "through") return { es, skip: false, stone: false, groundRope: false, joint, reach: 0 };
  if (joint === "bend") {
    const kite = bendKite(world, n).pts;
    return { es, skip: false, stone: false, groundRope: false, joint, kite, reach: Math.max(...kite.map(([x, z]) => Math.hypot(x - n.x, z - n.z))) };
  }
  if (joint === "square") {
    const half = jointHalf(world, n);
    return { es, skip: false, stone: false, groundRope: false, joint, half, reach: half * Math.SQRT2 };
  }
  if (joint === "landing") {
    if (es.some(e => e.style === "path")) {
      const outline = platformOutline(world, n);
      const reach = outline ? Math.max(...outline.map(([x, z]) => Math.hypot(x - n.x, z - n.z))) : 0;
      return { es, skip: false, stone: false, groundRope: false, joint, outline, reach };
    }
    const radius = landingRadius(world, n);
    return { es, skip: false, stone: false, groundRope: false, joint, radius, reach: radius };
  }
  const outline = platformOutline(world, n);
  const reach = outline ? Math.max(...outline.map(([x, z]) => Math.hypot(x - n.x, z - n.z))) : 0;
  return { es, skip: false, stone: false, groundRope: false, joint, outline, reach };
}


function post(world: World, mb: MeshBuilder, x: number, z: number, top: number, out: WalkBuild, r = 0.075) {
  const g = world.height(Math.min(N, Math.max(0, x)), Math.min(N, Math.max(0, z)));
  // At a cliff lip the centre alone can sit on a higher terrace than the visible foot.
  const foot = Math.min(g, world.height(x - r, z), world.height(x + r, z), world.height(x, z - r), world.height(x, z + r));
  if (top - foot < 0.15) return;
  const grain = hsh(x * 3 + z * 7);
  mb.paint(hexRGB(TAR, 0.91 + grain * 0.18), M.plank);
  mb.cyl(x, z, foot - 0.35, top, r, r * 0.88, 7, true, grain);
  if (g < WATER_Y) out.foam.push({ x, z, r: r * 0.6 });
}

function ropeLine(mb: MeshBuilder, a: V3, b: V3, sag: number, r = 0.02) {
  const pts: V3[] = [];
  for (let i = 0; i <= 10; i++) { const t = i / 10; const p = lerp3(a, b, t); pts.push([p[0], p[1] - Math.sin(Math.PI * t) * sag, p[2]]); }
  mb.paint(hexRGB("#b89a70"), M.cloth);
  mb.tube(pts, r, 4);
}

/** A light sandstone coping over darker retaining masonry. Sample between corners as well:
 * even a short section can cross a terrace lip. The buried bottom needn't be capped. */
function stoneFace(world: World, mb: MeshBuilder, a: V3, b: V3, normal: V3) {
  const low = (p: V3) => Math.min(p[1] - 0.18, world.height(p[0], p[2]) - 0.18);
  const foot = Math.min(low(a), low(lerp3(a, b, 0.5)), low(b));
  const c: V3 = [a[0], a[1] - 0.1, a[2]], d: V3 = [b[0], b[1] - 0.1, b[2]];
  mb.paint(hexRGB("#c39c70"), M.stone);
  mb.quad([a, b, d, c], normal);
  mb.paint(hexRGB("#a87f59"), M.stone);
  mb.quad([c, d, [b[0], foot, b[2]], [a[0], foot, a[2]]], normal);
}

function edgeMesh(world: World, mb: MeshBuilder, e: WalkEdge, A: WalkNode, B: WalkNode, out: WalkBuild) {
  const dx = B.x - A.x, dz = B.z - A.z, L = Math.hypot(dx, dz);
  if (L < 0.05) return;
  const u: V3 = [dx / L, 0, dz / L], s: V3 = [-u[2], 0, u[0]];
  const w = e.width, hw = w / 2;
  const { s0, s1, yAt, stairs, steps, breaks, sag, crossing } = walkProfile(world, e, A, B);
  const tA = s0, tB = L - s1;
  const P = (d: number, off: number, y: number): V3 => [A.x + u[0] * d + s[0] * off, y, A.z + u[2] * d + s[2] * off];
  const r0 = hsh(e.id.length * 7.1 + A.x * 3.3 + B.z * 1.7);

  if (e.style === "rope") {
    const deckY = yAt;
    const ground = (d: number, off: number) => {
      const p = P(d, off, 0);
      return world.height(Math.min(N - 0.01, Math.max(0.01, p[0])), Math.min(N - 0.01, Math.max(0.01, p[2])));
    };
    const floating = (d: number) => !!crossing || deckY(d) - Math.max(ground(d, 0), ground(d, -hw * 0.85), ground(d, hw * 0.85)) > 0.28;
    const start = crossing?.start ?? s0, end = crossing?.end ?? s1, span = end - start;
    const railY = (d: number, side: number) => {
      const t = span > 1e-4 ? Math.max(0, Math.min(1, (d - start) / span)) : 0;
      return Math.max(yAt(d) + 0.95 + Math.sin(Math.PI * t) * sag * 0.15, ground(d, side * hw * 0.85) + 0.85);
    };
    const n = Math.max(2, Math.ceil((s1 - s0) / 0.3));
    for (let i = 0; i < n; i++) {
      const d = s0 + (i + 0.5) * (s1 - s0) / n;
      if (!floating(d - 0.1) || !floating(d) || !floating(d + 0.1)) continue;
      mb.paint(hexRGB(DECK, 0.85 + hsh(i * 3.7 + r0) * 0.25), M.plank);
      const approach = d < start || d > end;
      const half = Math.min(approach ? 0.14 : 0.1, (s1 - s0) / n * 0.46);
      mb.beam(P(d, -hw * 0.85, deckY(d) - 0.03), P(d, hw * 0.85, deckY(d) - 0.03), u, half, 0.025);
    }
    for (const side of [-1, 1]) {
      const off = side * hw * 0.85;
      for (const d of [s0, s1]) {
        const p = P(d, off, 0), g = ground(d, off);
        mb.paint(hexRGB(TAR), M.plank);
        mb.cyl(p[0], p[2], Math.min(g - 0.2, yAt(d) - 0.4), railY(d, side) + 0.1, 0.07, 0.06, 7);
      }
      // Timber bearers under the close-set approach boards, lashed off at each lip.
      for (const [anchor, lip] of [[s0, start], [s1, end]]) {
        if (Math.abs(lip - anchor) < 0.2) continue;
        mb.paint(hexRGB(TAR), M.plank);
        const pieces = Math.ceil(Math.abs(lip - anchor) / 0.3);
        const bearer = (i: number) => {
          const d = anchor + (lip - anchor) * i / pieces;
          return P(d, off, deckY(d) - 0.105);
        };
        for (let i = 0; i < pieces; i++) mb.beam(bearer(i), bearer(i + 1), s, 0.045, 0.05);
        const p = P(lip, off, 0), y = railY(lip, side), base = deckY(lip);
        // Brace an overhanging corner back to the bank on oblique crossings.
        const foot = Math.max(ground(lip, off) - 0.18, base - 0.72);
        mb.cyl(p[0], p[2], foot, y + 0.09, 0.06, 0.055, 7);
        if (foot > ground(lip, off)) {
          const back = lip + Math.sign(anchor - lip) * Math.min(0.72, Math.abs(anchor - lip));
          mb.beam(P(lip, off, foot + 0.03), P(back, off, deckY(back) - 0.1), s, 0.04, 0.04);
        }
        mb.paint(hexRGB("#c9a675"), M.cloth);
        for (const turn of [-0.045, 0]) mb.cyl(p[0], p[2], y + turn, y + turn + 0.035, 0.075, 0.075, 7);
      }
      // On land the rope becomes a railing; only suspended sections need slats, base rope and hangers.
      const posts = Math.max(1, Math.ceil((s1 - s0) / 1.3));
      for (let i = 1; i < posts; i++) {
        const d = s0 + (s1 - s0) * i / posts;
        if (floating(d)) continue;
        const p = P(d, off, 0);
        mb.paint(hexRGB(TAR), M.plank);
        mb.cyl(p[0], p[2], ground(d, off) - 0.15, railY(d, side) + 0.1, 0.055, 0.05, 7);
      }
      const steps = Math.max(10, Math.ceil((s1 - s0) / 0.15));
      const top: V3[] = [];
      for (let i = 0; i <= steps; i++) {
        const d = s0 + (s1 - s0) * i / steps;
        top.push(P(d, off, railY(d, side)));
      }
      mb.paint(hexRGB("#b89a70"), M.cloth);
      mb.tube(top, 0.025, 4);
      for (let i = 0; i < n; i++) {
        const da = s0 + (s1 - s0) * i / n, db = s0 + (s1 - s0) * (i + 1) / n;
        if (!floating(da) || !floating((da + db) / 2) || !floating(db)) continue;
        mb.tube([P(da, off, deckY(da) - 0.06), P(db, off, deckY(db) - 0.06)], 0.022, 4);
      }
      for (let i = 1; i < 6; i++) {
        const d = start + (end - start) * i / 6;
        if (!floating(d)) continue;
        mb.paint(hexRGB("#b89a70"), M.cloth);
        mb.beam(P(d, off, deckY(d) - 0.05), P(d, off, railY(d, side)), u, 0.008, 0.008, false);
      }
    }
    return;
  }

  const path = e.style === "path";
  if (stairs || path) {
    const n = steps || Math.ceil((s1 - s0) / 0.55);
    for (let i = 0; i < n; i++) {
      const d0 = s0 + (s1 - s0) * i / n, d1 = s0 + (s1 - s0) * (i + 1) / n;
      const ty = Math.max(yAt(d0), yAt(d1));
      const shade = hsh(i * 5.3 + r0);
      if (path) {
        const a = stairs ? ty : yAt(d0), b = stairs ? ty : yAt(d1);
        mb.paint(hexRGB("#d4b389", 0.92 + shade * 0.14), M.stone);
        mb.quad([P(d0, -hw, a), P(d0, hw, a), P(d1, hw, b), P(d1, -hw, b)], [0, 1, 0]);
        for (const side of [-1, 1]) stoneFace(world, mb, P(d0, side * hw, a), P(d1, side * hw, b), scl(s, side));
        if (i === 0) stoneFace(world, mb, P(d0, -hw, a), P(d0, hw, a), scl(u, -1));
        if (i === n - 1) stoneFace(world, mb, P(d1, -hw, b), P(d1, hw, b), u);
        if (stairs && i > 0) {
          const prev = yAt(s0 + (s1 - s0) * (i - 1) / n);
          const h = Math.max(prev, yAt(d0));
          mb.paint(hexRGB("#b28b64"), M.stone);
          mb.quad([P(d0, -hw, h), P(d0, hw, h), P(d0, hw, ty), P(d0, -hw, ty)], ty > h ? scl(u, -1) : u);
        }
      } else {
        mb.paint(hexRGB(DECK, 0.85 + shade * 0.2), M.plank);
        mb.beam(P((d0 + d1) / 2, -hw, ty - 0.03), P((d0 + d1) / 2, hw, ty - 0.03), u, (d1 - d0) / 2 + 0.012, 0.03);
        // Close the lower riser onto the landing instead of leaving a gap under the first tread.
        if ((i === 0 && A.y < B.y) || (i === n - 1 && B.y < A.y)) {
          const d = A.y < B.y ? d0 : d1, base = Math.min(A.y, B.y) - 0.04;
          mb.paint(hexRGB("#795538"), M.plank);
          mb.beam(P(d, -hw, (base + ty) / 2 - 0.02), P(d, hw, (base + ty) / 2 - 0.02), u, 0.012, (ty - base) / 2 - 0.02);
        }
      }
    }
    if (!path) {
      mb.paint(hexRGB("#6b4a33"), M.plank);
      for (const side of [-1, 1]) mb.beam(P(s0, side * (hw - 0.04), A.y - 0.045), P(s1, side * (hw - 0.04), B.y - 0.045), [0, 1, 0], 0.085, 0.05);
    }
  } else {
    // deck boards across the walkway
    const n = Math.max(1, Math.floor((s1 - s0) / 0.21));
    const bw = (s1 - s0) / n;
    for (let i = 0; i < n; i++) {
      const d = s0 + (i + 0.5) * bw;
      const y = yAt(d) + (hsh(i * 1.3 + r0 * 10) - 0.5) * 0.012;
      const tone = 0.8 + hsh(i * 7.9 + r0 * 3) * 0.3;
      const ofs = (hsh(i * 2.1 + r0) - 0.5) * 0.06;
      const weathered = hsh(i * 4.6 + r0) < 0.18;
      mb.paint(hexRGB(weathered ? "#a08a70" : DECK, tone), M.plank);
      mb.beam(P(d, -hw + ofs, y - 0.03), P(d, hw + ofs, y - 0.03), u, bw / 2 - 0.012, 0.03);
      // Square iron heads over the two stringers, flush to the individual board.
      if (bw > 0.1 && i % 3 === 0) {
        mb.paint(hexRGB("#56473b"), M.metal);
        for (const off of [-0.8 * hw, 0.8 * hw]) {
          const pin = (a: number, b: number) => P(d + a, off + b, y + 0.003);
          mb.quad([pin(-0.02, -0.02), pin(0.02, -0.02), pin(0.02, 0.02), pin(-0.02, 0.02)], [0, 1, 0]);
        }
      }
    }
    // stringers
    mb.paint(hexRGB("#6b4a33"), M.plank);
    for (let i = 1; i < breaks.length; i++) {
      const a = breaks[i - 1], b = breaks[i];
      for (const side of [-0.8, 0.8]) mb.beam(P(a, side * hw, yAt(a) - 0.12), P(b, side * hw, yAt(b) - 0.12), [0, 1, 0], 0.07, 0.06);
    }
  }
  if (path && !e.rail) return;
  // Posts in pairs, with a cross beam. Path rail posts socket directly into the stone.
  // Very short path pieces trim less than half a doorway. Pull their rail ends back
  // independently of the walking surface so neither a post nor a rope crosses the door.
  const start = e.rail && s0 < 0.44 && jointOf(world, A) === "threshold" ? 0.44 : s0;
  const end = e.rail && L - s1 < 0.44 && jointOf(world, B) === "threshold" ? L - 0.44 : s1;
  const rail = e.rail && end - start > 0.1;
  if (path && !rail) return;
  const np = Math.max(1, Math.round((s1 - s0) / 1.3));
  const postAt = (i: number) => rail ? start + (end - start) * i / np : s0 + (s1 - s0) * i / np;
  const railOffset = railInset(e);
  for (let i = 0; i <= np; i++) {
    const d = postAt(i);
    // at a junction end the landing carries the deck, but a rope rail still needs a post to tie off to
    const endAtLanding = (i === 0 && tA > 0) || (i === np && tB > 0);
    if (endAtLanding && !rail) continue;
    // where a walkway runs straight on, the first of its two edges carries the shared pair of posts
    const endNode = i === 0 ? A : i === np ? B : null;
    if (endNode && endNode.pad === 0 && jointOf(world, endNode) === "through") {
      const edges = world.edgesOf(endNode.id);
      const owner = edges.find(e => e.rail) ?? edges[0];
      if (owner.id !== e.id) continue;
    }
    const y = yAt(d);
    for (const side of [-1, 1]) {
      const p = P(d, side * railOffset, 0);
      if (path) {
        mb.paint(hexRGB(TAR), M.plank);
        mb.cyl(p[0], p[2], y - 0.04, y + 0.68, 0.05, 0.045, 6);
      } else post(world, mb, p[0], p[2], y - 0.06 + (rail ? 0.72 : 0), out);
    }
    if (path) continue;
    const g = Math.min(world.height(P(d, -hw, 0)[0], P(d, -hw, 0)[2]), world.height(P(d, hw, 0)[0], P(d, hw, 0)[2]));
    if (y - g > 0.5) { mb.paint(hexRGB("#6b4a33"), M.plank); mb.beam(P(d, -hw, y - 0.22), P(d, hw, y - 0.22), u, 0.04, 0.05); }
    if (y - Math.max(g, WATER_Y) > 1.2 && i < np) {
      // X bracing between post pairs on tall stretches
      const d2 = postAt(i + 1);
      const y2 = yAt(d2);
      const lo = Math.max(g, WATER_Y - 0.1) + 0.2;
      mb.paint(hexRGB("#6b4a33", 0.85), M.plank);
      for (const side of [-1, 1]) mb.beam(P(d, side * hw, lo), P(d2, side * hw, Math.min(y, y2) - 0.3), s, 0.025, 0.03);
    }
  }
  if (rail) {
    for (const side of [-1, 1]) {
      for (let i = 0; i < np; i++) {
        const da = postAt(i), db = postAt(i + 1);
        ropeLine(mb, P(da, side * railOffset, yAt(da) + 0.62), P(db, side * railOffset, yAt(db) + 0.62), 0.06);
      }
    }
  }
}

const railInset = (e: WalkEdge) => e.width / 2 - (e.style === "path" ? 0.075 : 0.02);

/** Follow the exposed rim between neighbouring deck rails. Keep every branch in
 * angular order, even an unrailed one: its mouth must never be roped across. */
function landingRails(world: World, mb: MeshBuilder, n: WalkNode, es: WalkEdge[]) {
  if (doorOf(world, n) || shopDoorAt(world, n.x, n.z, 0.3)) return;
  const outline = platformOutline(world, n);
  if (!outline) return;
  const legs = es.map(e => {
    const o = world.nodes.get(e.a === n.id ? e.b : e.a)!;
    const angle = Math.atan2(o.z - n.z, o.x - n.x);
    if (e.style === "rope" || !e.rail) return { angle };
    // Measure outwards from this node, regardless of which way the edge was drawn.
    const { s0, s1 } = walkProfile(world, e, n, o);
    if (s1 - s0 <= 0.1) return { angle };
    const c = Math.cos(angle), s = Math.sin(angle), offset = railInset(e);
    const tie = (side: number): V3 => [n.x + c * s0 - s * side * offset, n.y + 0.62, n.z + s * s0 + c * side * offset];
    return { angle, tie, half: Math.atan2(offset, s0) };
  }).sort((a, b) => a.angle - b.angle);
  const turn = 2 * Math.PI;
  const distance = (a: V3, b: V3) => Math.hypot(a[0] - b[0], a[2] - b[2]);
  for (let i = 0; i < legs.length; i++) {
    const a = legs[i], b = legs[(i + 1) % legs.length];
    if (!a.tie || !b.tie) continue;
    const gap = (b.angle - a.angle + turn) % turn;
    if (gap <= a.half + b.half) continue;
    const start = a.tie(1), end = b.tie(-1);
    const corners = outline.map(([x, z]) => ({ x, z, angle: (Math.atan2(z - n.z, x - n.x) - a.angle + turn) % turn }))
      .filter(p => p.angle > a.half && p.angle < gap - b.half)
      .sort((p, q) => p.angle - q.angle);
    let prev = start;
    for (const { x, z } of corners) {
      const inset = 0.05 / Math.hypot(x - n.x, z - n.z);
      const p: V3 = [x + (n.x - x) * inset, n.y + 0.62, z + (n.z - z) * inset];
      if (distance(prev, p) < 0.15 || distance(p, end) < 0.15) continue;
      mb.paint(hexRGB(TAR), M.plank).cyl(p[0], p[2], n.y - 0.06, n.y + 0.66, 0.066, 0.058, 7);
      ropeLine(mb, prev, p, Math.min(0.06, distance(prev, p) * 0.06));
      prev = p;
    }
    const d = distance(prev, end);
    if (d > 0.1) ropeLine(mb, prev, end, Math.min(0.06, d * 0.06));
  }
}

/** Continue the timber boards across an irregular landing or doorstep. */
function fittedBoards(world: World, mb: MeshBuilder, n: WalkNode, pts: [number, number][], ux: number, uz: number, top: number, out: WalkBuild) {
  const along = ([x, z]: [number, number]) => (x - n.x) * ux + (z - n.z) * uz;
  const lo = Math.min(...pts.map(along)), hi = Math.max(...pts.map(along));
  const count = Math.max(1, Math.round((hi - lo) / 0.21)), bw = (hi - lo) / count;
  if (bw < 0.01) return;
  for (let i = 0; i < count; i++) {
    const start = lo + i * bw, end = start + bw;
    const strip = clipOutline(pts, p => along(p) - start - (i ? 0.012 : 0));
    const board = clipOutline(strip, p => end - along(p) - (i === count - 1 ? 0 : 0.012));
    mb.paint(hexRGB(DECK, 0.8 + hsh(i * 4.3 + n.x * 2.1 + n.z) * 0.3), M.plank);
    const upper = board.map(([x, z]): V3 => [x, top, z]);
    const lower = board.map(([x, z]): V3 => [x, top - 0.06, z]);
    for (let j = 1; j + 1 < board.length; j++) {
      mb.tri([upper[0], upper[j], upper[j + 1]], [0, 1, 0]);
      mb.tri([lower[0], lower[j], lower[j + 1]], [0, -1, 0]);
    }
    if (board.length < 3) continue;
    let bcx = 0, bcz = 0;
    for (const [x, z] of board) { bcx += x; bcz += z; }
    bcx /= board.length; bcz /= board.length;
    for (let j = 0; j < board.length; j++) {
      const k = (j + 1) % board.length;
      const ex = upper[k][0] - upper[j][0], ez = upper[k][2] - upper[j][2];
      let nx = ez, nz = -ex;
      if ((upper[j][0] - bcx) * nx + (upper[j][2] - bcz) * nz < 0) { nx = -nx; nz = -nz; }
      mb.quad([upper[j], upper[k], lower[k], lower[j]], [nx, 0, nz]);
    }
  }
  // A diagonal can leave one long corner beyond the last pair of span posts.
  const cx = pts.reduce((sum, p) => sum + p[0], 0) / pts.length;
  const cz = pts.reduce((sum, p) => sum + p[1], 0) / pts.length;
  const supports: [number, number][] = [];
  for (const [x, z] of pts) {
    const px = x + (cx - x) * 0.2, pz = z + (cz - z) * 0.2;
    if (supports.some(([a, b]) => Math.hypot(px - a, pz - b) < 0.36)) continue;
    post(world, mb, px, pz, top - 0.06, out);
    supports.push([px, pz]);
  }
  // Rim joists carry the intermediate boards between the piles.
  mb.paint(hexRGB("#6b4a33"), M.plank);
  for (let i = 0; i < supports.length && supports.length >= 3; i++) {
    const [x, z] = supports[i], [xx, zz] = supports[(i + 1) % supports.length];
    mb.beam([x, top - 0.11, z], [xx, top - 0.11, zz], [0, 1, 0], 0.05, 0.045);
  }
}

function stoneLanding(es: WalkEdge[]) {
  return es.some(e => e.style === "path") && !es.some(e => e.style === "deck");
}

function nodeMesh(world: World, mb: MeshBuilder, n: WalkNode, out: WalkBuild, seat: number, before?: World, pre?: NodePlan) {
  const top = n.y - seat;   // the surface of this post's own decking; see `platformSeats`
  const plan = pre ?? planNode(world, n);
  const { es } = plan;
  if (plan.skip) return;
  if (es.filter(e => e.style !== "rope" && e.rail).length >= 2) landingRails(world, mb, n, es);
  // A new branch can change the rails without changing the fixed pad beneath them.
  // In that case the live mesh already supplies the boards, piles and lantern.
  if (before && n.pad > 0 && before.nodes.get(n.id) === n) {
    const old = before.edgesOf(n.id);
    if (stoneLanding(old) === plan.stone && landingAngle(before, n, old) === landingAngle(world, n, es)) return;
  }
  if (plan.stone) {
    // Reuse the standing outline, including explicit pads and thresholds at house doors.
    const pts = plan.outline;
    if (!pts) return;
    const cx = pts.reduce((sum, p) => sum + p[0], 0) / pts.length;
    const cz = pts.reduce((sum, p) => sum + p[1], 0) / pts.length;
    for (let i = 0; i < pts.length; i++) {
      const [x, z] = pts[i], [xx, zz] = pts[(i + 1) % pts.length];
      const a: V3 = [x, top, z], b: V3 = [xx, top, zz];
      mb.paint(hexRGB("#d1af85"), M.stone);
      mb.tri([[cx, top, cz], a, b], [0, 1, 0]);
      stoneFace(world, mb, a, b, [(x + xx) / 2 - cx, 0, (z + zz) / 2 - cz]);
    }
    return;
  }
  const w = es.reduce((m, e) => Math.max(m, e.width), WALK_W);
  const deg = es.length;
  const ang = landingAngle(world, n, es);
  if (n.pad > 0) {
    // a square platform
    const c = Math.cos(ang), s = Math.sin(ang), P = n.pad;
    const nb = Math.max(2, Math.floor(P * 2 / 0.21));
    for (let i = 0; i < nb; i++) {
      const d = -P + (i + 0.5) * (2 * P / nb);
      mb.paint(hexRGB(DECK, 0.8 + hsh(i * 3.1 + n.x) * 0.3), M.plank);
      mb.beam([n.x + c * d - s * -P, top - 0.03, n.z + s * d + c * -P], [n.x + c * d - s * P, top - 0.03, n.z + s * d + c * P], [c, 0, s], P / nb - 0.012, 0.03);
    }
    for (const [i, j] of [[-1, -1], [1, -1], [1, 1], [-1, 1], [0, -1], [0, 1], [-1, 0], [1, 0]]) {
      if ((i === 0 || j === 0) && P < 1.4) continue;
      post(world, mb, n.x + c * i * (P - 0.08) - s * j * (P - 0.08), n.z + s * i * (P - 0.08) + c * j * (P - 0.08), n.y - 0.06, out, 0.085);
    }
    if (hsh(n.x * 1.7 + n.z * 2.3) < 0.8) lanternPost(mb, n.x + c * (P - 0.2) - s * (P - 0.2), n.z + s * (P - 0.2) + c * (P - 0.2), n.y, out);
    return;
  }
  if (plan.groundRope) return;
  const joint = plan.joint;
  if (joint === "through") return;
  if (joint === "bend") {
    const k = plan.kite!, y = top;
    mb.paint(hexRGB(DECK, 0.92), M.plank);
    mb.quad(k.map(([x, z]) => [x, y, z] as V3), [0, 1, 0]);
    mb.paint(hexRGB("#6b4a33"), M.plank);
    for (let i = 0; i < 4; i++) { const [a, b] = [k[i], k[(i + 1) % 4]]; mb.quad([[a[0], y, a[1]], [b[0], y, b[1]], [b[0], n.y - 0.06, b[1]], [a[0], n.y - 0.06, a[1]]], [(a[0] + b[0]) / 2 - n.x, 0, (a[1] + b[1]) / 2 - n.z]); }
    for (const i of [0, 2]) { const dx = n.x - k[i][0], dz = n.z - k[i][1], d = Math.hypot(dx, dz); post(world, mb, k[i][0] + dx / d * 0.08, k[i][1] + dz / d * 0.08, n.y - 0.06, out); }
    return;
  }
  if (joint === "square") {
    // a plain square of boards where walkways meet at right angles, laid across the first one
    const c = Math.cos(ang), s = Math.sin(ang), P = plan.half!;
    const nb = Math.max(2, Math.round(P * 2 / 0.21));
    for (let i = 0; i < nb; i++) {
      const d = -P + (i + 0.5) * (2 * P / nb);
      mb.paint(hexRGB(DECK, 0.8 + hsh(i * 3.1 + n.x) * 0.3), M.plank);
      mb.beam([n.x + c * d - s * -P, top - 0.03, n.z + s * d + c * -P], [n.x + c * d - s * P, top - 0.03, n.z + s * d + c * P], [c, 0, s], P / nb - 0.012, 0.03);
    }
    for (const [i, j] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) post(world, mb, n.x + c * i * (P - 0.02) - s * j * (P - 0.02), n.z + s * i * (P - 0.02) + c * j * (P - 0.02), n.y - 0.06, out);
    return;
  }
  if (joint === "landing") {
    if (es.some(e => e.style === "path")) {
      const pts = plan.outline;
      if (pts) fittedBoards(world, mb, n, pts, Math.cos(ang), Math.sin(ang), top, out);
      return;
    }
    // an octagonal landing, big enough that the decks coming in at sharp angles all reach it
    const R = plan.radius!;
    mb.paint(hexRGB(DECK, 0.95), M.plank);
    mb.cyl(n.x, n.z, n.y - 0.06, top, R, R, 8, true, ang + Math.PI / 8);
    mb.paint(hexRGB("#6b4a33"), M.plank);
    mb.cyl(n.x, n.z, n.y - 0.2, n.y - 0.06, R * 0.92, R * 0.92, 8, false, ang + Math.PI / 8);
    const np = R > 1.1 ? 8 : 4;
    for (let k = 0; k < np; k++) {
      const a = ang + Math.PI / np + k * 2 * Math.PI / np;
      post(world, mb, n.x + Math.cos(a) * R * 0.8, n.z + Math.sin(a) * R * 0.8, n.y - 0.06, out);
    }
    if (R > 1.1) post(world, mb, n.x, n.z, n.y - 0.06, out, 0.09);
    return;
  }
  if (deg === 1 || joint === "threshold") {
    const g = world.height(n.x, n.z);
    const ux = Math.cos(ang), uz = Math.sin(ang);
    const sx = -uz, sz = ux;
    const pts = plan.outline;
    if (pts) fittedBoards(world, mb, n, pts, ux, uz, top, out);
    if (doorOf(world, n)) return;
    // A fitted landing already has piles at its corners.
    if (!pts) for (const side of [-1, 1]) post(world, mb, n.x + sx * side * (w / 2 - 0.02) + ux * 0.1, n.z + sz * side * (w / 2 - 0.02) + uz * 0.1, n.y - 0.06, out);
    if (g < WATER_Y - 0.2) {
      // pier end: bollards, a ladder down to the water, often a lantern
      for (const side of [-1, 1]) {
        const x = n.x + sx * side * (w / 2 - 0.16) + ux * 0.18;
        const z = n.z + sz * side * (w / 2 - 0.16) + uz * 0.18;
        mb.paint(hexRGB("#3b332c"), M.metal);
        mb.cyl(x, z, n.y, n.y + 0.18, 0.07, 0.06, 7, false);
        mb.cyl(x, z, n.y + 0.18, n.y + 0.22, 0.1, 0.09, 7);
        for (let turn = 0; turn < 3; turn++) {
          const y = n.y + 0.045 + turn * 0.036;
          mb.paint(hexRGB("#b89a70", turn === 1 ? 0.8 : 1), M.cloth);
          mb.cyl(x, z, y, y + 0.031, 0.09, 0.085, 7);
        }
      }
      mb.paint(hexRGB("#6b4a33"), M.plank);
      const lx = n.x - ux * 0.05, lz = n.z - uz * 0.05;
      for (const side of [-1, 1]) mb.beam([lx + sx * side * 0.18, WATER_Y - 0.4, lz + sz * side * 0.18], [lx + sx * side * 0.18, n.y + 0.4, lz + sz * side * 0.18], [ux, 0, uz], 0.025, 0.025);
      for (let y = WATER_Y - 0.2; y < n.y + 0.3; y += 0.25) mb.beam([lx - sx * 0.18, y, lz - sz * 0.18], [lx + sx * 0.18, y, lz + sz * 0.18], [0, 1, 0], 0.015, 0.015);
      if (hsh(n.x * 3.7 + n.z * 1.1) < 0.7) lanternPost(mb, n.x + sx * (w / 2 - 0.12) + ux * 0.3, n.z + sz * (w / 2 - 0.12) + uz * 0.3, n.y, out);
    }
  }
}

export function lanternPost(mb: MeshBuilder, x: number, z: number, y: number, out: { lights: Light[] }) {
  mb.paint(hexRGB("#5a4231"), M.plank);
  mb.cyl(x, z, y - 0.05, y + 1.35, 0.045, 0.04, 6);
  mb.beam([x, y + 1.3, z], [x + 0.28, y + 1.3, z], [0, 0, 1], 0.025, 0.025);
  mb.paint(hexRGB("#2e2a26"), M.metal);
  mb.box([x + 0.18, y + 1.12, z - 0.08], [x + 0.34, y + 1.15, z + 0.08]);
  mb.paint(hexRGB("#ffd08a"), M.lamp);
  mb.box([x + 0.2, y + 0.95, z - 0.06], [x + 0.32, y + 1.12, z + 0.06]);
  out.lights.push({ x: x + 0.26, y: y + 1.0, z, r: 3.0, i: 0.85 });
}
