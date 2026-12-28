import * as THREE from "three/webgpu";
import type { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { passages } from "../model/passages.ts";
import { nearWalls, World, type Prop } from "../model/world.ts";
import { carveCove, COVES, type CoveKind } from "../model/coves.ts";
import { isGreenery, isLandmark, isShop, shopBase } from "../model/shop-rules.ts";
import { hullAccess } from "../model/hull-access.ts";
import { Terrain } from "../scene/terrain.ts";
import type { Materials } from "../scene/materials.ts";
import { LightMap } from "../scene/lighting.ts";
import { MeshBuilder, mergeParts, type Part, type Light, type Face } from "../geometry/mesh.ts";
import { buildHouse, type HouseBuild } from "../geometry/houses.ts";
import { seedCove, seedStarter } from "../model/seed.ts";
import { buildWalks } from "../geometry/walks.ts";
import { buildOneProp, climbWall, type PropBuild } from "../geometry/props.ts";
import { buildBoat, updateBoat, type Boat } from "../geometry/boats.ts";
import { stringLights, washingLines, buildScatter } from "../geometry/scatter.ts";
import { PROP_INFO, greeneryHidden, propBase } from "../model/prop-rules.ts";
import { Edits } from "../model/edits.ts";
import { WorldOps, type WorldChange } from "../model/world-ops.ts";
import { PlacementEffects } from "../scene/placement-effects.ts";
import { CROWDS, CROWD_KEY, DEFAULT_CROWD } from "../model/villagers.ts";
import { wrapHour } from "./ui/dial.ts";

const SAVE_KEY = "grotto.cove.v1";
function readCrowd() {
  try { const n = Number(localStorage.getItem(CROWD_KEY)); if (Number.isInteger(n) && n >= 0 && n < CROWDS.length && localStorage.getItem(CROWD_KEY) !== null) return n; } catch { /* no storage */ }
  return DEFAULT_CROWD;
}

export const QUALITY_KEY = "grotto.quality";
export const QUALITY = {
  Light: { dpr: 1, shadow: 1024 },
  Standard: { dpr: 1.5, shadow: 2048 },
  High: { dpr: 2, shadow: 3072 },
};
export function readQuality(): keyof typeof QUALITY {
  try {
    const q = localStorage.getItem(QUALITY_KEY);
    if (q === "High" || q === "Light") return q;
  } catch { /* storage unavailable */ }
  return "Standard";
}

/** Soft contact shading is on unless it was switched off on this machine. */
export const SHADING_KEY = "grotto.shading";
function readShading() {
  try { return localStorage.getItem(SHADING_KEY) !== "off"; } catch { return true; }
}

export interface AppDeps {
  renderer: THREE.WebGPURenderer; scene: THREE.Scene; camera: THREE.PerspectiveCamera; controls: OrbitControls;
  world: World; terrain: Terrain; mats: Materials; lightMap: LightMap; water: THREE.Mesh;
}

/** Owns the generated meshes and rebuilds them when the world changes. */
export class App {
  hour = 16.4;
  playing = false;
  speed = 1;
  settings = { quality: readQuality(), fps: 60, crowd: readCrowd(), shading: readShading() };
  time = 0;
  structures: THREE.Mesh;
  boats: Boat[] = [];
  boatGroup = new THREE.Group();
  dirty = { terrain: true, paint: true, structures: true };
  onChange: (() => void) | null = null;
  private saveTimer = 0;
  private savePending = false;
  private recoverySave: string | null = null;
  readonly edits: Edits;
  private gesture = false;
  saveError: string | null = null;
  onSaveError: ((message: string) => void) | null = null;

  private readonly effects: PlacementEffects;
  private pendingEffect: ((effects: PlacementEffects) => void) | null = null;

  constructor(public d: AppDeps) {
    this.effects = new PlacementEffects(d.scene);
    this.ops = new EditorOps(d.world, effect => {
      if (this.edits.active) this.pendingEffect = effect;
    });
    this.edits = new Edits(d.world, {
      capture: includeHour => ({ cove: this.cove, ...(includeHour ? { hour: this.hour } : {}) }),
      restore: value => {
        const state = value as { cove: App["cove"]; hour?: number };
        this.cove = state.cove;
        if (state.hour !== undefined) this.hour = state.hour;
      },
    });
    this.structures = new THREE.Mesh(new THREE.BufferGeometry(), d.mats.building);
    this.structures.castShadow = this.structures.receiveShadow = true;
    d.scene.add(this.structures, this.boatGroup);
  }

  get world() { return this.d.world; }
  readonly ops: WorldOps;

  // ---------- persistence ----------
  restore() {
    let raw: string | null = null;
    try {
      raw = localStorage.getItem(SAVE_KEY);
      if (!raw) return false;
      const o = JSON.parse(raw);
      this.loadFile(o);
      this.settleWalks();
      return true;
    } catch {
      this.recoverySave = raw;
      try { if (raw !== null) { localStorage.setItem(SAVE_KEY + ".recovery", raw); this.recoverySave = null; } } catch { /* Keep it pending; never replace the original before backing it up. */ }
      this.saveError = this.recoverySave === null ? "Saved cove could not be loaded. A recovery copy is kept in browser storage." : "Saved cove could not be loaded or backed up. Export your new work; the original save is protected.";
      return false;
    }
  }
  loadFile(input: unknown) {
    if (!input || typeof input !== "object") throw new Error("Invalid cove file");
    const o = input as { world?: unknown; hour?: unknown; cove?: { kind?: unknown; seed?: unknown } };
    if (o.hour !== undefined && (typeof o.hour !== "number" || !Number.isFinite(o.hour) || o.hour < 0 || o.hour >= 24)) throw new Error("Invalid time");
    this.world.load(o.world);
    if (typeof o.hour === "number") this.hour = o.hour;
    // where the land came from is a convenience for Randomize; an unknown value just falls back
    const c = o.cove;
    this.cove = c && COVES.some(p => p.kind === c.kind) && typeof c.seed === "number" && Number.isFinite(c.seed) ? { kind: c.kind as CoveKind, seed: c.seed } : { kind: "classic", seed: 0 };
  }
  importFile(input: unknown) {
    this.begin(true, true);
    try { this.loadFile(input); this.markAll(); this.commit(); }
    catch (error) { this.cancel(); throw error; }
  }
  save() {
    if (this.edits.active) { this.savePending = true; return false; }
    this.savePending = false;
    try {
      if (this.recoverySave !== null) { localStorage.setItem(SAVE_KEY + ".recovery", this.recoverySave); this.recoverySave = null; }
      localStorage.setItem(SAVE_KEY, JSON.stringify({ world: this.world.save(), hour: wrapHour(this.hour), cove: this.cove })); this.saveError = null; return true;
    }
    catch { const message = "Cove could not be saved. Export a copy to keep your work."; if (this.saveError !== message) this.onSaveError?.(message); this.saveError = message; return false; }
  }
  scheduleSave() { this.savePending = true; clearTimeout(this.saveTimer); this.saveTimer = window.setTimeout(() => this.save(), 600); }

  // ---------- undo ----------
  begin(gesture = false, includeHour = false) { this.commit(); this.edits.begin(includeHour); this.gesture = gesture; }
  commit() {
    const effect = this.pendingEffect;
    this.pendingEffect = null;
    const changed = this.edits.commit();
    this.gesture = false; this.endInteraction();
    if (changed) { this.scheduleSave(); effect?.(this.effects); }
    else if (this.savePending) this.scheduleSave();
    return changed;
  }
  cancel() {
    this.pendingEffect = null;
    const changed = this.edits.cancel();
    this.gesture = false; this.endInteraction();
    if (changed) this.markAll();
    else if (this.savePending) this.scheduleSave();
  }
  undo() { this.cancel(); if (!this.edits.undo()) return false; this.markAll(); return true; }
  redo() { this.cancel(); if (!this.edits.redo()) return false; this.markAll(); return true; }

  markAll() { this.pendingEffect = null; this.effects.clear(); this.world.rebuildCarving(); this.dirty = { terrain: true, paint: true, structures: true }; this.world.version++; if (!this.gesture) { this.commit(); this.scheduleSave(); } this.onChange?.(); }
  recordChange(change: WorldChange) { this.changed(change); }
  changed(d: Partial<App["dirty"]>) {
    if (d.terrain || d.structures) {
      this.world.rebuildCarving();
      // A split, join or removal can reshape an adjacent shelf even when it only changed the graph.
      if (this.world.pathRevision !== this.renderedPaths) this.dirty.terrain = true;
    }
    for (const key of ["terrain", "paint", "structures"] as const) if (d[key]) this.dirty[key] = true;
    if (d.terrain) this.dirty.structures = true;
    else if (d.paint) {
      // Only scatter depends on paint, and scatter waits until a drag finishes.
      if (this.interacting) this.dirtyLater = true;
      else this.dirty.structures = true;
    }
    if (d.terrain || d.structures) this.world.version++;
    if (!this.gesture) { this.commit(); this.scheduleSave(); } this.onChange?.();
  }

  rebuildAll() { this.dirty = { terrain: true, paint: true, structures: true }; this.rebuild(); }
  rebuild() {
    const { terrain } = this.d;
    if (this.dirty.terrain) { terrain.rebuild(); this.renderedPaths = this.world.pathRevision; this.terrainVersion++; this.dirty.terrain = false; }
    if (this.dirty.paint) { terrain.updatePaint(); this.dirty.paint = false; }
    if (this.dirty.structures) { this.buildStructures(); this.dirty.structures = false; }
  }

  /** Terrain edits bump this so cached pieces that sit on the ground rebuild. */
  private renderedPaths = 0;
  terrainVersion = 0;
  /** Set by the tools while a drag is in progress: the scatter layer waits until it ends. */
  interacting = false;
  private houseCache = new Map<string, { key: string; part: Part; b: Omit<HouseBuild, "mb"> }>();
  chimney(id: string) { return this.houseCache.get(id)?.b.chimney; }
  private walkCache: { key: string; part: Part; b: PropBuild } | null = null;
  private propCache = new Map<string, { key: string; part: Part; b: PropBuild }>();
  private scatterCache: { key: string; part: Part } | null = null;
  private linesCache: { key: string; part: Part; lights: Light[] } | null = null;
  private boatCache = new Map<string, { key: string; boat: Boat }>();
  cacheStats = { houses: 0, walks: 0, props: 0, scatter: 0 };

  buildStructures() {
    const w = this.world;
    const parts: Part[] = [];
    const out: Omit<HouseBuild, "mb"> & { faces: Face[] } = { lights: [], anchors: [], foam: [], faces: [] };
    const merge = (b: { lights: Light[]; anchors?: HouseBuild["anchors"]; foam: HouseBuild["foam"]; faces?: Face[] }) => {
      out.lights.push(...b.lights);
      if (b.anchors) out.anchors.push(...b.anchors);
      out.foam.push(...b.foam);
      if (b.faces) out.faces.push(...b.faces);
    };
    const liveNodes = [...w.nodes.values()].filter(n => w.edgesOf(n.id).length);
    // houses: each cached on its own description, the terrain and the walkways that can open doors in it
    const seenHouses = new Set<string>();
    const houseSigs: string[] = [];
    const houseKeys: string[] = [];
    const walkHouseSigs: string[] = [];
    for (const h of w.houses.values()) {
      seenHouses.add(h.id);
      const near = liveNodes.filter(n => nearWalls(h, n.x, n.z, 1.2));
      // A long walk can open a passage while both endpoints lie far from the walls.
      const cuts = h.volumes.length > 1 ? JSON.stringify([...passages(w, h)]) : "";
      const hSig = JSON.stringify(h);
      houseSigs.push(hSig);
      if (near.length || h.volumes.length > 1) {
        const { id, frame, seed, foundation, benchY, extension, volumes } = h;
        walkHouseSigs.push(JSON.stringify({ id, frame, seed, foundation, benchY, extension, volumes }));
      }
      const key = `${hSig}|${this.terrainVersion}|${JSON.stringify(near)}|${cuts}`;
      houseKeys.push(key);
      let c = this.houseCache.get(h.id);
      if (!c || c.key !== key) {
        const hb: HouseBuild = { mb: new MeshBuilder(), lights: [], anchors: [], foam: [] };
        buildHouse(w, h, hb);
        c = { key, part: hb.mb.freeze(), b: { chimney: hb.chimney, lights: hb.lights, anchors: hb.anchors, foam: hb.foam, faces: hb.faces } };
        this.houseCache.set(h.id, c);
        this.cacheStats.houses++;
      }
      parts.push(c.part); merge(c.b);
    }
    for (const id of [...this.houseCache.keys()]) if (!seenHouses.has(id)) this.houseCache.delete(id);

    // walkways: rebuild only when the graph, terrain, landmarks, or walkway-touching house shells change
    const walkSig = JSON.stringify([...w.nodes.values()]) + JSON.stringify([...w.edges.values()]);
    const walkHash = hashStr(walkSig);
    const landmarkSigs: string[] = [];
    const propSigs: string[] = [];
    const seenProps = new Set<string>();
    const propKey = (p: Prop, plain: string): string => {
      const base = `${plain}|${this.terrainVersion}`;
      if (p.type === "grotto") return base;
      if (p.type === "hull") return `${base}|${hullAccess(w, p).landing.y}`;
      if (isShop(p.type)) return `${base}|${shopBase(w, p)}`;
      if (p.type === "bougainvillea") return `${base}|${JSON.stringify(climbWall(w, p))}`;
      if (isGreenery(p.type)) return base;
      const y = propBase(w, p);
      return p.type === "nets" || p.type === "laundry" || p.type === "fruitGarland" ? `${base}|${y}|${walkHash}` : `${base}|${y}`;
    };
    for (const p of w.props.values()) {
      const { carved: _, ...rest } = p;
      const plain = JSON.stringify(rest);
      propSigs.push(plain);
      if (isLandmark(p.type)) landmarkSigs.push(plain);
      if (PROP_INFO[p.type]?.water || greeneryHidden(w, p)) continue;
      seenProps.add(p.id);
      const key = propKey(p, plain);
      let c = this.propCache.get(p.id);
      if (!c || c.key !== key) {
        const mb = new MeshBuilder();
        const pb: PropBuild = { lights: [], foam: [] };
        buildOneProp(w, mb, p, pb);
        c = { key, part: mb.freeze(), b: pb };
        this.propCache.set(p.id, c);
        this.cacheStats.props++;
      }
      parts.push(c.part); merge(c.b);
    }
    for (const id of [...this.propCache.keys()]) if (!seenProps.has(id)) this.propCache.delete(id);

    const walkKey = `${walkSig}|${this.terrainVersion}|${walkHouseSigs.join(";")}|${landmarkSigs.join(";")}`;
    if (!this.walkCache || this.walkCache.key !== walkKey) {
      const mb = new MeshBuilder();
      const wb: PropBuild = { lights: [], foam: [] };
      buildWalks(w, mb, wb);
      this.walkCache = { key: walkKey, part: mb.freeze(), b: wb };
      this.cacheStats.walks++;
    }
    parts.push(this.walkCache.part); merge(this.walkCache.b);

    // natural scatter keeps clear of everything; it catches up once a drag ends
    const scKey = `${walkSig}|${this.terrainVersion}|${houseSigs.join(";")}|${propSigs.join(";")}|${w.paint.length}|${hashBytes(w.paint)}`;
    if (!this.scatterCache || (this.scatterCache.key !== scKey && !this.interacting)) {
      const sm = new MeshBuilder(); buildScatter(w, sm);
      this.scatterCache = { key: scKey, part: sm.freeze() };
      this.cacheStats.scatter++;
    } else if (this.scatterCache.key !== scKey) this.dirtyLater = true;
    parts.push(this.scatterCache.part);
    const linesKey = houseKeys.join(";");
    if (!this.linesCache || this.linesCache.key !== linesKey) {
      const smb = new MeshBuilder();
      const lights: Light[] = [];
      stringLights(out.anchors, smb, { lights });
      washingLines(w, out.faces, smb);
      this.linesCache = { key: linesKey, part: smb.freeze(), lights };
    }
    parts.push(this.linesCache.part);
    out.lights.push(...this.linesCache.lights);
    const m = mergeParts(parts);
    this.structures.geometry.dispose();
    this.structures.geometry = m.geometry;
    this.structures.userData.owners = m.owners;
    this.structures.userData.triOwner = m.triOwner;
    // boats
    const boatIds = new Set([...w.props.values()].filter(p => PROP_INFO[p.type]?.water).map(p => p.id));
    for (const [id, entry] of this.boatCache) if (!boatIds.has(id)) { entry.boat.mesh.geometry.dispose(); this.boatGroup.remove(entry.boat.mesh); this.boatCache.delete(id); }
    this.boats = [];
    for (const p of w.props.values()) if (PROP_INFO[p.type]?.water) {
      const key = JSON.stringify(p);
      let entry = this.boatCache.get(p.id);
      if (!entry || entry.key !== key) {
        if (entry) { entry.boat.mesh.geometry.dispose(); this.boatGroup.remove(entry.boat.mesh); }
        entry = { key, boat: buildBoat(p, this.d.mats.building) };
        this.boatCache.set(p.id, entry); this.boatGroup.add(entry.boat.mesh);
      }
      const b = entry.boat;
      this.boats.push(b);
      updateBoat(b, this.time); b.mesh.updateMatrixWorld(true);
      const c = Math.cos(p.rot), s = Math.sin(p.rot), L = p.type === "sloop" ? 1.8 : 0.9;
      for (let k = -1; k <= 1; k++) out.foam.push({ x: p.x - s * L * k * 0.7, z: p.z + c * L * k * 0.7, r: p.type === "sloop" ? 0.4 : 0.22 });
    }
    this.d.terrain.setFoam(out.foam);
    this.d.lightMap.update(out.lights.map((l: Light) => ({ x: l.x, z: l.z, r: l.r, i: l.i })));
  }

  /** Play soft tactile visual feedback when erasing or sculpting terrain. */
  playErase(x: number, z: number, radius = 0.8) { this.effects.erase(this.world, x, z, radius); }
  playCarve(x: number, z: number, radius: number) { this.effects.carve(this.world, x, z, radius); }

  /** Deferred work (the scatter layer) waiting for a drag to finish. */
  dirtyLater = false;
  endInteraction() { this.interacting = false; if (this.dirtyLater) { this.dirtyLater = false; this.dirty.structures = true; } }
  update(dt: number) {
    this.time += dt;
    if (this.playing) this.hour = wrapHour(this.hour + dt * this.speed * 24 / 300);
    this.rebuild();
    this.effects.update(dt);
    for (const b of this.boats) updateBoat(b, this.time);
  }

  // Public browser/test facade; all world rules live in WorldOps.
  addNode(...args: Parameters<WorldOps["addNode"]>) { return this.ops.addNode(...args); }
  addEdge(...args: Parameters<WorldOps["addEdge"]>) { return this.ops.addEdge(...args); }
  addProp(...args: Parameters<WorldOps["addProp"]>) {
    const prop = this.ops.addProp(...args);
    if (this.edits.active) this.pendingEffect = effects => effects.prop(this.world, prop);
    return prop;
  }
  settleWalks(...args: Parameters<WorldOps["settleWalks"]>) { return this.ops.settleWalks(...args); }

  /** Which preset and seed the current land was generated from (for Randomize). */
  cove: { kind: CoveKind; seed: number } = { kind: "classic", seed: 0 };

  /**
   * Fresh land from a preset. The cove at seed 0 gets the hand-built village;
   * everything else is seeded with a small generated one.
   */
  newCove(kind: CoveKind, seed: number) {
    if (kind === "classic" && seed === 0) { this.starter(); return; }
    const w = this.world;
    w.clear();
    carveCove(w, kind, seed);
    this.cove = { kind, seed };
    seedCove(this.ops, seed);
    w.version++;
  }

  clearBuildings() { this.ops.clearBuildings(); }

  starter() { seedStarter(this.ops); this.cove = { kind: "classic", seed: 0 }; }

}

function hashBytes(a: Uint8Array) { let h = 2166136261; for (let i = 0; i < a.length; i++) { h ^= a[i]; h = Math.imul(h, 16777619); } return h >>> 0; }
function hashStr(s: string) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }

