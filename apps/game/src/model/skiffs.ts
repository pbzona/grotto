// Daytime fishing skiffs: derived from connected boatyards and open piers, sailing out past the cove
// mouth during daylight and resting at their berths overnight. Nothing is saved; scrubbing the hour
// dial replays every voyage deterministically.

import { toWorld } from "./schema.ts";
import { World, N, WATER_Y, landingAngle, type Prop, type WalkNode } from "./world.ts";
import { BOATYARD_SLIP, SHOP_DIMS, isLandmark, landmarkSamples } from "./shop-rules.ts";
import { villagerVisits } from "./villagers.ts";
import { gridRoute, isFree, navGrid, type NavGrid } from "./voyages.ts";

type Pt = [number, number];

export const MAX_SKIFFS = 2;
const SKIFF_HALF_LEN = 0.95, SKIFF_BEAM = 0.4, SKIFF_DRAFT = 0.18;

export interface SkiffPlan {
  id: string;
  source: "boatyard" | "pier";
  berth: { x: number; z: number; rot: number };
  /** Water route from beyond the map edge to the berth. */
  path: Pt[];
  cum: number[];
  length: number;
  travel: number;
  depart: number;
  back: number;
}

export interface SkiffPose {
  x: number;
  z: number;
  rot: number;
  vis: number;
  moving: boolean;
}

const hash = (n: number) => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };
const rotOf = (dx: number, dz: number) => Math.atan2(-dx, dz);
const turn = (a: number, b: number, t: number) => {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
};
const ease = (t: number) => t - Math.sin(t * Math.PI * 2) / (Math.PI * 2);
const sstep = (t: number) => { t = Math.max(0, Math.min(1, t)); return t * t * (3 - 2 * t); };
const segDist = (px: number, pz: number, ax: number, az: number, bx: number, bz: number) => {
  const dx = bx - ax, dz = bz - az, t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / (dx * dx + dz * dz || 1)));
  return Math.hypot(px - ax - dx * t, pz - az - dz * t);
};

function padGap(world: World, n: WalkNode, x: number, z: number) {
  const a = landingAngle(world, n, world.edgesOf(n.id)), c = Math.cos(a), s = Math.sin(a), dx = x - n.x, dz = z - n.z;
  return Math.hypot(Math.max(Math.abs(dx * c + dz * s) - n.pad, 0), Math.max(Math.abs(-dx * s + dz * c) - n.pad, 0));
}

function berthClear(world: World, x: number, z: number, rot: number, avoid: readonly Pt[], skipId?: string) {
  const fx = -Math.sin(rot), fz = Math.cos(rot);
  for (let i = -2; i <= 2; i++) {
    const off = SKIFF_HALF_LEN * i / 2;
    const px = x + fx * off, pz = z + fz * off;
    if (px < 0.7 || pz < 0.7 || px > N - 0.7 || pz > N - 0.7) return false;
    if (world.height(px, pz) > WATER_Y - SKIFF_DRAFT || world.houseAt(px, pz, SKIFF_BEAM + 0.15)) return false;
    for (const across of [-SKIFF_BEAM, SKIFF_BEAM]) {
      if (world.height(px + across * fz, pz - across * fx) > WATER_Y - SKIFF_DRAFT) return false;
    }
  }
  for (const e of world.edges.values()) {
    const a = world.nodes.get(e.a), b = world.nodes.get(e.b);
    if (a && b && segDist(x, z, a.x, a.z, b.x, b.z) < e.width / 2 + SKIFF_BEAM + 0.25) return false;
  }
  for (const n of world.nodes.values()) {
    if (n.pad > 0 && padGap(world, n, x, z) < SKIFF_HALF_LEN + 0.15) return false;
  }
  for (const p of world.props.values()) {
    if (p.id === skipId) continue;
    if (p.type === "rowboat" || p.type === "sloop") {
      if (Math.hypot(p.x - x, p.z - z) < (p.type === "sloop" ? 2.4 : 1.7)) return false;
    } else if (isLandmark(p.type)) {
      if (landmarkSamples(p).some(([lx, lz]) => Math.hypot(lx - x, lz - z) < 0.85)) return false;
    }
  }
  for (const [ax, az] of avoid) if (Math.hypot(ax - x, az - z) < 2.6) return false;
  return true;
}

interface Candidate { id: string; source: "boatyard" | "pier"; x: number; z: number; rot: number; skipId?: string }

