import { WATER_Y, N, grottoTieAt, pathTrim, type World, type WalkEdge, type WalkNode } from "./world.ts";
import { MeshBuilder, M, hexRGB, hsh, scl, lerp3, type V3 } from "./mesh.ts";
import { doorOf, type Light } from "./houses.ts";

/**
 * The walkway network: nodes joined by edges. One system covers docks and piers on posts, beach
 * boardwalks, ramps, stairs up the cliffs (any steep edge becomes a staircase) and rope bridges
 * (rope-style edges sag between tall end posts). Junctions get rounded landings; dead ends over
 * water get bollards, a ladder and often a lantern.
 */

import { WALK_W, isStairs, ropeSag } from "./walkway-rules.ts";
export { WALK_W, defaultDeckY, slopeOf, isStairs, MAX_STAIR, clampStair } from "./walkway-rules.ts";
const DECK = "#a58461", TAR = "#4c3b2e";
export interface WalkBuild { lights: Light[]; foam: { x: number; z: number; r: number }[] }

const OCT = Math.cos(Math.PI / 8);
/** Smallest angle (radians) between the walkways meeting at a post; π when fewer than two meet. */
export function junctionAngle(world: World, n: WalkNode) {
  const dirs: number[] = [];
  for (const e of world.edgesOf(n.id)) { const o = world.nodes.get(e.a === n.id ? e.b : e.a); if (o) dirs.push(Math.atan2(o.z - n.z, o.x - n.x)); }
  let m = Math.PI;
  for (let i = 0; i < dirs.length; i++) for (let j = i + 1; j < dirs.length; j++) { let d = Math.abs(dirs[i] - dirs[j]) % (2 * Math.PI); if (d > Math.PI) d = 2 * Math.PI - d; m = Math.min(m, d); }
  return m;
}
/** How far walkways stop short of a junction so their decks don't overlap: grows as the angle between them closes. */
export function junctionTrim(world: World, n: WalkNode) {
  const es = world.edgesOf(n.id);
  const hw = es.reduce((m, e) => Math.max(m, e.width), 0.6) / 2;
  if (es.length < 2) return 0;
  const th = Math.max(0.2, junctionAngle(world, n));
  return Math.min(1.9, Math.max(hw * 0.55, hw / Math.tan(th / 2) + 0.12));
}
/**
 * How walkways meet at a post: "through" when one runs straight on (no platform, the decks just join),
 * "square" when they meet at right angles (a plain square of decking), "landing" for anything else.
 */
export type Joint = "end" | "through" | "threshold" | "square" | "bend" | "landing";
const THROUGH = (20 * Math.PI) / 180, SQUARE = (8 * Math.PI) / 180, BEND = (110 * Math.PI) / 180;
export function jointOf(world: World, n: WalkNode): Joint {
  const es = world.edgesOf(n.id);
  if (es.length < 2) return "end";
  const dirs: number[] = [];
  for (const e of es) { const o = world.nodes.get(e.a === n.id ? e.b : e.a); if (o) dirs.push(Math.atan2(o.z - n.z, o.x - n.x)); }
  if (dirs.length < 2) return "end";
  if (es.some(e => e.style === "rope")) return "landing";
  const straight = dirs.length === 2 && junctionAngle(world, n) >= Math.PI - THROUGH;
  // A house snapped beside a run needs a short level opening between its two rails.
  if (straight && doorOf(world, n)) return "threshold";
  if (es.some(e => e.style === "path")) return "landing";
  if (straight) return "through";
  const q = Math.PI / 2;
  const square = dirs.every(d => { const r = (((d - dirs[0]) % q) + q) % q; return Math.min(r, q - r) <= SQUARE; });
  if (square) return "square";
  // a gentle turn gets a mitred corner; anything sharper, or several walkways at odd angles, meet on a landing
  return dirs.length === 2 && junctionAngle(world, n) >= BEND ? "bend" : "landing";
}
/** The mitred corner piece at a bend: inner mitre point, the two outer deck corners and the outer point between them. */
function bendKite(world: World, n: WalkNode) {
  const es = world.edgesOf(n.id), hw = jointHalf(world, n);
  const [p, q] = es.map(e => world.nodes.get(e.a === n.id ? e.b : e.a)!);
  const la = Math.hypot(p.x - n.x, p.z - n.z), lb = Math.hypot(q.x - n.x, q.z - n.z);
  const ua = [(p.x - n.x) / la, (p.z - n.z) / la], ub = [(q.x - n.x) / lb, (q.z - n.z) / lb];
  const th = junctionAngle(world, n), t = hw / Math.tan(th / 2), m = hw / Math.sin(th / 2);
  const bl = Math.hypot(ua[0] + ub[0], ua[1] + ub[1]), b = [(ua[0] + ub[0]) / bl, (ua[1] + ub[1]) / bl];
  const outer = (u: number[]) => { const sx = -u[1], sz = u[0], k = sx * b[0] + sz * b[1] > 0 ? -1 : 1; return [n.x + u[0] * t + sx * hw * k, n.z + u[1] * t + sz * hw * k]; };
  return { t, pts: [[n.x + b[0] * m, n.z + b[1] * m], outer(ua), [n.x - b[0] * m, n.z - b[1] * m], outer(ub)] };
}
function groundRopeJoint(world: World, n: WalkNode) {
  const es = world.edgesOf(n.id);
  return n.pad <= 0 && es.length >= 2 && es.every(e => e.style === "rope") && n.y - world.height(n.x, n.z) < 0.3;
}

