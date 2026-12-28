import { FOUNDATIONS, ROOF_TYPES, VOLUME_KINDS, WALL_STYLES, type VolumeKind } from "./schema.ts";
import { benchProblem } from "./house-snap.ts";
import { isWing, passageProblem } from "./passages.ts";
import { housePoint, houseVector, newVolume, snap, FLOOR_H, MAX_FLOORS, type House, type Volume, type WalkNode, type World, type RoofType, type WallStyle, type Foundation } from "./world.ts";
import { houseRoofReach } from "./shop-rules.ts";
import { houseFoundation, houseLayout, nearWalls, nodeWall, sideLine, SIDES } from "./house-model.ts";

/** Player-facing edits create new records. The world is changed only after a valid candidate exists. */
export type HouseEdit =
  | { kind: "roof"; value: RoofType }
  | { kind: "pitch" | "curve" | "overhang" | "floors" | "palette"; value: number }
  | { kind: "style"; value: WallStyle }
  | { kind: "foundation"; value: Foundation }
  | { kind: "ridge" }
  | { kind: "toggle"; value: "shutters" | "boxes" | "awning" }
  | { kind: "reroll"; value: number }
  | { kind: "kind"; value: VolumeKind }
  | { kind: "wing"; value: "room" | "tower" | "lookout" | "shed" };

export function editHouse(world: World, house: House, vi: number, edit: HouseEdit): { house: House; vi: number } | null {
  if (!Number.isInteger(vi) || vi < 0 || vi >= house.volumes.length) return null;
  const next = structuredClone(house);
  const v = next.volumes[vi];
  switch (edit.kind) {
    case "roof": if (!ROOF_TYPES.includes(edit.value)) return null; v.roof = edit.value; break;
    case "pitch": if (!Number.isFinite(edit.value) || edit.value < 0.5 || edit.value > 1.6) return null; v.pitch = edit.value; break;
    case "curve": if (!Number.isFinite(edit.value) || edit.value < -1 || edit.value > 1) return null; v.curve = edit.value; break;
    case "overhang": if (!Number.isFinite(edit.value) || edit.value < 0.05 || edit.value > 0.45) return null; v.overhang = edit.value; break;
    case "floors": if (!Number.isInteger(edit.value)) return null; v.floors = Math.max(1, Math.min(MAX_FLOORS, v.floors + edit.value)); break;
    case "palette": if (!Number.isInteger(edit.value) || edit.value < 0 || edit.value > 7) return null; next.palette = edit.value; break;
    case "style": if (!WALL_STYLES.includes(edit.value)) return null; next.style = edit.value; break;
    case "foundation": if (!FOUNDATIONS.includes(edit.value)) return null; next.foundation = edit.value; break;
    case "ridge": v.ridgeX = !(v.ridgeX ?? (v.x1 - v.x0 >= v.z1 - v.z0)); break;
    case "toggle": if (!["shutters", "boxes", "awning"].includes(edit.value)) return null; next[edit.value] = !next[edit.value]; break;
    case "reroll": if (!Number.isFinite(edit.value)) return null; next.seed = edit.value; next.volumes = next.volumes.map(vol => ({ ...vol, openings: undefined })); break;
    case "kind": if (!VOLUME_KINDS.includes(edit.value)) return null; v.kind = edit.value === "room" ? undefined : edit.value; break;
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
    y: houseFoundation(world, origin).base,
    site: origin.volumes.map(({ x0, x1, z0, z1 }) => ({ x0, x1, z0, z1 })),
  };
}

