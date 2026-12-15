import { hullAccess, tavernAt } from "../model/hull-access.ts";
import * as THREE from "three/webgpu";
import type { App } from "./app.ts";
import { World, N, snap, House, Volume, newVolume, FLOOR_H, PaintType, PropType, WalkNode, WalkEdge, RoofType, WATER_Y, DECK_Y, Prop, propOpt, housePoint, houseLocal, houseVector } from "../model/world.ts";
import { grottoDims, grottoTies, QUAY_HALF, GROTTO_OPTS } from "../model/grotto.ts";
import { isLandmark, isShop, isGreenery, SHOP_DIMS, BOATYARD_SLIP, shopDoorAt, hullDims } from "../model/shop-rules.ts";
import { MeshBuilder, type V3 } from "../geometry/mesh.ts";
import { buildHouse, type HouseBuild } from "../geometry/houses.ts";
import { nearestWallDock, planHouseSnap } from "../model/house-snap.ts";
import { passages, passageLift, PASSAGE_CLEAR } from "../model/passages.ts";
import { houseLayout, makeHouse, siteDrop, MAX_SITE_DROP, sideLine, roofTop, walledFloors, type Bay } from "../model/house-model.ts";
import { buildWalkPreview } from "../geometry/walks.ts";
import { landingRadius, deckHit } from "../model/walk-profile.ts";
import { WALK_W, defaultDeckY, defaultPathY, clampStair } from "../model/walkway-rules.ts";
import { buildOneProp } from "../geometry/props.ts";
import { buildBoat, boatFreeboard } from "../geometry/boats.ts";
import { PROP_INFO, surfaceAt, propProblem, propRadius, ROCK_SIZES } from "../model/prop-rules.ts";
import { fitLandmark, type Fit } from "../model/placement.ts";
import type { TerrainOp, WalkTarget } from "../model/world-ops.ts";
import { doorEnds, liftVolumes, type DoorEnd, type HouseEdit } from "../model/house-ops.ts";
import { U } from "../scene/materials.ts";
import { HandleLayer } from "./handles.ts";

type Foot = ({ circle: [number, number, number] } | { rect: [number, number, number, number] } | { poly: [number, number][] }) & { y?: number; portals?: V3[][] };
type WalkPlan = WalkTarget & { x: number; y: number; z: number; pad: number; snap?: "node" | "edge" | "quay" | "door" };
export type ToolId = "select" | "house" | "walk" | "terrain" | "paint" | "prop" | "erase";
export type { TerrainOp } from "../model/world-ops.ts";
export type Selection =
  | { kind: "house"; id: string; vi: number }
  | { kind: "node"; id: string }
  | { kind: "edge"; id: string }
  | { kind: "prop"; id: string };

export const HOUSE_PRESETS: Record<string, { label: string; w: number; d: number; floors: number; roof: RoofType; kind?: Volume["kind"] }> = {
  cottage: { label: "Cottage", w: 3, d: 2.5, floors: 1, roof: "gable" },
  townhouse: { label: "Townhouse", w: 2.5, d: 3, floors: 2, roof: "gable" },
  terrace: { label: "Flat-roof", w: 3, d: 2.5, floors: 1, roof: "flat" },
  longhouse: { label: "Longhouse", w: 5, d: 2.5, floors: 1, roof: "hip" },
  lookout: { label: "Lookout", w: 2, d: 2, floors: 3, roof: "hip", kind: "lookout" },
  tower: { label: "Tower", w: 2, d: 2, floors: 3, roof: "hip", kind: "tower" },
};

type Drag =
  | { t: "side"; side: number; grab: number; plane: number; orig: House; doors: DoorEnd[] }
  | { t: "move"; start: THREE.Vector3; orig: House; doors: DoorEnd[] }
  | { t: "floors"; y0: number; floors0: number }
  | { t: "rect"; a: THREE.Vector3; b: THREE.Vector3; moved: boolean }
  | { t: "stroke"; last: number; flat?: number; changed: boolean }
  | { t: "nodeMove"; id: string; start: THREE.Vector3; ox: number; oz: number; changed: boolean }
  | { t: "nodeY"; id: string; y0: number; oy: number; changed: boolean }
  | { t: "propMove"; id: string; start: THREE.Vector3; ox: number; oz: number; changed: boolean }
  | { t: "walk"; down: THREE.Vector3; segment: boolean }
  | { t: "seg"; side: number; a: number; b: number; orig: House; vi: number; wall: number; plane: number; shift: boolean }
  | { t: "lift"; alongX: boolean; a: number; b: number; orig: House; vi: number; y0: number; df: number }
  | { t: "extend"; from: string; node: WalkNode | null; changed: boolean };

const SIDE_N: [number, number][] = [[0, 1], [1, 0], [0, -1], [-1, 0]];
/** Split a span into segments of about a unit each (multiples of 0.5). */
export function segments(lo: number, hi: number): [number, number][] {
  const len = hi - lo;
  const k = Math.max(1, Math.floor(len / 1.0 + 1e-6));
  const halves = Math.round(len * 2);
  const out: [number, number][] = [];
  let at = lo, used = 0;
  for (let i = 0; i < k; i++) {
    const rest = halves - used, left = k - i;
    const w = Math.max(1, Math.round(rest / left)) ;
    out.push([at, at + w * 0.5]); at += w * 0.5; used += w;
  }
  out[out.length - 1][1] = hi;
  return out;
}

function houseOutline(h: House, v: Volume, pad = 0): [number, number][] {
  const x0 = v.x0 - pad, x1 = v.x1 + pad, z0 = v.z0 - pad, z1 = v.z1 + pad;
  return [[x0, z0], [x1, z0], [x1, z1], [x0, z1]].map(([x, z]) => {
    const p = housePoint(h, x, z);
    return [p.x, p.z];
  });
}

function houseBounds(h: House, v: Volume) {
  const corners = houseOutline(h, v), xs = corners.map(p => p[0]), zs = corners.map(p => p[1]);
  return { x0: Math.min(...xs), z0: Math.min(...zs), x1: Math.max(...xs), z1: Math.max(...zs) };
}

/** Clip world-space roof triangles to the local interval the lift gesture edits. */
function clipStrip(h: House, face: THREE.Vector3[], axis: "x" | "z", lo: number, hi: number) {
  const coord = (p: THREE.Vector3) => houseLocal(h, p.x, p.z)[axis];
  const clip = (points: THREE.Vector3[], bound: number, sign: number) => {
    const out: THREE.Vector3[] = [];
    for (let i = 0; i < points.length; i++) {
      const a = points[(i + points.length - 1) % points.length], b = points[i];
      const da = (coord(a) - bound) * sign, db = (coord(b) - bound) * sign;
      if (da * db < 0) out.push(a.clone().lerp(b, da / (da - db)));
      if (db >= 0) out.push(b);
    }
    return out;
  };
  return clip(clip(face, lo, 1), hi, -1);
}

export class Tools {
  tool: ToolId = "select";
  brush = 2;
  terrainOp: TerrainOp = "raise";
  paintType: PaintType | "erase" = "path";
  propType: PropType = "palm";
  propRot = 0;
  rockScale: number = ROCK_SIZES.Rock;
  shopHeading: number | null = null;
  buildingChoice = "cottage";
  get placingSpecial() { return this.tool === "house" && !(this.buildingChoice in HOUSE_PRESETS); }
  get placingType(): PropType { return this.tool === "house" ? this.buildingChoice as PropType : this.propType; }
  /** the seed the ghost shows, so what you see is what gets placed */
  propSeed = Math.random();
  /** hull tavern end-for-end; grotto dock side for the next placement */
  landFlip = false;
  ghostOpts: Prop["opts"] = {};
  private fitCache: { key: string; fit: Fit } | null = null;
  fitAt(type: PropType, x: number, z: number, selfId = "ghost", seed = this.propSeed, opts = this.ghostOpts, flip = this.landFlip): Fit {
    const key = [type, this.bypassSnap, type === "hull" || isShop(type) ? x : Math.round(x * 4), type === "hull" || isShop(type) ? z : Math.round(z * 4), selfId, seed, JSON.stringify(opts), flip, this.shopHeading, this.world.version].join("|");
    if (this.fitCache?.key === key) return this.fitCache.fit;
    const fit = type === "hull" ? this.app.ops.planTavern(x, z, seed, opts, flip, this.bypassSnap, selfId)
      : fitLandmark(this.world, type, x, z, seed, opts, flip, selfId, isShop(type) ? this.shopHeading ?? undefined : undefined);
    this.fitCache = { key, fit };
    return fit;
  }
  preset = "cottage";
  walkStyle: WalkEdge["style"] = "deck";
  walkPad = false;
  walkRail = false;
  walkLevel = false;
  private get walkWidth() { return this.walkStyle === "rope" ? 0.9 : WALK_W; }
  /** height nudge applied to the next walkway node (for stairs and bridges) */
  walkLift = 0;
  sel: Selection | null = null;
  chain: WalkNode | null = null;
  onChange: (() => void) | null = null;
  toast: (msg: string) => void = () => {};

  private ray = new THREE.Raycaster();
  private ndc = new THREE.Vector2();
  private drag: Drag | null = null;
  private hover: THREE.Vector3 | null = null;
  private bearingSpot: THREE.Vector3 | null = null;
  /** With the remove tool: what a click would take right now, shown tinted before it goes. */
  private eraseAim: Selection | null = null;
  private eraseKey = "";
  private eraseStale = false;
  private ghost: THREE.Mesh;
  private ghostBad: THREE.Mesh;
  private ghostX: THREE.Mesh;
  private ghostBadX: THREE.Mesh;
  private foot: THREE.Mesh;
  private layer: HandleLayer;
  /** for tests and the panel: the live handle group */
  get handles() { return this.layer.group; }
  private hoverBox = new THREE.Box3();
  private handleLabel = document.createElement("span");
  private labelAnchor = new THREE.Vector3();
  private pointerId = -1;
  private downAt = { x: 0, y: 0 };
  private keys = new Set<string>();
  shift = false;
  private bypassSnap = false;

  constructor(private app: App, private dom: HTMLElement) {
    const m = app.d.mats;
    this.ghost = new THREE.Mesh(new THREE.BufferGeometry(), m.ghost);
    this.ghostBad = new THREE.Mesh(new THREE.BufferGeometry(), m.ghostBad);
    this.ghostX = new THREE.Mesh(new THREE.BufferGeometry(), m.ghostX);
    this.ghostBadX = new THREE.Mesh(new THREE.BufferGeometry(), m.ghostBadX);
    this.foot = new THREE.Mesh(new THREE.BufferGeometry(), m.footOk);
    this.ghostX.renderOrder = this.ghostBadX.renderOrder = 7;
    this.ghost.renderOrder = this.ghostBad.renderOrder = 8;
    this.foot.renderOrder = 9;
    for (const g of [this.ghost, this.ghostBad, this.ghostX, this.ghostBadX, this.foot]) { g.frustumCulled = false; g.visible = false; }
    this.layer = new HandleLayer(m.handle, m.handleHot, m.handleLine, m.handleWash);
    this.handleLabel.hidden = true;
    this.handleLabel.setAttribute("role", "tooltip");
    this.handleLabel.style.cssText = "position:fixed;pointer-events:none;white-space:nowrap;padding:3px 8px;border:1px solid var(--ink);border-radius:4px;background:var(--paper);color:var(--ink);font:600 13px var(--body);transform:translateY(-50%)";
    dom.after(this.handleLabel);
    app.d.scene.add(this.ghostX, this.ghostBadX, this.ghost, this.ghostBad, this.foot, this.layer.group);
    dom.addEventListener("pointerdown", e => {
      // Clicking the world takes focus back from any panel control.
      const f = document.activeElement as HTMLElement | null;
      if (f && f !== document.body) f.blur();
      this.down(e);
    });
    dom.addEventListener("pointermove", e => this.move(e));
    dom.addEventListener("pointerup", e => this.up(e));
    dom.addEventListener("pointercancel", () => this.cancelDrag());
    dom.addEventListener("pointerleave", () => {
      if (this.drag) return;
      this.clearHandleHover(); this.setReveal(null);
      this.hover = null; this.eraseAim = null; this.eraseStale = false; this.updateGhost();
    });
    dom.addEventListener("dblclick", () => { if (this.tool === "walk") this.endChain(); });
    dom.addEventListener("wheel", e => this.wheel(e), { passive: false });
    dom.addEventListener("contextmenu", e => { if (this.tool === "walk" && this.chain) { e.preventDefault(); this.endChain(); } });
    // Held pan keys, by physical code. macOS never sends keyup for keys
    // released while Cmd is down, and Cmd+Tab swallows Cmd's own keyup, so
    // a chord never latches a key and losing focus forgets everything.
    window.addEventListener("keydown", e => {
      this.shift = e.shiftKey;
      this.setBypassSnap(e.metaKey || e.ctrlKey || e.key === "Meta" || e.key === "Control");
      if (e.metaKey || e.ctrlKey || e.altKey) { this.keys.clear(); return; }
      // A range can rebuild its panel on change. Never queue its arrow for a
      // later frame after focus has moved away from the original input.
      if (e.code.startsWith("Arrow") && typingIn(document.activeElement)) { this.keys.delete(e.code); return; }
      if (PAN_KEYS.has(e.code)) this.keys.add(e.code);
    });
    window.addEventListener("keyup", e => {
      this.shift = e.shiftKey;
      this.setBypassSnap(e.metaKey || e.ctrlKey);
      if (e.key === "Meta" || e.key === "Control" || e.key === "Alt") this.keys.clear();
      else this.keys.delete(e.code);
    });
    const forget = () => { this.keys.clear(); this.shift = false; this.setBypassSnap(false); };
    window.addEventListener("blur", forget);
    document.addEventListener("visibilitychange", () => { if (document.hidden) forget(); });
  }

