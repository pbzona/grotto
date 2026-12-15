import { grottoTieAt, throughPath, pathTrim, type World, type WalkEdge, type WalkNode } from "./world.ts";
import { doorOf } from "./house-model.ts";
import { WALK_W, isStairs, ropeSag, MAX_STAIR } from "./walkway-rules.ts";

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
  if (es.some(e => e.style === "path")) return throughPath(world, n, es) ? "through" : "landing";
  if (straight) return "through";
  const q = Math.PI / 2;
  const square = dirs.every(d => { const r = (((d - dirs[0]) % q) + q) % q; return Math.min(r, q - r) <= SQUARE; });
  if (square) return "square";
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
export const jointHalf = (world: World, n: WalkNode) => world.edgesOf(n.id).reduce((m, e) => Math.max(m, e.width), WALK_W) / 2;


/** A narrow fork makes the inner boards overlap. Flights need nearly a right angle,
 * and must fit the actual rise between the two level landings, not the post centres. */
export function junctionProblem(world: World, ids: Iterable<string>, before?: World): string | null {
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
      if (profile.stairs && rise > MAX_STAIR * run + 1e-6 && rise > previousGrade(e) * run + 1e-6)
        return "Too steep between landings — lengthen the stairs or lower the high end";
    }
  }
  return null;
}
