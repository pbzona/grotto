// World model for Grotto: a terraced cove heightfield, painted surface, parametric houses,
// a walkway graph (docks, piers, boardwalks, stairs, rope bridges) and free-placed props.

import {
  N, MAX_LEVEL, WATER_Y, PLINTH, WALK_W, levelY, uid, sstep,
  cutFootprints, houseLocal, houseBox, bounds, validFrame, roofBoxesOverlap,
  type Framed, type House, type WalkNode, type WalkEdge, type Prop,
} from "./schema.ts";
import { grottoCells, grottoDims, grottoDome, quaySamples, type GrottoDims } from "./grotto.ts";
import { hullAccessFootprint, isLandmark, isShop, landmarkSamples, shopHouseOverlap } from "./shop-rules.ts";
import { decodeWorld, encodeWorld } from "./save.ts";

export {
  N, STEP, BASE_Y, MAX_LEVEL, WATER_Y, FLOOR_H, MAX_FLOORS, PLINTH, DECK_Y, SNAP,
  snap, levelY, PAINT_CH, WALK_W,
  newVolume, validVolume, propOpt, uid, fbm,
  houseVector, housePoint, houseLocal, validFrame,
  type PaintType, type RoofType, type WallStyle, type VolumeKind, type Volume,
  type Foundation, type House, type WalkNode, type WalkStyle, type WalkEdge,
  type ShopType, type PropType, type Prop,
} from "./schema.ts";

const _bx = [0, 0, 0, 0], _bz = [0, 0, 0, 0];
function bspline(t: number, out: number[]) {
  const t2 = t * t, t3 = t2 * t, u = 1 - t;
  out[0] = u * u * u / 6; out[1] = (3 * t3 - 6 * t2 + 4) / 6; out[2] = (-3 * t3 + 3 * t2 + 3 * t + 1) / 6; out[3] = t3 / 6;
}

// Continuous cuts are applied after terracing; a cell-level cap would flatten the path into steps.
export const PATH_SHOULDER = 0.27, PATH_FEATHER = 0.4, PATH_CUT_DEPTH = 0.14;
const BENCH_MARGIN = 0.22;
export const BENCH_REACH = 0.68;
const TILE = 2, TILES = Math.ceil(N / TILE);
const pathTile = (x: number) => Math.max(0, Math.min(TILES - 1, Math.floor(x / TILE)));
interface BenchCut extends Framed { x0: number; z0: number; x1: number; z1: number; y: number }
interface PathCut {
  x: number; z: number; y: number; dx: number; dz: number; dy: number;
  invLengthSq: number; radius: number; start: number; end: number;
}

export const DOOR_REACH = 0.65;
/** Whether (x,z) is within door reach of any of the house's walls (a cheap footprint test, no storey check). */
export const nearWalls = (h: House, x: number, z: number, reach = DOOR_REACH) => {
  if (h.frame) ({ x, z } = houseLocal(h, x, z));
  return h.volumes.some(v => x >= v.x0 - reach && x <= v.x1 + reach && z >= v.z0 - reach && z <= v.z1 + reach);
};
/** Keep the full run across a material seam. Reserve level space at doors and turns. */
export function throughPath(w: World, n: WalkNode, edges = w.edgesOf(n.id)) {
  if (n.pad || edges.length !== 2 || edges.some(e => e.style === "rope")) return false;
  const [a, b] = edges.map(e => w.nodes.get(e.a === n.id ? e.b : e.a));
  if (!a || !b) return false;
  const angle = Math.atan2(a.z - n.z, a.x - n.x) - Math.atan2(b.z - n.z, b.x - n.x);
  if (Math.cos(angle) > -Math.cos(20 * Math.PI / 180)) return false;
  for (const h of w.houses.values()) if (nearWalls(h, n.x, n.z)) return false;
  return true;
}

/** Use the dock bearing for both the plank mesh and its picking outline, even
 * if the stone branch was built first. */