export function landingRadius(world: World, n: WalkNode) {
  const es = world.edgesOf(n.id);
  const w = es.reduce((m, e) => Math.max(m, e.width), 0.6);
  if (n.pad > 0) return n.pad;
  if (groundRopeJoint(world, n)) return w / 2;
  const j = jointOf(world, n);
  if (j === "through" || j === "square" || j === "bend" || j === "threshold") return (w / 2) * 1.14 / OCT;
  // A switchback needs a turning stone, not a plaza spanning the two flights.
  const compact = es.some(e => {
    const other = world.nodes.get(e.a === n.id ? e.b : e.a);
    return e.style === "path" || (e.style === "deck" && other && Math.abs(other.y - n.y) > 0.01);
  });
  const radius = (w / 2) * 1.14 / OCT;
  return compact ? w / (2 * OCT) : Math.max(radius, junctionTrim(world, n) + 0.12);
}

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
    nodeMesh(world, mb, n, out, seats.get(n.id) ?? 0);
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
  for (const id of affected) nodeMesh(next, mb, next.nodes.get(id)!, out, SEAT);
}

/**
 * Two decks overlapping at exactly the same height flicker (z-fighting). A post's own decking (platform,
 * landing, corner or door threshold) therefore sits a hair below the boards of the walkways that run onto it
 * and below a house's floor rim, and platforms that overlap each other take different levels. The steps are
 * a centimetre or so: enough for the depth buffer at any zoom, too small to see.
 */
const SEAT = 0.012, SEAT_STEP = 0.008;
function platformSeats(world: World) {
  const placed: { n: WalkNode; r: number; level: number }[] = [];
  const seats = new Map<string, number>();
  for (const n of world.nodes.values()) {
    const r = platformReach(world, n);
    if (r <= 0) continue;
    const taken = new Set<number>();
    for (const p of placed) if (Math.abs(p.n.y - n.y) < 0.1 && Math.hypot(p.n.x - n.x, p.n.z - n.z) < p.r + r) taken.add(p.level);
    let level = 0;
    while (taken.has(level)) level++;
    placed.push({ n, r, level });
    seats.set(n.id, SEAT + level * SEAT_STEP);
  }
  return seats;
}
/** How far a post's own decking reaches from it; 0 when it lays none. Mirrors the cases in `nodeMesh`. */
function platformReach(world: World, n: WalkNode) {
  const es = world.edgesOf(n.id);
  if ((!es.length && n.pad <= 0) || grottoTieAt(world, n.x, n.z)) return 0;
  if (n.pad > 0) return n.pad * Math.SQRT2;
  if (groundRopeJoint(world, n)) return 0;
  const joint = jointOf(world, n);
  if (joint === "through") return 0;
  if (joint === "bend") return Math.max(...bendKite(world, n).pts.map(([x, z]) => Math.hypot(x - n.x, z - n.z)));
  if (joint === "square") return jointHalf(world, n) * Math.SQRT2;
  if (joint === "landing") return landingRadius(world, n);
  const door = doorOf(world, n);
  return door ? Math.hypot(Math.max(0.05, door.hit.d), jointHalf(world, n)) : 0;
}

