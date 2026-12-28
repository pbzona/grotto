import { DECK_Y, WATER_Y, houseBox, propOpt, roofBoxesOverlap, toWorld, type Framed, type Prop, type PropType, type Rect, type ShopType, type Volume, type WalkEdge, type WalkNode } from "./schema.ts";
import { grottoDims } from "./grotto.ts";
import type { World } from "./world.ts";

export const HULL_OPTS = { size: [0, 1, 2], cabin: ["low", "tall", "stern"], roof: ["gable", "hip", "awning"], masts: [0, 1, 2], annex: ["none", "deck", "shack"] } as const;
export function hullDims(p: Pick<Prop, "seed" | "opts">) { const s = propOpt(p, "size", HULL_OPTS.size); return { len: [6.6, 8, 9.4][s], wid: [2.7, 3.2, 3.6][s], dep: [1.4, 1.7, 1.9][s] }; }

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

/** World-space landing and stair foot of a hull tavern, independent of terrain height. */
export function hullAccessFootprint(p: Pick<Prop, "x" | "z" | "rot" | "seed" | "opts">) {
  const { footLx, dz } = hullPlan(p);
  return { landing: toWorld(p, footLx, dz), stair: toWorld(p, footLx + 0.84, dz) };
}

export const BOATYARD_SLIP = 3.6;
export const SHOP_DIMS: Record<ShopType, { w: number; d: number; h: number }> = {
  netYard: { w: 4, d: 3, h: 2.5 }, bathhouse: { w: 4, d: 3, h: 2.75 }, storehouse: { w: 4.2, d: 3.2, h: 2.8 },
  market: { w: 4.2, d: 3.2, h: 2.4 }, boatyard: { w: 5.2, d: 3.8, h: 2.8 }, bakery: { w: 3.1, d: 3, h: 2.5 },
};
export const isShop = (t: PropType): t is ShopType => Object.hasOwn(SHOP_DIMS, t);
export const isGreenery = (t: string) => t === "palm" || t === "bougainvillea" || t === "scrub" || t === "rock";
export const isBuildingProp = (t: PropType) => isShop(t) || t === "hull" || t === "lighthouse";
export const isLandmark = (t: PropType) => t === "hull" || t === "grotto" || t === "lighthouse" || isShop(t);

type SampleCache = { type: PropType; x: number; z: number; rot: number; seed: number; opts: Prop["opts"]; pts: readonly [number, number][] };
const sampleCache = new WeakMap<Prop, SampleCache>();

/** Ground points a landmark covers (world x,z), for collision and placement checks. */
export function landmarkSamples(p: Prop): readonly [number, number][] {
  const cached = sampleCache.get(p);
  if (cached && cached.type === p.type && cached.x === p.x && cached.z === p.z && cached.rot === p.rot && cached.seed === p.seed && cached.opts === p.opts) {
    return cached.pts;
  }
  const c = Math.cos(p.rot), s = Math.sin(p.rot), out: [number, number][] = [];
  const add = (lx: number, lz: number) => out.push([p.x + lx * c - lz * s, p.z + lx * s + lz * c]);
  if (p.type === "hull") {
    const { len, wid } = hullDims(p);
    for (let lz = -len / 2; lz <= len / 2 + 1e-6; lz += 0.7) {
      const t = (2 * lz) / len, hw = (wid / 2) * Math.sqrt(Math.max(0.05, 1 - t * t));
      for (let lx = -hw; lx <= hw + 1e-6; lx += 0.7) add(lx, lz);
      add(-hw, lz); add(hw, lz);
    }
    if (propOpt(p, "annex", HULL_OPTS.annex) !== "none") for (let lx = -wid / 2 - 2.4; lx < -wid / 2; lx += 0.6) for (let lz = 0.2; lz <= 3.21; lz += 0.6) add(lx, lz);
  } else if (p.type === "grotto") {
    const { a: R, D, T } = grottoDims(p);
    for (let lx = -R - T; lx <= R + T + 1e-6; lx += 0.7) for (let lz = -D - 0.3; lz <= 0.8; lz += 0.7) add(lx, lz);
    // open water kept clear in front of the mouth
    for (let lx = -R - 0.6; lx <= R + 0.6 + 1e-6; lx += 0.7) for (let lz = 1.5; lz <= 5; lz += 0.7) add(lx, lz);
  } else if (p.type === "lighthouse") {
    add(0, 0); for (let k = 0; k < 10; k++) add(Math.cos(k * 0.628) * 1.15, Math.sin(k * 0.628) * 1.15);
  } else if (isShop(p.type)) {
    const { w, d } = SHOP_DIMS[p.type];
    for (let x = -w / 2; x <= w / 2 + 0.01; x += 0.5) for (let z = -d / 2; z <= d / 2 + 0.01; z += 0.5) add(Math.min(x, w / 2), Math.min(z, d / 2));
    if (p.type === "bakery") for (let x = w / 2; x <= w / 2 + 0.8; x += 0.2) for (let z = -d / 2 + 0.15; z <= -d / 2 + 1.5; z += 0.35) add(x, z);
    if (p.type === "boatyard") for (let z = d / 2; z <= d / 2 + BOATYARD_SLIP + 0.01; z += 0.4) for (const x of [-0.85, -0.4, 0, 0.4, 0.85]) add(x, z);
    if (p.type !== "boatyard" && p.type !== "bakery") for (const x of [-0.55, 0, 0.55]) for (const z of [d / 2, d / 2 + 0.4, d / 2 + 0.75]) add(x, z);
    if (p.type === "bakery") for (const x of [-w / 2, 0, w / 2 + 0.3]) for (const z of [d / 2 + 0.18, d / 2 + 0.55, d / 2 + 0.76]) add(x, z);
  } else add(0, 0);
  sampleCache.set(p, { type: p.type, x: p.x, z: p.z, rot: p.rot, seed: p.seed, opts: p.opts, pts: out });
  return out;
}

