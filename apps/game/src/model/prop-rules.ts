// Pure placement rules for free props and boats, shared by ghost previews and WorldOps moves.
// Kept free of Three.js and DOM imports so model tests and WorldOps can use it directly.
import { WATER_Y, N, type World, type Prop, type PropType } from "./world.ts";
import { isGreenery, isLandmark, landmarkSamples } from "./shop-rules.ts";
import { rng } from "./random.ts";
import { deckAt, landingRadius } from "./walk-profile.ts";

export const PROP_INFO: Record<PropType, { label: string; water?: boolean; big?: boolean; r: number }> = {
  palm: { label: "Palm", r: 0.5 }, bougainvillea: { label: "Bougainvillea", r: 0.6 }, scrub: { label: "Scrub", r: 0.45 },
  rock: { label: "Rock", r: 0.5 }, barrels: { label: "Barrels", r: 0.45 }, crates: { label: "Crates", r: 0.5 },
  lantern: { label: "Lantern", r: 0.3 }, nets: { label: "Drying nets", r: 0.9 }, laundry: { label: "Laundry", r: 0.9 },
  crane: { label: "Crane", r: 0.8 }, fruitGarland: { label: "Fruit garland", r: 0.9 }, pennant: { label: "Vendor pennant", r: 0.5 },
  rowboat: { label: "Rowboat", water: true, r: 1.0 }, sloop: { label: "Sloop", water: true, r: 1.9 },
  hull: { label: "Hull tavern", big: true, r: 4.2 }, grotto: { label: "Sea grotto", big: true, r: 3.4 }, lighthouse: { label: "Lighthouse", big: true, r: 1.4 },
  netYard: { label: "Net-Menders’ Yard", big: true, r: 2.5 }, bathhouse: { label: "Cliff Bathhouse", big: true, r: 2.5 },
  storehouse: { label: "Smugglers’ Storehouse", big: true, r: 2.65 },
  market: { label: "Covered market", big: true, r: 2.7 }, boatyard: { label: "Boatyard", big: true, r: 3.3 }, bakery: { label: "Bakery", big: true, r: 2.4 },
};

export const ROCK_SIZES = { Small: 1, Large: 2.5 } as const;
const DECOR_SIZES = { Small: 1, Large: 1.5 } as const;
export function propSizes(type: Prop["type"]) {
  const info = PROP_INFO[type];
  if (type === "palm" || info.water || info.big) return null;
  return type === "rock" ? ROCK_SIZES : DECOR_SIZES;
}

export function propRadius(p: Pick<Prop, "type" | "scale">) {
  const size = p.scale ?? 1;
  if (p.type !== "rock") return PROP_INFO[p.type].r * size;
  // Keep the familiar footprint at standard size; include the new shoulder on large stones.
  return PROP_INFO.rock.r * size + Math.max(0, size - 1) * 0.30;
}

/** Local points a prop stands on: posts for the lines, a small ring for heaps, the centre for the rest. */
function footSamples(type: string): [number, number][] {
  if (type === "laundry") return [[0, 0], [-0.9, 0], [0.9, 0]];
  if (type === "fruitGarland") return [[0, 0], [-0.85, 0], [0.85, 0]];
  if (type === "nets") return [[0, 0], [-0.85, 0], [0.85, 0]];
  if (type === "crates" || type === "barrels") return [[0, 0], [0.3, 0], [-0.3, 0], [0, 0.3], [0, -0.3]];
  return [[0, 0]];
}
/** A placed prop's base: the highest deck or ground under any of its feet, so a walkway built beneath lifts it. */
export function propBase(world: World, p: Prop) {
  const c = Math.cos(p.rot), s = Math.sin(p.rot), sc = p.scale ?? 1;
  let y = -Infinity;
  for (const [lx, lz] of footSamples(p.type)) y = Math.max(y, surfaceAt(world, p.x + (lx * c - lz * s) * sc, p.z + (lx * s + lz * c) * sc));
  return y;
}

function landmarkCovers(world: World, o: Prop, p: Pick<Prop, "x" | "z">, radius: number) {
  if (!isLandmark(o.type)) return false;
  // A restored cliff stands above the cave, not inside its footprint.
  if (o.type === "grotto" && world.visibleSurface(p.x, p.z).kind === 3) return false;
  return landmarkSamples(o).some(([x, z]) => Math.hypot(x - p.x, z - p.z) < radius);
}

