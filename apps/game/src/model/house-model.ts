import type { Rect } from "./schema.ts";
import { houseGround, houseFoundation } from "./house-foundation.ts";
import { passages, passageLift, type Passage } from "./passages.ts";
import { houseLocal, housePoint, houseVector, DOOR_REACH, nearWalls, FLOOR_H, PLINTH, WATER_Y, N, type World, type House, type Volume, type WalkNode } from "./world.ts";
import { rng, hsh } from "./random.ts";
import type { Home } from "./villagers.ts";

export { houseGround };

export interface Palette { name: string; wall: string; trim: string; roof: string }
export const PALETTES: Palette[] = [
  { name: "Apricot", wall: "#e6a676", trim: "#3f8783", roof: "#c0643f" },
  { name: "Bone", wall: "#eee0c0", trim: "#a24a31", roof: "#b85a3a" },
  { name: "Sage", wall: "#a7b38c", trim: "#c8923a", roof: "#b0603e" },
  { name: "Rust", wall: "#c06c47", trim: "#e9dcbc", roof: "#8f6f55" },
  { name: "Rose", wall: "#dc9c86", trim: "#3f6f8f", roof: "#c46a45" },
  { name: "Ochre", wall: "#d9a84e", trim: "#2e6a6c", roof: "#a8553a" },
  { name: "Seaglass", wall: "#86b3a4", trim: "#f0e4c6", roof: "#b8603f" },
  { name: "Lime", wall: "#f1ead8", trim: "#3f8783", roof: "#c96b43" },
];
export interface Bay { vi: number; side: number; floor: number; a: [number, number]; b: [number, number]; n: [number, number]; key: string; kind: "window" | "wall" | "door"; y0: number; blocked?: boolean }
export interface Layout { passages: Map<number, Passage>; base: number; gmin: number; gmax: number; over: boolean; stilts: boolean; plinth: boolean; rock: boolean; bays: Bay[]; lean: [number, number]; top: number; lived: boolean }

export const SIDES: [number, number][] = [[0, 1], [1, 0], [0, -1], [-1, 0]];
type WallLine = { a: [number, number]; b: [number, number]; n: [number, number] };
function worldLine(h: House, l: WallLine): WallLine {
  const a = housePoint(h, ...l.a), b = housePoint(h, ...l.b), n = houseVector(h, ...l.n);
  return { a: [a.x, a.z], b: [b.x, b.z], n: [n.x, n.z] };
}
export function sideLine(v: Rect, s: number, h?: House): WallLine {
  if (h?.frame) return worldLine(h, sideLine(v, s));
  switch (s) {
    case 0: return { a: [v.x0, v.z1], b: [v.x1, v.z1], n: [0, 1] };
    case 1: return { a: [v.x1, v.z1], b: [v.x1, v.z0], n: [1, 0] };
    case 2: return { a: [v.x1, v.z0], b: [v.x0, v.z0], n: [0, -1] };
    default: return { a: [v.x0, v.z0], b: [v.x0, v.z1], n: [-1, 0] };
  }
}
export const inside = (v: Volume, x: number, z: number) => x > v.x0 + 1e-3 && x < v.x1 - 1e-3 && z > v.z0 + 1e-3 && z < v.z1 - 1e-3;
export const vkind = (v: Volume) => v.kind ?? "room";

/** Storeys that have walls: a lookout's top storey is its open deck. */
export const walledFloors = (v: Volume) => vkind(v) === "lookout" ? Math.max(1, v.floors - 1) : v.floors;
/** Roof profile: t=0 at the eave, 1 at the ridge. Negative curve = upswept (concave) eaves. */
export const roofProfile = (t: number, curve: number) =>
  t + curve * 0.22 * Math.sin(Math.PI * t) + (curve < 0 ? -curve * 0.06 * (1 - t) * (1 - t) * (1 - t) : 0);