/**
 * The outline, seen from above, of the decking a post lays itself, or null when it lays none (the
 * walkways running through it carry the deck). Mirrors the cases in `nodeMesh`.
 */
export function platformOutline(world: World, n: WalkNode): [number, number][] | null {
  const es = world.edgesOf(n.id);
  if (!es.length && n.pad <= 0) return null;
  const turned = (cx: number, cz: number, half: number, c: number, s: number): [number, number][] =>
    [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => [cx + (c * i - s * j) * half, cz + (s * i + c * j) * half]);
  // tied on to a grotto quay: the quay is the landing
  const tie = grottoTieAt(world, n.x, n.z);
  if (tie) return turned(tie.x, tie.z, tie.half, Math.cos(tie.rot), Math.sin(tie.rot));
  const o = es.map(e => world.nodes.get(e.a === n.id ? e.b : e.a)).find(Boolean);
  const ang = o ? Math.atan2(o.z - n.z, o.x - n.x) : 0, c = Math.cos(ang), s = Math.sin(ang);
  if (n.pad > 0) return turned(n.x, n.z, n.pad, c, s);
  if (groundRopeJoint(world, n)) return null;
  const joint = jointOf(world, n);
  if (joint === "through") return null;
  if (joint === "bend") return bendKite(world, n).pts as [number, number][];
  if (joint === "square") return turned(n.x, n.z, jointHalf(world, n), c, s);
  if (joint === "landing") {
    const R = landingRadius(world, n);
    return Array.from({ length: 8 }, (_, k) => { const a = ang + Math.PI / 8 + k * Math.PI / 4; return [n.x + Math.cos(a) * R, n.z + Math.sin(a) * R] as [number, number]; });
  }
  const door = doorOf(world, n);
  if (!door) return null;
  // A side door fills the strip across the run as well as the last few centimetres to the wall.
  const [nx, nz] = door.line.n, hw = Math.max(...es.map(e => e.width)) / 2, d = Math.max(0.05, door.hit.d);
  const outer = joint === "threshold" ? hw : 0;
  const at = (along: number, out: number): [number, number] => [n.x + nx * out + nz * along, n.z + nz * out - nx * along];
  return [at(hw, outer), at(-hw, outer), at(-hw, -d), at(hw, -d)];
}

/** A piece of walkway something can stand on: its outline from above, and the plane of its top (height `y` at (x, z), sloping by gx, gz). */
export interface Deck { pts: [number, number][]; x: number; z: number; y: number; gx: number; gz: number }
const within = (pts: [number, number][], x: number, z: number) => {
  let hit = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [ax, az] = pts[i], [bx, bz] = pts[j];
    if (az > z !== bz > z && x < ax + (bx - ax) * (z - az) / (bz - az)) hit = !hit;
  }
  return hit;
};
const deckY = (d: Deck, x: number, z: number) => d.y + d.gx * (x - d.x) + d.gz * (z - d.z);
/**
 * The boards of the walkways as flat pieces: every stretch of decking and every post's platform.
 * Rope bridges and stairs carry people but nothing stands on them. `near` skips whatever is too
 * far from that point to matter.
 */
