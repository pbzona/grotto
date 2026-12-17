import { tavernTie } from "./hull-access.ts";
import { shopDoorAt } from "./shop-rules.ts";
import { WATER_Y, landingAngle, squareDock, throughPath, pathTrim, type World, type WalkEdge, type WalkNode } from "./world.ts";
import { grottoTieAt } from "./grotto.ts";
import { doorOf, houseLayout } from "./house-model.ts";
import { WALK_W, needsSteps, ropeSag, MAX_STAIR } from "./walkway-rules.ts";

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
const THROUGH = (20 * Math.PI) / 180, BEND = (110 * Math.PI) / 180;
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
  if (es.some(e => e.style === "path")) {
    if (throughPath(world, n, es)) return "through";
    return es.some(e => e.style === "deck") && squareDock(world, n, es) ? "square" : "landing";
  }
  if (straight) return "through";
  if (squareDock(world, n, es)) return "square";
  // a gentle turn gets a mitred corner; anything sharper, or several walkways at odd angles, meet on a landing
  return dirs.length === 2 && junctionAngle(world, n) >= BEND ? "bend" : "landing";
}
/** The mitred corner piece at a bend: inner mitre point, the two outer deck corners and the outer point between them. */
export function bendKite(world: World, n: WalkNode) {
  const es = world.edgesOf(n.id), hw = jointHalf(world, n);
  const [p, q] = es.map(e => world.nodes.get(e.a === n.id ? e.b : e.a)!);
  const la = Math.hypot(p.x - n.x, p.z - n.z), lb = Math.hypot(q.x - n.x, q.z - n.z);
  const ua = [(p.x - n.x) / la, (p.z - n.z) / la], ub = [(q.x - n.x) / lb, (q.z - n.z) / lb];
  const th = junctionAngle(world, n), t = hw / Math.tan(th / 2), m = hw / Math.sin(th / 2);
  const bl = Math.hypot(ua[0] + ub[0], ua[1] + ub[1]), b = [(ua[0] + ub[0]) / bl, (ua[1] + ub[1]) / bl];
  const outer = (u: number[]) => { const sx = -u[1], sz = u[0], k = sx * b[0] + sz * b[1] > 0 ? -1 : 1; return [n.x + u[0] * t + sx * hw * k, n.z + u[1] * t + sz * hw * k]; };
  return { t, pts: [[n.x + b[0] * m, n.z + b[1] * m], outer(ua), [n.x - b[0] * m, n.z - b[1] * m], outer(ub)] };
}
export function groundRopeJoint(world: World, n: WalkNode) {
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

/** Where the deck from n toward `to` reaches the edge of a grotto quay n sits on (null if n isn't on one). */
function quayTrim(world: World, n: WalkNode, to: WalkNode | undefined) {
  const t = grottoTieAt(world, n.x, n.z); if (!t) return null;
  if (t.legacy || !to) return 0;
  const L = Math.hypot(to.x - n.x, to.z - n.z) || 1, ux = (to.x - n.x) / L, uz = (to.z - n.z) / L;
  const c = Math.cos(t.rot), s = Math.sin(t.rot), a = Math.abs(ux * c + uz * s), b = Math.abs(-ux * s + uz * c);
  return t.half / Math.max(a, b, 1e-3) - 0.03;
}

// The actual opening can be half a bay away from the snapped post.
function sillShift(world: World, n: WalkNode, door: NonNullable<ReturnType<typeof doorOf>>) {
  const { hit, line: { n: [nx, nz] } } = door;
  const bay = houseLayout(world, door.house).bays.find(b => b.kind === "door" && b.vi === hit.vi && b.side === hit.side && b.floor === hit.floor &&
    (n.x - b.a[0]) * nz - (n.z - b.a[1]) * nx >= -1e-6 && (n.x - b.b[0]) * nz - (n.z - b.b[1]) * nx <= 1e-6);
  return bay ? ((bay.a[0] + bay.b[0]) / 2 - n.x) * nz - ((bay.a[1] + bay.b[1]) / 2 - n.z) * nx : 0;
}

/** A compact boarding platform on a long, level, free pier. Derived rather
 * than stored as a pad so continuing the pier or adding a door releases it. */
function pierLanding(world: World, n: WalkNode, e: WalkEdge) {
  if (e.style !== "deck" || e.tavern || world.height(n.x, n.z) >= WATER_Y - 0.2) return 0;
  const other = world.nodes.get(e.a === n.id ? e.b : e.a);
  if (!other || Math.abs(n.y - other.y) > 0.05 || Math.hypot(other.x - n.x, other.z - n.z) < Math.max(4, 3 * e.width)) return 0;
  if (shopDoorAt(world, n.x, n.z, 0.3)) return 0;
  return e.width * 0.6;
}

function trimFor(world: World, n: WalkNode, w: number, e?: WalkEdge) {
  const q = quayTrim(world, n, e && world.nodes.get(e.a === n.id ? e.b : e.a));
  if (q !== null) return q;
  if (tavernTie(world, n.x, n.z)) return 0.39;
  if (n.pad > 0) return n.pad * 0.92;
  if (groundRopeJoint(world, n)) return 0;
  const j = jointOf(world, n);
  // running straight on: the decks overrun the post a touch so a slight kink leaves no gap
  if (j === "through") return -(w / 2) * Math.tan((Math.PI - junctionAngle(world, n)) / 2) - 0.01;
  // A side approach needs level room to turn and an opening in the handrail.
  // A head-on span already ends square to the sill; don't shorten its flight.
  if ((j === "end" || j === "threshold") && e?.style === "deck") {
    const door = doorOf(world, n), o = world.nodes.get(e.a === n.id ? e.b : e.a);
    if (!door && j === "end") return 2 * pierLanding(world, n, e);
    if (door && o) {
      const [nx, nz] = door.line.n, dx = o.x - n.x, dz = o.z - n.z;
      const along = (dx * nz - dz * nx) / (Math.hypot(dx, dz) || 1);
      const room = Math.abs(along) * Math.max(0.44, w * 0.42);
      return Math.abs(along) < 0.01 ? 0 : Math.max(room, along * sillShift(world, n, door) + 0.4 * Math.abs(along));
    }
  }
  if (j === "square") return jointHalf(world, n) - 0.01;
  if (j === "bend") return bendKite(world, n).t - 0.01;
  if (j === "landing") return Math.min(landingRadius(world, n) * OCT - 0.05, Math.max((w / 2) * 0.55, junctionTrim(world, n)));
  return 0;
}

/** A rope crossing starts hanging at the bank lips, not at the player's posts.
 * Sample the whole tread width: on a diagonal the uphill stringer reaches land first.
 * This is derived at rebuild time and never changes the terrain or saved graph. */
function ropeCrossing(world: World, a: WalkNode, b: WalkNode, width: number, s0: number, s1: number) {
  const length = Math.hypot(b.x - a.x, b.z - a.z), run = s1 - s0;
  if (run < 0.3 || !length) return null;
  const ux = (b.x - a.x) / length, uz = (b.z - a.z) / length;
  const count = Math.ceil(run / 0.12), step = run / count;
  const half = width * 0.425 + 0.03, across = Math.ceil(half / 0.15);
  const bank = Array.from({ length: count + 1 }, (_, i) => {
    const d = s0 + i * step, x = a.x + ux * d, z = a.z + uz * d;
    let high = -Infinity;
    for (let j = -across; j <= across; j++) {
      const offset = half * j / across;
      high = Math.max(high, world.height(x - uz * offset, z + ux * offset));
    }
    return high;
  });
  // Keep rope fences on solid ground and ramps down to a trail. A ravine or a
  // raised bridge needs continuous planks, even where the natural sag meets land.
  const gap = bank.some((g, i) => g < bank[0] + (bank[count] - bank[0]) * i / count - 0.45);
  if (!gap && Math.min(a.y - bank[0], b.y - bank[count]) < 0.3) return null;
  // A settled post can be slightly downhill of the rim. Find the last solid
  // sample before the drop, even when the post itself has daylight beneath it.
  const lip = (first: number, dir: number, y: number) => {
    let last = first;
    for (let i = first; i >= 0 && i <= count && bank[i] > y - 0.8; i += dir) {
      if (bank[i] > y - 0.32) last = i;
    }
    return last;
  };
  const left = lip(0, 1, a.y), right = lip(count, -1, b.y);
  if (right - left < 2) return null;
  const start = s0 + left * step, end = s0 + right * step;
  // Allow for the plank ends, rope thickness and terrain triangles between samples.
  // Spread any remaining high spot over the neighbouring boards rather than popping
  // a single board up. A ridge too tall to reach stays a ground-level rope trail.
  const heights = bank.map((g, i) => Math.max(g, bank[i - 1] ?? g, bank[i + 1] ?? g) + 0.14);
  let grade = 0.32;
  for (let i = 1; i < count; i++) {
    grade = Math.max(grade, (heights[i] - a.y) / (i * step), (heights[i] - b.y) / ((count - i) * step));
  }
  const drop = step * Math.min(grade, MAX_STAIR);
  for (let i = 1; i <= count; i++) heights[i] = Math.max(heights[i], heights[i - 1] - drop);
  for (let i = count - 1; i >= 0; i--) heights[i] = Math.max(heights[i], heights[i + 1] - drop);
  if (heights[0] > a.y + 0.04 || heights[count] > b.y + 0.04) return null;
  heights[0] = a.y; heights[count] = b.y;
  const ay = Math.max(a.y, heights[left]), by = Math.max(b.y, heights[right]);
  const sag = ropeSag(end - start, ay, by);
  const yAt = (d: number) => {
    const t = Math.max(0, Math.min(1, (d - start) / (end - start)));
    const q = Math.max(0, Math.min(count, (d - s0) / step)), i = Math.min(count - 1, Math.floor(q));
    const deck = q < left ? a.y + (ay - a.y) * q / left
      : q > right ? b.y + (by - b.y) * (count - q) / (count - right)
      : ay + (by - ay) * t - sag * Math.sin(Math.PI * t);
    return Math.max(deck, heights[i] + (heights[i + 1] - heights[i]) * (q - i));
  };
  return { start, end, sag, yAt };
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
  const stairs = needsSteps(e.style, Math.abs(rise), Math.min(L, s1 - s0));
  const steps = stairs ? Math.max(2, Math.ceil(Math.abs(rise) / 0.21)) : 0;
  const crossing = e.style === "rope" ? ropeCrossing(world, A, B, e.width, s0, s1) : null;
  const sag = crossing?.sag ?? (e.style === "rope" ? ropeSag(s1 - s0, A.y, B.y) : 0);
  // Long boardwalks recover the original grade at midspan, away from each trimmed approach.
  const inset = Math.max(ta, tb);
  const recover = e.style === "deck" && !stairs && rise !== 0 && inset > 0 && Math.abs(rise) <= (L - 2 * inset) * 0.42;
  const breaks = recover ? [s0, L / 2, s1] : [s0, s1];
  const yAt = (d: number) => {
    if (d <= s0) return A.y;
    if (d >= s1) return B.y;
    if (crossing) return crossing.yAt(d);
    let t = (d - s0) / (s1 - s0);
    if (recover) t = d < L / 2 ? (d - s0) / (L - 2 * s0) : 1 - (s1 - d) / (2 * s1 - L);
    return A.y + rise * t - sag * Math.sin(Math.PI * t);
  };
  return { s0, s1, yAt, stairs, steps, breaks, sag, crossing };
}
type Point = [number, number];

/** Convex envelope of a sill and one or two approach cross-sections. */
function hull(pts: Point[]) {
  const half = (points: Point[]) => {
    const chain: Point[] = [];
    for (const p of points) {
      while (chain.length >= 2) {
        const a = chain[chain.length - 2], b = chain[chain.length - 1];
        if ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) > 1e-8) break;
        chain.pop();
      }
      chain.push(p);
    }
    chain.pop();
    return chain;
  };
  pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  return half(pts).concat(half(pts.reverse()));
}

