// Core world constants, persisted record schemas, and low-level geometry/noise primitives.

export const N = 54;               // the cove is N x N cells (1 unit each)
export const STEP = 0.5;           // height of one terrace level
export const BASE_Y = -2.5;        // world y of level 0 (deep seabed)
export const MAX_LEVEL = 24;
export const WATER_Y = 0.2;        // sea surface
export const FLOOR_H = 1.15;       // storey height
export const MAX_FLOORS = 4;       // storeys per volume, matching save validation
export const PLINTH = 0.18;
export const DECK_Y = WATER_Y + 0.75; // default deck height over water (houses on stilts share it)
export const SNAP = 0.5;
export const snap = (v: number) => Math.round(v / SNAP) * SNAP;
export const levelY = (l: number) => BASE_Y + l * STEP;

export type PaintType = "path" | "cobble" | "greenery" | "sand";
export const PAINT_CH: Record<PaintType, number> = { path: 0, cobble: 1, greenery: 2, sand: 3 };

// ---------- houses ----------
export const ROOF_TYPES = ["gable", "hip", "flat", "shed"] as const;
export type RoofType = (typeof ROOF_TYPES)[number];
export const WALL_STYLES = ["plaster", "plank", "stone"] as const;
export type WallStyle = (typeof WALL_STYLES)[number];
export const VOLUME_KINDS = ["room", "tower", "lookout"] as const;
export type VolumeKind = (typeof VOLUME_KINDS)[number];
export const OPENING_KINDS = ["window", "wall", "door"] as const;
export type OpeningKind = (typeof OPENING_KINDS)[number];
export const FOUNDATIONS = ["auto", "stilts", "keyed", "rock"] as const;
export type Foundation = (typeof FOUNDATIONS)[number];
export interface Volume {
  x0: number; z0: number; x1: number; z1: number;
  floors: number;
  roof: RoofType;
  ridgeX: boolean | null;   // null = along the longer side
  pitch: number;            // 0.5..1.6
  curve: number;            // -1..1 roof belly/sag
  overhang: number;         // 0.05..0.45
  kind?: VolumeKind;
  /** A room added to another part, as distinct from a split roof section. */
  wing?: boolean;
  /** Player overrides for wall bays keyed `side:floor:slot`. */
  openings?: Record<string, OpeningKind>;
}
export interface House {
  /** Volumes share one local grid. The pivot stays fixed through wings and resizes. */
  frame?: { x: number; z: number; rot: number };
  id: string; seed: number; palette: number; style: WallStyle; volumes: Volume[];
  foundation: Foundation;
  /** Floor elevation fixed by snapping beside a cliff path. The underlying bench is derived. */
  benchY?: number;
  /** Floor and local footprint before the first extension. Cuts are derived from the difference. */
  extension?: { y: number; site: Rect[] };
  shutters: boolean; boxes: boolean; awning: boolean;
}
export const newVolume = (x0: number, z0: number, x1: number, z1: number, floors = 1, roof: RoofType = "gable"): Volume =>
  ({ x0, z0, x1, z1, floors, roof, ridgeX: null, pitch: 1, curve: 0.3, overhang: 0.22 });
/** Whether a volume record stays within the bounds save validation accepts. */
export function validVolume(v: Volume): boolean {
  const similar = (a: number, lo: number, hi: number) => Number.isFinite(a) && a >= lo && a <= hi;
  return similar(v.x0, 0, N) && similar(v.z0, 0, N) && similar(v.x1, 0, N) && similar(v.z1, 0, N) &&
    v.x1 > v.x0 && v.z1 > v.z0 &&
    Number.isInteger(v.floors) && v.floors >= 1 && v.floors <= MAX_FLOORS &&
    ROOF_TYPES.includes(v.roof) &&
    (v.ridgeX === null || typeof v.ridgeX === "boolean") &&
    similar(v.pitch, 0.5, 1.6) && similar(v.curve, -1, 1) && similar(v.overhang, 0.05, 0.45) &&
    (v.wing === undefined || typeof v.wing === "boolean") &&
    (v.kind === undefined || VOLUME_KINDS.includes(v.kind)) &&
    (v.openings === undefined || Object.entries(v.openings).every(([k, value]) => /^\d+:\d+:\d+$/.test(k) && OPENING_KINDS.includes(value)));
}