/** Vertical span [lo, hi] of a volume's roof at local point (x, z), or null if outside its roof footprint. */
export function roofHeightAt(v: Volume, yb: number, x: number, z: number, pad = 0.05): { lo: number; hi: number } | null {
  const kind = vkind(v);
  if (kind === "lookout") {
    const m = LOOKOUT_DECK + 0.25;
    if (x < v.x0 - m || x > v.x1 + m || z < v.z0 - m || z > v.z1 + m) return null;
    const r = lookoutRoof(v);
    return { lo: yb, hi: yb + r.posts + r.rise };
  }
  const roofType = kind === "tower" ? "hip" : v.roof;
  if (roofType === "flat") {
    if (x < v.x0 - pad || x > v.x1 + pad || z < v.z0 - pad || z > v.z1 + pad) return null;
    return { lo: yb - 0.14, hi: yb + 0.08 };
  }
  const w = v.x1 - v.x0, d = v.z1 - v.z0, alongX = v.ridgeX ?? w >= d;
  const cx = (v.x0 + v.x1) / 2, cz = (v.z0 + v.z1) / 2;
  const lenA = alongX ? w : d, span = alongX ? d : w, half = span / 2;
  const da = alongX ? x - cx : z - cz, dc = alongX ? z - cz : x - cx;
  const ov = v.overhang, endOv = ov * 0.7, rise = ridgeRise(v);
  let t: number;
  if (roofType === "gable") {
    if (Math.abs(da) > lenA / 2 + endOv + pad || Math.abs(dc) > half + ov + pad) return null;
    t = Math.max(0, Math.min(1, 1 - Math.abs(dc) / (half + ov)));
  } else if (roofType === "shed") {
    if (Math.abs(da) > lenA / 2 + endOv + pad || dc < -half - 0.05 - pad || dc > half + ov + pad) return null;
    t = Math.max(0, Math.min(1, (half + ov - dc) / (span + ov + 0.05)));
  } else {
    if (Math.abs(da) > lenA / 2 + ov + pad || Math.abs(dc) > half + ov + pad) return null;
    const ridgeHalf = Math.max(0, lenA / 2 - half);
    const tA = Math.abs(da) <= ridgeHalf ? 1 : Math.max(0, Math.min(1, (lenA / 2 + ov - Math.abs(da)) / (half + ov)));
    const tC = Math.max(0, Math.min(1, 1 - Math.abs(dc) / (half + ov)));
    t = Math.min(tA, tC);
  }
  return { lo: yb - 0.14, hi: yb + 0.08 + rise * roofProfile(t, v.curve) };
}

/** True when an adjoining volume's roof or gable intersects this bay's window/opening zone. */
function bayBlockedByRoof(
  h: House, vi: number, a: [number, number], b: [number, number], n: [number, number],
  y0: number, base: number, openings: Map<number, Passage>,
) {
  if (h.volumes.length < 2) return false;
  const bw = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (bw < 1e-4) return false;
  const ux = (b[0] - a[0]) / bw, uz = (b[1] - a[1]) / bw;
  const ow = Math.min(0.5, bw * 0.48);
  const s0 = Math.max(0, (bw - ow) / 2 - 0.08), s1 = Math.min(bw, (bw + ow) / 2 + 0.08);
  const winLo = y0 + 0.32, winHi = y0 + 0.98;
  for (let oi = 0; oi < h.volumes.length; oi++) {
    if (oi === vi) continue;
    const other = h.volumes[oi];
    const p = openings.get(oi);
    const yb = base + (p ? passageLift(p, base) : 0) + walledFloors(other) * FLOOR_H;
    for (const out of [0.06, 0.25]) {
      for (let i = 0; i <= 4; i++) {
        const s = s0 + (s1 - s0) * (i / 4);
        const span = roofHeightAt(other, yb, a[0] + ux * s + n[0] * out, a[1] + uz * s + n[1] * out);
        if (span && span.hi > winLo && span.lo < winHi) return true;
      }
    }
  }
  return false;
}