  get world(): World { return this.app.world; }

  setTool(t: ToolId) {
    if (this.drag) this.cancelDrag();
    if (this.tool === "walk" && t !== "walk") this.endChain();
    this.bearingSpot = null;
    this.tool = t; this.eraseAim = null; this.eraseStale = false;
    if (t !== "select") this.select(null);
    this.updateGhost(); this.onChange?.();
  }
  select(s: Selection | null) {
    const same = JSON.stringify(s) === JSON.stringify(this.sel);
    this.sel = s;
    if (!same) { clearTimeout(this.revealTimer); this.revealTimer = 0; this.reveal = null; }
    this.refreshHandles(); this.refreshHighlight(); this.onChange?.();
  }

  // ---------- picking ----------
  /** A modifier can change while the cursor is still, including on focus loss. */
  private setBypassSnap(bypass: boolean) {
    if (this.bypassSnap === bypass) return;
    this.bypassSnap = bypass;
    if (this.tool === "walk" || (this.tool === "house" && (!this.placingSpecial || this.placingType === "hull"))) this.updateGhost();
    else if (this.drag?.t === "extend" && this.drag.changed) this.dragExtend(this.drag);
  }
  private setRay(e: PointerEvent | WheelEvent | MouseEvent) {
    // Pointer events supply their own state even when the modifier was pressed outside the canvas.
    this.bypassSnap = e.metaKey || e.ctrlKey;
    const r = this.dom.getBoundingClientRect();
    this.ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    this.ray.setFromCamera(this.ndc, this.app.d.camera);
  }
  private ground(): THREE.Vector3 | null { return this.app.d.terrain.raycast(this.ray.ray); }
  /** Where a pointer lands for placing things: the terrain, or the sea surface over water. */
  private surface(): THREE.Vector3 | null {
    const g = this.ground();
    const r = this.ray.ray;
    if (Math.abs(r.direction.y) > 1e-4) {
      const t = (WATER_Y - r.origin.y) / r.direction.y;
      if (t > 0) {
        const p = r.at(t, new THREE.Vector3());
        if (p.x >= 0 && p.z >= 0 && p.x <= N && p.z <= N && (!g || g.y < WATER_Y)) return p;
      }
    }
    return g;
  }
  /** Where a pointer lands for standing a prop: the boards of a walkway under it, else the terrain or the sea. */
  private standing(): THREE.Vector3 | null {
    const s = this.surface(), r = this.ray.ray;
    const d = deckHit(this.world, r.origin, r.direction);
    return d && (!s || d.t < s.distanceTo(r.origin)) ? new THREE.Vector3(d.x, d.y, d.z) : s;
  }
  /** Aim at the raised stair, not the water a low camera sees behind it. */
  private boardingHit() {
    for (const p of this.world.props.values()) if (p.type === "hull") {
      const { landing } = hullAccess(this.world, p), hit = this.planeHit(landing.y);
      if (hit && Math.hypot(hit.x - landing.x, hit.z - landing.z) < 0.48)
        return new THREE.Vector3(landing.x, landing.y, landing.z);
    }
    return null;
  }
  /** The pointer's spot for whatever is being placed. */
  private placeSpot() {
    if (this.tool === "walk" && !this.bypassSnap) return this.boardingHit() ?? this.standing();
    return this.tool === "walk" || (this.tool === "prop" && !isLandmark(this.placingType)) ? this.standing() : this.surface();
  }
  private pick(): { owner: string; point: THREE.Vector3; normal: THREE.Vector3 } | null {
    for (const b of this.app.boats) b.mesh.updateMatrixWorld();
    const objs: THREE.Object3D[] = [this.app.structures, ...this.app.boats.map(b => b.mesh)];
    const hits = this.ray.intersectObjects(objs, false);
    const g = this.ground();
    for (const h of hits) {
      if (g && g.distanceTo(this.ray.ray.origin) < h.distance - 0.05) return null;
      const ud = (h.object as THREE.Mesh).userData;
      const owner = ud.owners?.[ud.triOwner?.[h.faceIndex ?? -1]];
      if (!owner || owner === "strings" || owner === "scatter") continue;
      return { owner, point: h.point.clone(), normal: h.face?.normal.clone() ?? new THREE.Vector3(0, 1, 0) };
    }
    return null;
  }
  private ownerToSel(owner: string): Selection | null {
    const [k, a, b] = owner.split(":");
    if (k === "h") return { kind: "house", id: a, vi: +b || 0 };
    if (k === "w" && a === "n") return { kind: "node", id: b };
    if (k === "w" && a === "e") return { kind: "edge", id: b };
    if (k === "p") return { kind: "prop", id: a };
    return null;
  }
  /** The handle under the pointer, unless something stands in front of it. */
  private pickHandle(): THREE.Object3D | null {
    const hs = this.layer.handles; if (!hs.length) return null;
    this.frame(); this.layer.group.updateMatrixWorld(true);
    const hit = this.ray.intersectObjects(hs, false)[0]; if (!hit) return null;
    const g = this.ground();
    if (g && g.distanceTo(this.ray.ray.origin) < hit.distance) return null;
    const wall = this.ray.intersectObject(this.app.structures, false)[0];
    // a post just in front of the disc (its own walkway's end post, say) shouldn't swallow the click
    if (wall && wall.distance < hit.distance - hit.object.scale.x) return null;
    return hit.object;
  }

  // ---------- pointer ----------
  private down(e: PointerEvent) {
    if (e.button !== 0) return;
    this.setRay(e);
    this.pointerId = e.pointerId;
    this.downAt = { x: e.clientX, y: e.clientY };
    const app = this.app;
    if (this.tool === "select" || this.sel) {
      const hnd = this.pickHandle();
      if (hnd) { this.startHandle(hnd, e); this.dom.setPointerCapture(e.pointerId); return; }
    }
    switch (this.tool) {
      case "select": {
        const p = this.pick();
        const s = p ? this.ownerToSel(p.owner) : null;
        // a click on a wall of the selected house toggles a window there
        if (s && s.kind === "house" && this.sel?.kind === "house" && this.sel.id === s.id && p) {
          if (this.toggleBay(s.id, p.point, p.normal)) return;
        }
        // a click on a walkway near one of its ends grabs that post
        let s2: Selection | null = s;
        if (s2?.kind === "edge" && p) {
          const e0 = this.world.edges.get(s2.id);
          const ends = e0 ? [this.world.nodes.get(e0.a), this.world.nodes.get(e0.b)].filter(Boolean) as WalkNode[] : [];
          const near = ends.find(n => Math.hypot(n.x - p.point.x, n.z - p.point.z) < 0.85);
          if (near) s2 = { kind: "node", id: near.id };
        }
        // posts and props can be dragged straight away
        if (s2 && (s2.kind === "prop" || s2.kind === "node") && p) {
          this.select(s2);
          const g = this.surface() ?? p.point;
          app.begin(true);
          if (s2.kind === "prop") { const pr = this.world.props.get(s2.id)!; this.drag = { t: "propMove", id: s2.id, start: g.clone(), ox: pr.x, oz: pr.z, changed: false }; }
          else { const n = this.world.nodes.get(s2.id)!; this.drag = { t: "nodeMove", id: s2.id, start: g.clone(), ox: n.x, oz: n.z, changed: false }; }
          this.dom.setPointerCapture(e.pointerId);
          return;
        }
        if (s && (s.kind === "prop" || s.kind === "node") && this.sel && this.sel.kind === s.kind && this.sel.id === s.id) {
          const g = this.surface() ?? p!.point;
          app.begin(true);
          if (s.kind === "prop") { const pr = this.world.props.get(s.id)!; this.drag = { t: "propMove", id: s.id, start: g.clone(), ox: pr.x, oz: pr.z, changed: false }; }
          else { const n = this.world.nodes.get(s.id)!; this.drag = { t: "nodeMove", id: s.id, start: g.clone(), ox: n.x, oz: n.z, changed: false }; }
          this.dom.setPointerCapture(e.pointerId);
          return;
        }
        this.select(s);
        break;
      }
      case "house": {
        if (this.placingSpecial) { this.placeProp(); break; }
        const g = this.ground(); if (!g) return;
        const a = new THREE.Vector3(snap(g.x), g.y, snap(g.z));
        this.drag = { t: "rect", a, b: a.clone(), moved: false };
        this.updateGhost();
        this.dom.setPointerCapture(e.pointerId);
        break;
      }
      case "terrain": case "paint": {
        const g = this.ground(); if (!g) return;
        app.begin(true);
        this.drag = { t: "stroke", last: 0, changed: false, flat: this.world.baseLevel(Math.floor(g.x), Math.floor(g.z)) };
        this.applyStroke(g, true);
        this.dom.setPointerCapture(e.pointerId);
        break;
      }
      case "walk": {
        const g = this.placeSpot(); if (!g) return;
        this.drag = { t: "walk", down: g.clone(), segment: false };
        this.hover = g; this.updateGhost();
        this.dom.setPointerCapture(e.pointerId);
        break;
      }
      case "prop": this.placeProp(); break;
      case "erase": this.eraseAt(); break;
    }
  }