function findWing(world: World, h: House, vi: number, kind: "room" | "tower" | "lookout" | "shed"): Volume | null {
  const main = h.volumes[vi] ?? h.volumes[0];
  const size = kind === "shed" ? [2, 1.5] : kind === "room" ? [2.5, 2] : [2, 2];
  for (const [nx, nz] of SIDES) {
    const alongX = nz !== 0, [len, dep] = size;
    const mid = alongX ? snap((main.x0 + main.x1) / 2) : snap((main.z0 + main.z1) / 2);
    for (const shift of [0, -1, 1, -1.5, 1.5]) {
      const c = mid + shift;
      const r = alongX
        ? { x0: snap(c - len / 2), x1: snap(c - len / 2) + len, z0: nz > 0 ? main.z1 : main.z0 - dep, z1: nz > 0 ? main.z1 + dep : main.z0 }
        : { z0: snap(c - len / 2), z1: snap(c - len / 2) + len, x0: nx > 0 ? main.x1 : main.x0 - dep, x1: nx > 0 ? main.x1 + dep : main.x0 };
      const floors = kind === "shed" ? 1 : kind === "room" ? Math.max(1, main.floors - 1) : Math.min(MAX_FLOORS, main.floors + 1);
      const v = newVolume(r.x0, r.z0, r.x1, r.z1, floors, kind === "shed" ? "shed" : kind === "room" ? "gable" : "hip");
      v.wing = true;
      if (kind === "shed") v.ridgeX = !alongX;
      if (kind === "tower" || kind === "lookout") v.kind = kind;
      if (!world.footprintFree(r.x0, r.z0, r.x1, r.z1, h, 1, houseRoofReach(v), h)) continue;
      if (h.volumes.some(o => r.x0 < o.x1 - 0.01 && r.x1 > o.x0 + 0.01 && r.z0 < o.z1 - 0.01 && r.z1 > o.z0 + 0.01)) continue;
      if (benchProblem(world, { ...h, volumes: [...h.volumes, v] })) continue;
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

/** Pull a wall segment or the middle of a wall out into a new wing. */
export function extrudeWing(
  orig: House, vi: number, side: number, a: number, b: number, depth: number, shift: boolean,
): { ok: true; volumes: Volume[] } | { ok: false; why?: string } {
  const volumes = orig.volumes.map(v => ({ ...v }));
  const par = volumes[vi];
  if (!par) return { ok: false };
  if (depth >= 0.5) {
    const r = side === 0 ? { x0: a, x1: b, z0: par.z1, z1: par.z1 + depth }
      : side === 2 ? { x0: a, x1: b, z0: par.z0 - depth, z1: par.z0 }
      : side === 1 ? { z0: a, z1: b, x0: par.x1, x1: par.x1 + depth }
      : { z0: a, z1: b, x0: par.x0 - depth, x1: par.x0 };
    if (volumes.some((o, oi) => oi !== vi && o.x0 <= r.x0 + 1e-3 && o.x1 >= r.x1 - 1e-3 && o.z0 <= r.z0 + 1e-3 && o.z1 >= r.z1 - 1e-3))
      return { ok: false, why: "That stretch already has a wing — select it to reshape" };
    if (volumes.some(o => r.x0 < o.x1 - 0.01 && r.x1 > o.x0 + 0.01 && r.z0 < o.z1 - 0.01 && r.z1 > o.z0 + 0.01))
      return { ok: false };
    const floors = shift ? Math.max(1, par.floors - 1) : par.floors;
    const nv = newVolume(r.x0, r.z0, r.x1, r.z1, floors, par.roof === "flat" ? "flat" : !shift && par.roof === "shed" ? "shed" : "gable");
    nv.wing = true;
    if (!shift) {
      nv.ridgeX = side % 2 === 1; // gable end faces out
      nv.pitch = par.pitch; nv.curve = par.curve; nv.overhang = Math.min(par.overhang, 0.18);
    }
    volumes.push(nv);
  }
  return { ok: true, volumes };
}

/** Stretch one wall of `h.volumes[vi]` to `val`, sliding any wings attached to that wall along with it. */
export function resizeVolume(h: House, vi: number, side: number, val: number): Volume[] | null {
  const v = h.volumes[vi];
  if (!v) return null;
  const test: Volume = { ...v };
  if (test.wing === undefined && isWing(h, v)) test.wing = true;
  const minSize = 1;
  if (side === 0) test.z1 = Math.max(v.z0 + minSize, val);
  else if (side === 2) test.z0 = Math.min(v.z1 - minSize, val);
  else if (side === 1) test.x1 = Math.max(v.x0 + minSize, val);
  else test.x0 = Math.min(v.x1 - minSize, val);
  if (test.x0 === v.x0 && test.x1 === v.x1 && test.z0 === v.z0 && test.z1 === v.z1) return null;
  if (test.x1 - test.x0 > 9 || test.z1 - test.z0 > 9) return null;
  const oldC = side === 0 ? v.z1 : side === 1 ? v.x1 : side === 2 ? v.z0 : v.x0;
  const newC = side === 0 ? test.z1 : side === 1 ? test.x1 : side === 2 ? test.z0 : test.x0;
  const delta = newC - oldC;
  const volumes = h.volumes.map((o, oi) => {
    if (oi === vi) return test;
    const touches = side === 0 ? Math.abs(o.z0 - oldC) < 1e-3 : side === 2 ? Math.abs(o.z1 - oldC) < 1e-3 : side === 1 ? Math.abs(o.x0 - oldC) < 1e-3 : Math.abs(o.x1 - oldC) < 1e-3;
    const overlap = side % 2 ? o.z0 < v.z1 && o.z1 > v.z0 : o.x0 < v.x1 && o.x1 > v.x0;
    if (!touches || !overlap) return o;
    return side % 2 ? { ...o, x0: o.x0 + delta, x1: o.x1 + delta } : { ...o, z0: o.z0 + delta, z1: o.z1 + delta };
  });
  for (let i = 0; i < volumes.length; i++) for (let j = i + 1; j < volumes.length; j++) {
    const a = volumes[i], b = volumes[j];
    if (a.x0 < b.x1 - 0.01 && a.x1 > b.x0 + 0.01 && a.z0 < b.z1 - 0.01 && a.z1 > b.z0 + 0.01) return null;
  }
  return volumes;
}

/** Translate `orig` by `(dx, dz)` in world space, carrying its rotation pivot if framed. */
export function translateHouse(h: House, orig: House, dx: number, dz: number): House | null {
  const volumes = orig.volumes.map(v => ({ ...v, x0: v.x0 + dx, x1: v.x1 + dx, z0: v.z0 + dz, z1: v.z1 + dz }));
  if (volumes.every((v, i) => v.x0 === h.volumes[i]?.x0 && v.z0 === h.volumes[i]?.z0)) return null;
  const candidate: House = { ...h, volumes };
  if (orig.frame) candidate.frame = { ...orig.frame, x: orig.frame.x + dx, z: orig.frame.z + dz };
  return candidate;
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
  const base = houseFoundation(world, h).base, origBase = houseFoundation(world, orig).base;
  const sameBase = Math.abs(base - origBase) < 1e-6;
  const sameFrame = (h.frame?.x ?? 0) === (orig.frame?.x ?? 0) &&
    (h.frame?.z ?? 0) === (orig.frame?.z ?? 0) && (h.frame?.rot ?? 0) === (orig.frame?.rot ?? 0);
  const updated: WalkNode[] = [];
  for (const dr of doors) {
    const n = world.nodes.get(dr.id), v = h.volumes[dr.vi], ov = orig.volumes[dr.vi];
    if (!n || !v || !ov) continue;
    if (sameBase && sameFrame && v.x0 === ov.x0 && v.x1 === ov.x1 && v.z0 === ov.z0 && v.z1 === ov.z1 && v.floors === ov.floors) continue;
    const alongX = dr.side % 2 === 0;
    const lo = alongX ? v.x0 : v.z0, hi = alongX ? v.x1 : v.z1;
    const olo = alongX ? ov.x0 : ov.z0, ohi = alongX ? ov.x1 : ov.z1;
    const shift = Math.abs((lo - olo) - (hi - ohi)) < 1e-6 ? lo - olo : 0;
    // Keep the door's along-wall position in local coordinates while resizing.
    const { a, n: [nx, nz] } = sideLine(ov, dr.side);
    const at = (alongX ? a[0] + nz * dr.t : a[1] - nx * dr.t) + shift;
    const padLo = Math.min(0.5, Math.max(0.25, at - (olo + shift)));
    const padHi = Math.min(0.5, Math.max(0.25, (ohi + shift) - at));
    const c = Math.min(hi - padHi, Math.max(lo + padLo, at));
    const wall = sideLine(v, dr.side).a;
    const point = housePoint(h, alongX ? c : wall[0], alongX ? wall[1] : c);
    const offset = houseVector(h, nx * dr.d, nz * dr.d);
    updated.push({ ...n, x: point.x + offset.x, z: point.z + offset.z, y: base + Math.min(v.floors - 1, dr.floor) * FLOOR_H });
  }
  return updated;
}