export function decks(world: World, near?: { x: number; z: number }): Deck[] {
  const out: Deck[] = [];
  for (const n of world.nodes.values()) {
    if (near && Math.max(Math.abs(n.x - near.x), Math.abs(n.z - near.z)) > Math.max(6, n.pad * 1.5)) continue;
    const pts = platformOutline(world, n);
    if (pts) out.push({ pts, x: n.x, z: n.z, y: n.y, gx: 0, gz: 0 });
  }
  for (const e of world.edges.values()) {
    const A = world.nodes.get(e.a), B = world.nodes.get(e.b);
    if (!A || !B || e.style === "rope") continue;
    const reach = e.width / 2 + 1;
    if (near && (near.x < Math.min(A.x, B.x) - reach || near.x > Math.max(A.x, B.x) + reach || near.z < Math.min(A.z, B.z) - reach || near.z > Math.max(A.z, B.z) + reach)) continue;
    const dx = B.x - A.x, dz = B.z - A.z, L = Math.hypot(dx, dz);
    if (L < 0.05) continue;
    const ux = dx / L, uz = dz / L, hw = e.width / 2;
    const at = (d: number, off: number): [number, number] => [A.x + ux * d - uz * off, A.z + uz * d + ux * off];
    const { breaks, yAt, stairs } = walkProfile(world, e, A, B);
    if (stairs) continue;
    for (let i = 1; i < breaks.length; i++) {
      const a = breaks[i - 1], b = breaks[i], [x, z] = at(a, 0), y = yAt(a);
      const k = (yAt(b) - y) / (b - a);
      out.push({ pts: [at(a, -hw), at(b, -hw), at(b, hw), at(a, hw)], x, z, y, gx: k * ux, gz: k * uz });
    }
  }
  return out;
}
/** The top of the highest deck over (x, z), or -Infinity where there is none. */
export function deckAt(world: World, x: number, z: number) {
  let y = -Infinity;
  for (const d of decks(world, { x, z })) if (within(d.pts, x, z)) y = Math.max(y, deckY(d, x, z));
  return y;
}
/** Where a ray from `o` along `dir` first comes down onto a deck, with its distance `t` along the ray. */
export function deckHit(world: World, o: { x: number; y: number; z: number }, dir: { x: number; y: number; z: number }) {
  let best: { x: number; y: number; z: number; t: number } | null = null;
  for (const d of decks(world)) {
    const fall = dir.y - d.gx * dir.x - d.gz * dir.z;
    if (fall > -1e-6) continue;   // level with the boards, or looking up at them from below
    const t = (deckY(d, o.x, o.z) - o.y) / fall;
    if (t <= 0 || (best && t >= best.t)) continue;
    const x = o.x + dir.x * t, z = o.z + dir.z * t;
    if (within(d.pts, x, z)) best = { x, y: o.y + dir.y * t, z, t };
  }
  return best;
}

/** Where the deck from n toward `to` reaches the edge of a grotto quay n sits on (null if n isn't on one). */
function quayTrim(world: World, n: WalkNode, to: WalkNode | undefined) {
  const t = grottoTieAt(world, n.x, n.z); if (!t) return null;
  if (t.legacy || !to) return 0;
  const L = Math.hypot(to.x - n.x, to.z - n.z) || 1, ux = (to.x - n.x) / L, uz = (to.z - n.z) / L;
  const c = Math.cos(t.rot), s = Math.sin(t.rot), a = Math.abs(ux * c + uz * s), b = Math.abs(-ux * s + uz * c);
  return t.half / Math.max(a, b, 1e-3) - 0.03;
}

function trimFor(world: World, n: WalkNode, w: number, e?: WalkEdge) {
  const q = quayTrim(world, n, e && world.nodes.get(e.a === n.id ? e.b : e.a));
  if (q !== null) return q;
  if (n.pad > 0) return n.pad * 0.92;
  if (groundRopeJoint(world, n)) return 0;
  const j = jointOf(world, n);
  // running straight on: the decks overrun the post a touch so a slight kink leaves no gap
  if (j === "through") return -(w / 2) * Math.tan((Math.PI - junctionAngle(world, n)) / 2) - 0.01;
  if (j === "threshold") return w * 0.42;
  if (j === "square") return jointHalf(world, n) - 0.01;
  if (j === "bend") return bendKite(world, n).t - 0.01;
  if (j === "landing") return Math.min(landingRadius(world, n) * OCT - 0.05, Math.max((w / 2) * 0.55, junctionTrim(world, n)));
  return 0;
}

/** Distance along A→B is horizontal. Landings are level, including on the low end of stairs.
 * Mesh, standing planes and walkers share the same profile; walkers smooth over individual risers. */