/** How far a pitched roof climbs from its seat on the walls to the ridge. A tower always wears a steep hip. */
export function ridgeRise(v: Volume) {
  const tower = vkind(v) === "tower", w = v.x1 - v.x0, d = v.z1 - v.z0;
  const span = (v.ridgeX ?? w >= d) ? d : w;
  return span * (v.roof === "shed" && !tower ? 0.42 : 0.5) * 0.95 * (tower ? Math.max(1.4, v.pitch) : v.pitch);
}
/** How far a lookout's deck oversails its walls. */
export const LOOKOUT_DECK = 0.35;
/** A lookout's pyramid roof: the posts that carry it above the deck, and its rise from their tops to the apex. */
export const lookoutRoof = (v: Volume) => ({ posts: FLOOR_H * 1.1, rise: (Math.max(v.x1 - v.x0, v.z1 - v.z0) + LOOKOUT_DECK * 2) * 0.55 });
/** Poles standing on an apex: a lookout's pennant and a tower's spire. */
export const PENNANT = 0.9, SPIRE = 0.5;
/** Project touching volumes onto a roof edge, measuring along sideLine even on reversed sides. */
function terraceJoins(h: House, v: Volume, side: number) {
  const { a, b, n } = sideLine(v, side);
  const along = (p: number[]) => (p[0] - a[0]) * n[1] - (p[1] - a[1]) * n[0];
  const length = along(b);
  const joins = [];
  for (const o of h.volumes) {
    if (o === v || o.floors < v.floors) continue;
    const opposite = sideLine(o, (side + 2) % 4);
    const gap = (opposite.a[0] - a[0]) * n[0] + (opposite.a[1] - a[1]) * n[1];
    if (Math.abs(gap) > 0.001) continue;
    const start = Math.max(0, along(opposite.b)), end = Math.min(length, along(opposite.a));
    if (end > start) joins.push({ start, end, taller: o.floors > v.floors });
  }
  return { length, joins };
}

/** Only the exposed drops need a railing. A same-level neighbour also interrupts the run. */
export function terraceLayout(h: House, v: Volume) {
  const margin = [];
  const edges: { side: number; start: number; end: number }[] = [];
  for (let side = 0; side < 4; side++) {
    const { length, joins } = terraceJoins(h, v, side);
    // Keep furniture out of the approach to upper-storey doors and window boxes.
    margin.push(joins.some(j => j.taller) ? 0.55 : 0);
    let start = 0;
    for (const join of joins.sort((a, b) => a.start - b.start)) {
      if (join.start > start) edges.push({ side, start, end: join.start });
      start = Math.max(start, join.end);
    }
    if (start < length) edges.push({ side, start, end: length });
  }
  const area = { x0: v.x0 + margin[3], x1: v.x1 - margin[1], z0: v.z0 + margin[2], z1: v.z1 - margin[0] };
  const x0 = area.x0 + 0.2, z0 = area.z0 + 0.2;
  const x1 = Math.min(area.x1 - 0.2, x0 + 1.8), z1 = Math.min(area.z1 - 0.2, z0 + 1.4);
  const awning = h.awning && x1 - x0 >= 0.5 && z1 - z0 >= 0.5 ? { x0, z0, x1, z1 } : null;
  return { edges, area, awning };
}

/** Height of the terrace awning poles above the wall top. */
export const AWNING_TOP = 1;
/**
 * Height above the house base of whatever its mesh builds over the middle of a volume: the ridge
 * or apex, a lookout's pennant, a tower's spire, a flat roof's deck or the awning shading it.
 * Anything placed over a roof (edit handles) starts from here, so it is never buried in it.
 */
export function roofTop(h: House, v: Volume) {
  const kind = vkind(v), walls = walledFloors(v) * FLOOR_H;
  if (kind === "lookout") { const r = lookoutRoof(v); return walls + r.posts + r.rise + PENNANT; }
  if (kind === "tower" || v.roof !== "flat") return walls + 0.06 + ridgeRise(v) + (kind === "tower" ? SPIRE : 0);
  // an awning near the middle shades it from most camera angles, so count its reach generously
  const a = h.awning && terraceLayout(h, v).awning, cx = (v.x0 + v.x1) / 2, cz = (v.z0 + v.z1) / 2, m = 0.6;
  const shaded = a && cx > a.x0 - m && cx < a.x1 + m && cz > a.z0 - m && cz < a.z1 + m;
  return walls + (shaded ? AWNING_TOP : 0.2);
}

