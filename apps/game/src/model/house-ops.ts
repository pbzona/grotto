import { benchProblem } from "./house-snap.ts";
import { passageProblem } from "./passages.ts";
import { housePoint, houseVector, newVolume, snap, FLOOR_H, MAX_FLOORS, type House, type Volume, type WalkNode, type World, type RoofType, type WallStyle, type Foundation } from "./world.ts";
import { houseLayout, nearWalls, nodeWall, sideLine } from "./house-model.ts";

/** Player-facing edits create new records. The world is changed only after a valid candidate exists. */
export type HouseEdit =
  | { kind: "roof"; value: RoofType }
  | { kind: "pitch" | "curve" | "overhang" | "floors" | "palette"; value: number }
  | { kind: "style"; value: WallStyle }
  | { kind: "foundation"; value: Foundation }
  | { kind: "ridge" }
  | { kind: "toggle"; value: "shutters" | "boxes" | "awning" }
  | { kind: "reroll"; value: number }
  | { kind: "kind"; value: Volume["kind"] | "room" }
  | { kind: "wing"; value: "room" | "tower" | "lookout" | "shed" };

export function editHouse(world: World, house: House, vi: number, edit: HouseEdit): { house: House; vi: number } | null {
  if (!Number.isInteger(vi) || vi < 0 || vi >= house.volumes.length) return null;
  const next = structuredClone(house);
  const v = next.volumes[vi];
  switch (edit.kind) {
    case "roof": if (!["gable", "hip", "flat", "shed"].includes(edit.value)) return null; v.roof = edit.value; break;
    case "pitch": if (!Number.isFinite(edit.value) || edit.value < 0.5 || edit.value > 1.6) return null; v.pitch = edit.value; break;
    case "curve": if (!Number.isFinite(edit.value) || edit.value < -1 || edit.value > 1) return null; v.curve = edit.value; break;
    case "overhang": if (!Number.isFinite(edit.value) || edit.value < 0.05 || edit.value > 0.45) return null; v.overhang = edit.value; break;
    case "floors": if (!Number.isInteger(edit.value)) return null; v.floors = Math.max(1, Math.min(MAX_FLOORS, v.floors + edit.value)); break;
    case "palette": if (!Number.isInteger(edit.value) || edit.value < 0 || edit.value > 7) return null; next.palette = edit.value; break;
    case "style": if (!["plaster", "plank", "stone"].includes(edit.value)) return null; next.style = edit.value; break;
    case "foundation": if (!["auto", "stilts", "keyed", "rock"].includes(edit.value)) return null; next.foundation = edit.value; break;
    case "ridge": v.ridgeX = !(v.ridgeX ?? (v.x1 - v.x0 >= v.z1 - v.z0)); break;
    case "toggle": if (!["shutters", "boxes", "awning"].includes(edit.value)) return null; next[edit.value] = !next[edit.value]; break;
    case "reroll": if (!Number.isFinite(edit.value)) return null; next.seed = edit.value; next.volumes = next.volumes.map(vol => ({ ...vol, openings: undefined })); break;
    case "kind": if (edit.value !== "room" && edit.value !== "tower" && edit.value !== "lookout") return null; v.kind = edit.value === "room" ? undefined : edit.value; break;
    case "wing": {
      if (!["room", "tower", "lookout", "shed"].includes(edit.value)) return null;
      anchorExtension(world, house, next);
      const wing = findWing(world, next, vi, edit.value);
      if (!wing) return null;
      next.volumes.push(wing);
      vi = next.volumes.length - 1;
    }
  }
  return { house: next, vi };
}

/** Keep the first site through repeated previews and later additions, not the last drag sample. */
export function anchorExtension(world: World, origin: House, next: House) {
  if (origin.benchY !== undefined || origin.extension) return;
  next.extension = {
    y: houseLayout(world, origin).base,
    site: origin.volumes.map(({ x0, x1, z0, z1 }) => ({ x0, x1, z0, z1 })),
  };
}

function findWing(world: World, h: House, vi: number, kind: "room" | "tower" | "lookout" | "shed"): Volume | null {
  const main = h.volumes[vi] ?? h.volumes[0];
  const size = kind === "shed" ? [2, 1.5] : kind === "room" ? [2.5, 2] : [2, 2];
  const sides: [number, number][] = [[0, 1], [1, 0], [0, -1], [-1, 0]];
  for (const [nx, nz] of sides) {
    const alongX = nz !== 0, [len, dep] = size;
    const mid = alongX ? snap((main.x0 + main.x1) / 2) : snap((main.z0 + main.z1) / 2);
    for (const shift of [0, -1, 1, -1.5, 1.5]) {
      const c = mid + shift;
      const r = alongX
        ? { x0: snap(c - len / 2), x1: snap(c - len / 2) + len, z0: nz > 0 ? main.z1 : main.z0 - dep, z1: nz > 0 ? main.z1 + dep : main.z0 }
        : { z0: snap(c - len / 2), z1: snap(c - len / 2) + len, x0: nx > 0 ? main.x1 : main.x0 - dep, x1: nx > 0 ? main.x1 + dep : main.x0 };
      if (!world.footprintFree(r.x0, r.z0, r.x1, r.z1, h)) continue;
      if (h.volumes.some(o => r.x0 < o.x1 - 0.01 && r.x1 > o.x0 + 0.01 && r.z0 < o.z1 - 0.01 && r.z1 > o.z0 + 0.01)) continue;
      const floors = kind === "shed" ? 1 : kind === "room" ? Math.max(1, main.floors - 1) : Math.min(MAX_FLOORS, main.floors + 1);
      const v = newVolume(r.x0, r.z0, r.x1, r.z1, floors, kind === "shed" ? "shed" : kind === "room" ? "gable" : "hip");
      v.wing = true;
      if (benchProblem(world, { ...h, volumes: [...h.volumes, v] })) continue;
      if (kind === "shed") v.ridgeX = !alongX;
      if (kind === "tower" || kind === "lookout") v.kind = kind;
      if (passageProblem(world, { ...h, volumes: [...h.volumes, v] })) continue;
      return v;
    }
  }
  return null;
}