  private move(e: PointerEvent) {
    this.setRay(e);
    const d = this.drag;
    if (d && d.t !== "walk" && d.t !== "rect") this.app.interacting = true;
    if (!d) {
      if (this.tool === "select") { this.hoverHandles(); return; }
      this.hover = this.tool === "walk" || this.tool === "prop" || this.placingSpecial ? this.placeSpot() : this.ground();
      // Keep the last unobscured aim point while the mouse travels down to the shelf.
      if (this.tool === "house" && this.ndc.y > -0.2 && this.hover) this.bearingSpot = this.hover;
      if (this.tool === "erase") this.eraseAim = this.aimErase();
      this.updateGhost();
      return;
    }
    switch (d.t) {
      case "rect": {
        const g = this.ground();
        if (g) {
          d.b.set(snap(g.x), g.y, snap(g.z));
          d.moved = this.pointerMoved(e);
          this.updateGhost();
        }
        break;
      }
      case "stroke": { const g = this.ground(); if (g) { this.hover = g; this.applyStroke(g, false); this.updateBrush(); } break; }
      case "walk": {
        this.hover = this.placeSpot();
        d.segment = !!this.hover && this.walkDragged(e, d.down, this.hover);
        this.updateGhost(); break;
      }
      case "side": this.dragSide(d); break;
      case "seg": this.dragSeg(d); break;
      case "lift": this.dragLift(d, e); break;
      case "extend": this.dragExtend(d); break;
      case "move": this.dragMove(d); break;
      case "floors": this.dragFloors(d, e); break;
      case "nodeY": {
        const n = this.world.nodes.get(d.id); if (!n) break;
        const dy = (d.oy - e.clientY) / 40 * 0.25;
        const path = this.world.edgesOf(n.id).some(edge => edge.style === "path");
        const y = path ? d.y0 + Math.round(dy * 4) / 4 : Math.round((d.y0 + dy) * 4) / 4;
        const floor = path ? WATER_Y : Math.max(this.world.height(n.x, n.z), WATER_Y) + 0.2;
        const ny = Math.max(floor, clampStair(this.world, n, Math.min(12, y)));
        if (ny !== n.y) {
          const result = this.app.ops.moveNode(n.id, n.x, n.z, ny);
          if (result.ok) { d.changed = true; this.app.recordChange(result.change); this.refreshHandles(); this.refreshHighlight(); }
          else this.toastSoft(result.why);
        }
        break;
      }
      case "nodeMove": case "propMove": {
        const g = this.planeHit(d.start.y); if (!g) break;
        const x = Math.min(N - 0.3, Math.max(0.3, d.ox + g.x - d.start.x)), z = Math.min(N - 0.3, Math.max(0.3, d.oz + g.z - d.start.z));
        if (d.t === "nodeMove") {
          const n = this.world.nodes.get(d.id); if (!n) break;
          const tie = !this.bypassSnap && this.world.edgesOf(n.id).length === 1 ? this.boardingHit() ?? tavernAt(this.world, x, z, 1) : null;
          const result = this.app.ops.moveNode(n.id, tie?.x ?? Math.round(x * 4) / 4, tie?.z ?? Math.round(z * 4) / 4, tie?.y);
          if (!result.ok) { this.toastSoft(result.why); break; }
          d.changed = true; this.app.recordChange(result.change);
          this.refreshHandles(); this.refreshHighlight();
          break;
        } else {
          const p = this.world.props.get(d.id); if (!p) break;
          const result = this.app.ops.reviseProp(p.id, { x: isLandmark(p.type) ? x : Math.round(x * 10) / 10, z: isLandmark(p.type) ? z : Math.round(z * 10) / 10 }, this.bypassSnap);
          if (!result.ok) { this.toastSoft(result.why); break; }
          d.changed = true; this.app.recordChange(result.change);
          this.refreshHandles(); this.refreshHighlight();
          break;
        }
      }
    }
  }
  private pointerMoved(e: PointerEvent) { return Math.hypot(e.clientX - this.downAt.x, e.clientY - this.downAt.y) > 6; }
  private up(e: PointerEvent) {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    const d = this.drag;
    this.drag = null;
    this.layer.held = null;
    this.app.endInteraction();
    try { this.dom.releasePointerCapture(this.pointerId); } catch { /* not captured */ }
    if (!d) return;
    const previousBypass = this.bypassSnap;
    this.setRay(e);
    const moved = this.pointerMoved(e);
    switch (d.t) {
      case "rect": {
        const g = moved && this.ground();
        if (g) d.b.set(snap(g.x), g.y, snap(g.z));
        this.commitHouse(d.a, d.b, moved); break;
      }
      case "stroke": if (!d.changed) this.app.cancel(); else if (this.tool === "terrain") { const change = this.app.ops.settleTerrainWalks(); if (change) this.app.recordChange(change); } break;
      case "walk": {
        const g = this.placeSpot() ?? d.down;
        this.hover = g;
        if (this.walkDragged(e, d.down, g)) {
          // press-drag-release: a whole segment
          if (!this.chain) this.startWalkAt(d.down);
          this.walkTo(g);
        } else if (!this.chain) this.startWalkAt(d.down);
        else this.walkTo(g);
        this.updateGhost(); this.onChange?.();
        break;
      }
      case "extend":
        if (d.changed && previousBypass !== this.bypassSnap) this.dragExtend(d);
        if (!d.changed || !d.node) this.app.cancel();
        else {
          const result = this.app.ops.finishExtension(d.from, d.node.id);
          if (!result.ok) { this.app.cancel(); this.toast(result.why); }
          else { this.app.recordChange(result.change); this.select({ kind: "node", id: result.value.id }); }
        }
        this.onChange?.();
        break;
      case "seg": case "lift":
        if (!this.housesChanged) this.app.cancel();
        this.housesChanged = false;
        this.refreshHandles(); this.refreshHighlight(); this.onChange?.();
        break;
      case "side": case "move": case "floors":
        if (!this.housesChanged) this.app.cancel();
        this.housesChanged = false;
        this.refreshHandles(); this.onChange?.();
        break;
      case "nodeY": case "nodeMove": case "propMove":
        if (!d.changed) this.app.cancel(); else if (d.t !== "propMove") { const change = this.app.ops.finishWalkwayEdit(new Set([d.id])); if (change) this.app.recordChange(change); }
        this.onChange?.();
        break;
    }
    if (d.t !== "walk") this.app.commit();
  }
  private chainTemp: WalkNode | null = null;
  snapped = false;
  private housesChanged = false;
  cancelDrag() {
    if (!this.drag) return;
    if (this.drag.t === "walk") { this.chain = null; this.chainTemp = null; this.walkLift = 0; }
    this.drag = null; this.housesChanged = false;
    this.layer.held = null;
    try { this.dom.releasePointerCapture(this.pointerId); } catch { /* not captured */ }
    this.app.cancel(); this.pointerId = -1;
    if (this.sel?.kind === "house") { const h = this.world.houses.get(this.sel.id); if (h && this.sel.vi >= h.volumes.length) this.sel.vi = 0; }
    this.refreshHandles(); this.refreshHighlight(); this.updateGhost(); this.onChange?.();
  }

  private wheel(e: WheelEvent) {
    if (this.tool === "prop" && e.shiftKey) { e.preventDefault(); this.propRot += Math.sign(e.deltaY) * Math.PI / 12; this.updateGhost(); }
    else if ((this.tool === "terrain" || this.tool === "paint") && e.shiftKey) { e.preventDefault(); this.setBrush(this.brush - Math.sign(e.deltaY) * 0.5); }
    else if (this.tool === "walk" && e.shiftKey) { e.preventDefault(); this.nudgeLift(-Math.sign(e.deltaY)); }
  }

  // ---------- keyboard-facing actions ----------
  setBrush(b: number) { this.brush = Math.max(0.5, Math.min(6, b)); this.updateBrush(); this.onChange?.(); }
  nudgeLift(dir: number) { this.walkLift = Math.max(-2, Math.min(8, this.walkLift + dir * 0.25)); this.updateGhost(); this.onChange?.(); }
  /** Keep a visible preview when the pointer has left the canvas for the shelf. */
  previewHeading(angle: number | null) {
    if (this.placingSpecial) this.shopHeading = angle;
    else this.houseHeading = angle;
    if (!this.hover && this.bearingSpot) {
      const p = this.bearingSpot.clone().project(this.app.d.camera);
      if (Math.abs(p.x) < 0.94 && p.y > -0.3 && p.y < 0.9) this.hover = this.bearingSpot;
    }
    if (!this.hover) {
      this.ray.setFromCamera(new THREE.Vector2(0, 0.08), this.app.d.camera);
      this.hover = this.placingSpecial ? this.surface() : this.ground();
    }
    this.updateGhost();
  }

  /** Keyboard turns and live inspector drags share placement validation. */
  setBearing(rot: number) {
    const s = this.sel;
    if (!s || (s.kind !== "house" && s.kind !== "prop")) return;
    const house = s.kind === "house" ? this.world.houses.get(s.id) : undefined;
    if (s.kind === "house" && !house) return;
    const live = this.app.edits.active;
    if (!live) this.app.begin();
    const result = house ? this.turnHouse(house, rot)
      : this.app.ops.reviseProp(s.id, { rot });
    if (!result.ok) {
      if (!live) this.app.cancel();
      this.toast(result.why);
      return;
    }
    this.app.recordChange(result.change); this.refreshHandles(); this.refreshHighlight();
    if (!live) this.onChange?.();
  }
  private turnHouse(h: House, rot: number) {
    const v = h.volumes[0];
    const frame = h.frame ?? { x: (v.x0 + v.x1) / 2, z: (v.z0 + v.z1) / 2 };
    return this.app.ops.replaceHouse(h.id, { ...h, frame: { ...frame, rot } }, { origin: h, doors: doorEnds(this.world, h) });
  }

  rotate(dir = 1) {
    const turn = (a: number) => (a + dir * Math.PI / 12 + 2 * Math.PI) % (2 * Math.PI);
    if (this.tool === "prop" || this.placingSpecial) {
      if (this.placingType === "hull") this.landFlip = !this.landFlip;
      else if (this.placingType === "grotto") { const d = GROTTO_OPTS.dock; const cur = propOpt({ seed: this.propSeed, opts: this.ghostOpts }, "dock", d); this.ghostOpts = { ...this.ghostOpts, dock: d[(d.indexOf(cur) + 1) % d.length] }; }
      else if (isShop(this.placingType)) {
        const h = this.hover;
        const rot = this.shopHeading ?? (h ? this.fitAt(this.placingType, h.x, h.z).rot : 0);
        this.shopHeading = turn(rot);
      } else this.propRot += Math.PI / 4;
      this.updateGhost(); this.onChange?.(); return;
    }
    if (this.tool === "house") { this.houseHeading = turn(this.houseHeading ?? this.previewBearing); this.updateGhost(); this.onChange?.(); return; }
    const s = this.sel;
    if (s?.kind === "prop") {
      const p = this.world.props.get(s.id);
      if (p && p.type !== "grotto") this.setBearing(isShop(p.type) ? turn(p.rot) : p.rot + (p.type === "hull" ? Math.PI : Math.PI / 4));
    } else if (s?.kind === "house") {
      const h = this.world.houses.get(s.id);
      if (h) this.setBearing(turn(h.frame?.rot ?? 0));
    }
  }
  deleteSelection() {
    const s = this.sel; if (!s) return;
    this.app.begin();
    if (s.kind === "house") {
      const h = this.world.houses.get(s.id);
      const change = this.app.ops.removeHouse(s.id, s.vi);
      this.select(h && h.volumes.length > 1 && s.vi > 0 ? { kind: "house", id: s.id, vi: 0 } : null);
      if (change) this.app.recordChange(change);
    } else if (s.kind === "node") { const change = this.app.ops.removePost(s.id); this.select(null); if (change) this.app.recordChange(change); }
    else if (s.kind === "edge") { const change = this.app.ops.removeEdge(s.id); this.select(null); if (change) this.app.recordChange(change); }
    else if (s.kind === "prop") { const change = this.app.ops.removeProp(s.id); this.select(null); if (change) this.app.recordChange(change); }
  }
  escape() {
    if (this.drag) { this.cancelDrag(); return; }
    if (this.chain) { this.endChain(); return; }
    if (this.sel) this.select(null); else if (this.tool !== "select") this.setTool("select");
  }
  endChain() { this.app.cancel(); this.chain = null; this.chainTemp = null; this.walkLift = 0; this.updateGhost(); this.onChange?.(); }

