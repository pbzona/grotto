import type * as THREE from "three/webgpu";
import type { App } from "../app.ts";
import type { SoundVerb } from "../sound.ts";
import { N, WATER_Y, houseLocal, snap, type PaintType } from "../../model/world.ts";
import { isLandmark } from "../../model/shop-rules.ts";
import { SIDES } from "../../model/house-model.ts";
import { tavernAt } from "../../model/hull-access.ts";
import { nearestWallDock } from "../../model/house-snap.ts";
import { clampStair } from "../../model/walkway-rules.ts";
import { extrudeWing, liftVolumes, resizeVolume, translateHouse } from "../../model/house-ops.ts";
import type { Drag, Selection, TerrainOp, ToolId } from "./types.ts";

export interface DragHost {
  readonly app: App;
  readonly tool: ToolId;
  readonly terrainOp: TerrainOp;
  readonly paintType: PaintType | "erase";
  readonly brush: number;
  readonly bypassSnap: boolean;
  sel: Selection | null;
  hover: THREE.Vector3 | null;
  housesChanged: boolean;
  planeHit(y: number): THREE.Vector3 | null;
  surface(): THREE.Vector3 | null;
  ground(): THREE.Vector3 | null;
  boardingHit(): THREE.Vector3 | null;
  toast(msg: string): void;
  toastSoft(msg: string): void;
  refreshHandles(): void;
  refreshHighlight(): void;
  updateBrush(): void;
  select(s: Selection | null): void;
  notifyChange(): void;
  playSound?(verb: SoundVerb): void;
}

export function applyStroke(host: DragHost, d: Extract<Drag, { t: "stroke" }>, p: THREE.Vector3, first: boolean) {
  const now = performance.now();
  if (host.tool === "terrain") {
    if (!first && now - d.last < (host.terrainOp === "smooth" || host.terrainOp === "flatten" ? 60 : 170)) return;
    d.last = now;
    const change = host.app.ops.terrainStroke(host.terrainOp, p.x, p.z, host.brush, d.flat);
    if (change) { d.changed = true; host.app.playCarve(p.x, p.z, host.brush); host.playSound?.("carve"); host.app.recordChange(change); }
  } else {
    if (!first && now - d.last < 30) return;
    d.last = now;
    const change = host.app.ops.paintDisc(host.paintType, p.x, p.z, host.brush * 0.8, host.paintType === "erase" ? 0.5 : 1);
    d.changed = true;
    host.playSound?.("paint");
    host.app.recordChange(change);
  }
}

/** Pull a new walkway segment out of a dead end. */
export function dragExtend(host: DragHost, d: Extract<Drag, { t: "extend" }>) {
  const world = host.app.world;
  const from = world.nodes.get(d.from); if (!from) return;
  const g = host.surface(); if (!g) return;
  // pulled up to a house it docks at the wall, so it really opens a door
  const dock = host.bypassSnap ? null : host.boardingHit() ?? tavernAt(world, g.x, g.z) ?? nearestWallDock(world, g, () => from.y);
  const x = dock?.x ?? Math.round(g.x * 4) / 4, z = dock?.z ?? Math.round(g.z * 4) / 4;
  if (Math.hypot(x - from.x, z - from.z) < 0.6) return;
  if (d.node && d.node.x === x && d.node.z === z && (dock?.y === undefined || d.node.y === dock.y)) return;
  const result = host.app.ops.previewExtension(from.id, x, z, d.node?.id, dock?.y);
  if (!result.ok) { host.toastSoft(result.why); return; }
  d.node = result.value;
  d.changed = true;
  host.playSound?.(dock ? "snap" : "step");
  host.app.recordChange(result.change);
}

