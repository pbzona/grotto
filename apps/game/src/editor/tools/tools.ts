import type { Villager, Villagers } from "../../model/villagers.ts";
import { EYE_HEIGHT, figureScale } from "../../scene/life.ts";
import type { PlacementCategory } from "../../analytics.ts";
import { hullAccess, tavernAt } from "../../model/hull-access.ts";
import * as THREE from "three/webgpu";
import type { App } from "../app.ts";
import { World, N, snap, House, Volume, newVolume, FLOOR_H, PaintType, PropType, WalkNode, WalkEdge, WATER_Y, DECK_Y, Prop, propOpt, houseLocal } from "../../model/world.ts";
import { grottoTies, QUAY_HALF, GROTTO_OPTS } from "../../model/grotto.ts";
import { isLandmark, isShop, isGreenery } from "../../model/shop-rules.ts";
import { MeshBuilder } from "../../geometry/mesh.ts";
import { buildHouse, type HouseBuild } from "../../geometry/houses.ts";
import { autoHouseBearing } from "../../model/house-bearing.ts";
import { nearestWallDock } from "../../model/house-snap.ts";
import { passageLift } from "../../model/passages.ts";
import { houseLayout, makeHouse, siteDrop, MAX_SITE_DROP, type Bay } from "../../model/house-model.ts";
import { buildWalkPreview } from "../../geometry/walks.ts";
import { landingRadius, deckHit } from "../../model/walk-profile.ts";
import { WALK_W, clampStair } from "../../model/walkway-rules.ts";
import { buildOneProp } from "../../geometry/props.ts";
import { buildBoat, boatFreeboard } from "../../geometry/boats.ts";
import { PROP_INFO, surfaceAt, fitPalm, propProblem, propRadius } from "../../model/prop-rules.ts";
import { fitLandmark, type Fit } from "../../model/placement.ts";
import type { WalkTarget } from "../../model/world-ops.ts";
import { doorEnds, liftVolumes, type HouseEdit } from "../../model/house-ops.ts";
import { U } from "../../scene/materials.ts";
import { HandleLayer } from "../handles.ts";
import {
  HOUSE_PRESETS, PAN_KEYS, SIDE_N, houseBounds, houseOutline, landmarkOutline, segments, typingIn,
  type Drag, type Reveal, type Selection, type TerrainOp, type ToolId, type WalkPlan,
} from "./types.ts";
import { planWalkPoint, quayAt, snapWalk } from "./walk-plan.ts";
import { highlightRect, populateHandles } from "./selection-handles.ts";
import { GhostView, drawSnapMarker, portalMarkers, removalGeometry } from "./ghosts.ts";

export { HOUSE_PRESETS, segments, type Selection, type TerrainOp, type ToolId };