  // ---------- houses ----------
  private rectFrom(a: THREE.Vector3, b: THREE.Vector3, moved: boolean) {
    const P = HOUSE_PRESETS[this.preset];
    let x0 = Math.min(a.x, b.x), x1 = Math.max(a.x, b.x), z0 = Math.min(a.z, b.z), z1 = Math.max(a.z, b.z);
    if (!moved || x1 - x0 < 1 || z1 - z0 < 1) {
      const w = P.w, dd = P.d;
      x0 = snap(snap(a.x) - w / 2); z0 = snap(snap(a.z) - dd / 2); x1 = x0 + w; z1 = z0 + dd;
    }
    return { x0, z0, x1, z1 };
  }
  private previewHouse(r: { x0: number; z0: number; x1: number; z1: number }): House {
    const P = HOUSE_PRESETS[this.preset];
    const v = newVolume(r.x0, r.z0, r.x1, r.z1, P.floors, P.roof);
    if (P.kind) v.kind = P.kind;
    const h = makeHouse("ghost", this.ghostSeed, [v]);
    const x = (r.x0 + r.x1) / 2, z = (r.z0 + r.z1) / 2;
    this.previewBearing = this.houseHeading ?? 0;
    if (this.houseHeading === null && !this.bypassSnap) {
      // Follow the closest walk only when that bearing produces a real doorway.
      let nearest = Math.hypot(r.x1 - x, r.z1 - z) + 1.8, angle = 0;
      for (const e of this.world.edges.values()) {
        const a = this.world.nodes.get(e.a)!, b = this.world.nodes.get(e.b)!;
        const dx = b.x - a.x, dz = b.z - a.z;
        const t = Math.min(1, Math.max(0, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1)));
        const d = Math.hypot(a.x + t * dx - x, a.z + t * dz - z);
        if (d < nearest) { nearest = d; angle = Math.atan2(dz, dx); }
      }
      const rot = angle - Math.round(angle / (Math.PI / 2)) * (Math.PI / 2);
      if (Math.abs(rot) > 1e-5 && planHouseSnap(this.world, { ...h, frame: { x, z, rot } })) this.previewBearing = rot;
    }
    if (this.previewBearing) h.frame = { x, z, rot: this.previewBearing };
    return h;
  }
  private ghostSeed = Math.random();
  private previewBearing = 0;
  onAutoBearing?: (angle: number) => void;
  houseHeading: number | null = null;
  /** Would this house hang off a drop too steep to stand on? A house already there may still move to somewhere no worse. */
  private steep(h: House, before?: number) {
    const d = siteDrop(this.world, h);
    return d > MAX_SITE_DROP + 1e-6 && (before === undefined || d > before + 1e-6);
  }
  private commitHouse(a: THREE.Vector3, b: THREE.Vector3, moved: boolean) {
    this.hover = b.clone();
    const r = this.rectFrom(a, b, moved);
    const proposal = this.previewHouse(r);
    this.app.begin();
    const result = this.app.ops.placeHouse(proposal, !this.bypassSnap);
    if (!result.ok) { this.app.cancel(); this.toast(result.why); this.updateGhost(); return; }
    this.ghostSeed = Math.random();
    this.app.recordChange(result.change);
    this.updateGhost(); this.onChange?.();
  }
  private toggleBay(id: string, point: THREE.Vector3, normal: THREE.Vector3) {
    const h = this.world.houses.get(id); if (!h) return false;
    if (Math.abs(normal.y) > 0.5) return false;
    const lay = houseLayout(this.world, h);
    let best: Bay | null = null, bd = 0.25;
    for (const b of lay.bays) {
      const [ax, az] = b.a, [bx, bz] = b.b;
      const len = Math.hypot(bx - ax, bz - az);
      const t = ((point.x - ax) * (bx - ax) + (point.z - az) * (bz - az)) / len;
      if (t < 0 || t > len || point.y < b.y0 - 0.05 || point.y > b.y0 + FLOOR_H + 0.05) continue;
      const off = Math.abs((point.x - ax) * b.n[0] + (point.z - az) * b.n[1]);
      if (off < bd) { bd = off; best = b; }
    }
    if (!best) return false;
    this.app.begin();
    const next = best.kind === "window" ? "wall" : best.kind === "wall" ? (best.floor === 0 ? "door" : "window") : "window";
    const change = this.app.ops.setOpening(id, best.vi, best.key, next);
    if (change) this.app.recordChange(change);
    this.toast(next === "door" ? "Door" : next === "window" ? "Window" : "Plain wall");
    return true;
  }
  /** Panel/keyboard edits on the selected house. */
  houseEdit(op: HouseEdit["kind"], val?: unknown) {
    const s = this.sel; if (s?.kind !== "house") return;
    const live = this.app.edits.active && (op === "pitch" || op === "curve" || op === "overhang");
    if (!this.app.edits.active) this.app.begin();
    const action = op === "ridge" ? { kind: op } : { kind: op, value: op === "reroll" ? Math.random() : val };
    const result = this.app.ops.editHouse(s.id, s.vi, action as HouseEdit);
    if (!result.ok) { if (!live) this.app.cancel(); this.toast(result.why); return; }
    if (result.value.vi !== s.vi) this.sel = { ...s, vi: result.value.vi };
    this.app.recordChange(result.change);
    this.refreshHandles();
    if (!live) this.onChange?.();
  }

  // ---------- handles ----------
  /** Which part of the selected house the pointer is over: a wall reveals its wing handles, the roof its lift handles. */
  reveal: { side: number } | { roof: true } | null = null;
  private revealTimer = 0;
  /** Show the wing (side) or lift ("roof") handles of a selected volume, as hovering would. */
  revealFor(part: number | "roof" | null) { clearTimeout(this.revealTimer); this.revealTimer = 0; this.reveal = part === null ? null : part === "roof" ? { roof: true } : { side: part }; this.refreshHandles(); }
  private setReveal(r: Tools["reveal"]) {
    if (r === null && this.reveal) {
      // a short grace so moving from the wall to a handle doesn't drop it
      if (!this.revealTimer) this.revealTimer = window.setTimeout(() => { this.revealTimer = 0; this.reveal = null; this.refreshHandles(); }, 300);
      return;
    }
    clearTimeout(this.revealTimer); this.revealTimer = 0;
    if (JSON.stringify(r) === JSON.stringify(this.reveal)) return;
    this.reveal = r; this.refreshHandles();
  }
  private clearHandleHover() {
    this.layer.setHot(null); this.handleLabel.hidden = true; this.dom.style.cursor = "";
  }
  /** Hover tracking for the select tool: light the handle under the pointer, reveal wing/lift handles for the wall or roof under it. */
  private hoverHandles() {
    const hnd = this.pickHandle();
    this.layer.setHot(hnd);
    this.dom.style.cursor = hnd ? "grab" : "";
    this.handleLabel.hidden = !hnd || hnd.userData.handle.t === "seg";
    if (hnd && !this.handleLabel.hidden) {
      this.handleLabel.textContent = hnd.userData.label;
      this.positionHandleLabel(hnd);
    }
    const s = this.sel;
    if (s?.kind !== "house") return;
    if (hnd) { this.setReveal(this.reveal); return; }
    // cheap box test first: the full structure raycast only runs over the selected part
    const h = this.world.houses.get(s.id), v = h?.volumes[s.vi];
    if (!h || !v) return;
    const lay = houseLayout(this.world, h), bounds = houseBounds(h, v);
    const passage = lay.passages.get(s.vi);
    const eave = lay.base + v.floors * FLOOR_H + (passage ? passageLift(passage, lay.base) : 0);
    const box = this.hoverBox.set(new THREE.Vector3(bounds.x0 - 0.3, lay.base, bounds.z0 - 0.3), new THREE.Vector3(bounds.x1 + 0.3, eave + Math.max(v.x1 - v.x0, v.z1 - v.z0) * 1.5, bounds.z1 + 0.3));
    if (!this.ray.ray.intersectsBox(box)) { this.setReveal(null); return; }
    const p = this.pick();
    const o = p && this.ownerToSel(p.owner);
    if (!p || o?.kind !== "house" || o.id !== s.id || o.vi !== s.vi) { this.setReveal(null); return; }
    if (p.point.y > eave - 0.05) { this.setReveal({ roof: true }); return; }
    const { x, z } = houseLocal(h, p.point.x, p.point.z);
    const d = [v.z1 - z, v.x1 - x, z - v.z0, x - v.x0].map(Math.abs);
    this.setReveal({ side: d.indexOf(Math.min(...d)) });
  }
  private positionHandleLabel(hnd: THREE.Object3D) {
    const p = this.labelAnchor.copy(hnd.position).project(this.app.d.camera);
    const r = this.dom.getBoundingClientRect(), gap = hnd.userData.px * 1.2 + 5;
    const x = r.left + (p.x + 1) * r.width / 2, y = r.top + (1 - p.y) * r.height / 2;
    const w = this.handleLabel.offsetWidth, h = this.handleLabel.offsetHeight;
    this.handleLabel.style.left = `${Math.max(r.left, x + gap + w <= r.right ? x + gap : x - gap - w)}px`;
    this.handleLabel.style.top = `${Math.max(r.top + h / 2, Math.min(r.bottom - h / 2, y - gap))}px`;
  }
  frame() {
    const c = this.app.d.camera as THREE.PerspectiveCamera;
    this.layer.frame(c, this.dom.clientHeight || window.innerHeight, this.dom.clientWidth || window.innerWidth);
    if (this.layer.hot && !this.handleLabel.hidden) this.positionHandleLabel(this.layer.hot);
    if (this.tool !== "erase") return;
    // once a removal has been rebuilt, aim again at whatever is now under the resting pointer
    if (this.eraseStale && !this.app.dirty.structures) { this.eraseStale = false; this.eraseAim = this.aimErase(); this.updateGhost(); }
    // a boat bobs under its tint: keep the tint riding with it
    else if (this.eraseAim?.kind === "prop" && this.app.boats.some(b => b.id === this.eraseAim!.id)) { this.eraseKey = ""; this.updateGhost(); }
  }
  refreshHandles() {
    const L = this.layer;
    const held = L.held?.userData.handle ? JSON.stringify(L.held.userData.handle) : null;
    this.clearHandleHover();
    L.clear();
    const s = this.sel;
    if (s) this.buildHandles(s);
    if (held && this.drag) L.held = L.handles.find(m => JSON.stringify(m.userData.handle) === held) ?? null;
    this.frame();
  }
  /** Reuse the pitched/curved/flat roof the player sees, including its actual lean and ridge direction. */
  private roofFaces(owner: string, eave: number) {
    const mesh = this.app.structures, g = mesh.geometry, index = g.index;
    const id = mesh.userData.owners?.indexOf(owner) ?? -1, tri = mesh.userData.triOwner;
    const faces: THREE.Vector3[][] = [];
    if (id < 0 || !tri || !index) return faces;
    const pos = g.getAttribute("position"), nrm = g.getAttribute("normal");
    for (let t = 0; t < tri.length; t++) {
      if (tri[t] !== id) continue;
      const i = index.getX(3 * t);
      if (nrm.getY(i) < 0.1 || pos.getY(i) < eave - 0.22) continue;
      const n = new THREE.Vector3().fromBufferAttribute(nrm, i);
      faces.push([i, index.getX(3 * t + 1), index.getX(3 * t + 2)].map(j => new THREE.Vector3().fromBufferAttribute(pos, j).addScaledVector(n, 0.02)));
    }
    return faces;
  }
  private buildHandles(s: Selection) {
    const L = this.layer, V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
    const C = { stretch: "#fff1c9", wing: "#6fdcc9", lift: "#f2a65a", move: "#8fd3f0", height: "#e6a676" };
    const cam = this.app.d.camera.position;
    if (s.kind === "house") {
      const h = this.world.houses.get(s.id); if (!h) return;
      const v = h.volumes[s.vi] ?? h.volumes[0];
      const lay = houseLayout(this.world, h);
      const base = lay.base;
      const lift = (part: Volume) => {
        const p = lay.passages.get(h.volumes.indexOf(part));
        return p ? passageLift(p, base) : 0;
      };
      const eave = base + v.floors * FLOOR_H + lift(v);
      const worldPoint = (x: number, y: number, z: number) => {
        const p = housePoint(h, x, z);
        return V(p.x, y, p.z);
      };
      // outline of the selected part
      const corners = houseOutline(h, v, 0.12);
      const ring = (y: number) => corners.flatMap(([x, z], i) => {
        const [nx, nz] = corners[(i + 1) % corners.length];
        return [V(x, y, z), V(nx, y, nz)];
      });
      L.setLines([...ring(base), ...ring(eave), ...corners.flatMap(([x, z]) => [V(x, base, z), V(x, eave, z)])]);
      const wall = (part: Volume, side: number, a?: number, b?: number) => {
        const S = sideLine(part, side), alongX = side % 2 === 0;
        const lo = a ?? (alongX ? part.x0 : part.z0), hi = b ?? (alongX ? part.x1 : part.z1);
        // Float above the wall but behind shutters (0.03), frames (0.035) and floor bands (0.05).
        const washDepth = 0.015;
        const point = (u: number, y: number) => worldPoint(
          (alongX ? u : S.a[0]) + S.n[0] * washDepth + (y - base) * lay.lean[0], y,
          (alongX ? S.a[1] : u) + S.n[1] * washDepth + (y - base) * lay.lean[1],
        );
        // Tint the lintel and upper walls, never a solid wall across the walkway.
        const bottom = lay.passages.get(h.volumes.indexOf(part))?.ceiling ?? base;
        const top = base + walledFloors(part) * FLOOR_H + lift(part);
        return [point(lo, bottom), point(hi, bottom), point(hi, top), point(lo, top)];
      };
      const walls = (part: Volume) => [0, 1, 2, 3].map(side => wall(part, side));
      // stretch: one arrow per wall
      const yMid = base + Math.min(v.floors, 2) * FLOOR_H * 0.5;
      for (let side = 0; side < 4; side++) {
        const S = sideLine(v, side);
        // sit on a stretch of wall that another part of the house does not cover
        const at = (f: number, out: number) => [S.a[0] + (S.b[0] - S.a[0]) * f + S.n[0] * out, S.a[1] + (S.b[1] - S.a[1]) * f + S.n[1] * out];
        const covers = (f: number) => h.volumes.filter((o, oi) => { const [x, z] = at(f, 0.1); return oi !== s.vi && x > o.x0 && x < o.x1 && z > o.z0 && z < o.z1; });
        const f = [0.5, 0.35, 0.65, 0.2, 0.8, 0.08, 0.92].find(f => !covers(f).length);
        const [cx, cz] = at(f ?? 0.5, 0.55);
        const y = f !== undefined ? yMid : Math.max(...covers(0.5).map(o => base + o.floors * FLOOR_H + lift(o))) + 0.5;
        const normal = houseVector(h, S.n[0], S.n[1]);
        L.add(worldPoint(cx, y, cz), { t: "side", side }, { glyph: "stretch", label: "Stretch wall", wash: () => [wall(v, side)], color: C.stretch, dir: V(normal.x, 0, normal.z) });
      }
      const rv = this.reveal;
      // wing: each stretch of the hovered wall can be pulled out
      if (rv && "side" in rv) {
        const side = rv.side, S = sideLine(v, side), along = side % 2 === 0;
        const lo = along ? v.x0 : v.z0, hi = along ? v.x1 : v.z1, yT = base + 0.28;
        for (const [a, b] of segments(lo, hi)) {
          const c = (a + b) / 2;
          const ox = along ? c : S.a[0] + S.n[0] * 0.1, oz = along ? S.a[1] + S.n[1] * 0.1 : c;
          if (h.volumes.some((o, oi) => oi !== s.vi && ox > o.x0 && ox < o.x1 && oz > o.z0 && oz < o.z1)) continue;
          const px = along ? c : S.a[0] + S.n[0] * 0.32, pz = along ? S.a[1] + S.n[1] * 0.32 : c;
          L.add(worldPoint(px, yT, pz), { t: "seg", side, a, b }, { glyph: "wing", label: "Add wing", wash: () => [wall(v, side, a, b)], color: C.wing, px: 10 });
        }
        L.setRevealedWash([wall(v, side)]);
      }
      // lift: each stretch along the ridge can be raised, from the eave nearest the camera
      if (rv && "roof" in rv && (v.kind ?? "room") === "room") {
        const alongX = v.x1 - v.x0 >= v.z1 - v.z0;
        const lo = alongX ? v.x0 : v.z0, hi = alongX ? v.x1 : v.z1;
        const segs = segments(lo, hi);
        const eye = houseLocal(h, cam.x, cam.z);
        const near = alongX ? (eye.z > (v.z0 + v.z1) / 2 ? v.z1 + 0.3 : v.z0 - 0.3) : (eye.x > (v.x0 + v.x1) / 2 ? v.x1 + 0.3 : v.x0 - 0.3);
        const roof = this.drag ? [] : this.roofFaces(`h:${s.id}:${s.vi}`, eave);
        L.setRevealedWash(roof);
        if (segs.length > 1) for (const [a, b] of segs) {
          const c = (a + b) / 2;
          L.add(alongX ? worldPoint(c, eave + 0.25, near) : worldPoint(near, eave + 0.25, c), { t: "lift", alongX, a, b }, { glyph: "lift", label: "Lift roof section", wash: () => roof.map(face => clipStrip(h, face, alongX ? "x" : "z", a, b)), color: C.lift, px: 10 });
        }
      }
      // move and floors sit just over the roof and whatever stands on it
      const top = worldPoint((v.x0 + v.x1) / 2, base + roofTop(h, v) + lift(v) + 0.3, (v.z0 + v.z1) / 2);
      L.add(top, { t: "move" }, { glyph: "move", label: "Move building", wash: () => h.volumes.flatMap(walls), color: C.move });
      L.add(top, { t: "floors" }, { glyph: "floors", label: "Change storeys", wash: () => walls(v), color: C.height, slot: 1 });
    } else if (s.kind === "node") {
      const n = this.world.nodes.get(s.id); if (!n) return;
      const at = V(n.x, n.y + 0.2, n.z), es = this.world.edgesOf(n.id);
      const path = es.some(e => e.style === "path");
      L.add(at, { t: "nodeXZ", id: n.id }, { glyph: "move", label: path ? "Move path point" : "Move post", color: C.move });
      L.add(at, { t: "nodeY" }, { glyph: "updown", label: path ? "Change path height" : "Change post height", color: C.height, slot: 1 });
      // a dead end can be pulled onward
      if (es.length === 1) {
        const o = this.world.nodes.get(es[0].a === n.id ? es[0].b : es[0].a);
        if (o) {
          const dx = n.x - o.x, dz = n.z - o.z, l = Math.hypot(dx, dz) || 1;
          L.add(V(n.x + dx / l * 0.55, n.y + 0.2, n.z + dz / l * 0.55), { t: "extend", id: n.id }, { glyph: "arrow", label: "Extend walkway", color: C.stretch, dir: V(dx, 0, dz) });
        }
      }
    } else if (s.kind === "edge") {
      const e = this.world.edges.get(s.id); if (!e) return;
      for (const id of [e.a, e.b]) {
        const n = this.world.nodes.get(id); if (!n) continue;
        L.add(V(n.x, n.y + 0.2, n.z), { t: "nodeXZ", id: n.id }, { glyph: "move", label: e.style === "path" ? "Move path point" : "Move post", color: C.move });
      }
    } else if (s.kind === "prop") {
      const p = this.world.props.get(s.id); if (!p) return;
      // in front of the prop, toward the camera, so the prop itself never hides it
      const r = propRadius(p) + 0.2, dx = cam.x - p.x, dz = cam.z - p.z, l = Math.hypot(dx, dz) || 1;
      const x = p.x + dx / l * r, z = p.z + dz / l * r;
      L.add(V(x, Math.max(this.world.height(x, z), WATER_Y) + 0.25, z), { t: "propXZ", id: p.id }, { glyph: "move", label: `Move ${PROP_INFO[p.type].label.toLowerCase()}`, color: C.move });
    }
  }
  refreshHighlight() {
    const s = this.sel;
    let r = [-100, -100, -100, -100];
    if (s?.kind === "house") {
      const h = this.world.houses.get(s.id), v = h?.volumes[s.vi];
      if (h && v) {
        const b = houseBounds(h, v);
        r = [b.x0 - 0.02, b.z0 - 0.02, b.x1 + 0.02, b.z1 + 0.02];
      }
    }
    else if (s?.kind === "prop") { const p = this.world.props.get(s.id); if (p) { const rr = propRadius(p); r = [p.x - rr, p.z - rr, p.x + rr, p.z + rr]; } }
    else if (s?.kind === "node") { const n = this.world.nodes.get(s.id); if (n) { const rr = landingRadius(this.world, n); r = [n.x - rr, n.z - rr, n.x + rr, n.z + rr]; } }
    else if (s?.kind === "edge") { const e = this.world.edges.get(s.id); const a = e && this.world.nodes.get(e.a), b = e && this.world.nodes.get(e.b); if (a && b) r = [Math.min(a.x, b.x) - 0.3, Math.min(a.z, b.z) - 0.3, Math.max(a.x, b.x) + 0.3, Math.max(a.z, b.z) + 0.3]; }
    U.highlight.value.set(r[0], r[1], r[2], r[3]);
  }
  private startHandle(o: THREE.Object3D, e: PointerEvent) {
    const s = this.sel!;
    this.app.begin(true);
    this.housesChanged = false;
    this.layer.held = o; this.handleLabel.hidden = true;
    const hd = o.userData.handle as { t: string; id?: string; side?: number; a?: number; b?: number; alongX?: boolean };
    if (hd.t === "nodeXZ") {
      const n = this.world.nodes.get(hd.id!)!; const g = this.surface() ?? new THREE.Vector3(n.x, n.y, n.z);
      this.drag = { t: "nodeMove", id: n.id, start: g.clone(), ox: n.x, oz: n.z, changed: false }; return;
    }
    if (hd.t === "propXZ") {
      const pr = this.world.props.get(hd.id!)!; const g = this.surface() ?? new THREE.Vector3(pr.x, 0, pr.z);
      this.drag = { t: "propMove", id: pr.id, start: g.clone(), ox: pr.x, oz: pr.z, changed: false }; return;
    }
    if (hd.t === "extend") { this.drag = { t: "extend", from: hd.id!, node: null, changed: false }; return; }
    if (s.kind === "node") { const n = this.world.nodes.get(s.id)!; this.drag = { t: "nodeY", id: s.id, y0: n.y, oy: e.clientY, changed: false }; return; }
    if (s.kind !== "house") return;
    const h = this.world.houses.get(s.id)!;
    const orig: House = JSON.parse(JSON.stringify(h));
    if (hd.t === "lift") {
      this.drag = { t: "lift", alongX: hd.alongX!, a: hd.a!, b: hd.b!, orig, vi: s.vi, y0: e.clientY, df: 0 };
    } else if (hd.t === "side" || hd.t === "seg") {
      const v = h.volumes[s.vi], side = hd.side!, plane = o.position.y;
      const wall = side === 0 ? v.z1 : side === 1 ? v.x1 : side === 2 ? v.z0 : v.x0;
      // A short starter wing may cover only half a walk. Keep it out of the world
      // and test each depth from the original wall until both exits are clear.
      if (hd.t === "seg" || e.shiftKey) {
        const lo = side % 2 ? v.z0 : v.x0, hi = side % 2 ? v.z1 : v.x1;
        const width = Math.max(1, snap((hi - lo) * 0.6));
        const a = hd.a ?? snap((lo + hi - width) / 2), b = hd.b ?? a + width;
        this.drag = { t: "seg", side, a, b, orig, vi: s.vi, wall, plane, shift: hd.t === "side" };
        return;
      }
      const hit = this.planeHit(plane);
      const local = hit && houseLocal(h, hit.x, hit.z);
      const along = local ? (side % 2 ? local.x : local.z) : wall;
      this.drag = { t: "side", side, grab: along - wall, plane, orig, doors: doorEnds(this.world, h) };
    } else if (hd.t === "move") {
      const g = this.ground() ?? new THREE.Vector3();
      this.drag = { t: "move", start: g.clone(), orig, doors: doorEnds(this.world, h) };
    } else if (hd.t === "floors") {
      this.drag = { t: "floors", y0: e.clientY, floors0: h.volumes[s.vi].floors };
    }
  }
  /** Pull a wall segment or the middle of a wall out into a new wing. */
  private dragSeg(d: Extract<Drag, { t: "seg" }>) {
    const s = this.sel; if (s?.kind !== "house") return;
    const h = this.world.houses.get(s.id); if (!h) return;
    const hit = this.planeHit(d.plane); if (!hit) return;
    const [nx, nz] = SIDE_N[d.side];
    const local = houseLocal(h, hit.x, hit.z);
    const out = (local.x - (d.side % 2 ? d.wall : 0)) * nx + (local.z - (d.side % 2 ? 0 : d.wall)) * nz;
    const depth = d.shift ? Math.max(1, Math.min(9, snap(out))) : Math.max(0, Math.min(6, snap(out)));
    const base = d.orig;
    const vols = base.volumes.map(v => ({ ...v }));
    const par = vols[d.vi];
    if (depth >= 0.5) {
      let r: { x0: number; z0: number; x1: number; z1: number };
      if (d.side === 0) r = { x0: d.a, x1: d.b, z0: par.z1, z1: par.z1 + depth };
      else if (d.side === 2) r = { x0: d.a, x1: d.b, z0: par.z0 - depth, z1: par.z0 };
      else if (d.side === 1) r = { z0: d.a, z1: d.b, x0: par.x1, x1: par.x1 + depth };
      else r = { z0: d.a, z1: d.b, x0: par.x0 - depth, x1: par.x0 };
      const hitWing = vols.findIndex((o, oi) => oi !== d.vi && o.x0 <= r.x0 + 1e-3 && o.x1 >= r.x1 - 1e-3 && o.z0 <= r.z0 + 1e-3 && o.z1 >= r.z1 - 1e-3);
      if (hitWing >= 0) { this.toast("That stretch already has a wing — select it to reshape"); return; }
      if (!this.world.footprintFree(r.x0, r.z0, r.x1, r.z1, h, 0.5)) return;
      if (vols.some(o => r.x0 < o.x1 - 0.01 && r.x1 > o.x0 + 0.01 && r.z0 < o.z1 - 0.01 && r.z1 > o.z0 + 0.01)) return;
      const floors = d.shift ? Math.max(1, par.floors - 1) : par.floors;
      const nv = newVolume(r.x0, r.z0, r.x1, r.z1, floors, par.roof === "flat" ? "flat" : !d.shift && par.roof === "shed" ? "shed" : "gable");
      nv.wing = true;
      if (!d.shift) {
        nv.ridgeX = d.side % 2 === 1; // gable end faces out
        nv.pitch = par.pitch; nv.curve = par.curve; nv.overhang = Math.min(par.overhang, 0.18);
      }
      if (this.steep({ ...h, volumes: [...vols, nv] }, siteDrop(this.world, base))) return;
      vols.push(nv);
    }
    const key = JSON.stringify(vols);
    if (key === JSON.stringify(h.volumes)) return;
    const result = this.app.ops.replaceHouse(h.id, { ...h, volumes: vols });
    // Partial overlap is expected while pulling a wing across a walk.
    if (!result.ok) return;
    if (d.shift) {
      this.sel = { ...s, vi: vols.length - 1 };
      this.refreshHandles();
    }
    this.housesChanged = true;
    this.app.recordChange(result.change);
    this.refreshHighlight();
  }
  /** Raise or lower one stretch of a volume: it splits into up to three parts; the parts left lower become flat roof terraces. */
  private dragLift(d: Extract<Drag, { t: "lift" }>, e: PointerEvent) {
    const s = this.sel; if (s?.kind !== "house") return;
    const h = this.world.houses.get(s.id); if (!h) return;
    const lifted = liftVolumes(d.orig, d.vi, d.alongX, d.a, d.b, (d.y0 - e.clientY) / 45);
    if (!lifted || lifted.df === d.df) return;
    const result = this.app.ops.replaceHouse(h.id, { ...h, volumes: lifted.volumes });
    if (!result.ok) { this.toastSoft(result.why); return; }
    d.df = lifted.df;
    this.sel = { kind: "house", id: h.id, vi: lifted.vi };
    this.housesChanged = true;
    this.app.recordChange(result.change);
    this.refreshHighlight(); this.onChange?.();
  }
  /** Pull a new walkway segment out of a dead end. */
  private dragExtend(d: Extract<Drag, { t: "extend" }>) {
    const from = this.world.nodes.get(d.from); if (!from) return;
    const g = this.surface(); if (!g) return;
    // pulled up to a house it docks at the wall, so it really opens a door
    const dock = this.bypassSnap ? null : this.boardingHit() ?? tavernAt(this.world, g.x, g.z) ?? nearestWallDock(this.world, g, () => from.y);
    const x = dock?.x ?? Math.round(g.x * 4) / 4, z = dock?.z ?? Math.round(g.z * 4) / 4;
    if (Math.hypot(x - from.x, z - from.z) < 0.6) return;
    const result = this.app.ops.previewExtension(from.id, x, z, d.node?.id, dock?.y);
    if (!result.ok) { this.toastSoft(result.why); return; }
    d.node = result.value;
    d.changed = true;
    this.app.recordChange(result.change);
  }
  private planeHit(y: number) {
    const r = this.ray.ray;
    if (Math.abs(r.direction.y) < 1e-4) return null;
    const t = (y - r.origin.y) / r.direction.y;
    return t > 0 ? r.at(t, new THREE.Vector3()) : null;
  }
  private dragSide(d: Extract<Drag, { t: "side" }>) {
    const s = this.sel; if (s?.kind !== "house") return;
    const h = this.world.houses.get(s.id); if (!h) return;
    const hit = this.planeHit(d.plane); if (!hit) return;
    const vi = s.vi;
    const v = h.volumes[vi];
    const side = d.side;
    const local = houseLocal(h, hit.x, hit.z);
    const val = snap((side % 2 ? local.x : local.z) - d.grab);
    const test: Volume = { ...v };
    const minSize = 1;
    if (side === 0) test.z1 = Math.max(v.z0 + minSize, val);
    else if (side === 2) test.z0 = Math.min(v.z1 - minSize, val);
    else if (side === 1) test.x1 = Math.max(v.x0 + minSize, val);
    else test.x0 = Math.min(v.x1 - minSize, val);
    if (test.x0 === v.x0 && test.x1 === v.x1 && test.z0 === v.z0 && test.z1 === v.z1) return;
    if (test.x1 - test.x0 > 9 || test.z1 - test.z0 > 9) return;
    if (!this.world.footprintFree(test.x0, test.z0, test.x1, test.z1, h)) return;
    if (h.volumes.some((o, oi) => oi !== vi && test.x0 < o.x1 - 0.01 && test.x1 > o.x0 + 0.01 && test.z0 < o.z1 - 0.01 && test.z1 > o.z0 + 0.01)) return;
    if (this.steep({ ...h, volumes: h.volumes.map((o, oi) => (oi === vi ? { ...o, ...test } : o)) }, siteDrop(this.world, h))) return;
    // Wings attached to the moving side ride along with it.
    const volumes = h.volumes.map((o, oi) => {
      if (oi === vi) return test;
      const oldC = side === 0 ? v.z1 : side === 1 ? v.x1 : side === 2 ? v.z0 : v.x0;
      const newC = side === 0 ? test.z1 : side === 1 ? test.x1 : side === 2 ? test.z0 : test.x0;
      const delta = newC - oldC;
      const touches = side === 0 ? Math.abs(o.z0 - oldC) < 1e-3 : side === 2 ? Math.abs(o.z1 - oldC) < 1e-3 : side === 1 ? Math.abs(o.x0 - oldC) < 1e-3 : Math.abs(o.x1 - oldC) < 1e-3;
      const overlap = side % 2 ? o.z0 < v.z1 && o.z1 > v.z0 : o.x0 < v.x1 && o.x1 > v.x0;
      if (!touches || !overlap) return o;
      return side % 2 ? { ...o, x0: o.x0 + delta, x1: o.x1 + delta } : { ...o, z0: o.z0 + delta, z1: o.z1 + delta };
    });
    const result = this.app.ops.replaceHouse(h.id, { ...h, volumes }, { origin: d.orig, doors: d.doors });
    if (!result.ok) { this.toastSoft(result.why); return; }
    this.housesChanged = true;
    this.app.recordChange(result.change);
    this.refreshHandles(); this.refreshHighlight();
  }
  private dragMove(d: Extract<Drag, { t: "move" }>) {
    const s = this.sel; if (s?.kind !== "house") return;
    const h = this.world.houses.get(s.id); if (!h) return;
    const g = this.planeHit(d.start.y); if (!g) return;
    const dx = snap(g.x - d.start.x), dz = snap(g.z - d.start.z);
    const vols = d.orig.volumes.map(v => ({ ...v, x0: v.x0 + dx, x1: v.x1 + dx, z0: v.z0 + dz, z1: v.z1 + dz }));
    if (vols.every((v, i) => v.x0 === h.volumes[i].x0 && v.z0 === h.volumes[i].z0)) return;
    const candidate = { ...h, volumes: vols }, frame = d.orig.frame;
    if (frame) candidate.frame = { ...frame, x: frame.x + dx, z: frame.z + dz };
    if (!vols.every(v => this.world.footprintFree(v.x0, v.z0, v.x1, v.z1, h, undefined, undefined, candidate))) return;
    if (h.benchY === undefined && this.steep(candidate, siteDrop(this.world, d.orig))) return;
    const result = this.app.ops.replaceHouse(h.id, candidate, { origin: d.orig, doors: d.doors });
    if (!result.ok) return;
    this.housesChanged = true;
    this.app.recordChange(result.change);
    this.refreshHandles(); this.refreshHighlight();
  }
  private dragFloors(d: Extract<Drag, { t: "floors" }>, e: PointerEvent) {
    const s = this.sel; if (s?.kind !== "house") return;
    const h = this.world.houses.get(s.id); if (!h) return;
    const v = h.volumes[s.vi];
    const f = Math.max(1, Math.min(4, d.floors0 + Math.round((d.y0 - e.clientY) / 45)));
    if (f !== v.floors) {
      const result = this.app.ops.replaceHouse(h.id, { ...h, volumes: h.volumes.map((part, i) => i === s.vi ? { ...part, floors: f } : part) });
      if (!result.ok) return;
      this.housesChanged = true; this.app.recordChange(result.change); this.refreshHandles(); this.onChange?.();
    }
  }

  // ---------- walkways ----------
  private walkDragged(e: PointerEvent, start: THREE.Vector3, end: THREE.Vector3) {
    return this.pointerMoved(e) && start.distanceTo(end) > 0.5;
  }
  /** Magnetic snapping for walkways: an existing post nearby wins, then a point along an existing stretch. */
  snapWalk(p: { x: number; z: number }, skip?: WalkNode | null, splitEdge?: string):
    | { kind: "node"; node: WalkNode; x: number; z: number; y: number }
    | { kind: "edge"; edge: WalkEdge; a: WalkNode; b: WalkNode; t: number; x: number; z: number; y: number } | null {
    if (this.bypassSnap) return null;
    const w = this.world;
    let best: WalkNode | null = null, bd = Infinity;
    for (const n of w.nodes.values()) {
      if (n === skip || !(w.edgesOf(n.id).length || n === this.chainTemp)) continue;
      const d = Math.hypot(n.x - p.x, n.z - p.z);
      if (d < Math.max(1.25, landingRadius(w, n) + 0.5) && d < bd) { bd = d; best = n; }
    }
    if (best) return { kind: "node", node: best, x: best.x, z: best.z, y: best.y };
    let be: { e: WalkEdge; a: WalkNode; b: WalkNode; t: number; d: number } | null = null;
    for (const e of w.edges.values()) {
      const a = w.nodes.get(e.a), b = w.nodes.get(e.b); if (!a || !b) continue;
      if (e.id === splitEdge || (skip && (a === skip || b === skip))) continue;
      const dx = b.x - a.x, dz = b.z - a.z, L2 = dx * dx + dz * dz; if (L2 < 1e-3) continue;
      const t = ((p.x - a.x) * dx + (p.z - a.z) * dz) / L2;
      if (t < 0.08 || t > 0.92) continue;
      const d = Math.abs((p.x - a.x) * dz - (p.z - a.z) * dx) / Math.sqrt(L2);
      if (d > e.width / 2 + 0.45 || (be && d >= be.d)) continue;
      be = { e, a, b, t, d };
    }
    if (be) { const { a, b, t } = be; return { kind: "edge", edge: be.e, a, b, t, x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, y: a.y + (b.y - a.y) * t }; }
    return null;
  }
  /** Resolve snapping once for both the model target and its exact preview position. During
   *  a drag the starting edge hasn't split yet; its two halves won't be snap candidates. */
  private planWalkPoint(p: { x: number; z: number }, prev: WalkNode | null, splitEdge?: string): WalkPlan {
    const w = this.world;
    const sn = this.snapWalk(p, prev, splitEdge);
    const stair = this.bypassSnap ? null : tavernAt(w, p.x, p.z);
    if (stair && (!prev || Math.hypot(prev.x - stair.x, prev.z - stair.z) > 0.06)) {
      const post = [...w.nodes.values()].find(n => Math.hypot(n.x - stair.x, n.z - stair.z) < 0.06);
      if (post) return { kind: "node", ...post, snap: "door" };
      if (sn?.kind !== "node" || Math.hypot(p.x - stair.x, p.z - stair.z) < Math.hypot(p.x - sn.x, p.z - sn.z))
        return { kind: "new", ...stair, pad: 0, snap: "door" };
    }
    if (sn?.kind === "node") return { kind: "node", ...sn.node, snap: "node" };
    const q = this.bypassSnap ? null : this.quayAt(p);
    if (q) return { kind: "new", x: q.x, z: q.z, y: DECK_Y, pad: 0, snap: "quay" };
    const shop = this.bypassSnap ? null : shopDoorAt(w, p.x, p.z);
    if (shop) return { kind: "new", x: shop.x, z: shop.z, y: shop.y, pad: 0, snap: "door" };
    if (sn?.kind === "edge") return { kind: "edge", id: sn.edge.id, t: sn.t, x: sn.x, y: sn.y, z: sn.z, pad: 0, snap: "edge" };
    // Level runs start at the chosen cut depth. During the first drag, that offset
    // is already on the start point, not a second rise to apply at the far end.
    const level = this.walkStyle === "path" && this.walkLevel && prev;
    const lift = level && !this.chain ? 0 : this.walkLift;
    const dock = this.bypassSnap ? null : nearestWallDock(w, p, base => (prev?.y ?? base) + lift);
    if (dock) return { kind: "new", x: dock.x, z: dock.z, y: dock.y, pad: 0, snap: "door" };
    const { x, z } = p, pad = this.walkPad ? 1.2 : 0;
    if (this.walkStyle === "path") return { kind: "new", x, z, y: (level ? level.y : defaultPathY(w, x, z)) + lift, pad };
    let y = defaultDeckY(w, x, z) + this.walkLift;
    if (prev && Math.abs(this.walkLift) < 1e-3 && prev.y > y && Math.hypot(prev.x - x, prev.z - z) < 8 && this.walkStyle === "rope") y = prev.y;
    return { kind: "new", x, z, y: Math.max(y, Math.max(w.height(x, z), WATER_Y) + 0.2), pad };
  }
  private startWalkAt(p: { x: number; z: number }) {
    this.app.begin(true);
    const target = this.planWalkPoint(p, null);
    if (this.walkStyle === "path" && (target.y <= WATER_Y || this.world.uncutHeight(target.x, target.z) <= WATER_Y)) {
      this.app.cancel(); this.toast("Use a dock to cross water"); return;
    }
    const result = this.app.ops.startWalk(target);
    if (!result.ok) { this.app.cancel(); this.toast(result.why); return; }
    this.chain = result.value.node; this.chainTemp = result.value.pending;
    if (this.walkStyle === "path" && this.walkLevel) this.walkLift = 0;
    if (target.kind === "edge") this.app.recordChange(result.change);
  }
  /** The tie point of the grotto quay p is on or just beside, if any. */
  quayAt(p: { x: number; z: number }, margin = 0.6): { x: number; z: number; prop: Prop; half: number } | null {
    for (const g of this.world.props.values()) {
      if (g.type !== "grotto" || Math.hypot(g.x - p.x, g.z - p.z) > 10) continue;
      const ties = grottoTies(g);
      for (const t of ties) {
        const dx = p.x - t.x, dz = p.z - t.z, c = Math.cos(g.rot), s = Math.sin(g.rot);
        if (Math.max(Math.abs(dx * c + dz * s), Math.abs(-dx * s + dz * c)) < QUAY_HALF + margin) return { x: t.x, z: t.z, prop: g, half: QUAY_HALF };
      }
    }
    return null;
  }
  private walkTo(p: { x: number; z: number }) {
    if (!this.chain) return;
    if (!this.app.edits.active) this.app.begin(true);
    const result = this.app.ops.connectWalk(this.chain.id, this.planWalkPoint(p, this.chain), this.walkStyle, this.walkWidth, this.chainTemp, this.walkStyle !== "rope" && this.walkRail);
    if (!result.ok) {
      // A failed attempt should not cost the player the starting point. A provisional
      // split, however, disappears when the gesture is cancelled.
      this.app.cancel();
      this.chain = this.chainTemp ?? this.world.nodes.get(this.chain.id) ?? null;
      if (result.why !== "Pick another post") this.toast(result.why);
      if (result.why.startsWith("Too steep")) this.walkLift = 0;
      return;
    }
    this.chain = result.value; this.chainTemp = null; this.walkLift = 0;
    this.app.recordChange(result.change);
    this.app.commit();
  }

  // ---------- terrain + paint ----------
  private applyStroke(p: THREE.Vector3, first: boolean) {
    const d = this.drag as Extract<Drag, { t: "stroke" }>;
    const now = performance.now();
    if (this.tool === "terrain") {
      if (!first && now - d.last < (this.terrainOp === "smooth" || this.terrainOp === "flatten" ? 60 : 170)) return;
      d.last = now;
      const change = this.app.ops.terrainStroke(this.terrainOp, p.x, p.z, this.brush, d.flat);
      if (change) { d.changed = true; this.app.recordChange(change); }
    } else {
      if (!first && now - d.last < 30) return;
      d.last = now;
      const change = this.app.ops.paintDisc(this.paintType, p.x, p.z, this.brush * 0.8, this.paintType === "erase" ? 0.5 : 1);
      d.changed = true;
      this.app.recordChange(change);
    }
  }

  // ---------- props + erase ----------
  private placeProp() {
    const p = this.hover ?? this.placeSpot(); if (!p) return;
    this.hover = p;
    const type = this.placingType;
    if (isLandmark(type)) {
      const f = this.fitAt(type, p.x, p.z);
      if (!f.ok) { this.toast(f.why ?? "Won't fit here"); return; }
      this.app.begin();
      const result = this.app.ops.placeLandmark(type, p.x, p.z, this.propSeed, this.ghostOpts, this.landFlip, isShop(type) ? this.shopHeading ?? undefined : undefined, this.bypassSnap);
      if (!result.ok) { this.app.cancel(); this.toast(result.why); return; }
      this.propSeed = Math.random(); // keep any explicitly chosen variants for the next site
      this.app.recordChange(result.change);
      this.updateGhost(); this.onChange?.();
      return;
    }
    // check the spot it will be saved at, which is the one the ghost shows
    const x = Math.round(p.x * 10) / 10, z = Math.round(p.z * 10) / 10;
    const chk = this.propCheck(type, x, z);
    if (!chk.ok) { this.toast(chk.why ?? "Won't fit there"); return; }
    this.app.begin();
    this.app.addProp(type, x, z, this.propRot, this.propSeed, type === "rock" ? this.rockScale : 1);
    this.propSeed = Math.random();
    this.app.changed({ structures: true });
    this.updateGhost();
  }
  /** What the remove tool is pointing at: the same pick a click uses. */
  private aimErase(): Selection | null { const p = this.pick(); return p ? this.ownerToSel(p.owner) : null; }
  private eraseAt() {
    const s = this.aimErase(); if (!s) return;
    this.sel = s;
    this.deleteSelection();
    this.eraseAim = null; this.eraseStale = true; this.updateGhost();
  }
  /** Everything a removal would take, as its own triangles lifted a hair off their surfaces so a tint can lie over them. */
  private removalGeometry(s: Selection): THREE.BufferGeometry | null {
    const r = this.app.ops.removalOf(s); if (!r) return null;
    const keys = new Set([...r.nodes.map(id => `w:n:${id}`), ...[...r.edges, ...r.relaid].map(id => `w:e:${id}`), ...r.props.map(id => `p:${id}`)]);
    if (r.house && r.house.vi !== null) keys.add(`h:${r.house.id}:${r.house.vi}`);
    const whole = r.house && r.house.vi === null ? `h:${r.house.id}:` : null;
    const takes = (k: string) => keys.has(k) || (whole !== null && k.startsWith(whole));
    const pos: number[] = [], nrm: number[] = [], col: number[] = [];
    const v = new THREE.Vector3(), n = new THREE.Vector3(), nm = new THREE.Matrix3();
    const take = (mesh: THREE.Mesh) => {
      const g = mesh.geometry, P = g.getAttribute("position"), Nm = g.getAttribute("normal"), C = g.getAttribute("color"), I = g.index;
      const owners = mesh.userData.owners as string[] | undefined, tri = mesh.userData.triOwner as ArrayLike<number> | undefined;
      if (!P || !Nm || !C || !I || !owners || !tri) return;
      const hit = owners.map(takes); if (!hit.some(Boolean)) return;
      mesh.updateMatrixWorld(); nm.getNormalMatrix(mesh.matrixWorld);
      for (let t = 0; t < tri.length; t++) {
        if (!hit[tri[t]]) continue;
        for (let j = 0; j < 3; j++) {
          const i = I.getX(t * 3 + j);
          n.fromBufferAttribute(Nm, i).applyMatrix3(nm).normalize();
          v.fromBufferAttribute(P, i).applyMatrix4(mesh.matrixWorld).addScaledVector(n, 0.015);
          pos.push(v.x, v.y, v.z); nrm.push(n.x, n.y, n.z); col.push(C.getX(i), C.getY(i), C.getZ(i));
        }
      }
    };
    take(this.app.structures);
    for (const b of this.app.boats) take(b.mesh);
    if (!pos.length) return null;
    // the same attributes as every other ghost, so the ghost materials need no second variant
    const g = new THREE.BufferGeometry(), count = pos.length / 3;
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(nrm, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
    g.setAttribute("mat", new THREE.Float32BufferAttribute(new Float32Array(count), 1));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(new Float32Array(count * 2), 2));
    return g;
  }

  // ---------- ghost previews ----------
  updateBrush() {
    const h = this.hover;
    const on = (this.tool === "terrain" || this.tool === "paint") && h ? 1 : 0;
    U.brush.value.set(h?.x ?? 0, h?.z ?? 0, this.tool === "paint" ? this.brush * 0.8 + 0.4 : this.brush, on);
  }
  /** Same raised pin and halo for either direction of a house/walkway connection. */
  private snapMarker(mb: MeshBuilder, p: Pick<WalkNode, "x" | "y" | "z">, radius: number) {
    const ring: V3[] = [];
    for (let i = 0; i <= 32; i++) {
      const angle = i / 32 * Math.PI * 2;
      ring.push([p.x + Math.cos(angle) * radius, p.y + 0.12, p.z + Math.sin(angle) * radius]);
    }
    mb.paint([0.3, 1, 0.85], 0);
    mb.tube(ring, 0.05, 5);
    mb.cyl(p.x, p.z, p.y + 0.14, p.y + 0.51, 0.02, 0.18, 6);
    mb.cyl(p.x, p.z, p.y + 0.51, p.y + 0.63, 0.18, 0.02, 6);
    this.snapped = true;
  }
  updateGhost() {
    this.snapped = false;
    this.updateBrush();
    const setG = (g: THREE.BufferGeometry | null, bad = false, foot?: Foot) => {
      // never hand these meshes an empty geometry: node materials would compile against missing attributes
      const prev = new Set([this.ghost, this.ghostBad, this.ghostX, this.ghostBadX, this.foot].map(m => m.geometry));
      const show = (m: THREE.Mesh, on: boolean, geo: THREE.BufferGeometry | null) => { if (on && geo) { m.geometry = geo; m.visible = true; } else m.visible = false; };
      show(this.ghost, !bad, g); show(this.ghostX, !bad, g);
      show(this.ghostBad, bad, g); show(this.ghostBadX, bad, g);
      show(this.foot, !!(foot && g), foot && g ? this.footprint(foot) : null);
      this.foot.material = bad ? this.app.d.mats.footBad : this.app.d.mats.footOk;
      const now = new Set([this.ghost, this.ghostBad, this.ghostX, this.ghostBadX, this.foot].map(m => m.geometry));
      for (const old of prev) if (!now.has(old)) old.dispose();
    };
    const w = this.world;
    if (this.tool === "erase") {
      // rebuilt only when the aim or the buildings change, not on every pointer move
      const key = this.eraseAim ? JSON.stringify(this.eraseAim) + this.app.structures.geometry.uuid : "";
      if (key && key === this.eraseKey) return;
      this.eraseKey = key;
      return setG(this.eraseAim ? this.removalGeometry(this.eraseAim) : null, true);
    }
    this.eraseKey = "";
    if (this.tool === "house" && !this.placingSpecial) {
      const d = this.drag;
      let r: ReturnType<Tools["rectFrom"]> | null = null;
      if (d?.t === "rect") r = this.rectFrom(d.a, d.b, d.moved);
      else if (this.hover) r = this.rectFrom(this.hover, this.hover, false);
      if (!r) return setG(null);
      const proposal = this.previewHouse(r);
      if (this.houseHeading === null) this.onAutoBearing?.(this.previewBearing);
      const result = this.app.ops.previewHouse(proposal, !this.bypassSnap);
      const { house, world, dock } = result.ok ? result.value : { house: proposal, world: w, dock: null };
      const mb = new MeshBuilder();
      const out: HouseBuild = { mb, lights: [], anchors: [], foam: [] };
      buildHouse(world, house, out);
      if (dock) { buildWalkPreview(w, world, mb); this.snapMarker(mb, dock, 0.52); }
      const v = house.volumes[0];
      return setG(mb.toGeometry(), !result.ok, { poly: houseOutline(house, v), y: houseLayout(world, house).base + 0.03 });
    }
    if ((this.tool === "prop" || this.placingSpecial) && this.hover) {
      const type = this.placingType;
      if (isLandmark(type)) {
        const f = this.fitAt(type, this.hover.x, this.hover.z);
        if (isShop(type) && this.shopHeading === null && f.ok) this.onAutoBearing?.(f.rot);
        const gp: Prop = { id: "ghost", type, x: f.x, z: f.z, rot: f.rot, seed: this.propSeed, opts: this.ghostOpts };
        const mb = new MeshBuilder();
        buildOneProp(f.boarding?.graph ?? w, mb, gp, { lights: [], foam: [] });
        if (f.boarding) {
          buildWalkPreview(w, f.boarding.graph, mb);
          this.snapMarker(mb, f.boarding.join, 0.52);
        }
        if (!f.ok) this.toastSoft(f.why ?? "Won't fit here");
        return setG(mb.toGeometry(), !f.ok, { poly: landmarkOutline(gp) });
      }
      const p = { id: "ghost", type, x: Math.round(this.hover.x * 10) / 10, z: Math.round(this.hover.z * 10) / 10, rot: this.propRot, seed: this.propSeed, scale: type === "rock" ? this.rockScale : 1 };
      if (PROP_INFO[type].water) {
        const b = buildBoat(p, this.app.d.mats.ghost);
        const g = b.mesh.geometry;
        const m = new THREE.Matrix4().makeRotationY(-p.rot).setPosition(p.x, WATER_Y + boatFreeboard(p.type), p.z);
        g.applyMatrix4(m);
        return setG(g, !this.propCheck(p.type, p.x, p.z).ok, { circle: [p.x, p.z, PROP_INFO[p.type].r * 0.8] });
      }
      const mb = new MeshBuilder();
      buildOneProp(w, mb, p, { lights: [], foam: [] });
      // on a walkway the ring lies on its boards, not on the ground or sea beneath
      const top = surfaceAt(w, p.x, p.z), raised = !isGreenery(type) && top > Math.max(w.height(p.x, p.z), WATER_Y) + 0.05;
      return setG(mb.toGeometry(), !this.propCheck(p.type, p.x, p.z).ok, { circle: [p.x, p.z, propRadius(p)], y: raised ? top + 0.06 : undefined });
    }
    if (this.tool === "walk" && this.hover) {
      const mb = new MeshBuilder();
      const drag = this.drag?.t === "walk" ? this.drag : null;
      const from = !this.chain && drag?.segment ? this.planWalkPoint(drag.down, null) : null;
      const point = (plan: WalkPlan, id: string): WalkNode => plan.kind === "node" ? w.nodes.get(plan.id)!
        : { id, x: plan.x, y: plan.y, z: plan.z, pad: plan.pad };
      const a = this.chain ?? (from && point(from, "preview:start"));
      const target = this.planWalkPoint(!a && drag ? drag.down : this.hover, a, from?.kind === "edge" ? from.id : undefined);
      const b = point(target, "preview:end");
      const width = this.walkWidth, length = a ? Math.hypot(b.x - a.x, b.z - a.z) : 0;
      const span = a && length >= 0.1;
      const start: WalkTarget | null = from ?? (this.chainTemp ? { kind: "new", ...this.chainTemp }
        : this.chain ? { kind: "node", id: this.chain.id } : null);
      const preview = span && start && length <= 14
        ? this.app.ops.previewWalk(start, target, this.walkStyle, width, this.walkStyle !== "rope" && this.walkRail) : null;
      const bad = span ? !preview?.ok : this.walkStyle === "path" &&
        (b.y <= WATER_Y || w.uncutHeight(b.x, b.z) <= WATER_Y || b.y - w.uncutHeight(b.x, b.z) > 1.5);
      mb.paint([1, 1, 1], 0);
      if (preview && !preview.ok && /tight|between landings/.test(preview.why)) this.toastSoft(preview.why);
      // Show tie points only while the corresponding magnets are active.
      if (!this.bypassSnap) for (const p of w.props.values()) {
        if (p.type === "hull") {
          const { landing } = hullAccess(w, p);
          this.snapMarker(mb, landing, 0.45);
        }
        if (p.type !== "grotto") continue;
        const c = Math.cos(p.rot), s = Math.sin(p.rot);
        for (const t of grottoTies(p)) {
          const k = QUAY_HALF + 0.12, sq: [number, number, number][] = [];
          for (const [a, b] of [[-k, -k], [k, -k], [k, k], [-k, k], [-k, -k]]) sq.push([t.x + a * c - b * s, DECK_Y + 0.12, t.z + a * s + b * c]);
          mb.tube(sq, target.snap === "quay" && Math.hypot(b.x - t.x, b.z - t.z) < 0.01 ? 0.05 : 0.025, 4);
        }
      }
      if (preview?.ok) buildWalkPreview(w, preview.graph, mb);
      else if (span) {
        mb.paint([1, 1, 1], 0);
        mb.beam([a.x, a.y, a.z], [b.x, b.y, b.z], [a.z - b.z, 0, b.x - a.x], width / 2, 0.04);
      }
      // Mark both walking heights, including a cut below the original terrain.
      mb.paint([1, 1, 1], 0);
      const endpoint = (n: WalkNode) => {
        const ground = Math.max(w.height(n.x, n.z), WATER_Y);
        mb.cyl(n.x, n.z, Math.min(ground, n.y) - 0.04, Math.max(ground, n.y) + 0.06, 0.065, 0.065, 6);
        const radius = n.pad || width / 2;
        mb.cyl(n.x, n.z, n.y, n.y + 0.065, radius, radius, 12);
      };
      const tip = preview?.ok ? preview.end : b;
      if (span) endpoint(preview?.ok ? preview.start : a);
      endpoint(tip);
      const r = target.snap === "quay" ? QUAY_HALF * 1.2 : target.kind === "node" ? landingRadius(w, b) + 0.3
        : target.snap ? 0.85 : b.pad || width / 2;
      if (from?.snap && a) this.snapMarker(mb, preview?.ok ? preview.start : a, 0.52);
      if (target.snap) this.snapMarker(mb, tip, r + 0.16);
      const portals = preview?.ok ? this.portalMarkers(preview.graph, preview.start.id, preview.end.id) : undefined;
      return setG(mb.toGeometry(), bad, { circle: [b.x, b.z, r], y: tip.y + 0.1, portals });
    }
    setG(null);
  }
  /** Use the see-through footprint tint so the far exit shows through the uncut wall. */
  private portalMarkers(graph: World, start: string, end: string) {
    const marks: V3[][] = [];
    const edge = graph.edgesOf(start).find(e => e.a === end || e.b === end);
    if (!edge) return marks;
    for (const h of graph.houses.values()) {
      if (h.volumes.length < 2) continue;
      for (const [vi, p] of passages(graph, h)) {
        if (p.edge !== edge.id) continue;
        const v = h.volumes[vi];
        for (const wall of p.alongX ? [v.x0, v.x1] : [v.z0, v.z1]) {
          const at = (u: number, y: number): V3 => {
            const q = p.alongX ? housePoint(h, wall, u) : housePoint(h, u, wall);
            return [q.x, y, q.z];
          };
          const top = p.ceiling, bottom = top - PASSAGE_CLEAR + 0.06;
          marks.push([at(p.lo, bottom), at(p.lo, top), at(p.hi, top), at(p.hi, bottom)]);
        }
      }
    }
    return marks;
  }
  /** A footprint outline that follows the ground (or sits on the water). */
  private footprint(f: Foot) {
    const w = this.world;
    const pts: [number, number][] = [];
    if ("poly" in f) {
      const P = f.poly;
      for (let k = 0; k < P.length; k++) { const [ax, az] = P[k], [bx, bz] = P[(k + 1) % P.length]; const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / 0.3)); for (let i = 0; i < n; i++) pts.push([ax + (bx - ax) * i / n, az + (bz - az) * i / n]); }
      pts.push(P[0]);
    } else if ("circle" in f) {
      const [x, z, r] = f.circle;
      for (let i = 0; i <= 40; i++) { const a = i / 40 * Math.PI * 2; pts.push([x + Math.cos(a) * r, z + Math.sin(a) * r]); }
    } else {
      const [x0, z0, x1, z1] = f.rect;
      const edge = (ax: number, az: number, bx: number, bz: number) => { const n = Math.max(2, Math.ceil(Math.hypot(bx - ax, bz - az) / 0.25)); for (let i = 0; i < n; i++) pts.push([ax + (bx - ax) * i / n, az + (bz - az) * i / n]); };
      edge(x0, z0, x1, z0); edge(x1, z0, x1, z1); edge(x1, z1, x0, z1); edge(x0, z1, x0, z0); pts.push([x0, z0]);
    }
    const mb = new MeshBuilder();
    mb.paint([1, 1, 1], 0);
    for (const portal of f.portals ?? []) mb.tube(portal, 0.025, 4);
    const fixed = f.y;
    const y = (x: number, z: number) => fixed ?? Math.max(w.height(Math.min(N, Math.max(0, x)), Math.min(N, Math.max(0, z))), WATER_Y) + 0.06;
    mb.tube(pts.map(([x, z]) => [x, y(x, z), z] as [number, number, number]), 0.035, 4);
    return mb.toGeometry();
  }
  private softT = -Infinity;
  /** A quiet reason while hovering a spot a landmark can't use (rate-limited so it doesn't flicker). */
  private toastSoft(msg: string) { const now = performance.now(); if (now - this.softT > 1800) { this.softT = now; this.toast(msg); } }
  /** Can this prop go here? The ghost turns coral when not, and placing is refused with the same reason. */
  propCheck(type: PropType, x: number, z: number): { ok: boolean; why?: string } {
    const why = propProblem(this.world, { type, x, z, rot: this.propRot, seed: this.propSeed, scale: type === "rock" ? this.rockScale : 1 });
    return why ? { ok: false, why } : { ok: true };
  }

  /** WASD / arrow keys pan the camera target; called every frame. */
  panCamera(dt: number) {
    const k = this.keys;
    if (!k.size) return;
    const typing = typingIn(document.activeElement);
    if (typing === "text") return;
    // A focused slider or dial keeps its arrow keys; WASD still pans.
    const arrows = typing === null;
    let fx = 0, fz = 0;
    if (k.has("KeyW") || (arrows && k.has("ArrowUp"))) fz -= 1;
    if (k.has("KeyS") || (arrows && k.has("ArrowDown"))) fz += 1;
    if (k.has("KeyA") || (arrows && k.has("ArrowLeft"))) fx -= 1;
    if (k.has("KeyD") || (arrows && k.has("ArrowRight"))) fx += 1;
    if (!fx && !fz) return;
    const cam = this.app.d.camera, ctl = this.app.d.controls;
    const fwd = new THREE.Vector3().subVectors(ctl.target, cam.position); fwd.y = 0; fwd.normalize();
    const right = new THREE.Vector3(-fwd.z, 0, fwd.x);
    const dist = cam.position.distanceTo(ctl.target);
    const mv = new THREE.Vector3().addScaledVector(right, fx).addScaledVector(fwd, -fz).multiplyScalar(dt * (6 + dist * 0.5));
    ctl.target.add(mv); cam.position.add(mv);
    ctl.target.x = Math.min(N + 4, Math.max(-4, ctl.target.x)); ctl.target.z = Math.min(N + 4, Math.max(-4, ctl.target.z));
  }
}
void DECK_Y;

