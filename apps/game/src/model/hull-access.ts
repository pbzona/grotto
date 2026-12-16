import { propOpt, WATER_Y, DECK_Y, N, type Prop, type World } from "./world.ts";
import { hullDims, HULL_OPTS } from "./shop-rules.ts";
import { rng } from "./random.ts";
import type { WalkTarget } from "./world-ops.ts";
import { defaultDeckY } from "./walkway-rules.ts";

type Point = { x: number; y: number; z: number };
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.z - b.z);

export function tavernTie(w: World, x: number, z: number, reach = 0.06) {
  for (const p of w.props.values()) if (p.type === "hull" && Math.hypot(x - p.x, z - p.z) < 7) {
    const { footLx, dz } = hullPlan(p), c = Math.cos(p.rot), s = Math.sin(p.rot);
    const dx = x - p.x, dzWorld = z - p.z;
    if (Math.hypot(dx * c + dzWorld * s - footLx, dzWorld * c - dx * s - dz) < reach) return p;
  }
}

export function tavernAt(w: World, x: number, z: number, reach = 1.4) {
  const p = tavernTie(w, x, z, reach);
  return p && hullAccess(w, p).landing;
}

/** Routes run outwards from the stair. Round an end only when approaching from starboard. */
export function boardingRoutes(w: World, p: Prop) {
  const { landing, at, len, wid, footLx } = hullAccess(w, p);
  const corner = (x: number, z: number) => {
    const q = at(x, z);
    return { ...q, y: defaultDeckY(w, q.x, q.z) };
  };
  const routes: { points: Point[]; join: Point; target: WalkTarget; length: number }[] = [];
  function offer(join: Point, target: WalkTarget, via = 0) {
    const side = (join.x - p.x) * Math.cos(p.rot) + (join.z - p.z) * Math.sin(p.rot);
    const around = side > wid / 2;
    if (distance(join, landing) > (around ? 12 : 7)) return;
    if (via && !around) return;
    for (const end of via ? [via] : around ? [-1, 1] : [0]) {
      const z = end * (len / 2 + 1);
      const points = [landing];
      if (end) {
        points.push(corner(footLx, z));
        const far = corner(wid / 2 + 1.1, z);
        if (distance(far, join) > 0.9 && Math.abs((join.x - far.x) * Math.sin(p.rot) - (join.z - far.z) * Math.cos(p.rot)) > 0.6) points.push(far);
      }
      let length = 0;
      for (let i = 0; i < points.length; i++) length += distance(points[i], points[i + 1] ?? join);
      if (length > 0.65 && length < 16) routes.push({ points, join, target, length });
    }
  }
  for (const n of w.nodes.values()) if (distance(n, landing) < 12 && w.edgesOf(n.id).some(e => !e.tavern)) offer(n, { kind: "node", id: n.id });
  for (const e of w.edges.values()) {
    if (e.style === "rope" || e.tavern) continue;
    const a = w.nodes.get(e.a)!, b = w.nodes.get(e.b)!;
    const dx = b.x - a.x, dz = b.z - a.z, d2 = dx * dx + dz * dz;
    if (d2 < 2.25) continue;
    for (const end of [0, -1, 1]) {
      const q = end ? at(wid / 2 + 1.1, end * (len / 2 + 1)) : landing;
      const inset = Math.max(0.09, 0.75 / Math.sqrt(d2));
      const t = Math.max(inset, Math.min(1 - inset, ((q.x - a.x) * dx + (q.z - a.z) * dz) / d2));
      offer({ x: a.x + dx * t, z: a.z + dz * t, y: a.y + (b.y - a.y) * t }, { kind: "edge", id: e.id, t }, end);
    }
  }
  return routes.sort((a, b) => a.length - b.length);
}

/** Reject intersections away from the intended join, including the width of a landing. */
export function clearApproach(w: World, points: Point[], join: Point, target: WalkTarget) {
  for (let i = 0; i < points.length; i++) {
    const a = points[i], b = points[i + 1] ?? join;
    const d = distance(a, b);
    if (d < 0.65) return false;
    const count = Math.ceil(d / 0.2);
    for (let k = 0; k <= count; k++) {
      const t = k / count, x = a.x + (b.x - a.x) * t, z = a.z + (b.z - a.z) * t;
      if (Math.min(x, z, N - x, N - z) < 0.55 || w.houseAt(x, z, 0.65)) return false;
      if (w.height(x, z) > a.y + (b.y - a.y) * t + 0.02) return false;
      for (const p of w.props.values()) if (Math.hypot(p.x - x, p.z - z) < (p.type === "sloop" ? 1.8 : 0.85)) return false;
      for (const e of w.edges.values()) {
        if (i === points.length - 1 && (target.kind === "edge" ? e.id === target.id : target.kind === "node" && (e.a === target.id || e.b === target.id))) continue;
        const u = w.nodes.get(e.a)!, v = w.nodes.get(e.b)!;
        const dx = v.x - u.x, dz = v.z - u.z;
        const f = Math.max(0, Math.min(1, ((x - u.x) * dx + (z - u.z) * dz) / (dx * dx + dz * dz || 1)));
        if (Math.hypot(x - u.x - f * dx, z - u.z - f * dz) < 0.5 + e.width / 2 || Math.hypot(x - u.x, z - u.z) < 0.5 + u.pad / 2 || Math.hypot(x - v.x, z - v.z) < 0.5 + v.pad / 2) return false;
      }
    }
  }
  return true;
}

