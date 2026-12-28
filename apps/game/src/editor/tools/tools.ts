import type { Villager, Villagers } from "../../model/villagers.ts";
import type { PlacementCategory } from "../../analytics.ts";
import type { SoundVerb } from "../sound.ts";
import * as THREE from "three/webgpu";
import type { App } from "../app.ts";
import { World, snap, House, Volume, newVolume, FLOOR_H, PaintType, PropType, WalkNode, WalkEdge, WATER_Y, Prop, propOpt, houseLocal, housePoint } from "../../model/world.ts";
import { GROTTO_OPTS } from "../../model/grotto.ts";
import { isBuildingProp, isGreenery, isLandmark, isShop } from "../../model/shop-rules.ts";
import { autoHouseBearing } from "../../model/house-bearing.ts";
import { passageLift } from "../../model/passages.ts";
import { houseFoundation, houseLayout, makeHouse, type Bay } from "../../model/house-model.ts";
import { WALK_W } from "../../model/walkway-rules.ts";
import { PROP_INFO, fitPalm, propProblem } from "../../model/prop-rules.ts";
import { fitLandmark, type Fit } from "../../model/placement.ts";
import type { WalkTarget } from "../../model/world-ops.ts";
import { doorEnds, type HouseEdit } from "../../model/house-ops.ts";
import { U } from "../../scene/materials.ts";
import { HandleLayer } from "../handles.ts";
import {
  HOUSE_PRESETS, houseBounds, volumePreset,
  type Drag, type Reveal, type Selection, type TerrainOp, type ToolId, type WalkPlan,
} from "./types.ts";
import { planWalkPoint } from "./walk-plan.ts";
import { highlightRect, populateHandles } from "./selection-handles.ts";
import { boardingHit, ownerToSel, pickHandle, pickResident, pickStructure, planeHit, standingHit, surfaceHit } from "./picking.ts";
import { GhostView, buildHouseGhost, buildLandmarkGhost, buildPropGhost, buildWalkGhost, removalGeometry } from "./ghosts.ts";
import { CameraPan } from "./camera-pan.ts";
import { applyStroke, dragExtend, finishDrag, updateDrag, type DragHost } from "./drags.ts";

export { HOUSE_PRESETS, type Selection, type TerrainOp, type ToolId };

export interface HouseSample {
  palette: number;
  style: House["style"];
  foundation: House["foundation"];
  shutters: boolean;
  boxes: boolean;
  awning: boolean;
  roof: Volume["roof"];
  pitch: number;
  curve: number;
  overhang: number;
  floors: number;
  kind?: Volume["kind"];
}