export function landingAngle(w: World, n: WalkNode, edges: WalkEdge[]) {
  const e = edges.find(e => e.style === "deck") ?? edges[0];
  const o = e && w.nodes.get(e.a === n.id ? e.b : e.a);
  return o ? Math.atan2(o.z - n.z, o.x - n.x) : 0;
}

export function squareDock(w: World, n: WalkNode, edges: WalkEdge[]) {
  const bearing = landingAngle(w, n, edges), quarter = Math.PI / 2;
  return edges.every(e => {
    const o = w.nodes.get(e.a === n.id ? e.b : e.a)!;
    const angle = Math.atan2(o.z - n.z, o.x - n.x) - bearing;
    return Math.abs(angle - Math.round(angle / quarter) * quarter) <= 8 * Math.PI / 180;
  });
}

export function pathFade(radius: number, distance: number) {
  return sstep(radius, radius + PATH_FEATHER, distance);
}

function pathInset(n: Pick<WalkNode, "pad">, width: number, length: number, junction: boolean) {
  return Math.min(length * 0.25, n.pad > 0 ? n.pad * 0.92 : junction ? width * 0.42 : 0);
}
/** Level approach shared by the walking surface and the cut beneath it. */
export function pathTrim(w: World, n: WalkNode, width: number, length: number, edges = w.edgesOf(n.id)) {
  const junction = edges.length > 1 && !throughPath(w, n, edges);
  if (junction && !n.pad && edges.some(e => e.style === "deck") && !edges.some(e => e.style === "rope") && squareDock(w, n, edges))
    return Math.min(length * 0.25, Math.max(WALK_W, ...edges.map(e => e.width)) / 2 - 0.01);
  return pathInset(n, width, length, junction);
}

/** Maintains a lazy, order-preserving per-node adjacency index for `World.edgesOf`. */
class EdgeMap extends Map<string, WalkEdge> {
  private byNode: Map<string, WalkEdge[]> | null = null;

  private link(index: Map<string, WalkEdge[]>, nodeId: string, edge: WalkEdge) {
    let list = index.get(nodeId);
    if (!list) index.set(nodeId, list = []);
    list.push(edge);
  }
  private unlink(index: Map<string, WalkEdge[]>, nodeId: string, edge: WalkEdge) {
    const list = index.get(nodeId);
    if (!list) return;
    const i = list.indexOf(edge);
    if (i < 0) return;
    if (list.length === 1) index.delete(nodeId);
    else list.splice(i, 1);
  }
  private replace(index: Map<string, WalkEdge[]>, nodeId: string, prev: WalkEdge, next: WalkEdge) {
    const list = index.get(nodeId);
    if (!list) return;
    const i = list.indexOf(prev);
    if (i >= 0) list[i] = next;
  }
  private ensure(): Map<string, WalkEdge[]> {
    if (this.byNode) return this.byNode;
    const index = new Map<string, WalkEdge[]>();
    for (const e of this.values()) {
      this.link(index, e.a, e);
      if (e.b !== e.a) this.link(index, e.b, e);
    }
    return this.byNode = index;
  }

  override set(id: string, edge: WalkEdge): this {
    const prev = this.byNode ? this.get(id) : undefined;
    super.set(id, edge);
    const index = this.byNode;
    if (!index) return this;
    if (!prev) {
      this.link(index, edge.a, edge);
      if (edge.b !== edge.a) this.link(index, edge.b, edge);
    } else if (prev.a === edge.a && prev.b === edge.b) {
      this.replace(index, edge.a, prev, edge);
      if (edge.b !== edge.a) this.replace(index, edge.b, prev, edge);
    } else {
      // Endpoint relink can change incident order; rebuild lazily in exact Map order.
      this.byNode = null;
    }
    return this;
  }
  override delete(id: string): boolean {
    const prev = this.byNode ? this.get(id) : undefined;
    const removed = super.delete(id);
    if (removed && prev && this.byNode) {
      this.unlink(this.byNode, prev.a, prev);
      if (prev.b !== prev.a) this.unlink(this.byNode, prev.b, prev);
    }
    return removed;
  }
  override clear(): void {
    super.clear();
    this.byNode?.clear();
  }
  of(nodeId: string): WalkEdge[] {
    const list = this.ensure().get(nodeId);
    return list ? list.slice() : [];
  }
}