/** Steepest drop a new or moved house may straddle: past this it hangs off a cliff on a pillar. */
export const MAX_SITE_DROP = 3;
/** How far the ground falls away across the footprint, counting water as the floor of the drop. */
export function siteDrop(world: World, h: House) {
  const { gmin, gmax } = houseGround(world, h);
  return gmax - Math.max(gmin, WATER_Y);
}

/** Doors forced by walkways ending against a wall: returns `vi:side:floor` → the points along the wall. */
export function walkDoors(world: World, h: House, base: number, openings = passages(world, h)): Map<string, number[]> {
  const out = new Map<string, number[]>();
  for (const n of world.nodes.values()) {
    if (!world.edgesOf(n.id).length) continue;
    const hit = nodeWall(h, n, base, openings);
    if (!hit) continue;
    const key = `${hit.vi}:${hit.side}:${hit.floor}`, list = out.get(key);
    if (list) list.push(hit.t); else out.set(key, [hit.t]);
  }
  return out;
}
/** How far out from a wall a walkway's post may stand and still open a door there (the deck runs on to the wall). */
export { DOOR_REACH, nearWalls } from "./world.ts";
const DOOR_INSET = 0.15;
/** The house wall a walkway post opens a door in, if any: the house, its floor height and the wall hit. */
export function doorOf(world: World, n: WalkNode) {
  for (const h of world.houses.values()) {
    if (!nearWalls(h, n.x, n.z)) continue;
    const base = h.benchY ?? houseFoundation(world, h).base;
    const hit = nodeWall(h, n, base, passages(world, h));
    if (hit) return { house: h, base, hit, line: sideLine(h.volumes[hit.vi], hit.side, h) };
  }
  return null;
}
/** A snapped front door still opens onto the lane beneath the projecting room. */
function wallCovered(h: House, vi: number, floor: number, x: number, z: number, openings?: Map<number, Passage>) {
  return h.volumes.some((other, i) => i !== vi && other.floors > floor && inside(other, x, z) &&
    !(floor === 0 && openings?.get(i)?.threshold));
}

export function nodeWall(h: House, n: WalkNode, base: number, openings?: Map<number, Passage>) {
  if (h.frame) n = { ...n, ...houseLocal(h, n.x, n.z) };
  let best: { vi: number; side: number; floor: number; t: number; d: number } | null = null;
  h.volumes.forEach((v, vi) => {
    if (openings?.has(vi)) return;
    for (let s = 0; s < 4; s++) {
      const L = sideLine(v, s);
      const dx = n.x - L.a[0], dz = n.z - L.a[1];
      const out = dx * L.n[0] + dz * L.n[1];
      if (out < -DOOR_INSET || out > DOOR_REACH + 1e-6) continue;
      const tx = L.b[0] - L.a[0], tz = L.b[1] - L.a[1], len = Math.hypot(tx, tz);
      const t = (dx * tx + dz * tz) / len;
      if (t < 0.25 || t > len - 0.25) continue;
      const f = Math.round((n.y - base) / FLOOR_H);
      if (f < 0 || f >= v.floors || Math.abs(n.y - (base + f * FLOOR_H)) > 0.5) continue;
      // not if that stretch of wall is inside another volume
      const px = L.a[0] + tx / len * t + L.n[0] * 0.05, pz = L.a[1] + tz / len * t + L.n[1] * 0.05;
      if (wallCovered(h, vi, f, px, pz, openings)) continue;
      if (!best || out < best.d) best = { vi, side: s, floor: f, t, d: out };
    }
  });
  return best as { vi: number; side: number; floor: number; t: number; d: number } | null;
}