const bound = (x: number) => Math.min(N - 0.01, Math.max(0.01, x));
const H = (w: World, x: number, z: number) => w.height(bound(x), bound(z));

/** Ground-fitted pose: pitch follows the beach, roll cants toward the low side, the keel beds into the sand. */
export function hullPose(w: World, p: Prop) {
  const { len, wid, dep } = hullDims(p);
  const r = rng(p.seed + 0.77);
  const c = Math.cos(p.rot), s = Math.sin(p.rot);
  const G = (lx: number, lz: number) => H(w, p.x + lx * c - lz * s, p.z + lx * s + lz * c);
  const gB = G(0, len * 0.4), gS = G(0, -len * 0.4), gP = G(-wid * 0.45, 0), gR = G(wid * 0.45, 0);
  const gs: number[] = []; for (let k = -2; k <= 2; k++) for (const lx of [-wid * 0.3, 0, wid * 0.3]) gs.push(G(lx, k * len * 0.18));
  const mean = gs.reduce((a, b) => a + b, 0) / gs.length;
  const pitch = Math.max(-0.2, Math.min(0.2, Math.atan2(gB - gS, len * 0.8))) + (r() - 0.5) * 0.05;
  const side = Math.atan2(gR - gP, wid * 0.9);
  const cant = (r() < 0.5 ? -1 : 1) * (0.06 + r() * 0.1);
  const roll = Math.max(-0.28, Math.min(0.28, side * 0.8 + cant));
  const keel = Math.max(mean - dep * 0.3, WATER_Y - dep * 0.6);
  return { pitch, roll, y0: keel + dep, len, wid, dep };
}

/** Local dimensions are independent of beach height. Invert this offset to
 * seat the stair on a pier without moving the player's existing graph. */
export function hullPlan(p: Pick<Prop, "seed" | "opts">) {
  const { wid, len } = hullDims(p);
  const cabin = propOpt(p, "cabin", HULL_OPTS.cabin);
  const cw = wid * 0.37;
  const [cz0, cz1, ch] = cabin === "stern" ? [-len * 0.42, -len * 0.04, 1.8] : cabin === "tall" ? [-len * 0.28, len * 0.22, 2.35] : [-len * 0.32, len * 0.3, 1.25];
  const base = 0.13, ry = base + ch, czm = (cz0 + cz1) / 2;
  const dz = cabin === "stern" ? cz1 - 0.8 : propOpt(p, "annex", HULL_OPTS.annex) === "none" ? czm + 0.3 : -1.15;
  const footLx = -wid / 2 - 1.65;
  return { cw, cz0, cz1, ch, base, ry, czm, dz, footLx };
}

export function hullAccess(w: World, p: Prop) {
  const pose = hullPose(w, p), { pitch, roll, y0 } = pose;
  const plan = hullPlan(p), { cw, cz0, cz1, base, dz, footLx } = plan;
  const threshold = y0 + (cw * Math.abs(Math.sin(roll)) + base * Math.cos(roll)) * Math.cos(pitch)
    + Math.max(cz0 * Math.sin(pitch), cz1 * Math.sin(pitch));
  const c = Math.cos(p.rot), s = Math.sin(p.rot);
  const at = (x: number, z: number) => ({ x: p.x + x * c - z * s, z: p.z + x * s + z * c });
  const foot = at(footLx, dz);
  const ground = H(w, foot.x, foot.z);
  let y = Math.max(DECK_Y, ground + 0.2, threshold - 1.1);
  for (const n of w.nodes.values()) {
    if (Math.abs(n.x - foot.x) > 0.01 || Math.abs(n.z - foot.z) > 0.01) continue;
    if (n.y >= Math.max(WATER_Y + 0.1, ground - 0.02, threshold - 1.45) && n.y <= threshold + 0.25 && w.edgesOf(n.id).length) y = n.y;
  }
  return { ...pose, ...plan, threshold, at, landing: { ...foot, y } };
}