export class World {
  heights = new Uint8Array(N * N);
  private carveCaps = new Uint8Array(N * N).fill(MAX_LEVEL);
  private pathTiles: (PathCut | BenchCut)[][] = [];
  private pathKey = "";
  pathRevision = 0;
  paint: Uint8Array;
  constructor(sharedPaint?: Uint8Array) { this.paint = sharedPaint ?? new Uint8Array(N * N * 4); }
  houses = new Map<string, House>();
  nodes = new Map<string, WalkNode>();
  private _edges = new EdgeMap();
  get edges(): Map<string, WalkEdge> { return this._edges; }
  set edges(value: Map<string, WalkEdge>) { this._edges = value instanceof EdgeMap ? value : new EdgeMap(value); }
  props = new Map<string, Prop>();
  version = 0;

  level(x: number, z: number) {
    x = Math.max(0, Math.min(N - 1, x | 0)); z = Math.max(0, Math.min(N - 1, z | 0));
    return Math.min(this.heights[z * N + x], this.carveCaps[z * N + x]);
  }
  baseLevel(x: number, z: number) { x = Math.max(0, Math.min(N - 1, x | 0)); z = Math.max(0, Math.min(N - 1, z | 0)); return this.heights[z * N + x]; }
  vaults: { x: number; z: number; c: number; s: number; g: GrottoDims }[] = [];
  rebuildCarving() {
    this.vaults = [];
    this.carveCaps.fill(MAX_LEVEL);
    for (const p of this.props.values()) {
      if (p.type !== "grotto") continue;
      this.vaults.push({ x: p.x, z: p.z, c: Math.cos(p.rot), s: Math.sin(p.rot), g: grottoDims(p) });
      p.carved = [];
      for (const { i, j, cap } of grottoCells(p)) {
        const k = j * N + i;
        this.carveCaps[k] = Math.min(this.carveCaps[k], cap);
        if (this.heights[k] > cap) p.carved.push([i, j, this.heights[k]]);
      }
    }
    this.rebuildPathCuts();
  }

  private rebuildPathCuts() {
    const paths = [...this.edges.values()].filter(e => e.style === "path");
    const cuts: (PathCut | BenchCut)[] = [];
    for (const h of this.houses.values()) {
      const floor = h.benchY ?? h.extension?.y;
      if (floor === undefined) continue;
      // Snapshot only footprints and elevation: changing a roof or shutter needs no terrain rebuild.
      for (const { x0, z0, x1, z1 } of cutFootprints(h)) cuts.push({ x0, z0, x1, z1, frame: h.frame, y: floor - PLINTH });
    }
    if (!paths.length && !cuts.length && !this.pathKey) return;
    // Gather incident widths and edges once. The render-time pathTrim uses the same inset rule.
    const joints = new Map<string, { half: number; edges: WalkEdge[] }>();
    for (const e of paths) {
      joints.set(e.a, { half: 0, edges: [] }); joints.set(e.b, { half: 0, edges: [] });
    }
    for (const e of this.edges.values()) for (const id of [e.a, e.b]) {
      const joint = joints.get(id);
      if (joint) { joint.edges.push(e); joint.half = Math.max(joint.half, e.width / 2); }
    }
    for (const e of paths) {
      let a = this.nodes.get(e.a), b = this.nodes.get(e.b);
      if (!a || !b) continue;
      // Canonical direction and order keep equivalent rebuilds (e.g. toggling rails) cheap.
      if (a.x > b.x || (a.x === b.x && a.z > b.z)) [a, b] = [b, a];
      const dx = b.x - a.x, dz = b.z - a.z, length = Math.hypot(dx, dz);
      if (!length) continue;
      const inset = (n: WalkNode) => pathTrim(this, n, e.width, length, joints.get(n.id)!.edges) / length;
      cuts.push({ x: a.x, z: a.z, y: a.y - PATH_CUT_DEPTH, dx, dz, dy: b.y - a.y, invLengthSq: 1 / (length * length),
        radius: e.width / 2 + PATH_SHOULDER, start: inset(a), end: 1 - inset(b) });
    }
    // Level end disks keep the uphill side of a landing clear, including square pad corners.
    for (const [id, { half }] of joints) {
      const n = this.nodes.get(id);
      if (n) cuts.push({ x: n.x, z: n.z, y: n.y - PATH_CUT_DEPTH, dx: 0, dz: 0, dy: 0, invLengthSq: 0,
        radius: Math.max(half, n.pad * Math.SQRT2) + PATH_SHOULDER, start: 0, end: 1 });
    }
    const key = cuts.map(c => JSON.stringify(c)).sort().join(";");
    if (this.pathKey === key) return;
    this.pathKey = key;
    this.pathRevision++;
    this.pathTiles = [];
    for (const cut of cuts) this.indexCut(cut);
  }