/** Capture placement intent before settling can split a new dock or merge it into an old one.
 * Only App.commit plays the queued effect; previews and model generation stay silent. */
class EditorOps extends WorldOps {
  constructor(world: World, private queue: (effect: (effects: PlacementEffects) => void) => void) { super(world); }

  override placeHouse(...args: Parameters<WorldOps["placeHouse"]>) {
    const r = super.placeHouse(...args);
    if (r.ok) this.queue(fx => fx.house(this.world, r.value));
    return r;
  }
  override placeProp(...args: Parameters<WorldOps["placeProp"]>) {
    const r = super.placeProp(...args);
    if (r.ok) this.queue(fx => fx.prop(this.world, r.value));
    return r;
  }
  override placeLandmark(...args: Parameters<WorldOps["placeLandmark"]>) {
    const r = super.placeLandmark(...args);
    if (r.ok) this.queue(fx => fx.prop(this.world, r.value));
    return r;
  }
  override connectWalk(...args: Parameters<WorldOps["connectWalk"]>) {
    const [id, , style, width, pending] = args;
    const from = this.world.nodes.get(id) ?? pending;
    const r = super.connectWalk(...args);
    if (r.ok && from && style === "deck") this.queue(fx => fx.dock(this.world, from, r.value, width));
    return r;
  }
  override finishExtension(...args: Parameters<WorldOps["finishExtension"]>) {
    const [id, end] = args, from = this.world.nodes.get(id), edge = this.world.edgesOf(end)[0];
    const r = super.finishExtension(...args);
    if (r.ok && from && edge?.style === "deck") this.queue(fx => fx.dock(this.world, from, r.value, edge.width));
    return r;
  }
}
