import * as THREE from "three/webgpu";
import { WATER_Y, type Prop } from "../model/world.ts";
import { MeshBuilder, M, hexRGB, rng, add, scl, lerp3, type V3 } from "./mesh.ts";

/** Lofted hull: shared by boats and the beached tavern. Returns nothing; draws outer + inner shell + gunwale. */
/** A depth-only lid across the hull at the waterline: drawn after the boat but before the water, it keeps the sea out of the hull. */
const hullMaskMat = (() => { const m = new THREE.MeshBasicNodeMaterial(); m.colorWrite = false; return m; })();
/** Half-width outline of the hull's waterplane at height y, bow to stern. */
function waterplane(len: number, wid: number, dep: number, y: number) {
  const NL = 24, pts: [number, number][] = [];
  for (let i = 0; i <= NL; i++) {
    const t = i / NL * 2 - 1;
    const hwid = wid / 2 * Math.pow(Math.max(0, 1 - (t > 0 ? t * t : t * t * 0.55)), 0.55);
    const d = dep * (1 - 0.25 * t * t);
    const sheer = 0.12 * t * t * dep / 0.35;
    const sN = (sheer - y) / d;
    pts.push([hwid * 0.97 * Math.sqrt(Math.max(0, 1 - sN * sN)), t * len / 2]);
  }
  return pts;
}
/** Floorboards laid across the hull at height y, for boats baked into a
 *  merged mesh where a depth-only mask can't go: they hide the sea inside. */
