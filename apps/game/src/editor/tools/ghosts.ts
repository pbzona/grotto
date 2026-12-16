import * as THREE from "three/webgpu";
import type { App } from "../app.ts";
import { N, WATER_Y, housePoint, type WalkNode, type World } from "../../model/world.ts";
import { MeshBuilder, type V3 } from "../../geometry/mesh.ts";
import { PASSAGE_CLEAR, passages } from "../../model/passages.ts";
import type { Foot, Selection } from "./types.ts";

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
      if (p.edge !== edge.id && p.continuation !== edge.id) continue;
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

/** Owns the ghost, x-ray ghost, and footprint meshes added to the scene. */
export class GhostView {
  readonly ghost: THREE.Mesh;
  readonly ghostBad: THREE.Mesh;
  readonly ghostX: THREE.Mesh;
  readonly ghostBadX: THREE.Mesh;
  readonly foot: THREE.Mesh;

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
    const prev = new Set([this.ghost, this.ghostBad, this.ghostX, this.ghostBadX, this.foot].map(m => m.geometry));
    const show = (m: THREE.Mesh, on: boolean, geo: THREE.BufferGeometry | null) => { if (on && geo) { m.geometry = geo; m.visible = true; } else m.visible = false; };
    show(this.ghost, !bad, g); show(this.ghostX, !bad, g);
    show(this.ghostBad, bad, g); show(this.ghostBadX, bad, g);
    show(this.foot, !!(foot && g), foot && g ? footprintGeometry(this.app.world, foot) : null);
    this.foot.material = bad ? this.app.d.mats.footBad : this.app.d.mats.footOk;
    const now = new Set([this.ghost, this.ghostBad, this.ghostX, this.ghostBadX, this.foot].map(m => m.geometry));
    for (const old of prev) if (!now.has(old)) old.dispose();
  }
}