/** Pull a wall segment or the middle of a wall out into a new wing. */
function dragSeg(host: DragHost, d: Extract<Drag, { t: "seg" }>) {
  const s = host.sel; if (s?.kind !== "house") return;
  const h = host.app.world.houses.get(s.id); if (!h) return;
  const hit = host.planeHit(d.plane); if (!hit) return;
  const [nx, nz] = SIDES[d.side];
  const local = houseLocal(h, hit.x, hit.z);
  const out = (local.x - (d.side % 2 ? d.wall : 0)) * nx + (local.z - (d.side % 2 ? 0 : d.wall)) * nz;
  const depth = d.shift ? Math.max(1, Math.min(9, snap(out))) : Math.max(0, Math.min(6, snap(out)));
  const next = extrudeWing(d.orig, d.vi, d.side, d.a, d.b, depth, d.shift);
  if (!next.ok) { if (next.why) host.toast(next.why); return; }
  if (JSON.stringify(next.volumes) === JSON.stringify(h.volumes)) return;
  const result = host.app.ops.reshapeHouse(d.orig, next.volumes);
  // Partial overlap is expected while pulling a wing across a walk.
  if (!result.ok) return;
  if (d.shift) {
    host.sel = { ...s, vi: next.volumes.length - 1 };
    host.refreshHandles();
  }
  host.housesChanged = true;
  host.playSound?.("step");
  host.app.recordChange(result.change);
  host.refreshHighlight();
}

/** Raise or lower one stretch of a volume: it splits into up to three parts; the parts left lower become flat roof terraces. */
function dragLift(host: DragHost, d: Extract<Drag, { t: "lift" }>, e: PointerEvent) {
  const s = host.sel; if (s?.kind !== "house") return;
  const h = host.app.world.houses.get(s.id); if (!h) return;
  const lifted = liftVolumes(d.orig, d.vi, d.alongX, d.a, d.b, (d.y0 - e.clientY) / 45);
  if (!lifted || lifted.df === d.df) return;
  const result = host.app.ops.replaceHouse(h.id, { ...h, volumes: lifted.volumes });
  if (!result.ok) { host.toastSoft(result.why); return; }
  d.df = lifted.df;
  host.sel = { kind: "house", id: h.id, vi: lifted.vi };
  host.housesChanged = true;
  host.playSound?.("step");
  host.app.recordChange(result.change);
  host.refreshHighlight(); host.notifyChange();
}

function dragSide(host: DragHost, d: Extract<Drag, { t: "side" }>) {
  const s = host.sel; if (s?.kind !== "house") return;
  const h = host.app.world.houses.get(s.id); if (!h) return;
  const hit = host.planeHit(d.plane); if (!hit) return;
  const local = houseLocal(h, hit.x, hit.z);
  const val = snap((d.side % 2 ? local.x : local.z) - d.grab);
  const volumes = resizeVolume(h, s.vi, d.side, val);
  if (!volumes) return;
  const result = host.app.ops.reshapeHouse(d.orig, volumes, d.doors);
  if (!result.ok) { host.toastSoft(result.why); return; }
  host.housesChanged = true;
  host.playSound?.("step");
  host.app.recordChange(result.change);
  host.refreshHandles(); host.refreshHighlight();
}

function dragMove(host: DragHost, d: Extract<Drag, { t: "move" }>) {
  const s = host.sel; if (s?.kind !== "house") return;
  const h = host.app.world.houses.get(s.id); if (!h) return;
  const g = host.planeHit(d.start.y); if (!g) return;
  const candidate = translateHouse(h, d.orig, snap(g.x - d.start.x), snap(g.z - d.start.z));
  if (!candidate) return;
  const result = host.app.ops.replaceHouse(h.id, candidate, { origin: d.orig, doors: d.doors });
  if (!result.ok) return;
  host.housesChanged = true;
  host.playSound?.("step");
  host.app.recordChange(result.change);
  host.refreshHandles(); host.refreshHighlight();
}

function dragFloors(host: DragHost, d: Extract<Drag, { t: "floors" }>, e: PointerEvent) {
  const s = host.sel; if (s?.kind !== "house") return;
  const h = host.app.world.houses.get(s.id); if (!h) return;
  const v = h.volumes[s.vi];
  const f = Math.max(1, Math.min(4, d.floors0 + Math.round((d.y0 - e.clientY) / 45)));
  if (f !== v.floors) {
    const result = host.app.ops.replaceHouse(h.id, { ...h, volumes: h.volumes.map((part, i) => i === s.vi ? { ...part, floors: f } : part) });
    if (!result.ok) return;
    host.housesChanged = true; host.playSound?.("step"); host.app.recordChange(result.change); host.refreshHandles(); host.notifyChange();
  }
}