// ---------- walkway graph ----------
export interface WalkNode {
  id: string; x: number; z: number;
  /** deck height (world y) */
  y: number;
  /** a square landing around the node (half size); 0 = none */
  pad: number;
}
export const WALK_STYLES = ["deck", "rope", "path"] as const;
export type WalkStyle = (typeof WALK_STYLES)[number];
export const WALK_W = 1.1;
export interface WalkEdge { id: string; a: string; b: string; width: number; style: WalkStyle; rail: boolean; tavern?: string }

// ---------- props ----------
const SHOP_TYPES = ["market", "boatyard", "bakery", "netYard", "bathhouse", "storehouse"] as const;
export type ShopType = (typeof SHOP_TYPES)[number];
export const PROP_TYPES = [
  "palm", "bougainvillea", "scrub", "rock", "barrels", "crates", "lantern", "nets", "laundry",
  "rowboat", "sloop", "hull", "grotto", "lighthouse", "crane",
  ...SHOP_TYPES, "fruitGarland", "pennant",
] as const;
export type PropType = (typeof PROP_TYPES)[number];
export interface Prop {
  id: string; type: PropType; x: number; z: number; rot: number; seed: number; scale?: number;
  /** variant choices for landmarks (unset keys fall back to a seeded pick) */
  opts?: Record<string, string | number>;
  /** Derived cells capped by a grotto, with current base levels (not serialized in v2). */
  carved?: [number, number, number][];
}
const optHash = (seed: number, k: string) => { let h = (Math.floor(seed * 1e6) ^ 0x9e3779b9) >>> 0; for (let i = 0; i < k.length; i++) h = Math.imul(h ^ k.charCodeAt(i), 16777619) >>> 0; return (h % 10007) / 10007; };
export function propOpt<T extends string | number>(p: Pick<Prop, "seed" | "opts">, key: string, choices: readonly T[]): T {
  const v = p.opts?.[key];
  if (v !== undefined && (choices as readonly (string | number)[]).includes(v)) return v as T;
  return choices[Math.floor(optHash(p.seed, key) * choices.length)];
}

// ---------- coordinate transforms & geometry helpers ----------
export const toWorld = (p: Pick<Prop, "x" | "z" | "rot">, lx: number, lz: number) => {
  const c = Math.cos(p.rot), s = Math.sin(p.rot);
  return { x: p.x + lx * c - lz * s, z: p.z + lx * s + lz * c };
};

export type Framed = Pick<House, "frame">;
/** Subtract the original site so a new wing never levels the hill under the old rooms. */
export function cutFootprints(h: House): Rect[] {
  if (!h.extension) return h.benchY === undefined ? [] : h.volumes;
  let pieces: Rect[] = h.volumes;
  for (const r of h.extension.site) {
    const remaining: Rect[] = [];
    for (const v of pieces) {
      const x0 = Math.max(v.x0, r.x0), x1 = Math.min(v.x1, r.x1);
      const z0 = Math.max(v.z0, r.z0), z1 = Math.min(v.z1, r.z1);
      if (x1 <= x0 || z1 <= z0) { remaining.push(v); continue; }
      if (v.x0 < x0) remaining.push({ ...v, x1: x0 });
      if (v.x1 > x1) remaining.push({ ...v, x0: x1 });
      if (v.z0 < z0) remaining.push({ x0, x1, z0: v.z0, z1: z0 });
      if (v.z1 > z1) remaining.push({ x0, x1, z0: z1, z1: v.z1 });
    }
    pieces = remaining;
  }
  return pieces;
}