/** Roofs extend beyond floor footprints. Keep their collision shape in the model beside their dimensions. */
export const houseRoofReach = (v: Volume) => v.kind === "lookout" ? 0.55 : v.roof === "flat" ? 0.09 : v.overhang;
function shopRoofHalf(p: Prop) {
  const { w, d } = SHOP_DIMS[p.type as ShopType];
  return { x: w / 2 + (p.type === "market" ? 0.05 : 0.22), z: d / 2 + (p.type === "market" ? 0.19 : 0.2) };
}
export function shopHouseOverlap(p: Prop, v: Rect, roofReach: number, h: Framed = {}) {
  const roof = shopRoofHalf(p), gap = 0.12;
  return roofBoxesOverlap(p, roof.x + gap, roof.z + gap,
    houseBox(h, v), (v.x1 - v.x0) / 2 + roofReach, (v.z1 - v.z0) / 2 + roofReach);
}
export function shopShopOverlap(a: Prop, b: Prop) {
  const A = shopRoofHalf(a), B = shopRoofHalf(b), gap = 0.12;
  return roofBoxesOverlap(a, A.x + gap / 2, A.z + gap / 2, b, B.x + gap / 2, B.z + gap / 2);
}
/** A dock node has a platform and posts beyond its edge centreline. Only a small doorway end may touch a shop. */
export function shopNodeClash(world: World, p: Prop, n: WalkNode) {
  if (!isShop(p.type)) return false;
  const edges = world.edgesOf(n.id);
  if (!edges.length) return false;
  const door = shopEntrance(p);
  if (n.pad <= 0 && Math.hypot(n.x - door.x, n.z - door.z) < 0.35) return false;
  const r = Math.max(n.pad, ...edges.map(e => e.width / 2 + 0.12));
  const other = world.nodes.get(edges[0].a === n.id ? edges[0].b : edges[0].a);
  const angle = other ? Math.atan2(other.z - n.z, other.x - n.x) : 0;
  const { w, d } = SHOP_DIMS[p.type];
  return roofBoxesOverlap(p, w / 2 + 0.08, d / 2 + 0.08, { x: n.x, z: n.z, rot: angle }, r, r);
}
/** The boatyard opens to the water at +z, but people enter from dry land at -z. */
export function shopEntrance(p: Pick<Prop, "type" | "x" | "z" | "rot">) {
  const { d } = SHOP_DIMS[p.type as ShopType];
  return toWorld(p, 0, (p.type === "boatyard" ? -1 : 1) * (d / 2 + 0.6));
}
export function bakeryDock(w: World, p: Prop) {
  if (p.type !== "bakery") return undefined;
  const door = shopEntrance(p);
  return [...w.nodes.values()].find(n => w.isWater(n.x, n.z) && n.y >= WATER_Y + 0.25 && n.y <= WATER_Y + 2 && w.edgesOf(n.id).some(e => e.style === "deck") && Math.hypot(n.x - door.x, n.z - door.z) < 0.36);
}
export function shopDoorAt(w: World, x: number, z: number, reach = 0.8) {
  for (const p of w.props.values()) {
    if (!isShop(p.type)) continue;
    const door = shopEntrance(p);
    if (Math.hypot(door.x - x, door.z - z) < reach) return { prop: p, x: door.x, z: door.z, y: shopBase(w, p) };
  }
  return null;
}
/** Only the open forecourt sets the sill. The vaulted rear beds into the bank. */
export function bathTerrace(w: World, p: Prop) {
  const heights = (z: number) => [-1.65, -0.8, 0, 0.8, 1.65].map(x => {
    const q = toWorld(p, x, z);
    return w.height(q.x, q.z);
  });
  const front = [...heights(0.5), ...heights(1.45)];
  const low = Math.min(...front), high = Math.max(...front);
  const back = heights(-1.45);
  return { low, high, base: Math.max(DECK_Y, Math.round((high + 0.18) * 20) / 20), rise: back[2] - high, peak: Math.max(...back) };
}

