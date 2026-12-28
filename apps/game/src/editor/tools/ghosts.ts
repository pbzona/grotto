import * as THREE from "three/webgpu";
import type { App } from "../app.ts";
import { DECK_Y, N, WATER_Y, housePoint, type House, type Prop, type WalkNode, type World } from "../../model/world.ts";
import { QUAY_HALF, grottoTies } from "../../model/grotto.ts";
import { hullAccess } from "../../model/hull-access.ts";
import { houseLayout } from "../../model/house-model.ts";
import { isGreenery } from "../../model/shop-rules.ts";
import { landingRadius } from "../../model/walk-profile.ts";
import { PROP_INFO, propRadius, surfaceAt } from "../../model/prop-rules.ts";
import type { Fit } from "../../model/placement.ts";
import { MeshBuilder, type V3 } from "../../geometry/mesh.ts";
import { buildHouse, type HouseBuild } from "../../geometry/houses.ts";
import { buildWalkPreview } from "../../geometry/walks.ts";
import { buildOneProp } from "../../geometry/props.ts";
import { boatFreeboard, buildBoat } from "../../geometry/boats.ts";
import { PASSAGE_CLEAR, passages } from "../../model/passages.ts";
import { houseOutline, landmarkOutline, type Foot, type Selection, type WalkPlan } from "./types.ts";
import { FEEL, RefusalPulse, reducedMotion } from "../../feel.ts";

/** Same raised pin and halo for either direction of a house/walkway connection. */
export function drawSnapMarker(mb: MeshBuilder, p: Pick<WalkNode, "x" | "y" | "z">, radius: number) {
  const ring: V3[] = [];
  for (let i = 0; i <= 32; i++) {
    const angle = i / 32 * Math.PI * 2;
    ring.push([p.x + Math.cos(angle) * radius, p.y + 0.12, p.z + Math.sin(angle) * radius]);
  }
  mb.paint([0.3, 1, 0.85], 0);
  mb.tube(ring, 0.05, 5);
  mb.cyl(p.x, p.z, p.y + 0.14, p.y + 0.51, 0.02, 0.18, 6);
  mb.cyl(p.x, p.z, p.y + 0.51, p.y + 0.63, 0.18, 0.02, 6);
}