  private indexCut(cut: PathCut | BenchCut) {
    if ("x0" in cut) {
      const b = bounds(cut, cut, BENCH_REACH);
      const i0 = pathTile(b.x0), i1 = pathTile(b.x1);
      const j0 = pathTile(b.z0), j1 = pathTile(b.z1);
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) (this.pathTiles[j * TILES + i] ??= []).push(cut);
      return;
    }
    // Index the swept strip, not its full bounding box, so diagonal paths stay local too.
    const { x: ax, z: az, dx, dz } = cut, bx = ax + dx, bz = az + dz;
    const r = cut.radius + PATH_FEATHER;
    const i0 = pathTile(Math.min(ax, bx) - r), i1 = pathTile(Math.max(ax, bx) + r);
    const j0 = pathTile(Math.min(az, bz) - r), j1 = pathTile(Math.max(az, bz) + r);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const x = (i + 0.5) * TILE - ax, z = (j + 0.5) * TILE - az;
      const t = Math.max(0, Math.min(1, (x * dx + z * dz) * cut.invLengthSq));
      if (Math.hypot(x - t * dx, z - t * dz) > r + TILE * Math.SQRT1_2) continue;
      (this.pathTiles[j * TILES + i] ??= []).push(cut);
    }
  }
  setLevel(x: number, z: number, l: number) {
    if (x < 0 || z < 0 || x >= N || z >= N) return;
    this.heights[z * N + x] = Math.max(0, Math.min(MAX_LEVEL, Math.round(l)));
  }

  /** Smooth (cubic B-spline) level field: organic contours instead of square cells. */
  field(x: number, z: number, baseTerrain = false) {
    const fx = x - 0.5, fz = z - 0.5;
    const i0 = Math.floor(fx), j0 = Math.floor(fz);
    bspline(fx - i0, _bx);
    bspline(fz - j0, _bz);
    let L = 0;
    for (let b = 0; b < 4; b++) {
      let row = 0;
      for (let a = 0; a < 4; a++) row += _bx[a] * (baseTerrain ? this.baseLevel(i0 - 1 + a, j0 - 1 + b) : this.level(i0 - 1 + a, j0 - 1 + b));
      L += row * _bz[b];
    }
    return L;
  }
  /** Continuous surface: flat terraces joined by steep risers, so cliffs read as stepped sandstone strata. */
  private terraceHeight(x: number, z: number, baseTerrain: boolean) {
    const L = this.field(x, z, baseTerrain);
    const base = Math.floor(L + 1e-6);
    return levelY(base + sstep(0.3, 0.7, L - base));
  }
  /** Includes grotto carving but ignores paths and house benches. */
  uncutHeight(x: number, z: number) { return this.terraceHeight(x, z, false); }
  height(x: number, z: number, baseTerrain = false) {
    if (baseTerrain) return this.terraceHeight(x, z, true);
    return this.applyPathCuts(x, z, this.uncutHeight(x, z));
  }
  /** What the ground looks like at (x,z): over a grotto the vault's cliff is shown uncarved, and cut where the shell rises out of it. */
  visibleSurface(x: number, z: number): { y: number; kind: number } {
    let y = this.height(x, z), kind = 0;
    for (const v of this.vaults) {
      const dx = x - v.x, dz = z - v.z, lx = dx * v.c + dz * v.s, lz = -dx * v.s + dz * v.c, { a, T, D } = v.g;
      if (lz > 1 || lz < -D - 3 || Math.abs(lx) > a + T + 3) continue;
      if (lz > -0.05) { if (Math.abs(lx) < a + 0.5 * T && !kind) kind = 2; continue; }
      const o = this.applyPathCuts(x, z, this.height(x, z, true));
      if (o <= y + 1e-3) continue;
      if (lz >= -D - 0.2 && o - WATER_Y < grottoDome(v.g, lx, lz)) { if (kind !== 3) kind = 1; continue; }
      kind = 3; y = Math.max(y, o);
    }
    return { y, kind };
  }
  visibleHeight(x: number, z: number) {
    return this.vaults.length ? this.visibleSurface(x, z).y : this.height(x, z);
  }
  /** Also used on the restored cliff above a grotto. Each cut can only lower the original surface. */
  applyPathCuts(x: number, z: number, surface: number) {
    if (!this.pathTiles.length) return surface;
    const cuts = this.pathTiles[pathTile(z) * TILES + pathTile(x)];
    if (!cuts) return surface;
    let y = surface;
    for (const c of cuts) {
      if ("x0" in c) {
        if (c.y >= y) continue;
        const q = houseLocal(c, x, z);
        const d = Math.max(c.x0 - q.x, q.x - c.x1, c.z0 - q.z, q.z - c.z1);
        if (d <= BENCH_MARGIN) y = c.y;
        else if (d < BENCH_REACH) y = Math.min(y, c.y + sstep(BENCH_MARGIN, BENCH_REACH, d) * (surface - c.y));
        continue;
      }
      const dx = x - c.x, dz = z - c.z;
      const t = Math.max(0, Math.min(1, (dx * c.dx + dz * c.dz) * c.invLengthSq));
      const grade = Math.max(0, Math.min(1, (t - c.start) / (c.end - c.start)));
      const cap = c.y + grade * c.dy;
      if (cap >= y) continue;
      const u = dx - t * c.dx, v = dz - t * c.dz, d2 = u * u + v * v;
      if (d2 <= c.radius * c.radius) y = cap;
      else if (d2 < (c.radius + PATH_FEATHER) ** 2) {
        const fade = pathFade(c.radius, Math.sqrt(d2));
        y = Math.min(y, cap + fade * (surface - cap));
      }
    }
    return y;
  }
  isWater(x: number, z: number) { return this.height(x, z) < WATER_Y - 0.02; }

  paintAt(x: number, z: number, ch: number) {
    const i = Math.floor(x), j = Math.floor(z);
    if (i < 0 || j < 0 || i >= N || j >= N) return 0;
    return this.paint[(j * N + i) * 4 + ch] / 255;
  }

  // ---------- walkway helpers ----------
  edgesOf(nodeId: string) { return this._edges.of(nodeId); }
  splitEdge(id: string, node: WalkNode): [WalkEdge, WalkEdge] {
    const e = this.edges.get(id);
    if (!e || !this.nodes.has(e.a) || !this.nodes.has(e.b) || !this.nodes.has(node.id) || node.id === e.a || node.id === e.b) throw new Error("Invalid edge split");
    const a = { ...e, id: uid("e"), b: node.id }, b = { ...e, id: uid("e"), a: node.id };
    this.edges.delete(id); this.edges.set(a.id, a); this.edges.set(b.id, b);
    return [a, b];
  }
  removeNode(id: string) {
    for (const e of this.edgesOf(id)) this.edges.delete(e.id);
    this.nodes.delete(id);
  }
  /** drop nodes with no edges and no landing */
  pruneNodes() { for (const n of [...this.nodes.values()]) if (!this.edgesOf(n.id).length && n.pad <= 0) this.nodes.delete(n.id); }

  houseAt(px: number, pz: number, margin = 0): House | undefined {
    for (const h of this.houses.values()) {
      const { x, z } = houseLocal(h, px, pz);
      if (h.volumes.some(v => x > v.x0 - margin && x < v.x1 + margin && z > v.z0 - margin && z < v.z1 + margin)) return h;
    }
    return undefined;
  }
  footprintFree(x0: number, z0: number, x1: number, z1: number, except?: House, minSize = 1, roofReach = 0.55, candidate: Framed = except ?? {}) {
    const rect = { x0, z0, x1, z1 }, b = bounds(candidate, rect);
    if (!validFrame(candidate) || x0 < 0 || z0 < 0 || x1 > N || z1 > N || b.x0 < 0.5 || b.z0 < 0.5 || b.x1 > N - 0.5 || b.z1 > N - 0.5 || x1 - x0 < minSize || z1 - z0 < minSize) return false;
    const box = houseBox(candidate, rect);
    for (const h of this.houses.values()) {
      if (except && (h === except || h.id === except.id)) continue;
      for (const v of h.volumes) if (roofBoxesOverlap(box, (x1 - x0) / 2 - 0.01, (z1 - z0) / 2 - 0.01,
        houseBox(h, v), (v.x1 - v.x0) / 2, (v.z1 - v.z0) / 2)) return false;
    }
    for (const p of this.props.values()) if (isLandmark(p.type)) {
      if (isShop(p.type) && shopHouseOverlap(p, rect, roofReach, candidate)) return false;
      for (const [px, pz] of landmarkSamples(p)) {
        const { x, z } = houseLocal(candidate, px, pz);
        if (x > x0 - 0.25 && x < x1 + 0.25 && z > z0 - 0.25 && z < z1 + 0.25) return false;
      }
      if (p.type === "grotto") for (const [px, pz] of quaySamples(p)) {
        const { x, z } = houseLocal(candidate, px, pz);
        if (x > x0 - 0.1 && x < x1 + 0.1 && z > z0 - 0.1 && z < z1 + 0.1) return false;
      }
      if (p.type === "hull") {
        const { landing, stair } = hullAccessFootprint(p);
        const l = houseLocal(candidate, landing.x, landing.z);
        if (l.x > x0 - 0.5 && l.x < x1 + 0.5 && l.z > z0 - 0.5 && l.z < z1 + 0.5) return false;
        const s = houseLocal(candidate, stair.x, stair.z);
        if (s.x > x0 - 0.2 && s.x < x1 + 0.2 && s.z > z0 - 0.2 && s.z < z1 + 0.2) return false;
      }
    }
    return true;
  }

  clear() {
    this.houses.clear(); this.nodes.clear(); this.edges.clear(); this.props.clear();
    this.rebuildCarving(); this.paint.fill(0); this.version++;
  }

  // ---------- serialisation ----------
  save(clone = true) { return encodeWorld(this, clone); }
  load(input: unknown, clone = true) {
    const s = decodeWorld(input, clone);
    this.heights.set(s.heights); this.paint.set(s.paint);
    this.houses = s.houses; this.nodes = s.nodes; this.edges = s.edges; this.props = s.props;
    this.rebuildCarving();
    this.version++;
  }
}