function candidates(world: World, avoid: readonly Pt[]): Candidate[] {
  const out: Candidate[] = [];
  const connectedIds = new Set(villagerVisits(world).map(v => v.id));

  // 1. Connected boatyards launch right from the foot of their slipway.
  const yards = [...world.props.values()]
    .filter((p): p is Prop => p.type === "boatyard" && connectedIds.has(p.id))
    .sort((a, b) => (a.id < b.id ? -1 : 1));
  for (const p of yards) {
    const slip = toWorld(p, 0, SHOP_DIMS.boatyard.d / 2 + BOATYARD_SLIP + 1.05);
    if (berthClear(world, slip.x, slip.z, p.rot, avoid, p.id)) {
      out.push({ id: p.id, source: "boatyard", x: slip.x, z: slip.z, rot: p.rot, skipId: p.id });
    }
  }

  // 2. Open low pier heads and pier tips over water.
  const nodes = [...world.nodes.values()]
    .filter(n => n.y < 1.6 && world.edgesOf(n.id).length > 0 && world.edgesOf(n.id).some(e => e.style === "deck"))
    .sort((a, b) => (b.pad - a.pad) || (a.id < b.id ? -1 : 1));
  for (const n of nodes) {
    const es = world.edgesOf(n.id);
    if (n.pad <= 0 && es.length !== 1) continue;
    const baseAngle = landingAngle(world, n, es);
    const radius = n.pad > 0 ? n.pad * Math.SQRT2 + 1.15 : 1.35;
    let best: { x: number; z: number; rot: number; depth: number } | null = null;
    for (let k = 0; k < 12; k++) {
      const a = baseAngle + (k / 12) * Math.PI * 2;
      const bx = n.x + Math.cos(a) * radius, bz = n.z + Math.sin(a) * radius;
      const rot = rotOf(-Math.sin(a), Math.cos(a));
      if (!berthClear(world, bx, bz, rot, avoid)) continue;
      const depth = WATER_Y - world.height(bx, bz);
      if (!best || depth > best.depth) best = { x: bx, z: bz, rot, depth };
    }
    if (best) out.push({ id: n.id, source: "pier", x: best.x, z: best.z, rot: best.rot });
  }
  return out;
}

/** Plan up to MAX_SKIFFS daytime fishing voyages using the rowboat navigation grid. */
export function planSkiffs(world: World, avoid: readonly Pt[] = []): SkiffPlan[] {
  const cands = candidates(world, avoid);
  if (!cands.length) return [];
  const grid: NavGrid = navGrid(world, false);
  const chosen: SkiffPlan[] = [];
  const taken: Pt[] = [...avoid];

  for (const c of cands) {
    if (chosen.length >= MAX_SKIFFS) break;
    if (taken.some(([tx, tz]) => Math.hypot(tx - c.x, tz - c.z) < 2.6)) continue;
    const path = gridRoute(grid, c.x, c.z, [], 2.0, true);
    if (!path || path.length < 3) continue;
    // Confirm the interior route stays on navigable rowboat water.
    let valid = true;
    for (let i = 1; i < path.length - 1 && valid; i++) {
      const [ax, az] = path[i], [bx, bz] = path[i + 1];
      const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / 0.5));
      for (let k = 0; k < steps; k++) {
        if (!isFree(grid, ax + (bx - ax) * k / steps, az + (bz - az) * k / steps)) { valid = false; break; }
      }
    }
    if (!valid) continue;
    const cum = [0];
    for (let i = 1; i < path.length; i++) cum.push(cum[i - 1] + Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]));
    const length = cum[cum.length - 1];
    if (length < 4) continue;
    const slot = chosen.length;
    const r1 = hash(c.x * 5.3 + c.z * 2.9 + slot * 11), r2 = hash(c.x * 2.1 + c.z * 8.7 + slot * 17);
    const travel = Math.max(0.7, Math.min(2.4, length / 5.5));
    // Stagger departure and return windows across morning and afternoon so the lagoon sees steady daytime traffic.
    const depart = (slot === 0 ? 5.6 : 8.2) + r1 * 0.7;
    const back = (slot === 0 ? 13.4 : 16.0) + r2 * 0.9;
    chosen.push({ id: c.id, source: c.source, berth: { x: c.x, z: c.z, rot: c.rot }, path, cum, length, travel, depart, back });
    taken.push([c.x, c.z]);
  }
  return chosen;
}

function along(p: SkiffPlan, s: number): Pt {
  const P = p.path, C = p.cum;
  s = Math.max(0, Math.min(p.length, s));
  let i = 1; while (i < C.length - 1 && C[i] < s) i++;
  const t = (s - C[i - 1]) / Math.max(1e-6, C[i] - C[i - 1]);
  return [P[i - 1][0] + (P[i][0] - P[i - 1][0]) * t, P[i - 1][1] + (P[i][1] - P[i - 1][1]) * t];
}

function heading(p: SkiffPlan, s: number, out: boolean) {
  const a = along(p, s - 0.6), b = along(p, s + 0.6);
  const dir = out ? -1 : 1, head = rotOf((b[0] - a[0]) * dir, (b[1] - a[1]) * dir);
  return turn(p.berth.rot, head, sstep((p.length - s - 0.45) / 2.2));
}

/** Deterministic skiff pose at `hour`: resting at berth overnight, sailing out at dawn and back in the afternoon. */
export function skiffAt(p: SkiffPlan, hour: number): SkiffPose {
  const h = Number.isFinite(hour) ? ((hour % 24) + 24) % 24 : 0;
  const home: SkiffPose = { ...p.berth, vis: 1, moving: false };
  const t1 = p.depart, t2 = t1 + p.travel, t3 = p.back, t4 = t3 + p.travel;
  if (h < t1 || h >= t4) return home;
  if (h >= t2 && h < t3) return { ...p.berth, vis: 0, moving: false };
  const out = h < t2;
  const s = out ? (1 - ease((h - t1) / p.travel)) * p.length : ease((h - t3) / p.travel) * p.length;
  const [x, z] = along(p, s);
  return { x, z, rot: heading(p, s, out), vis: sstep(s / 1.8), moving: true };
}