/** Lift or lower one stretch of a volume by whole storeys, splitting it into up to three parts.
 * Volumes stay within 1..MAX_FLOORS; `df` is the clamped delta actually applied. */
export function liftVolumes(orig: House, vi: number, alongX: boolean, a: number, b: number, steps: number): { volumes: Volume[]; vi: number; df: number } | null {
  const ov = orig.volumes[vi];
  if (!ov || !Number.isFinite(steps)) return null;
  const df = Math.max(1 - ov.floors, Math.min(MAX_FLOORS - ov.floors, Math.round(steps)));
  if (df === 0) return { volumes: orig.volumes.map(v => ({ ...v })), vi, df };
  const lo = alongX ? ov.x0 : ov.z0, hi = alongX ? ov.x1 : ov.z1;
  const piece = (p0: number, p1: number) => alongX ? { ...ov, x0: p0, x1: p1, openings: undefined } : { ...ov, z0: p0, z1: p1, openings: undefined };
  const parts: Volume[] = [];
  if (a - lo > 1e-3) parts.push(piece(lo, a));
  const mid = piece(a, b);
  mid.floors = ov.floors + df;
  parts.push(mid);
  if (hi - b > 1e-3) parts.push(piece(b, hi));
  for (const p of parts) {
    if (p === mid) { if (df < 0) p.roof = "flat"; continue; }
    if (df > 0) p.roof = "flat"; // the lower parts become terraces to step out onto
    p.ridgeX = ov.ridgeX ?? (ov.x1 - ov.x0 >= ov.z1 - ov.z0);
  }
  mid.ridgeX = df > 0 ? !(ov.ridgeX ?? (ov.x1 - ov.x0 >= ov.z1 - ov.z0)) : mid.ridgeX;
  const volumes = orig.volumes.map(v => ({ ...v }));
  volumes.splice(vi, 1, ...parts);
  return { volumes, vi: vi + parts.indexOf(mid), df };
}

export interface DoorEnd { id: string; vi: number; side: number; t: number; d: number; floor: number }

export function doorEnds(world: World, h: House): DoorEnd[] {
  const layout = houseLayout(world, h), out: DoorEnd[] = [];
  for (const n of world.nodes.values()) {
    if (!world.edgesOf(n.id).length || !nearWalls(h, n.x, n.z)) continue;
    const hit = nodeWall(h, n, layout.base, layout.passages);
    if (hit) out.push({ id: n.id, vi: hit.vi, side: hit.side, t: hit.t, d: hit.d, floor: hit.floor });
  }
  return out;
}

export function followedDoors(world: World, h: House, orig: House, doors: DoorEnd[]): WalkNode[] {
  if (!doors.length) return [];
  const base = houseLayout(world, h).base, updated: WalkNode[] = [];
  for (const dr of doors) {
    const n = world.nodes.get(dr.id), v = h.volumes[dr.vi], ov = orig.volumes[dr.vi];
    if (!n || !v || !ov) continue;
    const alongX = dr.side % 2 === 0;
    const lo = alongX ? v.x0 : v.z0, hi = alongX ? v.x1 : v.z1;
    const olo = alongX ? ov.x0 : ov.z0, ohi = alongX ? ov.x1 : ov.z1;
    const shift = Math.abs((lo - olo) - (hi - ohi)) < 1e-6 ? lo - olo : 0;
    // Keep the door's along-wall position in local coordinates while resizing.
    const { a, n: [nx, nz] } = sideLine(ov, dr.side);
    const at = (alongX ? a[0] + nz * dr.t : a[1] - nx * dr.t) + shift;
    const c = Math.min(hi - 0.5, Math.max(lo + 0.5, at));
    const wall = sideLine(v, dr.side).a;
    const point = housePoint(h, alongX ? c : wall[0], alongX ? wall[1] : c);
    const offset = houseVector(h, nx * dr.d, nz * dr.d);
    updated.push({ ...n, x: point.x + offset.x, z: point.z + offset.z, y: base + Math.min(v.floors - 1, dr.floor) * FLOOR_H });
  }
  return updated;
}