/** Houses whose wall a walkway reaches: the door node for each, used to give the house villagers. */
export function villagerHomes(world: World): Home[] {
  const live = [...world.nodes.values()].filter(n => world.edgesOf(n.id).length).sort((a, b) => (a.id < b.id ? -1 : 1));
  const out: Home[] = [];
  for (const h of world.houses.values()) {
    const near = live.filter(n => nearWalls(h, n.x, n.z));
    if (!near.length) continue;
    const layout = houseLayout(world, h);
    const door = near.find(n => nodeWall(h, n, layout.base, layout.passages));
    if (door) out.push({ house: h.id, node: door.id, seed: h.seed, size: h.volumes.reduce((s, v) => s + v.floors, 0) >= 3 ? 2 : 1 });
  }
  return out;
}

/** The hanging lantern of every lookout, in world space: where the smugglers' signal shows. */
export function lookoutLanterns(world: World): { house: string; x: number; y: number; z: number }[] {
  const out: { house: string; x: number; y: number; z: number }[] = [];
  for (const h of world.houses.values()) {
    let base: number | null = null;
    for (const v of h.volumes) {
      if (vkind(v) !== "lookout") continue;
      base ??= houseLayout(world, h).base;
      const y = base + walledFloors(v) * FLOOR_H + lookoutRoof(v).posts - 0.35;
      out.push({ house: h.id, ...housePoint(h, (v.x0 + v.x1) / 2, (v.z0 + v.z1) / 2), y });
    }
  }
  return out.sort((a, b) => (a.house < b.house ? -1 : 1));
}