const PAN_KEYS = new Set(["KeyW", "KeyA", "KeyS", "KeyD", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"]);

/** What the focused element does with keys: "text" swallows everything,
 *  "control" (sliders, the dial) swallows arrows, null leaves them to us. */
function typingIn(el: Element | null): "text" | "control" | null {
  if (!el || el === document.body) return null;
  const h = el as HTMLElement;
  if (h.isContentEditable || h.tagName === "TEXTAREA" || h.tagName === "SELECT") return "text";
  if (h.tagName === "INPUT") {
    const t = (h as HTMLInputElement).type;
    return t === "range" || t === "checkbox" || t === "button" || t === "color" ? "control" : "text";
  }
  return h.getAttribute("role") === "slider" ? "control" : null;
}

/** Outline of a landmark's footprint for the placement ghost. */
function landmarkOutline(p: Prop): [number, number][] {
  const c = Math.cos(p.rot), s = Math.sin(p.rot), out: [number, number][] = [];
  const W = (lx: number, lz: number): [number, number] => [p.x + lx * c - lz * s, p.z + lx * s + lz * c];
  if (p.type === "hull") {
    const { len, wid } = hullDims(p);
    for (let k = 0; k < 32; k++) { const a = (k / 32) * Math.PI * 2; out.push(W(Math.cos(a) * wid * 0.55, Math.sin(a) * len * 0.52)); }
  } else if (p.type === "grotto") {
    const { a: R, D, T } = grottoDims(p);
    for (const [lx, lz] of [[-R - T, 0.8], [-R - 0.6, 0.8], [-R - 0.6, 5], [R + 0.6, 5], [R + 0.6, 0.8], [R + T, 0.8], [R + T, -D], [-R - T, -D]]) out.push(W(lx, lz));
  } else if (isShop(p.type)) {
    const { w, d } = SHOP_DIMS[p.type];
    for (const [x, z] of [[-w / 2, -d / 2], [w / 2, -d / 2], ...(p.type === "bakery" ? [[w / 2 + 0.8, -d / 2], [w / 2 + 0.8, 0]] : []), [w / 2, d / 2], ...(p.type === "boatyard" ? [[0.85, d / 2], [0.85, d / 2 + BOATYARD_SLIP], [-0.85, d / 2 + BOATYARD_SLIP], [-0.85, d / 2]] : p.type !== "bakery" ? [[0.56, d / 2], [0.56, d / 2 + 0.75], [-0.56, d / 2 + 0.75], [-0.56, d / 2]] : [[w / 2 + 0.3, d / 2 + 0.76], [-w / 2 - 0.1, d / 2 + 0.76]]), [-w / 2, d / 2]]) out.push(W(x, z));
  } else for (let k = 0; k < 24; k++) { const a = (k / 24) * Math.PI * 2; out.push(W(Math.cos(a) * 1.25, Math.sin(a) * 1.25)); }
  return out;
}