/** Keep the positive side of a line, cutting across any straddling edges. */
export function clipOutline(pts: Point[], distance: (p: Point) => number) {
  const out: Point[] = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length], da = distance(a), db = distance(b);
    if (da >= -1e-7) out.push(a);
    if (Math.min(da, db) < -1e-7 && Math.max(da, db) > 1e-7) {
      const t = da / (da - db);
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
  }
  return out;
}

export const jointHalf = (world: World, n: WalkNode) => world.edgesOf(n.id).reduce((m, e) => Math.max(m, e.width), WALK_W) / 2;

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
  const tavern = tavernTie(world, n.x, n.z);
  if (tavern) return turned(n.x, n.z, 0.4, Math.cos(tavern.rot), Math.sin(tavern.rot));
  const ang = landingAngle(world, n, es), c = Math.cos(ang), s = Math.sin(ang);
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
  if (!door) {
    const half = es.length === 1 && pierLanding(world, n, es[0]);
    return half ? turned(n.x + half * c, n.z + half * s, half, c, s) : null;
  }
  const { hit, line: { n: [nx, nz] } } = door;
  const shift = sillShift(world, n, door);
  const pts: Point[] = [];
  for (const side of [-1, 1]) {
    const t = shift + side * 0.34;
    for (const depth of [0, 0.24]) pts.push([n.x + nz * t + nx * (depth - hit.d), n.z - nx * t + nz * (depth - hit.d)]);
  }
  // Join the full-width ends of the trimmed approaches, not a second deck over the walk.
  const cuts = [];
  for (const e of es) {
    const other = world.nodes.get(e.a === n.id ? e.b : e.a)!;
    const dx = other.x - n.x, dz = other.z - n.z, length = Math.hypot(dx, dz) || 1;
    const ux = dx / length, uz = dz / length, { s0 } = walkProfile(world, e, n, other);
    for (const off of [-e.width / 2, e.width / 2]) {
      for (const t of [0, s0]) pts.push([n.x + ux * t - uz * off, n.z + uz * t + ux * off]);
    }
    cuts.push(([x, z]: Point) => s0 - (x - n.x) * ux - (z - n.z) * uz);
  }
  let apron = clipOutline(hull(pts), ([x, z]) => hit.d + (x - n.x) * nx + (z - n.z) * nz);
  for (const cut of cuts) apron = clipOutline(apron, cut);
  return apron.length >= 3 ? apron : null;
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