export function walkProfile(world: World, e: WalkEdge, A: WalkNode, B: WalkNode) {
  const L = Math.hypot(B.x - A.x, B.z - A.z);
  const trim = (n: WalkNode) => e.style === "path" ? pathTrim(world, n, e.width, L) : trimFor(world, n, e.width, e);
  const ta = trim(A), tb = trim(B);
  // Two close corners must still leave space for the flight between them.
  const scale = ta + tb > L * 0.7 ? L * 0.7 / (ta + tb) : 1;
  const s0 = ta * scale, s1 = L - tb * scale, rise = B.y - A.y;
  const stairs = e.style !== "rope" && (isStairs(A, B) || Math.abs(rise) > (s1 - s0) * 0.42);
  const steps = stairs ? Math.max(2, Math.ceil(Math.abs(rise) / 0.21)) : 0;
  const sag = e.style === "rope" ? ropeSag(L, A.y, B.y) : 0;
  // Long boardwalks recover the original grade at midspan, away from each trimmed approach.
  const inset = Math.max(ta, tb);
  const recover = e.style === "deck" && !stairs && rise !== 0 && inset > 0 && Math.abs(rise) <= (L - 2 * inset) * 0.42;
  const breaks = recover ? [s0, L / 2, s1] : [s0, s1];
  const yAt = (d: number) => {
    if (d <= s0) return A.y;
    if (d >= s1) return B.y;
    let t = (d - s0) / (s1 - s0);
    if (recover) t = d < L / 2 ? (d - s0) / (L - 2 * s0) : 1 - (s1 - d) / (2 * s1 - L);
    return A.y + rise * t - sag * Math.sin(Math.PI * t);
  };
  return { s0, s1, yAt, stairs, steps, breaks, sag };
}
const jointHalf = (world: World, n: WalkNode) => world.edgesOf(n.id).reduce((m, e) => Math.max(m, e.width), WALK_W) / 2;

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
  const { s0, s1, yAt, stairs, steps, breaks, sag } = walkProfile(world, e, A, B);
  const tA = s0, tB = L - s1;
  const P = (d: number, off: number, y: number): V3 => [A.x + u[0] * d + s[0] * off, y, A.z + u[2] * d + s[2] * off];
  const r0 = hsh(e.id.length * 7.1 + A.x * 3.3 + B.z * 1.7);

  if (e.style === "rope") {
    const deckY = yAt;
    const ground = (d: number, off: number) => {
      const p = P(d, off, 0);
      return world.height(Math.min(N - 0.01, Math.max(0.01, p[0])), Math.min(N - 0.01, Math.max(0.01, p[2])));
    };
    const floating = (d: number) => deckY(d) - Math.max(ground(d, 0), ground(d, -hw * 0.85), ground(d, hw * 0.85)) > 0.28;
    const railY = (d: number, side: number) => Math.max(yAt(d) + 0.95 + Math.sin(Math.PI * (d - s0) / (s1 - s0)) * sag * 0.15, ground(d, side * hw * 0.85) + 0.85);
    const n = Math.max(2, Math.ceil((s1 - s0) / 0.3));
    for (let i = 0; i < n; i++) {
      const d = s0 + (i + 0.5) * (s1 - s0) / n;
      if (!floating(d - 0.1) || !floating(d) || !floating(d + 0.1)) continue;
      mb.paint(hexRGB(DECK, 0.85 + hsh(i * 3.7 + r0) * 0.25), M.plank);
      mb.beam(P(d, -hw * 0.85, deckY(d) - 0.03), P(d, hw * 0.85, deckY(d) - 0.03), u, 0.1, 0.025);
    }
    for (const side of [-1, 1]) {
      const off = side * hw * 0.85;
      for (const d of [s0, s1]) {
        const p = P(d, off, 0), g = ground(d, off);
        mb.paint(hexRGB(TAR), M.plank);
        mb.cyl(p[0], p[2], Math.min(g - 0.2, yAt(d) - 0.4), railY(d, side) + 0.1, 0.07, 0.06, 7);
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
        const d = s0 + (s1 - s0) * i / 6;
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
  const railOffset = hw - (path ? 0.075 : 0.02);
  for (let i = 0; i <= np; i++) {
    const d = postAt(i);
    // at a junction end the landing carries the deck, but a rope rail still needs a post to tie off to
    const endAtLanding = (i === 0 && tA > 0) || (i === np && tB > 0);
    if (endAtLanding && !rail) continue;
    // where a walkway runs straight on, the first of its two edges carries the shared pair of posts
    const endNode = i === 0 ? A : i === np ? B : null;
    if (endNode && (i === 0 ? tA : tB) < 0 && world.edgesOf(endNode.id)[0]?.id !== e.id) continue;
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

function nodeMesh(world: World, mb: MeshBuilder, n: WalkNode, out: WalkBuild, seat = 0) {
  const top = n.y - seat;   // the surface of this post's own decking; see `platformSeats`
  const es = world.edgesOf(n.id);
  if (!es.length && n.pad <= 0) return;
  // tied on to a grotto quay: the quay is the landing
  if (grottoTieAt(world, n.x, n.z)) return;
  if (es.some(e => e.style === "path")) {
    // Reuse the standing outline, including explicit pads and thresholds at house doors.
    const pts = platformOutline(world, n);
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
  const other = es.map(e => world.nodes.get(e.a === n.id ? e.b : e.a)).filter(Boolean) as WalkNode[];
  const ang = other.length ? Math.atan2(other[0].z - n.z, other[0].x - n.x) : 0;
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
  if (groundRopeJoint(world, n)) return;
  const joint = jointOf(world, n);
  if (joint === "through") return;
  if (joint === "bend") {
    const k = bendKite(world, n).pts, y = top;
    mb.paint(hexRGB(DECK, 0.92), M.plank);
    mb.quad(k.map(([x, z]) => [x, y, z] as V3), [0, 1, 0]);
    mb.paint(hexRGB("#6b4a33"), M.plank);
    for (let i = 0; i < 4; i++) { const [a, b] = [k[i], k[(i + 1) % 4]]; mb.quad([[a[0], y, a[1]], [b[0], y, b[1]], [b[0], n.y - 0.06, b[1]], [a[0], n.y - 0.06, a[1]]], [(a[0] + b[0]) / 2 - n.x, 0, (a[1] + b[1]) / 2 - n.z]); }
    for (const i of [0, 2]) { const dx = n.x - k[i][0], dz = n.z - k[i][1], d = Math.hypot(dx, dz); post(world, mb, k[i][0] + dx / d * 0.08, k[i][1] + dz / d * 0.08, n.y - 0.06, out); }
    return;
  }
  if (joint === "square") {
    // a plain square of boards where walkways meet at right angles, laid across the first one
    const c = Math.cos(ang), s = Math.sin(ang), P = jointHalf(world, n);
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
    // an octagonal landing, big enough that the decks coming in at sharp angles all reach it
    const R = landingRadius(world, n);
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
    // end posts
    for (const side of [-1, 1]) post(world, mb, n.x + sx * side * (w / 2 - 0.02) + ux * 0.1, n.z + sz * side * (w / 2 - 0.02) + uz * 0.1, n.y - 0.06, out);
    const door = doorOf(world, n);
    if (door) {
      // a door: the deck runs on to the wall as a threshold
      const [a, b, c, d] = platformOutline(world, n)!;
      const [nx, nz] = door.line.n, length = Math.hypot(a[0] - d[0], a[1] - d[1]);
      const nb = Math.max(1, Math.ceil(length / 0.21)), bw = length / nb;
      const at = (p: number[], q: number[], t: number): V3 => [p[0] + (q[0] - p[0]) * t, top - 0.03, p[1] + (q[1] - p[1]) * t];
      for (let i = 0; i < nb; i++) {
        const t = (i + 0.5) / nb;
        mb.paint(hexRGB(DECK, 0.8 + hsh(i * 4.3 + n.x * 2.1 + n.z) * 0.3), M.plank);
        mb.beam(at(a, d, t), at(b, c, t), [nx, 0, nz], bw / 2 - 0.012, 0.03);
      }
    } else if (g < WATER_Y - 0.2) {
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