/** Everything a removal would take, as its own triangles lifted a hair off their surfaces so a tint can lie over them. */
export function removalGeometry(app: App, s: Selection): THREE.BufferGeometry | null {
  const r = app.ops.removalOf(s); if (!r) return null;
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
  take(app.structures);
  for (const b of app.boats) take(b.mesh);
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

/** Use the see-through footprint tint so the far exit shows through the uncut wall. */
export function portalMarkers(graph: World, start: string, end: string) {
  const marks: V3[][] = [];
  const edge = graph.edgesOf(start).find(e => e.a === end || e.b === end);
  if (!edge) return marks;
  for (const h of graph.houses.values()) {
    if (h.volumes.length < 2) continue;
    for (const [vi, p] of passages(graph, h)) {
      if (p.edge !== edge.id && !p.edges?.includes(edge.id)) continue;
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
export function footprintGeometry(w: World, f: Foot) {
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
  const y = (x: number, z: number) => fixed ?? Math.max(w.visibleHeight(Math.min(N, Math.max(0, x)), Math.min(N, Math.max(0, z))), WATER_Y) + 0.06;
  mb.tube(pts.map(([x, z]) => [x, y(x, z), z] as [number, number, number]), 0.035, 4);
  return mb.toGeometry();
}

export interface GhostResult { geo: THREE.BufferGeometry; foot: Foot; snapped: boolean }

export function buildHouseGhost(live: World, preview: World, house: House, dock: WalkNode | null): GhostResult {
  const mb = new MeshBuilder();
  const out: HouseBuild = { mb, lights: [], anchors: [], foam: [] };
  buildHouse(preview, house, out);
  if (dock) { buildWalkPreview(live, preview, mb); drawSnapMarker(mb, dock, 0.52); }
  const v = house.volumes[0];
  return {
    geo: mb.toGeometry(),
    foot: { poly: houseOutline(house, v), y: houseLayout(preview, house).base + 0.03 },
    snapped: !!dock,
  };
}

export function buildLandmarkGhost(w: World, prop: Prop, fit: Fit): GhostResult {
  const mb = new MeshBuilder();
  buildOneProp(fit.boarding?.graph ?? w, mb, prop, { lights: [], foam: [] });
  if (fit.boarding) {
    buildWalkPreview(w, fit.boarding.graph, mb);
    drawSnapMarker(mb, fit.boarding.join, 0.52);
  }
  return { geo: mb.toGeometry(), foot: { poly: landmarkOutline(prop) }, snapped: !!fit.boarding };
}

export function buildPropGhost(app: App, p: Prop): GhostResult {
  const w = app.world;
  if (PROP_INFO[p.type].water) {
    const b = buildBoat(p, app.d.mats.ghost);
    const g = b.mesh.geometry;
    g.applyMatrix4(new THREE.Matrix4().makeRotationY(-p.rot).setPosition(p.x, WATER_Y + boatFreeboard(p.type), p.z));
    return { geo: g, foot: { circle: [p.x, p.z, PROP_INFO[p.type].r * 0.8] }, snapped: false };
  }
  const mb = new MeshBuilder();
  buildOneProp(w, mb, p, { lights: [], foam: [] });
  // on a walkway the ring lies on its boards, not on the ground or sea beneath
  const top = surfaceAt(w, p.x, p.z), raised = !isGreenery(p.type) && top > Math.max(w.visibleHeight(p.x, p.z), WATER_Y) + 0.05;
  return { geo: mb.toGeometry(), foot: { circle: [p.x, p.z, propRadius(p)], y: raised ? top + 0.06 : undefined }, snapped: false };
}

export function buildWalkGhost(
  w: World,
  params: {
    a: WalkNode | null;
    b: WalkNode;
    from: WalkPlan | null;
    target: WalkPlan;
    width: number;
    span: boolean;
    bypassSnap: boolean;
    preview: { graph: World; start: WalkNode; end: WalkNode } | null;
  },
): GhostResult {
  const { a, b, from, target, width, span, bypassSnap, preview } = params;
  const mb = new MeshBuilder();
  let snapped = false;
  const mark = (p: Pick<WalkNode, "x" | "y" | "z">, radius: number) => { drawSnapMarker(mb, p, radius); snapped = true; };
  mb.paint([1, 1, 1], 0);
  // Show tie points only while the corresponding magnets are active.
  if (!bypassSnap) for (const p of w.props.values()) {
    if (p.type === "hull") mark(hullAccess(w, p).landing, 0.45);
    if (p.type !== "grotto") continue;
    const c = Math.cos(p.rot), s = Math.sin(p.rot);
    for (const t of grottoTies(p)) {
      const k = QUAY_HALF + 0.12, sq: [number, number, number][] = [];
      for (const [lx, lz] of [[-k, -k], [k, -k], [k, k], [-k, k], [-k, -k]]) sq.push([t.x + lx * c - lz * s, DECK_Y + 0.12, t.z + lx * s + lz * c]);
      mb.tube(sq, target.snap === "quay" && Math.hypot(b.x - t.x, b.z - t.z) < 0.01 ? 0.05 : 0.025, 4);
    }
  }
  if (preview) buildWalkPreview(w, preview.graph, mb);
  else if (span && a) {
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
  const tip = preview ? preview.end : b;
  if (span && a) endpoint(preview ? preview.start : a);
  endpoint(tip);
  const r = target.snap === "quay" ? QUAY_HALF * 1.2 : target.kind === "node" ? landingRadius(w, b) + 0.3
    : target.snap ? 0.85 : b.pad || width / 2;
  if (from?.snap && a) mark(preview ? preview.start : a, 0.52);
  if (target.snap) mark(tip, r + 0.16);
  const portals = preview ? portalMarkers(preview.graph, preview.start.id, preview.end.id) : undefined;
  return { geo: mb.toGeometry(), foot: { circle: [b.x, b.z, r], y: tip.y + 0.1, portals }, snapped };
}

/** Owns the ghost, x-ray ghost, and footprint meshes added to the scene. */
export class GhostView {
  readonly ghost: THREE.Mesh;
  readonly ghostBad: THREE.Mesh;
  readonly ghostX: THREE.Mesh;
  readonly ghostBadX: THREE.Mesh;
  readonly foot: THREE.Mesh;
  private refusal = new RefusalPulse();
  private pulsing = false;

  constructor(private app: App) {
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
    app.d.scene.add(this.ghostX, this.ghostBadX, this.ghost, this.ghostBad, this.foot);
  }

  set(g: THREE.BufferGeometry | null, bad = false, foot?: Foot) {
    // never hand these meshes an empty geometry: node materials would compile against missing attributes
    this.refusal.clear(); this.pulsing = false;
    const prev = new Set([this.ghost, this.ghostBad, this.ghostX, this.ghostBadX, this.foot].map(m => m.geometry));
    const show = (m: THREE.Mesh, on: boolean, geo: THREE.BufferGeometry | null) => {
      m.position.set(0, 0, 0); m.rotation.set(0, 0, 0); m.scale.set(1, 1, 1);
      if (on && geo) { m.geometry = geo; m.visible = true; } else m.visible = false;
    };
    show(this.ghost, !bad, g); show(this.ghostX, !bad, g);
    show(this.ghostBad, bad, g); show(this.ghostBadX, bad, g);
    show(this.foot, !!(foot && g), foot && g ? footprintGeometry(this.app.world, foot) : null);
    this.foot.material = bad ? this.app.d.mats.footBad : this.app.d.mats.footOk;
    const now = new Set([this.ghost, this.ghostBad, this.ghostX, this.ghostBadX, this.foot].map(m => m.geometry));
    for (const old of prev) if (!now.has(old)) old.dispose();
  }

  /** Brief non-intrusive pulse on an invalid ghost so blocked clicks always answer immediately. */
  pulseRefusal(nowMs = performance.now()): boolean {
    if (!FEEL.switches.refusalPulse || reducedMotion()) return false;
    const ok = this.refusal.trigger(nowMs, FEEL.refusalPulseMs, FEEL.refusalCooldownMs);
    if (ok) this.pulsing = true;
    return ok;
  }

  tick(nowMs = performance.now()) {
    if (!this.pulsing) return;
    const amt = this.refusal.amount(nowMs);
    const lift = amt * FEEL.refusalPulseScale * 2.5;
    for (const m of [this.ghostBad, this.ghostBadX]) m.position.y = lift;
    if (amt <= 0) this.pulsing = false;
  }

  follow(target: THREE.Object3D) {
    for (const m of [this.ghostBad, this.ghostBadX]) {
      m.position.copy(target.position);
      m.rotation.copy(target.rotation);
      m.scale.copy(target.scale);
    }
  }
}