export function hullFloor(mb: MeshBuilder, len: number, wid: number, dep: number, y: number) {
  const pts = waterplane(len, wid, dep, y), up: V3 = [0, 1, 0];
  for (let i = 0; i < pts.length - 1; i++) {
    const [x0, z0] = pts[i], [x1, z1] = pts[i + 1];
    mb.quad([[-x0, y, z0], [x0, y, z0], [x1, y, z1], [-x1, y, z1]], up);
  }
}
const hullMaskGeos = new Map<string, THREE.BufferGeometry>();
function hullMask(len: number, wid: number, dep: number, y: number): THREE.Mesh {
  const key = `${len},${wid},${dep},${y}`;
  let g = hullMaskGeos.get(key);
  if (!g) {
    const NL = 24, pts = waterplane(len, wid, dep, y);
    const pos: number[] = [];
    for (let i = 0; i < NL; i++) {
      const [x0, z0] = pts[i], [x1, z1] = pts[i + 1];
      pos.push(-x0, y, z0, x1, y, z1, x0, y, z0, -x0, y, z0, -x1, y, z1, x1, y, z1); // wound to face up
    }
    g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    hullMaskGeos.set(key, g);
  }
  const m = new THREE.Mesh(g, hullMaskMat);
  m.renderOrder = 1; m.castShadow = false; m.receiveShadow = false;
  return m;
}
/** Inner half-width of the lofted hull at station z and height y (same section as `hull`, 0 outside it). */
function hullHalfWidth(len: number, wid: number, dep: number, z: number, y: number) {
  const t = Math.max(-1, Math.min(1, z / (len / 2)));
  const hwid = wid / 2 * Math.pow(Math.max(0, 1 - (t > 0 ? t * t : t * t * 0.55)), 0.55);
  const d = dep * (1 - 0.25 * t * t);
  const sN = (0.12 * t * t * dep / 0.35 - y) / d;
  return hwid * Math.sqrt(Math.max(0, 1 - sN * sN));
}
/** A plank slab from y0 to y1 between stations z0..z1, its outline following the inside of the hull (optionally capped at maxHw). */
export function hullDeck(mb: MeshBuilder, len: number, wid: number, dep: number, y0: number, y1: number, z0: number, z1: number, maxHw = Infinity, inset = 0.04) {
  const n = Math.max(4, Math.ceil((z1 - z0) / 0.4));
  const st = Array.from({ length: n + 1 }, (_, i) => {
    const z = z0 + (i / n) * (z1 - z0);
    return [z, Math.max(0, Math.min(maxHw, hullHalfWidth(len, wid, dep, z, y0) - inset, hullHalfWidth(len, wid, dep, z, y1) - inset))] as const;
  });
  for (let i = 0; i < n; i++) {
    const [za, wa] = st[i], [zb, wb] = st[i + 1];
    mb.quad([[-wa, y1, za], [wa, y1, za], [wb, y1, zb], [-wb, y1, zb]], [0, 1, 0]);
    mb.quad([[-wa, y0, za], [wa, y0, za], [wb, y0, zb], [-wb, y0, zb]], [0, -1, 0]);
    for (const sg of [-1, 1]) mb.quad([[sg * wa, y0, za], [sg * wb, y0, zb], [sg * wb, y1, zb], [sg * wa, y1, za]], [sg, 0, 0]);
  }
  for (const [[z, w], sg] of [[st[0], -1], [st[n], 1]] as const) if (w > 0) mb.quad([[-w, y0, z], [w, y0, z], [w, y1, z], [-w, y1, z]], [0, 0, sg]);
}
export function hull(mb: MeshBuilder, len: number, wid: number, dep: number, paint: V3, inner: V3, stripe?: V3) {
  const NL = 12, NA = 7;
  const ring = (i: number): V3[] => {
    const t = i / NL * 2 - 1; // -1 stern .. 1 bow
    const hwid = wid / 2 * Math.pow(Math.max(0, 1 - (t > 0 ? t * t : t * t * 0.55)), 0.55);
    const d = dep * (1 - 0.25 * t * t);
    const sheer = 0.12 * t * t * dep / 0.35;
    const pts: V3[] = [];
    for (let k = 0; k <= NA; k++) {
      const th = (k / NA) * Math.PI;
      pts.push([Math.cos(th) * hwid, -Math.sin(th) * d + sheer, t * len / 2]);
    }
    return pts;
  };
  const rings = Array.from({ length: NL + 1 }, (_, i) => ring(i));
  // Inset the inner planking slightly toward the hull interior so it never z-fights the outer shell on DoubleSide.
  const insetPt = (p: V3): V3 => [p[0] * 0.96, p[1] + 0.015, p[2] * 0.992];
  for (let i = 0; i < NL; i++) for (let k = 0; k < NA; k++) {
    const a = rings[i][k], b = rings[i][k + 1], c = rings[i + 1][k + 1], d = rings[i + 1][k];
    const mid = lerp3(lerp3(a, b, 0.5), lerp3(c, d, 0.5), 0.5);
    const out: V3 = [mid[0], mid[1] + dep * 0.6, 0];
    const top = k === 0 || k === NA - 1;
    mb.paint(stripe && top ? stripe : paint, M.plank);
    mb.quad([a, b, c, d], out, [[a[2], a[1] * 1.0 + k * 0.2], [b[2], b[1] + (k + 1) * 0.2], [c[2], c[1] + (k + 1) * 0.2], [d[2], d[1] + k * 0.2]]);
    mb.paint(inner, M.plank);
    mb.quad([insetPt(a), insetPt(b), insetPt(c), insetPt(d)], scl(out, -1));
  }
  // transom at the stern
  mb.paint(paint, M.plank);
  const st = rings[0];
  for (let k = 0; k < NA; k++) mb.tri([[0, st[0][1], st[0][2]], st[k], st[k + 1]], [0, 0, -1]);
  mb.paint(inner, M.plank); // the transom seen from inside the boat
  for (let k = 0; k < NA; k++) mb.tri([[0, st[0][1], st[0][2] + 0.02], [st[k][0], st[k][1], st[k][2] + 0.02], [st[k + 1][0], st[k + 1][1], st[k + 1][2] + 0.02]], [0, 0, 1]);
  mb.paint(hexRGB("#6b4a33"), M.plank);
  for (const side of [0, NA]) mb.tube(rings.map(rr => [rr[side][0], rr[side][1] + 0.02, rr[side][2]] as V3), 0.035, 4);
}

// ---------- boats: separate bobbing meshes ----------
/** x/z/rot is where the boat is shown (the voyage moves it); vis shrinks it away when it has to vanish. */
export interface Boat { id: string; mesh: THREE.Mesh; phase: number; x: number; z: number; rot: number; big: boolean; vis: number; moving: boolean }
/** Hulls are built with the gunwale at y≈0 and the keel below; lift them so about half the hull rides above the water. */
/** Lofted hull dimensions shared by boat geometry and water reflections. */
export const BOAT_DIMS = {
  rowboat: { len: 1.9, wid: 0.78, dep: 0.3 },
  sloop: { len: 3.8, wid: 1.35, dep: 0.6 },
} as const;