/** Is this greenery covered by a walkway, a house or a landmark? Then it isn't drawn (it comes back if that goes). */
export function greeneryHidden(world: World, p: Prop) {
  if (!isGreenery(p.type)) return false;
  // Only construction over the centre conceals a stone. Its low shoulder can
  // tuck under neighbouring boards and walls, regardless of placement order.
  if (p.type === "rock") return rockCovered(world, p, 0);
  const r = (p.type === "palm" ? 0.2 : 0.35) * (p.scale ?? 1);
  if (world.houseAt(p.x, p.z, r + 0.1)) return true;
  for (const n of world.nodes.values()) if (world.edgesOf(n.id).length && Math.hypot(n.x - p.x, n.z - p.z) < landingRadius(world, n) + r) return true;
  for (const e of world.edges.values()) {
    const a = world.nodes.get(e.a), b = world.nodes.get(e.b); if (!a || !b) continue;
    const dx = b.x - a.x, dz = b.z - a.z, L2 = dx * dx + dz * dz || 1e-6;
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / L2));
    if (Math.hypot(a.x + dx * t - p.x, a.z + dz * t - p.z) < e.width / 2 + r + 0.1) return true;
  }
  for (const o of world.props.values()) if (landmarkCovers(world, o, p, 0.55 + r)) return true;
  if (p.type === "palm" && palmPierces(world, p)) return true;
  return false;
}

/** Where a prop stands: the ground, or the deck of a walkway it sits on. */
export function surfaceAt(world: World, x: number, z: number) {
  return Math.max(world.visibleHeight(Math.min(N, Math.max(0, x)), Math.min(N, Math.max(0, z))), deckAt(world, x, z));
}

/** Palm trunk shape from its seed and options (shared by the mesh and the walkway cover test). */
export function palmShape(p: Prop) {
  const r = rng(p.seed);
  const h0 = 2.4 + r() * 1.2, lean0 = 0.4 + r() * 0.5;
  return { h: h0 * +(p.opts?.height ?? 1), lean: p.opts?.lean !== undefined ? +p.opts.lean : lean0 };
}

/** Greenery stands on the ground (never on a deck), with its base sunk to the low side so nothing floats on a slope. */
export function groundBase(world: World, x: number, z: number, r: number) {
  let lo = world.visibleHeight(Math.min(N, Math.max(0, x)), Math.min(N, Math.max(0, z)));
  for (let k = 0; k < 8; k++) lo = Math.min(lo, world.visibleHeight(Math.min(N, Math.max(0, x + Math.cos(k * 0.785) * r)), Math.min(N, Math.max(0, z + Math.sin(k * 0.785) * r))));
  return lo - 0.06;
}

/** Would this palm's leaning trunk pass through a walkway deck? */
export function palmPierces(world: World, p: Prop) {
  const { h, lean } = palmShape(p), sc = p.scale ?? 1, c = Math.cos(p.rot), s = Math.sin(p.rot);
  const y0 = groundBase(world, p.x, p.z, 0.16 * sc);
  for (let i = 1; i <= 10; i++) {
    const t = i / 10, off = lean * t * t * sc, x = p.x + c * off, z = p.z + s * off, y = y0 + t * h * sc;
    for (const e of world.edges.values()) {
      const a = world.nodes.get(e.a), b = world.nodes.get(e.b); if (!a || !b) continue;
      const dx = b.x - a.x, dz = b.z - a.z, L2 = dx * dx + dz * dz || 1e-6;
      const u = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / L2));
      if (Math.hypot(a.x + dx * u - x, a.z + dz * u - z) > e.width / 2 + 0.15) continue;
      const dy = a.y + (b.y - a.y) * u;
      if (Math.abs(dy - y) < 0.35) return true;
    }
  }
  return false;
}

/** Keep the chosen lean if it fits. Otherwise try away from the obstruction,
 * then the remaining compass directions, without moving the root. */
export function fitPalm(world: World, p: Prop): Prop {
  if (!palmPierces(world, p)) return p;
  for (const step of [4, 3, -3, 2, -2, 1, -1]) {
    const candidate = { ...p, rot: p.rot + step * Math.PI / 4 };
    if (!palmPierces(world, candidate)) return candidate;
  }
  return p;
}

/** Is a walkway within r of this point (edges as capsules, landings as discs)? */
function nearWalk(world: World, x: number, z: number, r: number) {
  for (const n of world.nodes.values()) if (world.edgesOf(n.id).length && Math.hypot(n.x - x, n.z - z) < landingRadius(world, n) + r) return true;
  for (const e of world.edges.values()) {
    const a = world.nodes.get(e.a), b = world.nodes.get(e.b); if (!a || !b) continue;
    const dx = b.x - a.x, dz = b.z - a.z, L2 = dx * dx + dz * dz; if (L2 < 1e-3) continue;
    const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / L2));
    if (Math.hypot(a.x + dx * t - x, a.z + dz * t - z) < e.width / 2 + r) return true;
  }
  return false;
}

/** Reserve the solid core on placement, not every chip in the selection ring. */
function rockCovered(world: World, p: Pick<Prop, "x" | "z">, r: number) {
  if (world.houseAt(p.x, p.z, r) || nearWalk(world, p.x, p.z, r)) return true;
  for (const o of world.props.values()) if (landmarkCovers(world, o, p, 0.45 + r)) return true;
  return false;
}