export type Rect = Pick<Volume, "x0" | "z0" | "x1" | "z1">;
export function houseVector(h: Framed, x: number, z: number) {
  const rot = h.frame?.rot ?? 0, c = Math.cos(rot), s = Math.sin(rot);
  return { x: x * c - z * s, z: x * s + z * c };
}
export function housePoint(h: Framed, x: number, z: number) {
  const f = h.frame;
  if (!f) return { x, z };
  const v = houseVector(h, x - f.x, z - f.z);
  return { x: f.x + v.x, z: f.z + v.z };
}
export function houseLocal(h: Framed, x: number, z: number) {
  const f = h.frame;
  if (!f) return { x, z };
  const c = Math.cos(f.rot), s = Math.sin(f.rot);
  return { x: f.x + (x - f.x) * c + (z - f.z) * s, z: f.z + (z - f.z) * c - (x - f.x) * s };
}
export function houseBox(h: Framed, v: Rect) {
  return { ...housePoint(h, (v.x0 + v.x1) / 2, (v.z0 + v.z1) / 2), rot: h.frame?.rot ?? 0 };
}
export function bounds(h: Framed, v: Rect, pad = 0) {
  const { x, z, rot } = houseBox(h, v), c = Math.abs(Math.cos(rot)), s = Math.abs(Math.sin(rot));
  const w = (v.x1 - v.x0) / 2 + pad, d = (v.z1 - v.z0) / 2 + pad;
  const dx = w * c + d * s, dz = w * s + d * c;
  return { x0: x - dx, x1: x + dx, z0: z - dz, z1: z + dz };
}
export function validFrame(h: Framed) {
  const f = h.frame;
  return f === undefined || !!f && [f.x, f.z, f.rot].every(Number.isFinite) && Math.abs(f.rot) <= Math.PI * 2 && f.x >= 0 && f.z >= 0 && f.x <= N && f.z <= N;
}

/** Separating-axis test for two rectangles in the horizontal plane. Includes a small visual gap. */
export function roofBoxesOverlap(a: { x: number; z: number; rot: number }, ax: number, az: number, b: { x: number; z: number; rot: number }, bx: number, bz: number) {
  const dx = b.x - a.x, dz = b.z - a.z;
  const ac = Math.cos(a.rot), as = Math.sin(a.rot), bc = Math.cos(b.rot), bs = Math.sin(b.rot);
  for (const [ux, uz] of [[ac, as], [-as, ac], [bc, bs], [-bs, bc]]) {
    const distance = Math.abs(dx * ux + dz * uz);
    const ra = ax * Math.abs(ac * ux + as * uz) + az * Math.abs(-as * ux + ac * uz);
    const rb = bx * Math.abs(bc * ux + bs * uz) + bz * Math.abs(-bs * ux + bc * uz);
    if (distance >= ra + rb) return false;
  }
  return true;
}

// ---------- ids & noise ----------
let _id = 0;
export const uid = (p: string) => `${p}${Date.now().toString(36)}${(_id++).toString(36)}`;

export const hash2 = (x: number, z: number) => { const v = Math.sin(x * 127.1 + z * 311.7) * 43758.5453; return v - Math.floor(v); };
function vnoise(x: number, z: number) {
  const i = Math.floor(x), j = Math.floor(z), fx = x - i, fz = z - j;
  const s = (t: number) => t * t * (3 - 2 * t);
  const a = hash2(i, j), b = hash2(i + 1, j), c = hash2(i, j + 1), d = hash2(i + 1, j + 1);
  return (a * (1 - s(fx)) + b * s(fx)) * (1 - s(fz)) + (c * (1 - s(fx)) + d * s(fx)) * s(fz);
}
export const fbm = (x: number, z: number) => vnoise(x, z) * 0.55 + vnoise(x * 2.1 + 7, z * 2.1 + 3) * 0.3 + vnoise(x * 4.3 + 1, z * 4.3 + 9) * 0.15;
export const sstep = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
export const segDist = (px: number, pz: number, ax: number, az: number, bx: number, bz: number) => {
  const dx = bx - ax, dz = bz - az, L2 = dx * dx + dz * dz;
  const t = L2 > 1e-12 ? Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / L2)) : 0;
  return Math.hypot(px - ax - dx * t, pz - az - dz * t);
};
export function wrapHour(hour: number): number {
  if (!Number.isFinite(hour)) return 0;
  if (hour >= 0 && hour < 24) return hour;
  const wrapped = hour % 24;
  return wrapped < 0 ? wrapped + 24 : wrapped;
}
export const rotOf = (dx: number, dz: number) => Math.atan2(-dx, dz);
export const turnAngle = (a: number, b: number, t: number) => {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
};
export const easeSin = (t: number) => t - Math.sin(t * Math.PI * 2) / (Math.PI * 2);
export function samplePolyline(path: readonly [number, number][], cum: readonly number[], length: number, s: number): [number, number] {
  s = Math.max(0, Math.min(length, s));
  let i = 1; while (i < cum.length - 1 && cum[i] < s) i++;
  const t = (s - cum[i - 1]) / Math.max(1e-6, cum[i] - cum[i - 1]);
  return [path[i - 1][0] + (path[i][0] - path[i - 1][0]) * t, path[i - 1][1] + (path[i][1] - path[i - 1][1]) * t];
}