/** Seat the front step against the near edge of a level, open boardwalk. The
 * boatyard has a rear slipway and only connects at an explicit entrance post. */
export function shopFrontage(w: World, type: ShopType, x: number, z: number, rot: number | undefined, e: WalkEdge, reach = 0.04) {
  if (type === "boatyard" || e.style !== "deck" || e.rail) return;
  const a = w.nodes.get(e.a), b = w.nodes.get(e.b);
  if (!a || !b || a.y !== b.y) return;
  const dx = b.x - a.x, dz = b.z - a.z, length = Math.hypot(dx, dz);
  if (!length) return;
  const along = ((x - a.x) * dx + (z - a.z) * dz) / length;
  if (along < a.pad + 0.55 || length - along < b.pad + 0.55) return;
  const across = ((x - a.x) * dz - (z - a.z) * dx) / length;
  const step = type === "bakery" ? 0.76 : type === "netYard" || type === "storehouse" ? 0.715 : 0.75;
  const gap = Math.abs(across) - (SHOP_DIMS[type].d / 2 + step + e.width / 2);
  if (Math.abs(gap) > reach) return;
  const facing = Math.atan2(dz, dx) + (across < 0 ? Math.PI : 0);
  if (rot !== undefined && Math.cos(rot - facing) < 1 - 1e-8) return;
  return { x: x - Math.sin(facing) * gap, z: z + Math.cos(facing) * gap, rot: rot ?? facing, y: a.y };
}

/** A landing may lift a shop, never bury it. Derive the connection from the
 * current graph so the ghost, mesh and doorway agree after edits and reload. */
export function shopBase(w: World, p: Prop) {
  if (p.type === "bakery" && w.isWater(p.x, p.z)) return bakeryDock(w, p)?.y ?? DECK_Y;
  const base = shopGroundBase(w, p), door = shopEntrance(p);
  for (const n of w.nodes.values()) {
    if (!n.pad && Math.hypot(n.x - door.x, n.z - door.z) < 0.3 && w.edgesOf(n.id).some(e => e.style !== "rope"))
      return Math.max(base, n.y);
  }
  for (const e of w.edges.values()) {
    const front = shopFrontage(w, p.type as ShopType, p.x, p.z, p.rot, e);
    if (front) return Math.max(base, front.y);
  }
  return base;
}

function shopGroundBase(w: World, p: Prop) {
  const { w: wid, d } = SHOP_DIMS[p.type as ShopType], c = Math.cos(p.rot), s = Math.sin(p.rot);
  if (p.type === "bathhouse") return bathTerrace(w, p).base;
  let high = -Infinity;
  for (const x of [-wid * 0.43, 0, wid * 0.43, ...(p.type === "bakery" ? [wid / 2 + 0.7] : [])]) for (const z of [-d * 0.43, 0, d * 0.43]) high = Math.max(high, w.height(p.x + x * c - z * s, p.z + x * s + z * c));
  return Math.round(Math.max(p.type === "market" || p.type === "netYard" || p.type === "storehouse" ? DECK_Y : -Infinity, high + 0.18) * 20) / 20;
}