export class Tools {
  resident: Villager | null = null;
  onFollow?: (resident: Villager) => void;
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
    const key = [type, this.bypassSnap, x, z, selfId, seed, JSON.stringify(opts), flip, this.shopHeading, this.world.version].join("|");
    if (this.fitCache?.key === key) return this.fitCache.fit;
    const fit = type === "hull" ? this.app.ops.planTavern(x, z, seed, opts, flip, this.bypassSnap, selfId)
      : fitLandmark(this.world, type, x, z, seed, opts, flip, selfId, isShop(type) ? this.shopHeading ?? undefined : undefined);
    this.fitCache = { key, fit };
    return fit;
  }
  preset = "cottage";
  walkStyle: WalkEdge["style"] = "deck";
  walkRail = false;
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
  private ghosts: GhostView;
  get ghost() { return this.ghosts.ghost; }
  get ghostBad() { return this.ghosts.ghostBad; }
  get foot() { return this.ghosts.foot; }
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

  onPlacement?: (category: PlacementCategory, type: string) => void;

  constructor(private app: App, private dom: HTMLElement, private villagers: Villagers) {
    const m = app.d.mats;
    this.ghosts = new GhostView(app);
    this.layer = new HandleLayer(m.handle, m.handleHot, m.handleLine, m.handleWash);
    this.handleLabel.hidden = true;
    this.handleLabel.setAttribute("role", "tooltip");
    this.handleLabel.style.cssText = "position:fixed;pointer-events:none;white-space:nowrap;padding:3px 8px;border:1px solid var(--ink);border-radius:4px;background:var(--paper);color:var(--ink);font:600 13px var(--body);transform:translateY(-50%)";
    dom.after(this.handleLabel);
    app.d.scene.add(this.layer.group);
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
  /** A few pixels of tolerance keep distant, moving figures clickable. */
  private pickResident(obstacle?: THREE.Vector3) {
    const ray = this.ray.ray, camera = this.app.d.camera;
    const pixel = 2 * Math.tan(camera.fov * Math.PI / 360) / this.dom.clientHeight;
    const foot = new THREE.Vector3(), head = new THREE.Vector3(), hit = new THREE.Vector3();
    let nearest = (obstacle ?? this.ground())?.distanceTo(ray.origin) ?? Infinity;
    let found: Villager | null = null;
    for (const v of this.villagers.people) {
      if (v.gone || v.vis < 0.5) continue;
      foot.set(v.x, v.y + 0.12, v.z);
      head.set(v.x, v.y + EYE_HEIGHT * figureScale(v.seed) * v.vis, v.z);
      const d2 = ray.distanceSqToSegment(foot, head, hit);
      const distance = hit.distanceTo(ray.origin);
      if (distance < nearest && d2 < (0.13 + Math.min(0.16, pixel * distance * 3)) ** 2) {
        nearest = distance; found = v;
      }
    }
    return found;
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
        const resident = this.pickResident(p?.point);
        if (resident) { this.select(null, resident); return; }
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

  randomizePreview() {
    if (this.tool === "house" && !this.placingSpecial) this.ghostSeed = Math.random();
    else { this.propSeed = Math.random(); this.ghostOpts = {}; }
    this.updateGhost(); this.onChange?.();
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
    if (this.sel || this.resident) this.select(null); else if (this.tool !== "select") this.setTool("select");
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
    if (this.houseHeading === null && !this.bypassSnap) this.previewBearing = autoHouseBearing(this.world, h, this.app.ops);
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
    if (this.sel) populateHandles(L, this.app, this.sel, this.reveal, !!this.drag);
    if (held && this.drag) L.held = L.handles.find(m => JSON.stringify(m.userData.handle) === held) ?? null;
    this.frame();
  }
  refreshHighlight() {
    const r = highlightRect(this.world, this.sel);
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
  snapWalk(p: { x: number; z: number }, skip?: WalkNode | null, splitEdge?: string) {
    return snapWalk(this.world, p, this.bypassSnap, this.chainTemp, skip, splitEdge);
  }
  quayAt(p: { x: number; z: number }, margin = 0.6) {
    return quayAt(this.world, p, margin);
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
      this.app.cancel(); this.toast("Use a dock to cross water"); return;
    }
    const result = this.app.ops.startWalk(target);
    if (!result.ok) { this.app.cancel(); this.toast(result.why); return; }
    this.chain = result.value.node; this.chainTemp = result.value.pending;
    if (this.walkStyle === "path") this.walkLift = 0;
    if (target.kind === "edge") this.app.recordChange(result.change);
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
      this.onPlacement?.(isShop(type) ? "shop" : "landmark", type);
      this.updateGhost(); this.onChange?.();
      return;
    }
    // check the spot it will be saved at, which is the one the ghost shows
    const x = Math.round(p.x * 10) / 10, z = Math.round(p.z * 10) / 10;
    const chk = this.propCheck(type, x, z);
    if (!chk.ok) { this.toast(chk.why ?? "Won't fit there"); return; }
    this.app.begin();
    this.app.addProp(type, x, z, chk.prop.rot, this.propSeed, chk.prop.scale);
    this.propSeed = Math.random();
    this.app.changed({ structures: true });
    this.onPlacement?.(PROP_INFO[type].water ? "boat" : "prop", type);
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

  // ---------- ghost previews ----------
  updateBrush() {
    const h = this.hover;
    const on = (this.tool === "terrain" || this.tool === "paint") && h ? 1 : 0;
    U.brush.value.set(h?.x ?? 0, h?.z ?? 0, this.tool === "paint" ? this.brush * 0.8 + 0.4 : this.brush, on);
  }
  private snapMarker(mb: MeshBuilder, p: Pick<WalkNode, "x" | "y" | "z">, radius: number) {
    drawSnapMarker(mb, p, radius);
    this.snapped = true;
  }
  updateGhost() {
    this.snapped = false;
    this.updateBrush();
    const w = this.world;
    if (this.tool === "erase") {
      // rebuilt only when the aim or the buildings change, not on every pointer move
      const key = this.eraseAim ? JSON.stringify(this.eraseAim) + this.app.structures.geometry.uuid : "";
      if (key && key === this.eraseKey) return;
      this.eraseKey = key;
      return this.ghosts.set(this.eraseAim ? removalGeometry(this.app, this.eraseAim) : null, true);
    }
    this.eraseKey = "";
    if (this.tool === "house" && !this.placingSpecial) {
      const d = this.drag;
      let r: ReturnType<Tools["rectFrom"]> | null = null;
      if (d?.t === "rect") r = this.rectFrom(d.a, d.b, d.moved);
      else if (this.hover) r = this.rectFrom(this.hover, this.hover, false);
      if (!r) return this.ghosts.set(null);
      const proposal = this.previewHouse(r);
      if (this.houseHeading === null) this.onAutoBearing?.(this.previewBearing);
      const result = this.app.ops.previewHouse(proposal, !this.bypassSnap);
      const { house, world, dock } = result.ok ? result.value : { house: proposal, world: w, dock: null };
      const mb = new MeshBuilder();
      const out: HouseBuild = { mb, lights: [], anchors: [], foam: [] };
      buildHouse(world, house, out);
      if (dock) { buildWalkPreview(w, world, mb); this.snapMarker(mb, dock, 0.52); }
      const v = house.volumes[0];
      return this.ghosts.set(mb.toGeometry(), !result.ok, { poly: houseOutline(house, v), y: houseLayout(world, house).base + 0.03 });
    }
    if ((this.tool === "prop" || this.placingSpecial) && this.hover) {
      const type = this.placingType;
      if (isLandmark(type)) {
        const f = this.fitAt(type, this.hover.x, this.hover.z);
        if (isShop(type) && this.shopHeading === null && f.ok) this.onAutoBearing?.(f.rot);
        const gp: Prop = { id: "ghost", type, x: f.x, z: f.z, rot: f.rot, seed: this.propSeed, opts: f.opts ?? this.ghostOpts };
        const mb = new MeshBuilder();
        buildOneProp(f.boarding?.graph ?? w, mb, gp, { lights: [], foam: [] });
        if (f.boarding) {
          buildWalkPreview(w, f.boarding.graph, mb);
          this.snapMarker(mb, f.boarding.join, 0.52);
        }
        if (!f.ok) this.toastSoft(f.why ?? "Won't fit here");
        return this.ghosts.set(mb.toGeometry(), !f.ok, { poly: landmarkOutline(gp) });
      }
      const { prop: p, ok } = this.propCheck(type, Math.round(this.hover.x * 10) / 10, Math.round(this.hover.z * 10) / 10);
      if (PROP_INFO[type].water) {
        const b = buildBoat(p, this.app.d.mats.ghost);
        const g = b.mesh.geometry;
        const m = new THREE.Matrix4().makeRotationY(-p.rot).setPosition(p.x, WATER_Y + boatFreeboard(p.type), p.z);
        g.applyMatrix4(m);
        return this.ghosts.set(g, !ok, { circle: [p.x, p.z, PROP_INFO[p.type].r * 0.8] });
      }
      const mb = new MeshBuilder();
      buildOneProp(w, mb, p, { lights: [], foam: [] });
      // on a walkway the ring lies on its boards, not on the ground or sea beneath
      const top = surfaceAt(w, p.x, p.z), raised = !isGreenery(type) && top > Math.max(w.visibleHeight(p.x, p.z), WATER_Y) + 0.05;
      return this.ghosts.set(mb.toGeometry(), !ok, { circle: [p.x, p.z, propRadius(p)], y: raised ? top + 0.06 : undefined });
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
      const portals = preview?.ok ? portalMarkers(preview.graph, preview.start.id, preview.end.id) : undefined;
      return this.ghosts.set(mb.toGeometry(), bad, { circle: [b.x, b.z, r], y: tip.y + 0.1, portals });
    }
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