export class Tools {
  resident: Villager | null = null;
  onFollow?: (resident: Villager) => void;
  onWalk?: (target: { kind: "node" | "edge"; id: string }) => void;
  tool: ToolId = "select";
  brush = 2;
  terrainOp: TerrainOp = "raise";
  paintType: PaintType | "erase" = "path";
  propType: PropType = "palm";
  propRot = 0;
  propScales = new Map<PropType, number>();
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
    const rx = Math.round(x * 10) / 10, rz = Math.round(z * 10) / 10;
    const key = [type, this.bypassSnap, rx, rz, selfId, seed, JSON.stringify(opts), flip, this.shopHeading, this.world.version].join("|");
    if (this.fitCache?.key === key) return this.fitCache.fit;
    const fit = type === "hull" ? this.app.ops.planTavern(rx, rz, seed, opts, flip, this.bypassSnap, selfId)
      : fitLandmark(this.world, type, rx, rz, seed, opts, flip, selfId, isShop(type) ? this.shopHeading ?? undefined : undefined);
    this.fitCache = { key, fit };
    return fit;
  }
  preset = "cottage";
  houseSample: HouseSample | null = null;
  walkStyle: WalkEdge["style"] = "deck";
  walkRail = false;
  walkWidthOverride: number | null = null;
  private get walkWidth() { return this.walkWidthOverride ?? (this.walkStyle === "rope" ? 0.9 : WALK_W); }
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
  private ghostKey = "";
  private ghostSnapped = false;
  private eraseStale = false;
  disabled = false;
  private ghosts: GhostView;
  get ghost() { return this.ghosts.ghost; }
  get ghostBad() { return this.ghosts.ghostBad; }
  get foot() { return this.ghosts.foot; }
  private layer: HandleLayer;
  /** for tests and the panel: the live handle group */
  get handles() { return this.layer.group; }
  private hoverBox = new THREE.Box3();
  private hoverMin = new THREE.Vector3();
  private hoverMax = new THREE.Vector3();
  private handleLabel = document.createElement("span");
  private labelAnchor = new THREE.Vector3();
  private pointerId = -1;
  private downAt = { x: 0, y: 0 };
  private pan: CameraPan;
  private bypassSnap = false;

  onPlacement?: (category: PlacementCategory, type: string) => void;
  onSound?: (verb: SoundVerb, opts?: { streak?: boolean }) => void;
  onResetStreak?: () => void;
  private wasSnapped = false;

  constructor(private app: App, private dom: HTMLElement, private villagers: Villagers) {
    const m = app.d.mats;
    this.ghosts = new GhostView(app);
    this.layer = new HandleLayer(m.handle, m.handleHot, m.handleLine, m.handleWash);
    this.pan = new CameraPan(bypass => this.setBypassSnap(bypass));
    this.handleLabel.hidden = true;
    this.handleLabel.setAttribute("role", "tooltip");
    this.handleLabel.style.cssText = "position:fixed;pointer-events:none;white-space:nowrap;padding:3px 8px;border:1px solid var(--ink);border-radius:4px;background:var(--paper);color:var(--ink);font:600 13px var(--body);transform:translateY(-50%)";
    dom.after(this.handleLabel);
    app.d.scene.add(this.layer.group);
    dom.addEventListener("pointerdown", e => {
      if (this.disabled) return;
      // Clicking the world takes focus back from any panel control.
      const f = document.activeElement as HTMLElement | null;
      if (f && f !== document.body) f.blur();
      this.down(e);
    });
    dom.addEventListener("pointermove", e => { if (!this.disabled) this.move(e); });
    dom.addEventListener("pointerup", e => { if (!this.disabled) this.up(e); });
    window.addEventListener("pointerup", e => { if (!this.disabled && this.drag) this.up(e); });
    dom.addEventListener("pointercancel", e => { if (this.drag && (this.pointerId < 0 || e.pointerId === this.pointerId)) this.cancelDrag(); });
    window.addEventListener("blur", () => {
      if (!this.drag) return;
      if (this.drag.t === "stroke") this.finishActiveStroke();
      else this.cancelDrag();
    });
    dom.addEventListener("pointerleave", () => {
      if (this.drag) return;
      this.clearHandleHover(); this.setReveal(null);
      this.hover = null; this.eraseAim = null; this.eraseStale = false; this.updateGhost();
    });
    dom.addEventListener("dblclick", () => { if (!this.disabled && this.tool === "walk") this.endChain(); });
    dom.addEventListener("wheel", e => { if (!this.disabled) this.wheel(e); }, { passive: false });
    dom.addEventListener("contextmenu", e => { if (!this.disabled && this.tool === "walk" && this.chain) { e.preventDefault(); this.endChain(); } });
  }

  get world(): World { return this.app.world; }

  setTool(t: ToolId) {
    if (this.drag) this.cancelDrag();
    if (this.tool === "walk" && t !== "walk") this.endChain();
    this.onResetStreak?.();
    this.wasSnapped = false;
    this.bearingSpot = null;
    this.tool = t; this.eraseAim = null; this.eraseStale = false;
    if (t !== "select") this.select(null);
    this.updateGhost(); this.onChange?.();
  }
  select(s: Selection | null, resident: Villager | null = null) {
    this.resident = resident;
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
    else if (this.drag?.t === "extend" && this.drag.changed) dragExtend(this.dragHost(), this.drag);
  }
  private dragHost(): DragHost {
    const self = this;
    return {
      app: this.app,
      get tool() { return self.tool; },
      get terrainOp() { return self.terrainOp; },
      get paintType() { return self.paintType; },
      get brush() { return self.brush; },
      get bypassSnap() { return self.bypassSnap; },
      get sel() { return self.sel; },
      set sel(v) { self.sel = v; },
      get hover() { return self.hover; },
      set hover(v) { self.hover = v; },
      get housesChanged() { return self.housesChanged; },
      set housesChanged(v) { self.housesChanged = v; },
      planeHit: y => this.planeHit(y),
      surface: () => this.surface(),
      ground: () => this.ground(),
      boardingHit: () => this.boardingHit(),
      toast: m => this.toast(m),
      toastSoft: m => this.toastSoft(m),
      refreshHandles: () => this.refreshHandles(),
      refreshHighlight: () => this.refreshHighlight(),
      updateBrush: () => this.updateBrush(),
      select: s => this.select(s),
      notifyChange: () => this.onChange?.(),
      playSound: verb => this.onSound?.(verb),
    };
  }
  private setRay(e: PointerEvent | WheelEvent | MouseEvent) {
    // Pointer events supply their own state even when the modifier was pressed outside the canvas.
    this.bypassSnap = e.metaKey || e.ctrlKey;
    const r = this.dom.getBoundingClientRect();
    this.ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    this.ray.setFromCamera(this.ndc, this.app.d.camera);
  }
  private ground(): THREE.Vector3 | null { return this.app.d.terrain.raycast(this.ray.ray); }
  private surface(): THREE.Vector3 | null { return surfaceHit(this.app, this.ray.ray); }
  private standing(): THREE.Vector3 | null { return standingHit(this.app, this.ray.ray); }
  private boardingHit() { return boardingHit(this.world, this.ray.ray); }
  /** The pointer's spot for whatever is being placed. */
  private placeSpot() {
    if (this.tool === "walk" && !this.bypassSnap) return this.boardingHit() ?? this.standing();
    return this.tool === "walk" || (this.tool === "prop" && !isLandmark(this.placingType)) ? this.standing() : this.surface();
  }
  private pick() { return pickStructure(this.app, this.ray); }
  private pickResident(obstacle?: THREE.Vector3) { return pickResident(this.app, this.dom, this.villagers, this.ray.ray, obstacle); }
  private pickHandle(): THREE.Object3D | null { return pickHandle(this.app, this.ray, this.layer, () => this.frame()); }
  private planeHit(y: number) { return planeHit(this.ray.ray, y); }

  // ---------- pointer ----------
  private capturePointer(id: number) {
    try { this.dom.setPointerCapture(id); } catch { /* synthetic event */ }
  }
  private down(e: PointerEvent) {
    if (e.button !== 0 || this.drag) return;
    this.setRay(e);
    this.pointerId = e.pointerId;
    this.downAt = { x: e.clientX, y: e.clientY };
    const app = this.app;
    if (e.altKey && (this.tool === "select" || this.tool === "house" || this.tool === "walk" || this.tool === "prop")) {
      const hit = this.pick(), picked = hit && ownerToSel(hit.owner);
      if (picked && this.sample(picked)) return;
    }
    if (this.tool === "select" || this.sel) {
      const hnd = this.pickHandle();
      if (hnd) { this.startHandle(hnd, e); this.capturePointer(e.pointerId); return; }
    }
    switch (this.tool) {
      case "select": {
        const p = this.pick();
        const resident = this.pickResident(p?.point);
        if (resident) { this.select(null, resident); return; }
        const s = p ? ownerToSel(p.owner) : null;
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
          this.capturePointer(e.pointerId);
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
        this.capturePointer(e.pointerId);
        break;
      }
      case "terrain": case "paint": {
        const g = this.ground(); if (!g) return;
        app.begin(true);
        const stroke: Extract<Drag, { t: "stroke" }> = { t: "stroke", last: 0, changed: false, flat: this.world.baseLevel(Math.floor(g.x), Math.floor(g.z)) };
        this.drag = stroke;
        applyStroke(this.dragHost(), stroke, g, true);
        this.capturePointer(e.pointerId);
        break;
      }
      case "walk": {
        const g = this.placeSpot(); if (!g) return;
        this.drag = { t: "walk", down: g.clone(), segment: false };
        this.hover = g; this.updateGhost();
        this.capturePointer(e.pointerId);
        break;
      }
      case "prop": this.placeProp(); break;
      case "erase": this.eraseAt(); break;
    }
    if (!this.drag) this.pointerId = -1;
  }

  private move(e: PointerEvent) {
    const d = this.drag;
    if (d && this.pointerId >= 0 && e.pointerId !== this.pointerId) return;
    this.setRay(e);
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
      case "walk": {
        this.hover = this.placeSpot();
        d.segment = !!this.hover && this.walkDragged(e, d.down, this.hover);
        this.updateGhost(); break;
      }
      default: updateDrag(this.dragHost(), d, e);
    }
  }
  private pointerMoved(e: PointerEvent) { return Math.hypot(e.clientX - this.downAt.x, e.clientY - this.downAt.y) > 6; }
  private up(e: PointerEvent) {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    const d = this.drag;
    if (d && this.pointerId >= 0 && e.pointerId !== this.pointerId) return;
    this.drag = null;
    this.layer.held = null;
    this.app.endInteraction();
    try { this.dom.releasePointerCapture(this.pointerId); } catch { /* not captured */ }
    this.pointerId = -1;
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
      default: finishDrag(this.dragHost(), d, previousBypass);
    }
    if (d.t !== "walk") this.app.commit();
  }
  private chainTemp: WalkNode | null = null;
  snapped = false;
  private housesChanged = false;
  private finishActiveStroke() {
    const d = this.drag;
    if (!d || d.t !== "stroke") return;
    this.drag = null;
    this.layer.held = null;
    this.app.endInteraction();
    try { this.dom.releasePointerCapture(this.pointerId); } catch { /* not captured */ }
    this.pointerId = -1;
    finishDrag(this.dragHost(), d, this.bypassSnap);
    this.app.commit();
  }
  cancelDrag() {
    if (!this.drag) return;
    if (this.drag.t === "walk") { this.chain = null; this.chainTemp = null; this.walkLift = 0; }
    this.drag = null; this.housesChanged = false;
    this.layer.held = null;
    try { this.dom.releasePointerCapture(this.pointerId); } catch { /* not captured */ }
    this.pointerId = -1;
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

  randomizePreview() {
    if (this.tool === "house" && !this.placingSpecial) { this.ghostSeed = Math.random(); this.houseSample = null; }
    else { this.propSeed = Math.random(); this.ghostOpts = {}; }
    this.updateGhost(); this.onChange?.();
  }

  /** Sample an existing house, walkway, or prop into the matching placement tool without editing the world. */
  sample(target: Selection): boolean {
    if (target.kind === "house") {
      const h = this.world.houses.get(target.id);
      if (!h) return false;
      const v = h.volumes[target.vi] ?? h.volumes[0];
      const preset = volumePreset(v);
      this.preset = preset;
      this.buildingChoice = preset;
      this.houseHeading = null;
      this.houseSample = {
        palette: h.palette, style: h.style, foundation: h.foundation,
        shutters: h.shutters, boxes: h.boxes, awning: h.awning,
        roof: v.roof, pitch: v.pitch, curve: v.curve, overhang: v.overhang, floors: v.floors,
        ...(v.kind ? { kind: v.kind } : {}),
      };
      this.setTool("house");
      this.toast("Copied house style");
      return true;
    }
    if (target.kind === "edge" || target.kind === "node") {
      const e = target.kind === "edge" ? this.world.edges.get(target.id) : this.world.edgesOf(target.id)[0];
      if (!e) return false;
      this.walkStyle = e.style;
      this.walkRail = e.style !== "rope" && e.rail;
      this.walkWidthOverride = e.width;
      this.walkLift = 0;
      this.setTool("walk");
      this.toast("Copied walkway style");
      return true;
    }
    const pr = this.world.props.get(target.id);
    if (!pr) return false;
    this.ghostOpts = pr.opts ? { ...pr.opts } : {};
    if (isBuildingProp(pr.type)) {
      this.buildingChoice = pr.type;
      this.shopHeading = null;
      this.houseSample = null;
      this.setTool("house");
    } else {
      this.propType = pr.type;
      this.propRot = pr.rot;
      if (pr.scale !== undefined) this.propScales.set(pr.type, pr.scale);
      else this.propScales.delete(pr.type);
      this.setTool("prop");
    }
    this.toast(`Copied ${PROP_INFO[pr.type].label.toLowerCase()}`);
    return true;
  }

  private refuse(why: string) {
    this.ghosts.pulseRefusal();
    this.onSound?.("refuse");
    this.toast(why);
  }

  private soundForProp(type: PropType, x: number, z: number): SoundVerb {
    if (PROP_INFO[type]?.water) return "placeWater";
    if (type === "rock" || type === "lighthouse" || type === "bakery" || type === "grotto") return "placeStone";
    if (isGreenery(type)) return "placeLeaf";
    return this.world.height(x, z) < WATER_Y ? "placeWater" : "placeWood";
  }

  rotate(dir = 1) {
    const turn = (a: number) => (a + dir * Math.PI / 12 + 2 * Math.PI) % (2 * Math.PI);
    if (this.tool === "prop" || this.placingSpecial) {
      if (this.placingType === "hull") this.landFlip = !this.landFlip;
      else if (this.placingType === "grotto") {
        const dock = GROTTO_OPTS.dock;
        const opts = this.hover ? this.fitAt("grotto", this.hover.x, this.hover.z).opts : this.ghostOpts;
        const cur = propOpt({ seed: this.propSeed, opts }, "dock", dock);
        this.ghostOpts = { ...this.ghostOpts, dock: dock[(dock.indexOf(cur) + 1) % dock.length] };
      }
      else if (isShop(this.placingType)) {
        const h = this.hover;
        const rot = this.shopHeading ?? (h ? this.fitAt(this.placingType, h.x, h.z).rot : 0);
        this.shopHeading = turn(rot);
      } else this.propRot += Math.PI / 4;
      this.onSound?.("rotate");
      this.updateGhost(); this.onChange?.(); return;
    }
    if (this.tool === "house") { this.houseHeading = turn(this.houseHeading ?? this.previewBearing); this.onSound?.("rotate"); this.updateGhost(); this.onChange?.(); return; }
    const s = this.sel;
    if (s?.kind === "prop") {
      const p = this.world.props.get(s.id);
      if (p && p.type !== "grotto") { this.setBearing(isShop(p.type) ? turn(p.rot) : p.rot + (p.type === "hull" ? Math.PI : Math.PI / 4)); this.onSound?.("rotate"); }
    } else if (s?.kind === "house") {
      const h = this.world.houses.get(s.id);
      if (h) { this.setBearing(turn(h.frame?.rot ?? 0)); this.onSound?.("rotate"); }
    }
  }
  deleteSelection() {
    const s = this.sel; if (!s) return;
    let fx: { x: number; z: number; r: number } | null = null;
    if (s.kind === "house") {
      const h = this.world.houses.get(s.id), v = h?.volumes[s.vi] ?? h?.volumes[0];
      if (h && v) { const c = housePoint(h, (v.x0 + v.x1) / 2, (v.z0 + v.z1) / 2); fx = { x: c.x, z: c.z, r: Math.max(v.x1 - v.x0, v.z1 - v.z0) * 0.5 }; }
    } else if (s.kind === "node") {
      const n = this.world.nodes.get(s.id); if (n) fx = { x: n.x, z: n.z, r: Math.max(0.6, n.pad) };
    } else if (s.kind === "edge") {
      const e = this.world.edges.get(s.id), a = e && this.world.nodes.get(e.a), b = e && this.world.nodes.get(e.b);
      if (a && b) fx = { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2, r: Math.min(2.2, Math.hypot(b.x - a.x, b.z - a.z) * 0.35) };
    } else if (s.kind === "prop") {
      const p = this.world.props.get(s.id); if (p) fx = { x: p.x, z: p.z, r: PROP_INFO[p.type].r * (p.scale ?? 1) };
    }
    this.app.begin();
    let change = null;
    let nextSel: Selection | null = null;
    if (s.kind === "house") {
      const h = this.world.houses.get(s.id);
      change = this.app.ops.removeHouse(s.id, s.vi);
      if (this.tool === "select" && h && h.volumes.length > 1 && s.vi > 0) nextSel = { kind: "house", id: s.id, vi: 0 };
    } else if (s.kind === "node") change = this.app.ops.removePost(s.id);
    else if (s.kind === "edge") change = this.app.ops.removeEdge(s.id);
    else if (s.kind === "prop") change = this.app.ops.removeProp(s.id);
    if (!change) {
      this.app.cancel();
      this.onSound?.("refuse");
      if (this.tool === "erase") this.sel = null;
      return;
    }
    this.app.recordChange(change);
    if (fx) this.app.playErase(fx.x, fx.z, fx.r);
    this.onSound?.("erase");
    this.select(nextSel);
  }
  escape() {
    if (this.drag) { this.cancelDrag(); return; }
    if (this.chain) { this.endChain(); return; }
    if (this.sel || this.resident) this.select(null); else if (this.tool !== "select") this.setTool("select");
  }
  endChain() { this.app.cancel(); this.chain = null; this.chainTemp = null; this.walkLift = 0; this.onResetStreak?.(); this.updateGhost(); this.onChange?.(); }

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
    const s = this.houseSample;
    const v = newVolume(r.x0, r.z0, r.x1, r.z1, s?.floors ?? P.floors, s?.roof ?? P.roof);
    if (s) {
      v.pitch = s.pitch; v.curve = s.curve; v.overhang = s.overhang;
      if (s.kind) v.kind = s.kind;
    } else if (P.kind) v.kind = P.kind;
    const h = makeHouse("ghost", this.ghostSeed, [v]);
    if (s) {
      h.palette = s.palette; h.style = s.style; h.foundation = s.foundation;
      h.shutters = s.shutters; h.boxes = s.boxes; h.awning = s.awning;
    }
    const x = (r.x0 + r.x1) / 2, z = (r.z0 + r.z1) / 2;
    this.previewBearing = this.houseHeading ?? 0;
    if (this.houseHeading === null && !this.bypassSnap) this.previewBearing = autoHouseBearing(this.world, h, this.app.ops);
    if (this.previewBearing) h.frame = { x, z, rot: this.previewBearing };
    return h;
  }
  private ghostSeed = Math.random();
  private previewBearing = 0;
  onAutoBearing?: (angle: number) => void;
  houseHeading: number | null = null;
  private commitHouse(a: THREE.Vector3, b: THREE.Vector3, moved: boolean) {
    this.hover = b.clone();
    const r = this.rectFrom(a, b, moved);
    const proposal = this.previewHouse(r);
    this.app.begin();
    const result = this.app.ops.placeHouse(proposal, !this.bypassSnap);
    if (!result.ok) { this.app.cancel(); this.updateGhost(); this.refuse(result.why); return; }
    this.ghostSeed = Math.random();
    this.app.recordChange(result.change);
    const v0 = result.value.volumes[0], c = housePoint(result.value, (v0.x0 + v0.x1) / 2, (v0.z0 + v0.z1) / 2);
    this.onSound?.(this.world.height(c.x, c.z) < WATER_Y ? "placeWater" : "placeWood", { streak: true });
    this.onPlacement?.("home", this.preset);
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
    if (best.blocked) { this.toast("Covered by adjoining roof"); return true; }
    this.app.begin();
    const next = best.kind === "window" ? "wall" : best.kind === "wall" ? (best.floor === 0 ? "door" : "window") : "window";
    const change = this.app.ops.setOpening(id, best.vi, best.key, next);
    if (!change) { this.app.cancel(); return false; }
    this.app.recordChange(change);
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
  reveal: Reveal = null;
  private revealTimer = 0;
  /** Show the wing (side) or lift ("roof") handles of a selected volume, as hovering would. */
  revealFor(part: number | "roof" | null) { clearTimeout(this.revealTimer); this.revealTimer = 0; this.reveal = part === null ? null : part === "roof" ? { roof: true } : { side: part }; this.refreshHandles(); }
  private setReveal(r: Reveal) {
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
    const prevHot = this.layer.hot;
    const hnd = this.pickHandle();
    this.layer.setHot(hnd);
    this.dom.style.cursor = hnd ? "grab" : "";
    const hideLabel = !hnd || hnd.userData.handle.t === "seg";
    this.handleLabel.hidden = hideLabel;
    if (hnd && !hideLabel && hnd !== prevHot) {
      this.handleLabel.textContent = hnd.userData.label;
      this.positionHandleLabel(hnd);
    }
    const s = this.sel;
    if (s?.kind !== "house") return;
    if (hnd) { this.setReveal(this.reveal); return; }
    // cheap box test first: avoid full houseLayout and full structure raycast outside the selected part
    const h = this.world.houses.get(s.id), v = h?.volumes[s.vi];
    if (!h || !v) return;
    const base = houseFoundation(this.world, h).base, bounds = houseBounds(h, v);
    const maxTop = base + (v.floors + 2) * FLOOR_H + Math.max(v.x1 - v.x0, v.z1 - v.z0) * 1.5;
    const box = this.hoverBox.set(
      this.hoverMin.set(bounds.x0 - 0.3, base, bounds.z0 - 0.3),
      this.hoverMax.set(bounds.x1 + 0.3, maxTop, bounds.z1 + 0.3),
    );
    if (!this.ray.ray.intersectsBox(box)) { this.setReveal(null); return; }
    const p = this.pick();
    const o = p && ownerToSel(p.owner);
    if (!p || o?.kind !== "house" || o.id !== s.id || o.vi !== s.vi) { this.setReveal(null); return; }
    const lay = houseLayout(this.world, h);
    const passage = lay.passages.get(s.vi);
    const eave = lay.base + v.floors * FLOOR_H + (passage ? passageLift(passage, lay.base) : 0);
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
  frame(dt = 0) {
    const c = this.app.d.camera as THREE.PerspectiveCamera;
    this.layer.frame(c, this.dom.clientHeight || window.innerHeight, this.dom.clientWidth || window.innerWidth, dt);
    this.ghosts.tick();
    if (this.layer.hot && !this.handleLabel.hidden) this.positionHandleLabel(this.layer.hot);
    if (this.tool !== "erase") return;
    // once a removal has been rebuilt, aim again at whatever is now under the resting pointer
    if (this.eraseStale && !this.app.dirty.structures) { this.eraseStale = false; this.eraseAim = this.aimErase(); this.updateGhost(); }
    // a boat bobs under its tint: follow its transform instead of rebuilding geometry every frame
    else if (this.eraseAim?.kind === "prop") {
      const boat = this.app.boats.find(b => b.id === this.eraseAim!.id);
      if (boat) this.ghosts.follow(boat.mesh);
    }
  }
  refreshHandles() {
    const L = this.layer;
    const held = L.held?.userData.handle ? JSON.stringify(L.held.userData.handle) : null;
    this.clearHandleHover();
    L.clear();
    if (this.sel) populateHandles(L, this.app, this.sel, this.reveal, !!this.drag);
    if (held && this.drag) L.held = L.handles.find(m => JSON.stringify(m.userData.handle) === held) ?? null;
    this.frame();
  }
  refreshHighlight() {
    const r = highlightRect(this.world, this.sel);
    U.highlight.value.set(r[0], r[1], r[2], r[3]);
  }
  private startHandle(o: THREE.Object3D, e: PointerEvent) {
    clearTimeout(this.revealTimer); this.revealTimer = 0;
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

  // ---------- walkways ----------
  private walkDragged(e: PointerEvent, start: THREE.Vector3, end: THREE.Vector3) {
    return this.pointerMoved(e) && start.distanceTo(end) > 0.5;
  }
  private planWalkPoint(p: { x: number; z: number }, prev: WalkNode | null, splitEdge?: string): WalkPlan {
    return planWalkPoint(this.world, p, prev, {
      bypassSnap: this.bypassSnap,
      chain: this.chain,
      chainTemp: this.chainTemp,
      walkStyle: this.walkStyle,
      walkLift: this.walkLift,
    }, splitEdge);
  }
  private startWalkAt(p: { x: number; z: number }) {
    this.app.begin(true);
    const target = this.planWalkPoint(p, null);
    if (this.walkStyle === "path" && (target.y <= WATER_Y || this.world.uncutHeight(target.x, target.z) <= WATER_Y)) {
      this.app.cancel(); this.refuse("Use a dock to cross water"); return;
    }
    const result = this.app.ops.startWalk(target);
    if (!result.ok) { this.app.cancel(); this.refuse(result.why); return; }
    this.chain = result.value.node; this.chainTemp = result.value.pending;
    if (this.walkStyle === "path") this.walkLift = 0;
    if (target.kind === "edge") this.app.recordChange(result.change);
    this.onSound?.(this.walkStyle === "path" ? "placeStone" : this.world.height(target.x, target.z) < WATER_Y ? "placeWater" : "placeWood", { streak: true });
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
      if (result.why !== "Pick another post") this.refuse(result.why);
      if (result.why.startsWith("Too steep")) this.walkLift = 0;
      return;
    }
    this.chain = result.value; this.chainTemp = null; this.walkLift = 0;
    this.app.recordChange(result.change);
    this.app.commit();
    this.onSound?.(this.walkStyle === "path" ? "placeStone" : this.world.height(result.value.x, result.value.z) < WATER_Y ? "placeWater" : "placeWood", { streak: true });
  }

  // ---------- props + erase ----------
  private placeProp() {
    const p = this.hover ?? this.placeSpot(); if (!p) return;
    this.hover = p;
    const type = this.placingType;
    if (isLandmark(type)) {
      const f = this.fitAt(type, p.x, p.z);
      if (!f.ok) { this.refuse(f.why ?? "Won't fit here"); return; }
      this.app.begin();
      const result = this.app.ops.placeLandmark(type, p.x, p.z, this.propSeed, this.ghostOpts, this.landFlip, isShop(type) ? this.shopHeading ?? undefined : undefined, this.bypassSnap);
      if (!result.ok) { this.app.cancel(); this.refuse(result.why); return; }
      this.propSeed = Math.random(); // keep any explicitly chosen variants for the next site
      this.app.recordChange(result.change);
      this.onSound?.(this.soundForProp(type, result.value.x, result.value.z), { streak: true });
      this.onPlacement?.(isShop(type) ? "shop" : "landmark", type);
      this.updateGhost(); this.onChange?.();
      return;
    }
    // check the spot it will be saved at, which is the one the ghost shows
    const x = Math.round(p.x * 10) / 10, z = Math.round(p.z * 10) / 10;
    this.app.begin();
    const result = this.app.ops.placeProp(type, x, z, this.propRot, this.propSeed, this.propScales.get(type) ?? 1);
    if (!result.ok) { this.app.cancel(); this.refuse(result.why); return; }
    this.propSeed = Math.random();
    this.app.recordChange(result.change);
    this.onSound?.(this.soundForProp(type, x, z), { streak: true });
    this.onPlacement?.(PROP_INFO[type].water ? "boat" : "prop", type);
    this.updateGhost();
  }
  /** What the remove tool is pointing at: the same pick a click uses. */
  private aimErase(): Selection | null { const p = this.pick(); return p ? ownerToSel(p.owner) : null; }
  private eraseAt() {
    const s = this.aimErase(); if (!s) return;
    this.sel = s;
    this.deleteSelection();
    this.eraseAim = null; this.eraseStale = true; this.updateGhost();
  }

  // ---------- ghost previews ----------
  updateBrush() {
    const h = this.hover;
    const on = (this.tool === "terrain" || this.tool === "paint") && h ? 1 : 0;
    U.brush.value.set(h?.x ?? 0, h?.z ?? 0, this.tool === "paint" ? this.brush * 0.8 + 0.4 : this.brush, on);
  }
  updateGhost() {
    this.snapped = false;
    this.updateBrush();
    const w = this.world;
    if (this.tool === "erase") {
      this.ghostKey = "";
      // rebuilt only when the aim or the buildings change, not on every pointer move
      const boat = this.eraseAim?.kind === "prop" ? this.app.boats.find(b => b.id === this.eraseAim!.id) : undefined;
      const key = this.eraseAim ? JSON.stringify(this.eraseAim) + (boat ? boat.mesh.geometry.uuid : this.app.structures.geometry.uuid) : "";
      if (key && key === this.eraseKey) return;
      this.eraseKey = key;
      if (boat) {
        this.ghosts.set(boat.mesh.geometry.clone(), true);
        this.ghosts.follow(boat.mesh);
        return;
      }
      return this.ghosts.set(this.eraseAim ? removalGeometry(this.app, this.eraseAim) : null, true);
    }
    this.eraseKey = "";
    const show = (res: { geo: THREE.BufferGeometry; foot: Parameters<GhostView["set"]>[2]; snapped: boolean }, bad: boolean) => {
      if (res.snapped && !this.wasSnapped && !bad) this.onSound?.("snap");
      this.snapped = this.ghostSnapped = this.wasSnapped = res.snapped && !bad;
      this.ghosts.set(res.geo, bad, res.foot);
    };
    if (this.tool === "house" && !this.placingSpecial) {
      const d = this.drag;
      const r = d?.t === "rect" ? this.rectFrom(d.a, d.b, d.moved) : this.hover ? this.rectFrom(this.hover, this.hover, false) : null;
      if (!r) { this.ghostKey = ""; this.ghostSnapped = false; return this.ghosts.set(null); }
      const gKey = `h|${r.x0},${r.z0},${r.x1},${r.z1}|${this.preset}|${this.houseHeading}|${this.bypassSnap}|${this.propSeed}|${this.houseSample ? JSON.stringify(this.houseSample) : ""}|${w.version}`;
      if (gKey === this.ghostKey) { this.snapped = this.ghostSnapped; return; }
      this.ghostKey = gKey;
      const proposal = this.previewHouse(r);
      if (this.houseHeading === null) this.onAutoBearing?.(this.previewBearing);
      const result = this.app.ops.previewHouse(proposal, !this.bypassSnap);
      const { house, world, dock } = result.ok ? result.value : { house: proposal, world: w, dock: null };
      return show(buildHouseGhost(w, world, house, dock), !result.ok);
    }
    if ((this.tool === "prop" || this.placingSpecial) && this.hover) {
      const type = this.placingType;
      if (isLandmark(type)) {
        const f = this.fitAt(type, this.hover.x, this.hover.z);
        if (isShop(type) && this.shopHeading === null && f.ok) this.onAutoBearing?.(f.rot);
        if (!f.ok) this.toastSoft(f.why ?? "Won't fit here");
        const gKey = `l|${type}|${f.x},${f.z},${f.rot},${f.ok}|${this.propSeed}|${JSON.stringify(f.opts ?? this.ghostOpts)}|${f.boarding?.join.x ?? ""},${f.boarding?.join.z ?? ""}|${w.version}`;
        if (gKey === this.ghostKey) { this.snapped = this.ghostSnapped; return; }
        this.ghostKey = gKey;
        const gp: Prop = { id: "ghost", type, x: f.x, z: f.z, rot: f.rot, seed: this.propSeed, opts: f.opts ?? this.ghostOpts };
        return show(buildLandmarkGhost(w, gp, f), !f.ok);
      }
      const rx = Math.round(this.hover.x * 10) / 10, rz = Math.round(this.hover.z * 10) / 10;
      const sc = this.propScales.get(type) ?? 1;
      const gKey = `p|${type}|${rx},${rz}|${this.propRot}|${this.propSeed}|${sc}|${w.version}`;
      if (gKey === this.ghostKey) { this.snapped = this.ghostSnapped; return; }
      this.ghostKey = gKey;
      const { prop: p, ok } = this.propCheck(type, rx, rz);
      return show(buildPropGhost(this.app, p), !ok);
    }
    if (this.tool === "walk" && this.hover) {
      const drag = this.drag?.t === "walk" ? this.drag : null;
      const from = !this.chain && drag?.segment ? this.planWalkPoint(drag.down, null) : null;
      const point = (plan: WalkPlan, id: string): WalkNode => plan.kind === "node" ? w.nodes.get(plan.id)!
        : { id, x: plan.x, y: plan.y, z: plan.z, pad: plan.pad };
      const a = this.chain ?? (from && point(from, "preview:start"));
      const target = this.planWalkPoint(!a && drag ? drag.down : this.hover, a, from?.kind === "edge" ? from.id : undefined);
      const b = point(target, "preview:end");
      const width = this.walkWidth;
      const gKey = `w|${a ? `${a.id},${a.x},${a.y},${a.z}` : ""}|${target.kind === "node" ? target.id : target.kind === "edge" ? `${target.id}:${target.t.toFixed(3)}` : `${target.x},${target.y},${target.z},${target.pad}`}|${this.walkStyle}|${width}|${this.walkRail}|${this.bypassSnap}|${w.version}`;
      if (gKey === this.ghostKey) { this.snapped = this.ghostSnapped; return; }
      this.ghostKey = gKey;
      const length = a ? Math.hypot(b.x - a.x, b.z - a.z) : 0;
      const span = !!(a && length >= 0.1);
      const start: WalkTarget | null = from ?? (this.chainTemp ? { kind: "new", ...this.chainTemp }
        : this.chain ? { kind: "node", id: this.chain.id } : null);
      const preview = span && start && length <= 14
        ? this.app.ops.previewWalk(start, target, this.walkStyle, width, this.walkStyle !== "rope" && this.walkRail) : null;
      const bad = span ? !preview?.ok : this.walkStyle === "path" &&
        (b.y <= WATER_Y || w.uncutHeight(b.x, b.z) <= WATER_Y || b.y - w.uncutHeight(b.x, b.z) > 1.5);
      if (preview && !preview.ok && /tight|between landings/.test(preview.why)) this.toastSoft(preview.why);
      return show(buildWalkGhost(w, {
        a, b, from, target, width, span, bypassSnap: this.bypassSnap,
        preview: preview?.ok ? preview : null,
      }), bad);
    }
    this.ghostKey = "";
    this.wasSnapped = false;
    this.ghosts.set(null);
  }
  private softT = -Infinity;
  /** A quiet reason while hovering a spot a landmark can't use (rate-limited so it doesn't flicker). */
  private toastSoft(msg: string) { const now = performance.now(); if (now - this.softT > 1800) { this.softT = now; this.toast(msg); } }
  /** Can this prop go here? The ghost turns coral when not, and placing is refused with the same reason. */
  propCheck(type: PropType, x: number, z: number) {
    const candidate = { id: "ghost", type, x, z, rot: this.propRot, seed: this.propSeed, scale: this.propScales.get(type) ?? 1 };
    const prop = type === "palm" ? fitPalm(this.world, candidate) : candidate;
    const why = propProblem(this.world, prop);
    return { prop, ok: !why, why: why ?? undefined };
  }

  /** WASD / arrow keys pan the camera target; called every frame. */
  panCamera(dt: number) { this.pan.pan(this.app, dt); }
}