function onDeck(world: World, x: number, z: number) {
  for (const n of world.nodes.values()) if (Math.hypot(n.x - x, n.z - z) < landingRadius(world, n)) return true;
  for (const e of world.edges.values()) {
    const a = world.nodes.get(e.a), b = world.nodes.get(e.b); if (!a || !b) continue;
    const dx = b.x - a.x, dz = b.z - a.z, L2 = dx * dx + dz * dz; if (L2 < 1e-3) continue;
    const t = ((x - a.x) * dx + (z - a.z) * dz) / L2;
    if (t >= 0 && t <= 1 && Math.abs((x - a.x) * dz - (z - a.z) * dx) / Math.sqrt(L2) < e.width / 2) return true;
  }
  return false;
}

export type PropLike = Pick<Prop, "type" | "x" | "z" | "rot" | "seed"> & Partial<Pick<Prop, "id" | "opts" | "scale">>;

/** Does a landmark footprint come closer than radius to this prop's centre? */
function landmarkInTheWay(world: World, prop: PropLike, radius: number) {
  for (const o of world.props.values()) if (o.id !== prop.id && landmarkCovers(world, o, prop, radius)) return true;
  return false;
}

/** Why this non-landmark prop cannot stand at its position, or null when it can. */
export function propProblem(world: World, prop: PropLike): string | null {
  const info = PROP_INFO[prop.type];
  if (!info) return "Unknown prop";
  const { x, z } = prop;
  if (![x, z].every(Number.isFinite)) return "Invalid prop position";
  if (x < 0.3 || z < 0.3 || x > N - 0.3 || z > N - 0.3) return "Too close to the edge";
  const water = (info.water ? world.height(x, z) : world.visibleHeight(x, z)) < WATER_Y - 0.25;
  if (info.water) {
    if (!water) return "Boats need water";
    if (world.houseAt(x, z, info.r * 0.5)) return "A house is in the way";
    if (nearWalk(world, x, z, info.r * 0.55)) return "A dock is in the way";
    if (landmarkInTheWay(world, prop, prop.type === "sloop" ? 1.4 : 0.8)) return "A landmark is in the way";
    for (const p of world.props.values())
      if (p.id !== prop.id && PROP_INFO[p.type]?.water && Math.hypot(p.x - x, p.z - z) < (info.r + PROP_INFO[p.type].r) * 0.6) return "Another boat is moored there";
    return null;
  }
  if (info.big) {
    if (world.houseAt(x, z, info.r * 0.6)) return "A house is in the way";
    if (nearWalk(world, x, z, info.r * 0.5)) return "A walkway is in the way";
    for (const p of world.props.values())
      if (p.id !== prop.id && PROP_INFO[p.type]?.big && Math.hypot(p.x - x, p.z - z) < (info.r + PROP_INFO[p.type].r) * 0.6) return "Too close to another landmark";
    return null;
  }
  if (prop.type === "rock") {
    if (water) return "Rocks need a patch of land";
    if (Math.min(x, z, N - x, N - z) < propRadius(prop)) return "Too close to the edge";
    if (rockCovered(world, prop, 0.42 * (prop.scale ?? 1))) return "Leave room around buildings and walks";
    return null;
  }
  if (prop.type === "palm" || prop.type === "bougainvillea" || prop.type === "scrub") {
    if (water) return "Needs land to grow on";
    if (world.houseAt(x, z, 0.2) || onDeck(world, x, z) || nearWalk(world, x, z, 0.15)) return "Won't grow through a walkway or house";
    const e = 0.35, sl = Math.max(Math.abs(world.visibleHeight(x + e, z) - world.visibleHeight(x - e, z)), Math.abs(world.visibleHeight(x, z + e) - world.visibleHeight(x, z - e))) / (2 * e);
    if (sl > 1.4) return "Too steep to take root";
    if (prop.type !== "palm" && greeneryHidden(world, { ...prop, id: prop.id ?? "ghost" })) return "Leave room around buildings and walks";
    if (prop.type === "palm") {
      if (landmarkInTheWay(world, prop, 0.55 + 0.2 * (prop.scale ?? 1))) return "A landmark is in the way";
      const palm: Prop = { id: prop.id ?? "ghost", type: prop.type, x, z, rot: prop.rot, seed: prop.seed, ...(prop.opts !== undefined ? { opts: prop.opts } : {}), ...(prop.scale !== undefined ? { scale: prop.scale } : {}) };
      if (palmPierces(world, palm)) return "It would lean through the walkway — turn it (R)";
    }
    return null;
  }
  if (surfaceAt(world, x, z) < WATER_Y - 0.25) return "That would sink — put it on land or a deck";
  if (world.houseAt(x, z, 0.05)) return "A house is in the way";
  if (landmarkInTheWay(world, prop, 0.45 + propRadius({ type: prop.type, scale: prop.scale }))) return "A landmark is in the way";
  return null;
}
