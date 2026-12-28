// Daytime fishing skiffs: derived from connected boatyards and open piers, sailing out past the cove
// mouth during daylight and resting at their berths overnight. Nothing is saved; scrubbing the hour
// dial replays every voyage deterministically.

import { easeSin, rotOf, samplePolyline, segDist, sstep as smoothstep, toWorld, turnAngle, wrapHour } from "./schema.ts";
import { World, N, WATER_Y, landingAngle, type Prop } from "./world.ts";
import { BOATYARD_SLIP, SHOP_DIMS, isLandmark, landmarkSamples } from "./shop-rules.ts";
import { padGap } from "./smuggling.ts";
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
const sstep = (t: number) => smoothstep(0, 1, t);

function berthClear(world: World, x: number, z: number, rot: number, avoid: readonly Pt[], skipId?: string) {
  const fx = -Math.sin(rot), fz = Math.cos(rot);
  const stations: [number, number][] = [];
  for (let i = -2; i <= 2; i++) {
    const off = SKIFF_HALF_LEN * i / 2;
    const px = x + fx * off, pz = z + fz * off;
    if (px < 0.7 || pz < 0.7 || px > N - 0.7 || pz > N - 0.7) return false;
    if (world.height(px, pz) > WATER_Y - SKIFF_DRAFT || world.houseAt(px, pz, SKIFF_BEAM + 0.15)) return false;
    for (const across of [-SKIFF_BEAM, SKIFF_BEAM]) {
      if (world.height(px + across * fz, pz - across * fx) > WATER_Y - SKIFF_DRAFT) return false;
    }
    stations.push([px, pz]);
  }
  for (const e of world.edges.values()) {
    const a = world.nodes.get(e.a), b = world.nodes.get(e.b);
    if (!a || !b) continue;
    const minD = e.width / 2 + SKIFF_BEAM + 0.25;
    for (const [px, pz] of stations) if (segDist(px, pz, a.x, a.z, b.x, b.z) < minD) return false;
  }
  for (const n of world.nodes.values()) {
    if (n.pad > 0 && padGap(world, n, x, z) < SKIFF_HALF_LEN + 0.15) return false;
  }
  for (const p of world.props.values()) {
    if (p.id === skipId) continue;
    if (p.type === "rowboat" || p.type === "sloop") {
      if (Math.hypot(p.x - x, p.z - z) < (p.type === "sloop" ? 2.4 : 1.7)) return false;
    } else if (isLandmark(p.type)) {
      for (const [lx, lz] of landmarkSamples(p)) {
        if (Math.hypot(lx - x, lz - z) < 0.85) return false;
        for (const [px, pz] of stations) if (Math.hypot(lx - px, lz - pz) < SKIFF_BEAM + 0.3) return false;
      }
    }
  }
  for (const [ax, az] of avoid) if (Math.hypot(ax - x, az - z) < 2.6) return false;
  return true;
}

interface Candidate { id: string; source: "boatyard" | "pier"; x: number; z: number; rot: number }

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
      out.push({ id: p.id, source: "boatyard", x: slip.x, z: slip.z, rot: p.rot });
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
export function planSkiffs(world: World, avoid: readonly Pt[] = [], rowGrid?: NavGrid): SkiffPlan[] {
  const cands = candidates(world, avoid);
  if (!cands.length) return [];
  const grid: NavGrid = rowGrid ?? navGrid(world, false);
  const chosen: SkiffPlan[] = [];
  const taken: Pt[] = [...avoid];

  for (const c of cands) {
    if (chosen.length >= MAX_SKIFFS) break;
    if (taken.some(([tx, tz]) => Math.hypot(tx - c.x, tz - c.z) < 2.6)) continue;
    const path = gridRoute(grid, c.x, c.z, [], 2.0, true);
    if (!path || path.length < 3) continue;
    // Confirm the final berth approach stays on navigable rowboat water (tidy already verified interior legs).
    const [ax, az] = path[path.length - 2], [bx, bz] = path[path.length - 1];
    const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / 0.5));
    let valid = true;
    for (let k = 0; k <= steps; k++) {
      if (!isFree(grid, ax + (bx - ax) * k / steps, az + (bz - az) * k / steps)) { valid = false; break; }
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
  return samplePolyline(p.path, p.cum, p.length, s);
}

function heading(p: SkiffPlan, s: number, out: boolean) {
  const a = along(p, s - 0.6), b = along(p, s + 0.6);
  const dir = out ? -1 : 1, head = rotOf((b[0] - a[0]) * dir, (b[1] - a[1]) * dir);
  return turnAngle(p.berth.rot, head, sstep((p.length - s - 0.45) / 2.2));
}

/** Deterministic skiff pose at `hour`: resting at berth overnight, sailing out at dawn and back in the afternoon. */
export function skiffAt(p: SkiffPlan, hour: number): SkiffPose {
  const h = wrapHour(hour);
  const home: SkiffPose = { ...p.berth, vis: 1, moving: false };
  const t1 = p.depart, t2 = t1 + p.travel, t3 = p.back, t4 = t3 + p.travel;
  if (h < t1 || h >= t4) return home;
  if (h >= t2 && h < t3) return { ...p.berth, vis: 0, moving: false };
  const out = h < t2;
  const s = out ? (1 - easeSin((h - t1) / p.travel)) * p.length : easeSin((h - t3) / p.travel) * p.length;
  const [x, z] = along(p, s);
  return { x, z, rot: heading(p, s, out), vis: sstep(s / 1.8), moving: true };
}