/** A narrow fork makes the inner boards overlap. Flights need nearly a right angle,
 * and must fit the actual rise between the two level landings, not the post centres. */
export function junctionProblem(world: World, ids: Iterable<string>, before?: World, skipRise?: (e: WalkEdge, a: WalkNode, b: WalkNode) => boolean): string | null {
  // Older or generated flights may already be steep. Allow repairs, not a worse grade.
  const previousGrade = (e: WalkEdge) => {
    const old = before?.edges.get(e.id);
    if (!before || !old || old.a !== e.a || old.b !== e.b) return 0;
    const a = before.nodes.get(old.a)!, b = before.nodes.get(old.b)!;
    const p = walkProfile(before, old, a, b);
    return p.stairs ? Math.abs(a.y - b.y) / Math.max(1e-6, p.s1 - p.s0) : 0;
  };
  const checked = new Set<WalkEdge>();
  for (const id of ids) {
    const n = world.nodes.get(id);
    if (!n) continue;
    const legs = world.edgesOf(id).map(e => {
      const other = world.nodes.get(e.a === id ? e.b : e.a)!;
      const dx = other.x - n.x, dz = other.z - n.z;
      const profile = walkProfile(world, e, n, other);
      return { e, other, angle: Math.atan2(dz, dx), length: Math.hypot(dx, dz), profile };
    });
    for (const [i, leg] of legs.entries()) {
      for (let j = 0; j < i; j++) {
        const other = legs[j];
        const limit = leg.profile.stairs || other.profile.stairs ? 80 : 60;
        if (Math.cos(leg.angle - other.angle) > Math.cos(limit * Math.PI / 180) + 1e-6)
          return `Turn too tight — leave at least ${limit}° between spans`;
      }
    }
    for (const { e, length, profile, other } of legs) {
      if (checked.has(e)) continue;
      checked.add(e);
      const run = Math.min(length, profile.s1 - profile.s0);
      if (length < 0.3 - 1e-6) return "Posts too close — leave more room";
      const rise = Math.abs(n.y - other.y);
      if (profile.stairs && rise > MAX_STAIR * run + 1e-6 && rise > previousGrade(e) * run + 1e-6 && !skipRise?.(e, n, other))
        return "Too steep between landings — lengthen the stairs or lower the high end";
    }
  }
  return null;
}