export function houseLayout(world: World, h: House, local = false): Layout {
  const foundation = houseFoundation(world, h), { base } = foundation;
  const r = rng(h.seed + 0.37);
  const lean: [number, number] = [(r() - 0.5) * 0.05, (r() - 0.5) * 0.05];
  const openings = passages(world, h);
  const doors = walkDoors(world, h, base, openings);
  const bays: Bay[] = [];
  let top = base;
  h.volumes.forEach((v, vi) => {
    const kind = vkind(v);
    const wallFloors = walledFloors(v);
    const passage = openings.get(vi), lift = passage ? passageLift(passage, base) : 0;
    top = Math.max(top, base + lift + v.floors * FLOOR_H);
    for (let f = passage ? 1 : 0; f < wallFloors; f++) for (let s = 0; s < 4; s++) {
      const L = sideLine(v, s);
      const tx = L.b[0] - L.a[0], tz = L.b[1] - L.a[1], len = Math.hypot(tx, tz);
      const ux = tx / len, uz = tz / len;
      // split the side into runs not covered by another volume of this house
      const seg = 0.25, ns = Math.round(len / seg);
      const open: boolean[] = [];
      for (let k = 0; k < ns; k++) {
        const c = (k + 0.5) * seg;
        const px = L.a[0] + ux * c + L.n[0] * 0.05, pz = L.a[1] + uz * c + L.n[1] * 0.05;
        open.push(!wallCovered(h, vi, f, px, pz, openings));
      }
      let k = 0;
      while (k < ns) {
        if (!open[k]) { k++; continue; }
        let e = k; while (e < ns && open[e]) e++;
        const r0 = k * seg, r1 = e * seg, rl = r1 - r0;
        const forced = (doors.get(`${vi}:${s}:${f}`) ?? []).filter(t => t >= r0 && t <= r1);
        let nb = Math.max(1, Math.round(rl / 1.15));
        // A centred path snap must open one central door, not two flanking the post.
        if (forced.some(t => Math.abs(t - (r0 + r1) / 2) < 1e-5) && nb % 2 === 0) {
          nb += rl / (nb + 1) >= 0.8 ? 1 : -1;
        }
        const bw = rl / nb;
        const doorBays = new Set(forced.map(t => Math.min(nb - 1, Math.floor((t - r0) / bw))));
        for (let b = 0; b < nb; b++) {
          const t0 = r0 + b * bw, t1 = t0 + bw;
          const slot = Math.round((t0 + t1));
          const key = `${s}:${f}:${slot}`;
          const a: [number, number] = [L.a[0] + ux * t0, L.a[1] + uz * t0];
          const bPt: [number, number] = [L.a[0] + ux * t1, L.a[1] + uz * t1];
          const y0 = base + lift + f * FLOOR_H;
          const blocked = bayBlockedByRoof(h, vi, a, bPt, L.n, y0, base, openings);
          let kind2: Bay["kind"] = blocked || bw < 0.7 || vkind(v) === "tower" && f === 0 ? "wall" : hsh(h.seed * 13.1 + vi * 7.7 + s * 3.3 + f * 1.9 + slot * 0.71) < 0.64 ? "window" : "wall";
          if (!blocked) {
            if (doorBays.has(b)) kind2 = "door";
            const o = v.openings?.[key];
            if (o) kind2 = o;
          }
          bays.push({
            vi, side: s, floor: f, key, kind: kind2, y0,
            a, b: bPt, n: L.n, ...(blocked ? { blocked: true } : {}),
          });
        }
        k = e;
      }
    }
  });
  // one front door on the ground floor if nothing else asked for one
  if (!bays.some(b => b.kind === "door" && b.floor === 0)) {
    const { x: cx, z: cz } = houseLocal(h, N / 2, N * 0.62);
    let best: Bay | null = null, bs = -Infinity;
    for (const b of bays) {
      if (b.blocked || b.floor !== 0 || b.b[0] === b.a[0] && b.b[1] === b.a[1]) continue;
      if (h.volumes[b.vi].openings?.[b.key] === "window" || h.volumes[b.vi].openings?.[b.key] === "wall") continue;
      const mx = (b.a[0] + b.b[0]) / 2, mz = (b.a[1] + b.b[1]) / 2;
      const dx = cx - mx, dz = cz - mz, dl = Math.hypot(dx, dz) || 1;
      const q = housePoint(h, mx + b.n[0] * 0.8, mz + b.n[1] * 0.8);
      const front = world.height(q.x, q.z);
      const score = (b.n[0] * dx + b.n[1] * dz) / dl - Math.abs(front - (base - PLINTH)) * 0.6 + (b.vi === 0 ? 0.3 : 0) + hsh(b.a[0] * 3 + b.a[1] * 7) * 0.1;
      if (score > bs) { bs = score; best = b; }
    }
    if (best) best.kind = "door";
  }
  // walls that open onto a lower part's flat roof get a terrace door on that floor
  const runs = new Map<string, Bay[]>();
  for (const b of bays) {
    if (b.blocked || b.floor < 1) continue;
    const mx = (b.a[0] + b.b[0]) / 2 + b.n[0] * 0.3, mz = (b.a[1] + b.b[1]) / 2 + b.n[1] * 0.3;
    const o = h.volumes.find((q, qi) => qi !== b.vi && q.floors === b.floor && q.roof === "flat" && (q.kind ?? "room") === "room" && mx > q.x0 && mx < q.x1 && mz > q.z0 && mz < q.z1);
    if (!o) continue;
    const k = `${b.vi}:${b.side}:${b.floor}`;
    if (!runs.has(k)) runs.set(k, []);
    runs.get(k)!.push(b);
  }
  for (const list of runs.values()) {
    if (list.some(b => b.kind === "door")) continue;
    const mid = list[Math.floor((list.length - 1) / 2)];
    if (!h.volumes[mid.vi].openings?.[mid.key]) mid.kind = "door";
  }
  if (!local && h.frame) for (const b of bays) Object.assign(b, worldLine(h, b));
  return { ...foundation, passages: openings, bays, lean, top, lived: doors.size > 0 };
}

export function makeHouse(id: string, seed: number, volumes: Volume[], palette?: number): House {
  const r = rng(seed + 11);
  return {
    id, seed, palette: palette ?? Math.floor(r() * PALETTES.length), style: r() < 0.35 ? "plank" : "plaster", volumes,
    foundation: "auto", shutters: r() < 0.75, boxes: r() < 0.7, awning: r() < 0.5,
  };
}