export const boatFreeboard = (type: string) => type === "sloop" ? 0.32 : 0.17;
export function buildBoat(p: Prop, mat: THREE.Material): Boat {
  const mb = new MeshBuilder();
  mb.setOwner(`p:${p.id}`);
  const r = rng(p.seed);
  const cols = ["#3f8783", "#c0643f", "#e9dcbc", "#2e6a6c", "#d9a84e", "#86b3a4"];
  const paint = hexRGB(cols[Math.floor(r() * cols.length)]);
  const big = p.type === "sloop";
  const d = big ? BOAT_DIMS.sloop : BOAT_DIMS.rowboat;
  if (!big) {
    hull(mb, d.len, d.wid, d.dep, paint, hexRGB("#8a6a48"), hexRGB("#efe4cc"));
    mb.paint(hexRGB("#9c7b58"), M.plank);
    for (const z of [-0.45, 0.1, 0.5]) mb.box([-0.32, -0.08, z - 0.08], [0.32, -0.03, z + 0.08]);
    mb.paint(hexRGB("#b08a5e"), M.plank);
    for (const s of [-1, 1]) mb.beam([s * 0.3, 0.02, 0.05], [s * 0.75, -0.25, -0.75], [0, 1, 0], 0.025, 0.012);
  } else {
    hull(mb, d.len, d.wid, d.dep, paint, hexRGB("#8a6a48"), hexRGB("#efe4cc"));
    mb.paint(hexRGB("#9c7b58"), M.plank); mb.box([-0.55, -0.05, -1.4], [0.55, 0.02, 1.2]);
    mb.paint(hexRGB("#6b4a33"), M.plank); mb.cyl(0, 0.35, 0, 4.1, 0.06, 0.045, 7);
    mb.beam([0, 0.7, 0.35], [0, 0.72, -1.7], [1, 0, 0], 0.035, 0.035);
    mb.paint(hexRGB("#ece0c4"), M.cloth);
    const sail: V3[] = [[0, 4.0, 0.33], [0, 0.78, 0.33], [0.05, 0.78, -1.65]];
    for (let i = 0; i < 6; i++) {
      const t0 = i / 6, t1 = (i + 1) / 6;
      const a = lerp3(sail[0], sail[1], t0), b = lerp3(sail[0], sail[1], t1), c = lerp3(sail[0], sail[2], t1), d = lerp3(sail[0], sail[2], t0);
      const bel = (t: number): V3 => [0.18 * Math.sin(Math.PI * t) * t, 0, 0];
      const q: V3[] = [a, b, add(c, bel(t1)), add(d, bel(t0))];
      mb.quad(q, [1, 0, 0]);
    }
    mb.paint(hexRGB("#e0d2b2"), M.cloth);
    const jib: V3[] = [[0, 3.8, 0.38], [0, 0.4, 1.85], [0.02, 0.6, 0.45]];
    mb.tri(jib, [1, 0, 0]);
    mb.paint(hexRGB("#c96b43"), M.cloth);
    mb.tri([[0, 4.1, 0.35], [0, 3.92, 0.35], [0.02, 4.0, -0.35]], [1, 0, 0]);
  }
  const mesh = new THREE.Mesh(mb.toGeometry(), mat);
  mesh.castShadow = true; mesh.receiveShadow = true;
  mesh.rotation.order = "YXZ";   // heading first, then pitch and heel about the hull's own axes
  mesh.userData.owners = mb.owners; mesh.userData.triOwner = mb.triOwner;
  // keep the sea out of the hull: a depth-only lid a little above the waterline
  const fb = boatFreeboard(p.type);
  mesh.add(hullMask(d.len, d.wid, d.dep, -fb + (big ? 0.13 : 0.1)));
  return { id: p.id, mesh, phase: r() * 10, x: p.x, z: p.z, rot: p.rot, big, vis: 1, moving: false };
}
export function updateBoat(b: Boat, t: number) {
  const s = b.big ? 0.6 : 1;
  b.mesh.position.set(b.x, WATER_Y + (b.big ? boatFreeboard("sloop") : boatFreeboard("rowboat")) + Math.sin(t * 1.3 + b.phase) * 0.035 * s, b.z);
  // under way: bow lifts a touch and a sloop heels to the breeze
  const pitch = b.moving ? -0.03 : 0, heel = b.moving && b.big ? 0.09 : 0;
  b.mesh.rotation.set(pitch + Math.sin(t * 0.9 + b.phase) * 0.02 * s, -b.rot + Math.sin(t * 0.3 + b.phase) * 0.03, heel + Math.sin(t * 1.1 + b.phase * 1.7) * 0.05 * s);
  b.mesh.scale.setScalar(Math.max(0.001, b.vis));
  b.mesh.visible = b.vis > 0.001;
}