export function updateDrag(host: DragHost, d: Drag, e: PointerEvent) {
  const world = host.app.world;
  switch (d.t) {
    case "stroke": {
      const g = host.ground();
      if (g) { host.hover = g; applyStroke(host, d, g, false); host.updateBrush(); }
      break;
    }
    case "side": dragSide(host, d); break;
    case "seg": dragSeg(host, d); break;
    case "lift": dragLift(host, d, e); break;
    case "extend": dragExtend(host, d); break;
    case "move": dragMove(host, d); break;
    case "floors": dragFloors(host, d, e); break;
    case "nodeY": {
      const n = world.nodes.get(d.id); if (!n) break;
      const dy = (d.oy - e.clientY) / 40 * 0.25;
      const path = world.edgesOf(n.id).some(edge => edge.style === "path");
      const y = path ? d.y0 + Math.round(dy * 4) / 4 : Math.round((d.y0 + dy) * 4) / 4;
      const floor = path ? WATER_Y : Math.max(world.height(n.x, n.z), WATER_Y) + 0.2;
      const ny = Math.max(floor, clampStair(world, n, Math.min(12, y)));
      if (ny !== n.y) {
        const result = host.app.ops.moveNode(n.id, n.x, n.z, ny);
        if (result.ok) { d.changed = true; host.playSound?.("step"); host.app.recordChange(result.change); host.refreshHandles(); host.refreshHighlight(); }
        else host.toastSoft(result.why);
      }
      break;
    }
    case "nodeMove": case "propMove": {
      const g = host.planeHit(d.start.y); if (!g) break;
      const x = Math.min(N - 0.3, Math.max(0.3, d.ox + g.x - d.start.x)), z = Math.min(N - 0.3, Math.max(0.3, d.oz + g.z - d.start.z));
      if (d.t === "nodeMove") {
        const n = world.nodes.get(d.id); if (!n) break;
        const tie = !host.bypassSnap && world.edgesOf(n.id).length === 1 ? host.boardingHit() ?? tavernAt(world, x, z, 1) : null;
        const nx = tie?.x ?? Math.round(x * 4) / 4, nz = tie?.z ?? Math.round(z * 4) / 4;
        if (nx === n.x && nz === n.z && (tie?.y === undefined || tie.y === n.y)) break;
        const result = host.app.ops.moveNode(n.id, nx, nz, tie?.y);
        if (!result.ok) { host.toastSoft(result.why); break; }
        d.changed = true; host.playSound?.(tie ? "snap" : "step"); host.app.recordChange(result.change);
        host.refreshHandles(); host.refreshHighlight();
        break;
      }
      const p = world.props.get(d.id); if (!p) break;
      const px = isLandmark(p.type) ? x : Math.round(x * 10) / 10, pz = isLandmark(p.type) ? z : Math.round(z * 10) / 10;
      if (px === p.x && pz === p.z) break;
      const result = host.app.ops.reviseProp(p.id, { x: px, z: pz }, host.bypassSnap);
      if (!result.ok) { host.toastSoft(result.why); break; }
      if (result.value.x !== p.x || result.value.z !== p.z) host.playSound?.("step");
      d.changed = true; host.app.recordChange(result.change);
      host.refreshHandles(); host.refreshHighlight();
      break;
    }
  }
}

export function finishDrag(host: DragHost, d: Drag, previousBypass: boolean) {
  switch (d.t) {
    case "stroke":
      if (!d.changed) host.app.cancel();
      else if (host.tool === "terrain") { const change = host.app.ops.settleTerrainWalks(); if (change) host.app.recordChange(change); }
      break;
    case "extend":
      if (d.changed && previousBypass !== host.bypassSnap) dragExtend(host, d);
      if (!d.changed || !d.node) host.app.cancel();
      else {
        const result = host.app.ops.finishExtension(d.from, d.node.id);
        if (!result.ok) { host.app.cancel(); host.toast(result.why); }
        else { host.app.recordChange(result.change); host.select({ kind: "node", id: result.value.id }); }
      }
      host.notifyChange();
      break;
    case "seg": case "lift":
      if (!host.housesChanged) host.app.cancel();
      host.housesChanged = false;
      host.refreshHandles(); host.refreshHighlight(); host.notifyChange();
      break;
    case "side": case "move": case "floors":
      if (!host.housesChanged) host.app.cancel();
      host.housesChanged = false;
      host.refreshHandles(); host.notifyChange();
      break;
    case "nodeY": case "nodeMove": case "propMove":
      if (!d.changed) host.app.cancel();
      else if (d.t !== "propMove") { const change = host.app.ops.finishWalkwayEdit(new Set([d.id])); if (change) host.app.recordChange(change); }
      host.notifyChange();
      break;
  }
}
