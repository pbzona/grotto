import * as THREE from "three/webgpu";
import { WATER_Y, N, fbm, isLandmark, isGreenery, isShop, shopBase, landmarkSamples, type World, type Prop } from "./world.ts";
export { isGreenery } from "./world.ts";
import { MeshBuilder, M, hexRGB, rng, hsh, add, scl, lerp3, norm, sub, type V3 } from "./mesh.ts";
import type { Light, Anchor, Face } from "./houses.ts";
import { houseLayout, sideLine } from "./houses.ts";
import { FLOOR_H } from "./world.ts";
import { landingRadius, lanternPost, deckAt } from "./walks.ts";
import { buildHullTavern, buildGrotto, buildLighthouseBase } from "./landmarks.ts";
import { buildShop } from "./shops.ts";

/** Where a prop stands: the ground, or the deck of a walkway it sits on. */
export function surfaceAt(world: World, x: number, z: number) {
  return Math.max(world.height(Math.min(N, Math.max(0, x)), Math.min(N, Math.max(0, z))), deckAt(world, x, z));
}

/** Local points a prop stands on: posts for the lines, a small ring for heaps, the centre for the rest. */
function footSamples(type: string): [number, number][] {
  if (type === "laundry") return [[0, 0], [-0.9, 0], [0.9, 0]];
  if (type === "fruitGarland") return [[0, 0], [-0.85, 0], [0.85, 0]];
  if (type === "nets") return [[0, 0], [-0.85, 0], [0.85, 0]];
  if (type === "crates" || type === "barrels") return [[0, 0], [0.3, 0], [-0.3, 0], [0, 0.3], [0, -0.3]];
  return [[0, 0]];
}
/** A placed prop's base: the highest deck or ground under any of its feet, so a walkway built beneath lifts it. */
export function propBase(world: World, p: Prop) {
  const c = Math.cos(p.rot), s = Math.sin(p.rot), sc = p.scale ?? 1;
  let y = -Infinity;
  for (const [lx, lz] of footSamples(p.type)) y = Math.max(y, surfaceAt(world, p.x + (lx * c - lz * s) * sc, p.z + (lx * s + lz * c) * sc));
  return y;
}

/** Palm trunk shape from its seed and options (shared by the mesh and the walkway cover test). */
function palmShape(p: Prop) {
  const r = rng(p.seed);
  const h0 = 2.4 + r() * 1.2, lean0 = 0.4 + r() * 0.5;
  return { h: h0 * +(p.opts?.height ?? 1), lean: p.opts?.lean !== undefined ? +p.opts.lean : lean0 };
}
/** Would this palm's leaning trunk pass through a walkway deck? */
export function palmPierces(world: World, p: Prop) {
  const { h, lean } = palmShape(p), sc = p.scale ?? 1, c = Math.cos(p.rot), s = Math.sin(p.rot);
  const y0 = groundBase(world, p.x, p.z, 0.16 * sc);
  for (let i = 1; i <= 10; i++) {
    const t = i / 10, off = lean * t * t * sc, x = p.x + c * off, z = p.z + s * off, y = y0 + t * h * sc;
    for (const e of world.edges.values()) {
      const a = world.nodes.get(e.a), b = world.nodes.get(e.b); if (!a || !b) continue;
      const dx = b.x - a.x, dz = b.z - a.z, L2 = dx * dx + dz * dz || 1e-6;
      const u = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / L2));
      if (Math.hypot(a.x + dx * u - x, a.z + dz * u - z) > e.width / 2 + 0.15) continue;
      const dy = a.y + (b.y - a.y) * u;
      if (Math.abs(dy - y) < 0.35) return true;
    }
  }
  return false;
}

export interface PropBuild { lights: Light[]; foam: { x: number; z: number; r: number }[] }

export const PROP_INFO: Record<string, { label: string; water?: boolean; big?: boolean; r: number }> = {
  palm: { label: "Palm", r: 0.5 }, bougainvillea: { label: "Bougainvillea", r: 0.6 }, scrub: { label: "Scrub", r: 0.45 },
  rock: { label: "Rock", r: 0.5 }, barrels: { label: "Barrels", r: 0.45 }, crates: { label: "Crates", r: 0.5 },
  lantern: { label: "Lantern", r: 0.3 }, nets: { label: "Drying nets", r: 0.9 }, laundry: { label: "Laundry", r: 0.9 },
  crane: { label: "Crane", r: 0.8 }, fruitGarland: { label: "Fruit garland", r: 0.9 }, pennant: { label: "Vendor pennant", r: 0.5 },
  rowboat: { label: "Rowboat", water: true, r: 1.0 }, sloop: { label: "Sloop", water: true, r: 1.9 },
  hull: { label: "Hull tavern", big: true, r: 4.2 }, grotto: { label: "Sea grotto", big: true, r: 3.4 }, lighthouse: { label: "Lighthouse", big: true, r: 1.4 },
  market: { label: "Covered market", big: true, r: 2.7 }, boatyard: { label: "Boatyard", big: true, r: 3.3 }, bakery: { label: "Bakery", big: true, r: 2.4 },
};

/** Trees, shrubs and rocks are lesser objects: anything built over them hides them instead of being blocked. */
/** Is this greenery covered by a walkway, a house or a landmark? Then it isn't drawn (it comes back if that goes). */
export function greeneryHidden(world: World, p: Prop) {
  if (!isGreenery(p.type)) return false;
  const r = (p.type === "palm" ? 0.2 : 0.35) * (p.scale ?? 1);
  if (world.houseAt(p.x, p.z, r + 0.1)) return true;
  for (const n of world.nodes.values()) if (world.edgesOf(n.id).length && Math.hypot(n.x - p.x, n.z - p.z) < landingRadius(world, n) + r) return true;
  for (const e of world.edges.values()) {
    const a = world.nodes.get(e.a), b = world.nodes.get(e.b); if (!a || !b) continue;
    const dx = b.x - a.x, dz = b.z - a.z, L2 = dx * dx + dz * dz || 1e-6;
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / L2));
    if (Math.hypot(a.x + dx * t - p.x, a.z + dz * t - p.z) < e.width / 2 + r + 0.1) return true;
  }
  for (const o of world.props.values()) if (isLandmark(o.type) && landmarkSamples(o).some(([x, z]) => Math.hypot(x - p.x, z - p.z) < 0.55 + r)) return true;
  if (p.type === "palm" && palmPierces(world, p)) return true;
  return false;
}
/** Greenery stands on the ground (never on a deck), with its base sunk to the low side so nothing floats on a slope. */
export function groundBase(world: World, x: number, z: number, r: number) {
  let lo = world.height(Math.min(N, Math.max(0, x)), Math.min(N, Math.max(0, z)));
  for (let k = 0; k < 8; k++) lo = Math.min(lo, world.height(Math.min(N, Math.max(0, x + Math.cos(k * 0.785) * r)), Math.min(N, Math.max(0, z + Math.sin(k * 0.785) * r))));
  return lo - 0.06;
}

/** Static props merge into one mesh; boats are separate so they can bob. */
export function buildProps(world: World, mb: MeshBuilder, out: PropBuild) {
  for (const p of world.props.values()) {
    if (PROP_INFO[p.type]?.water || greeneryHidden(world, p)) continue;
    buildOneProp(world, mb, p, out);
  }
}
export function buildOneProp(world: World, mb: MeshBuilder, p: Prop, out: PropBuild) {
  {
    mb.setOwner(`p:${p.id}`);
    const y = p.type === "grotto" ? WATER_Y : isShop(p.type) ? shopBase(world, p) : isGreenery(p.type) ? groundBase(world, p.x, p.z, (p.type === "palm" ? 0.16 : 0.3) * (p.scale ?? 1)) : propBase(world, p);
    const c = Math.cos(p.rot), s = Math.sin(p.rot), sc = p.scale ?? 1;
    /** Local height of the surface under local point (lx, lz), relative to the base (<= 0): posts reach down to it. */
    foot = (lx: number, lz: number) => Math.min(0, (surfaceAt(world, p.x + (lx * c - lz * s) * sc, p.z + (lx * s + lz * c) * sc) - y) / sc);
    // build in local space (x right, z forward), rotate + translate
    mb.xf = (q: V3) => [p.x + (q[0] * c - q[2] * s) * sc, y + q[1] * sc, p.z + (q[0] * s + q[2] * c) * sc];
    const L: Light[] = [];
    if (p.type === "hull") { buildHullTavern(mb, world, p, L); out.lights.push(...L); mb.xf = null; return; }
    if (p.type === "grotto") buildGrotto(mb, world, p, L);
    else if (isShop(p.type)) buildShop(mb, world, p, L);
    else { if (p.type === "lighthouse") buildLighthouseBase(mb, world, p, y); propMesh(mb, p, L, out, y); }
    for (const l of L) { const w = mb.xf([l.x, l.y, l.z]); out.lights.push({ ...l, x: w[0], y: w[1], z: w[2] }); }
    mb.xf = null;
    if (p.type === "bougainvillea") climb(world, mb, p, y);
  }
}

export const CLIMB_REACH = 0.7;
/** The wall a bougainvillea planted beside a house can climb: nearest outside face within reach, not one shared with another volume. */
export function climbWall(world: World, p: Prop) {
  let best: { a: [number, number]; n: [number, number]; t: number; len: number; d: number; y0: number; y1: number } | null = null;
  for (const h of world.houses.values()) {
    let L: ReturnType<typeof houseLayout> | null = null;
    for (const v of h.volumes) {
      if ((v.kind ?? "room") !== "room") continue;
      for (let s = 0; s < 4; s++) {
        const { a, b, n } = sideLine(v, s);
        const len = Math.hypot(b[0] - a[0], b[1] - a[1]); if (len < 1) continue;
        const ux = (b[0] - a[0]) / len, uz = (b[1] - a[1]) / len;
        const d = (p.x - a[0]) * n[0] + (p.z - a[1]) * n[1];
        // only a shrub planted right against the boards, squarely in front of them
        if (d < 0.25 || d > CLIMB_REACH || (best && d >= best.d)) continue;
        const t = (p.x - a[0]) * ux + (p.z - a[1]) * uz;
        if (t < 0.35 || t > len - 0.35) continue;
        const tc = t;
        const fx = a[0] + ux * tc + n[0] * 0.15, fz = a[1] + uz * tc + n[1] * 0.15;
        if (world.houseAt(fx, fz, 0.05)) continue; // the face is against another room
        L ??= houseLayout(world, h);
        best = { a: [a[0] + ux * tc, a[1] + uz * tc], n, t: tc, len, d, y0: L.base, y1: L.base + Math.min(v.floors, 2) * FLOOR_H - 0.15 };
      }
    }
  }
  return best;
}

/** Stems run from the shrub to the wall and up it, leaves and flowers pressed flat against the boards. */
function climb(world: World, mb: MeshBuilder, p: Prop, ground: number) {
  const w = climbWall(world, p);
  if (!w || w.y0 - ground > 1.2) return;
  const r = rng(p.seed * 3.1 + 0.7);
  const [nx, nz] = w.n, ux = -nz, uz = nx;
  const at = (s: number, y: number, off = 0.07): V3 => [w.a[0] + ux * s + nx * off, y, w.a[1] + uz * s + nz * off];
  const top = Math.max(w.y0 + 0.8, w.y1 - r() * 0.5);
  const leaf = (c: V3, k: number): V3 => (nx ? [0.07, 0.17 * k, 0.2 * k] : [0.2 * k, 0.17 * k, 0.07]);
  mb.paint(hexRGB("#5b4630"), M.plank);
  for (let i = 0; i < 3; i++) {
    const s0 = (i - 1) * 0.25 + (r() - 0.5) * 0.2, h = top - (i === 1 ? 0 : 0.2 + r() * 0.4);
    const pts: V3[] = [[p.x + (r() - 0.5) * 0.2, ground + 0.25, p.z + (r() - 0.5) * 0.2], at(s0 * 0.6, Math.max(ground, w.y0) + 0.15)];
    for (let k = 1; k <= 4; k++) pts.push(at(s0 + Math.sin(k * 1.7 + i) * 0.18, Math.max(ground, w.y0) + 0.15 + (h - Math.max(ground, w.y0)) * k / 4, 0.05));
    mb.tube(pts, 0.025, 4);
  }
  const span = Math.max(0.2, Math.min(0.65, w.t - 0.15, w.len - w.t - 0.15)), y0 = Math.max(ground, w.y0) + 0.3;
  const n = Math.round(6 + (top - y0) * 3);
  for (let i = 0; i < n; i++) {
    const y = y0 + (top - y0) * (i / n) + r() * 0.2, s = (r() - 0.5) * 2 * span * (0.5 + 0.5 * (y - y0) / (top - y0 + 1e-3));
    mb.paint(hexRGB(i % 2 ? "#6c8743" : "#5d7a3c"), M.leaf); mb.blob(at(s, y, 0.1), leaf(at(s, y), 0.7 + r() * 0.4), r() * 99, 0);
    if (r() < 0.7) { mb.paint(hexRGB(["#c9577a", "#d36f8f", "#b84a6a", "#e08aa0"][i % 4]), M.leaf); mb.blob(at(s + (r() - 0.5) * 0.25, y + 0.08, 0.16), leaf(at(0, 0), 0.42), r() * 99, 0); }
  }
  // a spill over the top of the climb
  for (let i = 0; i < 3; i++) { const s = (r() - 0.5) * span * 1.6; mb.paint(hexRGB(["#c9577a", "#e08aa0", "#d36f8f"][i]), M.leaf); mb.blob(at(s, top + 0.05, 0.14), leaf(at(0, 0), 0.5), r() * 99, 0); }
}

let foot = (_lx: number, _lz: number) => 0;
/** A line strung between posts at ±h: a post that would hang far below the base (off the deck it stands on)
 *  slides inward until it finds the deck, shortening the line. Returns the new centre and scale along x. */
function lineSpan(h: number): [number, number] {
  const DROP = -0.45, MIN = 0.5;
  const slide = (from: number, to: number) => {
    if (foot(from, 0) >= DROP) return from;
    for (let i = 1; i <= 40; i++) { const x = from + (to - from) * i / 40; if (foot(x, 0) >= -0.1) return x; }
    return from;
  };
  const a = slide(-h, h), b = slide(h, -h);
  if (b - a < MIN) return [0, 1]; // too little deck to stand on: keep the long post
  return [(a + b) / 2, (b - a) / (2 * h)];
}
function propMesh(mb: MeshBuilder, p: Prop, L: Light[], out: PropBuild, y: number) {
  const r = rng(p.seed);
  switch (p.type) {
    case "palm": palm(mb, r, p); break;
    case "bougainvillea": {
      for (let i = 0; i < 4; i++) { mb.paint(hexRGB(i % 2 ? "#6c8743" : "#5d7a3c"), M.leaf); mb.blob([(r() - 0.5) * 0.6, 0.25 + r() * 0.35, (r() - 0.5) * 0.6], [0.35, 0.3, 0.35], r() * 99, 1); }
      for (let i = 0; i < 9; i++) { mb.paint(hexRGB(["#c9577a", "#d36f8f", "#b84a6a", "#e08aa0"][i % 4]), M.leaf); mb.blob([(r() - 0.5) * 0.9, 0.3 + r() * 0.55, (r() - 0.5) * 0.9], [0.16, 0.13, 0.16], r() * 99, 0); }
      break;
    }
    case "scrub": for (let i = 0; i < 3; i++) { mb.paint(hexRGB(["#7b8a4c", "#8e9656", "#6d7d45"][i]), M.leaf); mb.blob([(r() - 0.5) * 0.5, 0.15 + r() * 0.1, (r() - 0.5) * 0.5], [0.25, 0.2, 0.25], r() * 99, 0); } break;
    case "rock": mb.paint(hexRGB("#d9a36c"), M.rock); mb.blob([0, 0.15, 0], [0.5, 0.35, 0.42], r() * 99, 1); mb.blob([0.35, 0.05, 0.25], [0.25, 0.18, 0.22], r() * 99, 0); break;
    case "barrels": for (let i = 0; i < 3; i++) { const a = i * 2.1 + r(); barrel(mb, Math.cos(a) * 0.24, Math.sin(a) * 0.24, 0, r); } if (r() < 0.5) barrel(mb, 0, 0, 0.5, r); break;
    case "crates": {
      const cols = ["#9a7650", "#b08a5e", "#8a6a48"];
      mb.paint(hexRGB(cols[0]), M.plank); mb.box([-0.3, 0, -0.3], [0.2, 0.5, 0.2]);
      mb.paint(hexRGB(cols[1]), M.plank); mb.box([0.22, 0, -0.2], [0.6, 0.38, 0.18]);
      mb.paint(hexRGB(cols[2]), M.plank); mb.box([-0.22, 0.5, -0.24], [0.12, 0.84, 0.1]);
      mb.paint(hexRGB("#c9b48a"), M.cloth); mb.box([0.24, 0.38, -0.18], [0.58, 0.44, 0.16]);
      break;
    }
    case "lantern": lanternPost(mb, 0, 0, 0, { lights: L }); break;
    case "nets": {
      const [m, k] = lineSpan(0.85), X = (x: number) => m + x * k;
      mb.paint(hexRGB("#6b4a33"), M.plank);
      for (const x of [-0.85, 0.85]) mb.cyl(X(x), 0, foot(X(x), 0) - 0.04, 1.3, 0.05, 0.045, 6);
      mb.beam([X(-0.9), 1.25, 0], [X(0.9), 1.25, 0], [0, 0, 1], 0.035, 0.035);
      for (let j = 0; j < 2; j++) {
        const zz = j ? 0.06 : -0.06;
        const pts: V3[] = [];
        for (let i = 0; i <= 8; i++) { const t = i / 8; pts.push([X(-0.85 + 1.7 * t), 1.2 - 0.25 - Math.sin(Math.PI * t) * 0.25 - j * 0.1, zz]); }
        mb.paint(hexRGB(j ? "#5f6e57" : "#7a6a4e"), M.cloth);
        for (let i = 0; i < 8; i++) mb.quad([[pts[i][0], 1.22, zz], [pts[i + 1][0], 1.22, zz], pts[i + 1], pts[i]], [0, 0, j ? 1 : -1]);
        for (let i = 0; i < 8; i++) mb.quad([[pts[i][0], 1.22, zz], [pts[i + 1][0], 1.22, zz], pts[i + 1], pts[i]], [0, 0, j ? -1 : 1]);
      }
      for (let i = 0; i < 4; i++) { mb.paint(hexRGB(i % 2 ? "#e08a4a" : "#efe4cc"), M.plain); mb.blob([X(-0.6 + i * 0.4), 0.78 - Math.sin(Math.PI * (i + 1) / 5) * 0.2, 0.1], [0.07, 0.07, 0.07], i, 0); }
      break;
    }
    case "laundry": {
      const [m, k] = lineSpan(0.9), X = (x: number) => m + x * k;
      mb.paint(hexRGB("#6b4a33"), M.plank);
      for (const x of [-0.9, 0.9]) mb.cyl(X(x), 0, foot(X(x), 0) - 0.04, 1.5, 0.04, 0.035, 6);
      const rope: V3[] = []; for (let i = 0; i <= 10; i++) { const t = i / 10; rope.push([X(-0.9 + 1.8 * t), 1.42 - Math.sin(Math.PI * t) * 0.12, 0]); }
      mb.paint(hexRGB("#d8c8a8"), M.cloth); mb.tube(rope, 0.012, 4);
      const cloth = ["#e9dcbc", "#3f8783", "#c96b43", "#dca34e", "#9fb3c8", "#f1ead8"];
      for (let i = 0; i < 5; i++) {
        const t = 0.12 + i * 0.19, x = X(-0.9 + 1.8 * t), yy = 1.42 - Math.sin(Math.PI * t) * 0.12;
        const w = (0.14 + r() * 0.06) * k, hh = 0.25 + r() * 0.2;
        mb.paint(hexRGB(cloth[Math.floor(r() * cloth.length)]), M.cloth);
        mb.quad([[x - w, yy, 0], [x + w, yy, 0], [x + w, yy - hh, 0.02], [x - w, yy - hh, 0.02]], [0, 0, 1]);
        mb.quad([[x - w, yy, 0], [x + w, yy, 0], [x + w, yy - hh, 0.02], [x - w, yy - hh, 0.02]], [0, 0, -1]);
      }
      break;
    }
    case "fruitGarland": {
      const [mid, span] = lineSpan(0.85), X = (x: number) => mid + x * span;
      mb.paint(hexRGB("#6b4a33"), M.plank);
      for (const x of [-0.85, 0.85]) mb.cyl(X(x), 0, foot(X(x), 0) - 0.08, 1.8, 0.055, 0.05, 6);
      const rope: V3[] = [];
      for (let i = 0; i <= 8; i++) { const t = i / 8; rope.push([X(-0.85 + t * 1.7), 1.72 - Math.sin(Math.PI * t) * 0.13, 0]); }
      mb.paint(hexRGB("#c2a473"), M.cloth); mb.tube(rope, 0.016, 4);
      const fruit = ["#df9e49", "#bc654a", "#d4bb63", "#859950"][Math.floor(r() * 4)];
      for (let i = 0; i < 6; i++) {
        const t = (i + 1) / 7, x = X(-0.85 + 1.7 * t), y = 1.72 - Math.sin(Math.PI * t) * 0.13;
        mb.paint(hexRGB("#63804c"), M.leaf); mb.beam([x, y, 0], [x, y - 0.15, 0], [0, 0, 1], 0.012, 0.012);
        for (let k = 0; k < 3; k++) {
          mb.paint(hexRGB(k === 1 ? "#6c8743" : fruit), M.leaf);
          mb.blob([x + (k - 1) * 0.08 * span, y - 0.19 - (k % 2) * 0.06, (k % 2) * 0.08], [0.08, 0.1, 0.075], p.seed * 29 + i * 7 + k, 0);
        }
      }
      break;
    }
    case "pennant": {
      const palette = ["#bd654a", "#69918b", "#d4a44e", "#a5708d"], tint = Math.floor(r() * palette.length);
      mb.paint(hexRGB("#684b36"), M.plank); mb.cyl(0, 0, foot(0, 0) - 0.08, 2.45, 0.045, 0.035, 6);
      mb.paint(hexRGB(palette[tint]), M.cloth);
      for (const side of [-1, 1]) mb.tri([[0, 2.37, 0], [0.82, 2.21, side * 0.07], [0, 1.99, 0]], [0, 0, side]);
      mb.paint(hexRGB("#806047"), M.plank); mb.box([-0.29, 1.27, 0.06], [0.29, 1.69, 0.13]);
      mb.paint(hexRGB("#e9d6b4"), M.plain);
      if (tint % 2) mb.blob([0, 1.48, 0.15], [0.18, 0.085, 0.025], p.seed * 17, 0);
      else for (let k = 0; k < 5; k++) {
        const a = k * Math.PI * 2 / 5;
        mb.blob([Math.cos(a) * 0.09, 1.48 + Math.sin(a) * 0.09, 0.15], [0.06, 0.065, 0.025], p.seed * 17 + k, 0);
      }
      break;
    }
    case "crane": {
      mb.paint(hexRGB("#6b4a33"), M.plank);
      mb.cyl(0, 0, -0.1, 2.6, 0.1, 0.09, 8);
      mb.beam([0, 2.4, 0], [1.9, 2.5, 0], [0, 0, 1], 0.06, 0.07);
      mb.beam([0, 1.6, 0], [1.2, 2.45, 0], [0, 0, 1], 0.04, 0.04);
      mb.paint(hexRGB("#3b332c"), M.metal); mb.cyl(1.82, 0, 2.3, 2.45, 0.08, 0.08, 8);
      mb.paint(hexRGB("#b89a70"), M.cloth); mb.beam([1.82, 2.3, 0], [1.82, 1.1, 0], [0, 0, 1], 0.012, 0.012);
      mb.paint(hexRGB("#6f6048"), M.cloth); mb.blob([1.82, 0.85, 0], [0.32, 0.3, 0.3], 7, 1);
      mb.paint(hexRGB("#9a7650"), M.plank); mb.box([1.62, 0.62, -0.18], [2.0, 0.95, 0.16]);
      break;
    }
    case "lighthouse": lighthouse(mb, L); break;
  }
  void out;
}

export function barrel(mb: MeshBuilder, x: number, z: number, y0: number, r: () => number) {
  mb.paint(hexRGB(r() < 0.5 ? "#8a5f3c" : "#9c6e45"), M.plank);
  mb.cyl(x, z, y0, y0 + 0.24, 0.17, 0.2, 9, false); mb.cyl(x, z, y0 + 0.24, y0 + 0.48, 0.2, 0.17, 9, true);
  mb.paint(hexRGB("#3b332c"), M.metal);
  for (const hy of [0.07, 0.41]) mb.cyl(x, z, y0 + hy, y0 + hy + 0.03, 0.185 + (hy < 0.2 ? 0 : 0), 0.19, 9, false);
}

function palm(mb: MeshBuilder, r: () => number, p: Prop) {
  r(); r(); r();
  const { h, lean } = palmShape(p), dir = 0; // leans along local +x; the prop's rotation aims it
  const pts: V3[] = [];
  for (let i = 0; i <= 10; i++) { const t = i / 10; const off = lean * t * t; pts.push([Math.cos(dir) * off, t * h, Math.sin(dir) * off]); }
  for (let i = 0; i < 10; i++) { mb.paint(hexRGB(i % 2 ? "#8b7358" : "#7a6450"), M.plank); mb.tube([pts[i], pts[i + 1]], (t: number) => 0.13 - (i + t) * 0.006, 7); }
  const top = pts[10];
  mb.paint(hexRGB("#5c4a38"), M.plain); mb.blob(top, [0.16, 0.14, 0.16], 3, 0);
  const nf = 8 + Math.floor(r() * 3);
  for (let f = 0; f < nf; f++) {
    const a = (f / nf) * Math.PI * 2 + r() * 0.3, len = 1.3 + r() * 0.5, lift = 0.25 + r() * 0.3;
    const dx = Math.cos(a), dz = Math.sin(a);
    const spine: V3[] = [];
    for (let i = 0; i <= 6; i++) { const t = i / 6; spine.push(add(top, [dx * len * t, lift * t - 1.1 * t * t * t * len * 0.6, dz * len * t])); }
    const side: V3 = [-dz, 0, dx];
    mb.paint(hexRGB(f % 2 ? "#6f8a45" : "#809a4c"), M.leaf);
    for (let i = 0; i < 6; i++) {
      const w0 = Math.sin(Math.PI * (i / 6 * 0.9 + 0.05)) * 0.32, w1 = Math.sin(Math.PI * ((i + 1) / 6 * 0.9 + 0.05)) * 0.32;
      const a0 = spine[i], a1 = spine[i + 1];
      for (const sgn of [-1, 1]) {
        const q: V3[] = [a0, a1, add(add(a1, scl(side, sgn * w1)), [0, -0.1, 0]), add(add(a0, scl(side, sgn * w0)), [0, -0.1, 0])];
        mb.quad(q, [0, 1, 0]); mb.quad(q, [0, -1, 0]);
      }
    }
  }
  mb.paint(hexRGB("#6b5a3a"), M.plain);
  for (let i = 0; i < 3; i++) mb.blob(add(top, [(r() - 0.5) * 0.2, -0.15, (r() - 0.5) * 0.2]), [0.08, 0.08, 0.08], i, 0);
}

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
export function hullMask(len: number, wid: number, dep: number, y: number): THREE.Mesh {
  const NL = 24, pts = waterplane(len, wid, dep, y);
  const pos: number[] = [];
  for (let i = 0; i < NL; i++) {
    const [x0, z0] = pts[i], [x1, z1] = pts[i + 1];
    pos.push(-x0, y, z0, x1, y, z1, x0, y, z0, -x0, y, z0, -x1, y, z1, x1, y, z1); // wound to face up
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  const m = new THREE.Mesh(g, hullMaskMat);
  m.renderOrder = 1; m.castShadow = false; m.receiveShadow = false;
  return m;
}
/** Inner half-width of the lofted hull at station z and height y (same section as `hull`, 0 outside it). */
export function hullHalfWidth(len: number, wid: number, dep: number, z: number, y: number) {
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
  for (let i = 0; i < NL; i++) for (let k = 0; k < NA; k++) {
    const a = rings[i][k], b = rings[i][k + 1], c = rings[i + 1][k + 1], d = rings[i + 1][k];
    const mid = lerp3(lerp3(a, b, 0.5), lerp3(c, d, 0.5), 0.5);
    const out: V3 = [mid[0], mid[1] + dep * 0.6, 0];
    const top = k === 0 || k === NA - 1;
    mb.paint(stripe && top ? stripe : paint, M.plank);
    mb.quad([a, b, c, d], out, [[a[2], a[1] * 1.0 + k * 0.2], [b[2], b[1] + (k + 1) * 0.2], [c[2], c[1] + (k + 1) * 0.2], [d[2], d[1] + k * 0.2]]);
    mb.paint(inner, M.plank);
    mb.quad([a, b, c, d], scl(out, -1));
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

function lighthouse(mb: MeshBuilder, L: Light[]) {
  const h = 6.2;
  const bands = 5;
  for (let i = 0; i < bands; i++) {
    const y0 = (i / bands) * h, y1 = ((i + 1) / bands) * h;
    const r0 = 0.95 - 0.3 * (i / bands), r1 = 0.95 - 0.3 * ((i + 1) / bands);
    mb.paint(hexRGB(i % 2 ? "#c0643f" : "#f1ead8"), M.plaster);
    mb.cyl(0, 0, y0, y1, r0, r1, 14, false);
  }
  mb.paint(hexRGB("#b9a78b"), M.stone); mb.cyl(0, 0, -0.4, 0.5, 1.15, 1.1, 14);
  mb.paint(hexRGB("#3b332c"), M.metal); mb.cyl(0, 0, h, h + 0.12, 0.95, 0.95, 14);
  for (let k = 0; k < 14; k++) { const a = k / 14 * Math.PI * 2; mb.cyl(Math.cos(a) * 0.9, Math.sin(a) * 0.9, h + 0.12, h + 0.55, 0.02, 0.02, 4, false); }
  mb.paint(hexRGB("#fff0c8"), M.lamp); mb.cyl(0, 0, h + 0.12, h + 1.0, 0.45, 0.45, 10);
  mb.paint(hexRGB("#3b332c"), M.metal); mb.cyl(0, 0, h + 1.0, h + 1.1, 0.6, 0.6, 12);
  mb.paint(hexRGB("#c0643f"), M.tile); mb.cyl(0, 0, h + 1.1, h + 1.7, 0.6, 0.05, 12);
  mb.paint([0.2, 0.3, 0.33], M.glass);
  for (let i = 1; i < 4; i++) { const a = i * 2.1; const y = i * 1.4; mb.box([Math.cos(a) * 0.82 - 0.1, y, Math.sin(a) * 0.82 - 0.1], [Math.cos(a) * 0.82 + 0.1, y + 0.4, Math.sin(a) * 0.82 + 0.1]); }
  L.push({ x: 0, y: h + 0.5, z: 0, r: 5.5, i: 1.2 });
}

// ---------- boats: separate bobbing meshes ----------
/** x/z/rot is where the boat is shown (the voyage moves it); vis shrinks it away when it has to vanish. */
export interface Boat { id: string; mesh: THREE.Mesh; phase: number; x: number; z: number; rot: number; big: boolean; vis: number; moving: boolean }
/** Hulls are built with the gunwale at y≈0 and the keel below; lift them so about half the hull rides above the water. */
export const boatFreeboard = (type: string) => type === "sloop" ? 0.32 : 0.17;
export function buildBoat(p: Prop, mat: THREE.Material): Boat {
  const mb = new MeshBuilder();
  mb.setOwner(`p:${p.id}`);
  const r = rng(p.seed);
  const cols = ["#3f8783", "#c0643f", "#e9dcbc", "#2e6a6c", "#d9a84e", "#86b3a4"];
  const paint = hexRGB(cols[Math.floor(r() * cols.length)]);
  const big = p.type === "sloop";
  if (!big) {
    hull(mb, 1.9, 0.78, 0.3, paint, hexRGB("#8a6a48"), hexRGB("#efe4cc"));
    mb.paint(hexRGB("#9c7b58"), M.plank);
    for (const z of [-0.45, 0.1, 0.5]) mb.box([-0.32, -0.08, z - 0.08], [0.32, -0.03, z + 0.08]);
    mb.paint(hexRGB("#b08a5e"), M.plank);
    for (const s of [-1, 1]) mb.beam([s * 0.3, 0.02, 0.05], [s * 0.75, -0.25, -0.75], [0, 1, 0], 0.025, 0.012);
  } else {
    hull(mb, 3.8, 1.35, 0.6, paint, hexRGB("#8a6a48"), hexRGB("#efe4cc"));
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
      mb.quad(q, [1, 0, 0]); mb.quad(q, [-1, 0, 0]);
    }
    mb.paint(hexRGB("#e0d2b2"), M.cloth);
    const jib: V3[] = [[0, 3.8, 0.38], [0, 0.4, 1.85], [0.02, 0.6, 0.45]];
    mb.tri(jib, [1, 0, 0]); mb.tri(jib, [-1, 0, 0]);
    mb.paint(hexRGB("#c96b43"), M.cloth);
    mb.tri([[0, 4.1, 0.35], [0, 3.92, 0.35], [0.02, 4.0, -0.35]], [1, 0, 0]); mb.tri([[0, 4.1, 0.35], [0, 3.92, 0.35], [0.02, 4.0, -0.35]], [-1, 0, 0]);
  }
  const mesh = new THREE.Mesh(mb.toGeometry(), mat);
  mesh.castShadow = true; mesh.receiveShadow = true;
  mesh.rotation.order = "YXZ";   // heading first, then pitch and heel about the hull's own axes
  mesh.userData.owners = mb.owners; mesh.userData.triOwner = mb.triOwner;
  // keep the sea out of the hull: a depth-only lid a little above the waterline
  const fb = boatFreeboard(p.type);
  mesh.add(big ? hullMask(3.8, 1.35, 0.6, -fb + 0.13) : hullMask(1.9, 0.78, 0.3, -fb + 0.1));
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

// ---------- strings of lanterns between neighbouring houses ----------
export function stringLights(anchors: Anchor[], mb: MeshBuilder, out: { lights: Light[] }) {
  const used = new Map<string, number>();
  const pairs: [Anchor, Anchor, number][] = [];
  for (let i = 0; i < anchors.length; i++) for (let j = i + 1; j < anchors.length; j++) {
    const a = anchors[i], b = anchors[j];
    if (a.house === b.house) continue;
    const d = Math.hypot(a.x - b.x, a.z - b.z);
    if (d < 2.2 || d > 6.5 || Math.abs(a.y - b.y) > 1.6) continue;
    pairs.push([a, b, d]);
  }
  pairs.sort((p, q) => p[2] - q[2]);
  const done = new Set<string>();
  mb.setOwner("strings");
  for (const [a, b] of pairs) {
    const key = [a.house, b.house].sort().join("|");
    if (done.has(key) || (used.get(a.house) ?? 0) >= 2 || (used.get(b.house) ?? 0) >= 2) continue;
    done.add(key); used.set(a.house, (used.get(a.house) ?? 0) + 1); used.set(b.house, (used.get(b.house) ?? 0) + 1);
    const A: V3 = [a.x, a.y, a.z], B: V3 = [b.x, b.y, b.z];
    const L = Math.hypot(a.x - b.x, a.z - b.z);
    const sag = 0.25 + L * 0.06;
    const pts: V3[] = [];
    const n = 14;
    for (let i = 0; i <= n; i++) { const t = i / n; const p = lerp3(A, B, t); pts.push([p[0], p[1] - Math.sin(Math.PI * t) * sag, p[2]]); }
    mb.paint(hexRGB("#3b332c"), M.cloth); mb.tube(pts, 0.008, 3);
    const k = Math.max(3, Math.floor(L / 0.55));
    for (let i = 1; i < k; i++) {
      const t = i / k;
      const p = lerp3(A, B, t); p[1] -= Math.sin(Math.PI * t) * sag + 0.06;
      mb.paint(hexRGB(["#ffcf80", "#ffb070", "#ffe0a0", "#ff9f6a"][i % 4]), M.lamp);
      mb.blob(p, [0.045, 0.06, 0.045], i, 0);
    }
    const mid = lerp3(A, B, 0.5); mid[1] -= sag;
    out.lights.push({ x: mid[0], y: mid[1], z: mid[2], r: L * 0.55, i: 0.35 });
  }
  void norm; void sub;
}

// ---------- washing strung across the gap between two facing walls ----------
const CLOTHES = ["#f2ede0", "#e9e2cf", "#3f6f8f", "#b5523b", "#d9a441", "#8fb4c9", "#c9577a", "#6d8a5a", "#f6f3ea"];
/** Pairs of walls from different houses that look at each other across a narrow gap, at a common height. */
export function linePairs(world: World, faces: Face[]) {
  const out: { a: V3; b: V3; key: string; seed: number }[] = [];
  const per = new Map<string, number>(), done = new Set<string>();
  const cands: { A: Face; B: Face; gap: number; lo: number; hi: number; ya: number; yb: number }[] = [];
  for (const A of faces) for (const B of faces) {
    if (A.house >= B.house || A.n[0] !== -B.n[0] || A.n[1] !== -B.n[1]) continue;
    const gap = (B.a[0] - A.a[0]) * A.n[0] + (B.a[1] - A.a[1]) * A.n[1];
    if (gap < 0.9 || gap > 3.4) continue;
    const ux = (A.b[0] - A.a[0]), uz = (A.b[1] - A.a[1]), len = Math.hypot(ux, uz);
    const t = (p: [number, number]) => ((p[0] - A.a[0]) * ux + (p[1] - A.a[1]) * uz) / len;
    const lo = Math.max(0, Math.min(t(B.a), t(B.b))) + 0.3, hi = Math.min(len, Math.max(t(B.a), t(B.b))) - 0.3;
    if (hi - lo < 0.4) continue;
    // the highest floor both reach, close enough in height to string a line level-ish
    let best: [number, number] | null = null;
    for (let fa = A.floors - 1; fa >= 0 && !best; fa--) for (let fb = B.floors - 1; fb >= 0; fb--) {
      const ya = A.base + fa * FLOOR_H + 1.02, yb = B.base + fb * FLOOR_H + 1.02;
      if (Math.abs(ya - yb) < 0.6) { best = [ya, yb]; break; }
    }
    if (best) cands.push({ A, B, gap, lo, hi, ya: best[0], yb: best[1] });
  }
  cands.sort((p, q) => p.gap - q.gap || q.ya - p.ya);
  for (const { A, B, lo, hi, ya, yb } of cands) {
    const pk = A.house + "|" + B.house;
    if (done.has(pk) || (per.get(A.house) ?? 0) >= 2 || (per.get(B.house) ?? 0) >= 2) continue;
    const ux = A.b[0] - A.a[0], uz = A.b[1] - A.a[1], len = Math.hypot(ux, uz);
    const gap = (B.a[0] - A.a[0]) * A.n[0] + (B.a[1] - A.a[1]) * A.n[1];
    const ts = hi - lo > 1.8 ? [lo + (hi - lo) * 0.2, hi - (hi - lo) * 0.2] : [(lo + hi) / 2];
    const lines = ts.map(t => {
      const x = A.a[0] + ux / len * t, z = A.a[1] + uz / len * t;
      return { a: [x + A.n[0] * 0.04, ya, z + A.n[1] * 0.04] as V3, b: [x + A.n[0] * (gap - 0.04), yb, z + A.n[1] * (gap - 0.04)] as V3 };
    }).filter(({ a, b }) => {
      for (let k = 1; k < 6; k++) {
        const p = lerp3(a, b, k / 6);
        if (world.houseAt(p[0], p[2])) return false; // another house sits in the gap
        // a low line must clear anyone walking a deck beneath it
        for (const e of world.edges.values()) {
          const na = world.nodes.get(e.a), nb = world.nodes.get(e.b); if (!na || !nb) continue;
          const dx = nb.x - na.x, dz = nb.z - na.z, L2 = dx * dx + dz * dz || 1e-6;
          const u = Math.max(0, Math.min(1, ((p[0] - na.x) * dx + (p[2] - na.z) * dz) / L2));
          if (Math.hypot(na.x + dx * u - p[0], na.z + dz * u - p[2]) < e.width / 2 + 0.2 && p[1] - 0.45 - (na.y + (nb.y - na.y) * u) < 1.15) return false;
        }
      }
      return true;
    });
    if (!lines.length) continue;
    done.add(pk); per.set(A.house, (per.get(A.house) ?? 0) + 1); per.set(B.house, (per.get(B.house) ?? 0) + 1);
    lines.forEach((l, i) => out.push({ ...l, key: pk + "#" + i, seed: hsh(l.a[0] * 3.7 + l.a[2] * 1.3 + i) }));
  }
  return out;
}
export function washingLines(world: World, faces: Face[], mb: MeshBuilder) {
  mb.setOwner("strings");
  for (const { a, b, seed } of linePairs(world, faces)) {
    const r = rng(seed * 991 + 0.17);
    const L = Math.hypot(b[0] - a[0], b[2] - a[2]), sag = 0.06 + L * 0.04;
    const at = (t: number): V3 => { const p = lerp3(a, b, t); p[1] -= Math.sin(Math.PI * t) * sag; return p; };
    const pts: V3[] = []; for (let i = 0; i <= 10; i++) pts.push(at(i / 10));
    mb.paint(hexRGB("#e6dcc4"), M.cloth); mb.tube(pts, 0.006, 3);
    mb.paint(hexRGB("#3a3430"), M.metal);
    for (const p of [a, b]) mb.box([p[0] - 0.025, p[1] - 0.025, p[2] - 0.025], [p[0] + 0.025, p[1] + 0.025, p[2] + 0.025]);
    // clothes pegged along it: shirts, a sheet, socks; laid flat in the plane of the line
    const along = Math.abs(b[0] - a[0]) > Math.abs(b[2] - a[2]);
    let t = 0.12 + r() * 0.08;
    while (t < 0.88) {
      const kind = r(), w = kind < 0.2 ? 0.5 + r() * 0.2 : kind < 0.75 ? 0.24 + r() * 0.08 : 0.08;
      const hgt = kind < 0.2 ? 0.45 + r() * 0.15 : kind < 0.75 ? 0.28 + r() * 0.06 : 0.16;
      const tw = w / L; if (t + tw > 0.9) break;
      const p = at(t + tw / 2), d = 0.008;
      mb.paint(hexRGB(CLOTHES[Math.floor(r() * CLOTHES.length)]), M.cloth);
      const lo: V3 = along ? [p[0] - w / 2, p[1] - hgt, p[2] - d] : [p[0] - d, p[1] - hgt, p[2] - w / 2];
      const hi: V3 = along ? [p[0] + w / 2, p[1] - 0.005, p[2] + d] : [p[0] + d, p[1] - 0.005, p[2] + w / 2];
      mb.box(lo, hi);
      if (kind >= 0.2 && kind < 0.75) { // sleeves
        const s = 0.07;
        for (const sd of [-1, 1]) {
          const c = along ? p[0] + sd * (w / 2 + s / 2) : p[2] + sd * (w / 2 + s / 2);
          mb.box(along ? [c - s / 2, p[1] - 0.12, p[2] - d] : [p[0] - d, p[1] - 0.12, c - s / 2], along ? [c + s / 2, p[1] - 0.005, p[2] + d] : [p[0] + d, p[1] - 0.005, c + s / 2]);
        }
      }
      t += tw + (kind < 0.75 ? 0.16 : 0.03) / L + r() * 0.12;
    }
  }
}

// ---------- natural scatter: scrub, rocks, agaves and stone pines on open ground ----------
const hash2 = (i: number, j: number, k: number) => { const v = Math.sin(i * 127.1 + j * 311.7 + k * 74.7) * 43758.5453; return v - Math.floor(v); };
function coastalTree(mb: MeshBuilder, r: () => number) {
  // A dark, narrow cypress breaks up the horizontal sweep of the pine crowns.
  const form = r(), cypress = form < 0.3, swept = form > 0.7;
  const h = cypress ? 3.1 + r() : swept ? 1.6 + r() * 0.65 : 2.6 + r();
  const lean = cypress ? 0.12 : (swept ? 0.78 : 0.35) + r() * 0.36;
  const fork: V3 = [lean * 0.28, h * 0.56, 0], crown: V3 = [lean, h, 0];
  mb.paint(hexRGB("#735440"), M.plank);
  mb.tube([[0, -0.1, 0], fork, [lean * 0.8, h * 0.8, 0.08], crown], t => 0.13 - t * 0.08, 6);
  if (cypress) {
    for (let k = 0; k < 3; k++) {
      const w = 0.46 - k * 0.1;
      mb.paint(hexRGB(["#344f41", "#416144", "#577447"][k]), M.leaf);
      mb.blob([lean * k, h * (0.44 + k * 0.25), 0], [w, h * 0.29, w], r() * 99, 0);
    }
    return;
  }
  const width = swept ? 0.64 : 0.83;
  for (let k = 0; k < 3; k++) {
    const a = k * Math.PI * 2 / 3 + r() * 0.35;
    const tip = add(crown, [Math.cos(a) * width, -0.12 - r() * 0.32, Math.sin(a) * width]);
    mb.paint(hexRGB("#735440"), M.plank);
    mb.tube([fork, tip], t => 0.075 - t * 0.04, 4);
    mb.paint(hexRGB(["#526f3f", "#44633c", "#617d44"][k]), M.leaf);
    mb.blob(tip, [width * 1.15, 0.35, width], r() * 99, 0);
  }
  mb.paint(hexRGB("#70894a"), M.leaf);
  mb.blob(crown, [width * 1.24, swept ? 0.32 : 0.48, width], r() * 99, 1);
}

function agave(mb: MeshBuilder, r: () => number) {
  // Broad outer blades and upright new growth, folded along a central ridge.
  for (let k = 0; k < 9; k++) {
    const a = k * 2.4, dx = Math.cos(a), dz = Math.sin(a);
    const reach = 0.48 - k * 0.046 + r() * 0.06, up = 0.23 + k * 0.05 + r() * 0.09;
    const tip: V3 = [dx * reach, up, dz * reach];
    const base: V3 = [0, 0, 0];
    mb.paint(hexRGB(k < 4 ? "#558474" : k < 7 ? "#78a18b" : "#a4b880"), M.leaf);
    for (const side of [-0.095, 0.095]) {
      const edge: V3 = [dx * reach * 0.48 - dz * side, up * 0.34, dz * reach * 0.48 + dx * side];
      mb.tri([edge, base, tip]); mb.tri([edge, tip, base]);
    }
  }
}

export function buildScatter(world: World, mb: MeshBuilder) {
  mb.setOwner("scatter");
  const blocked = (x: number, z: number, r: number) => {
    if (world.houseAt(x, z, r + 0.6)) return true;
    for (const p of world.props.values()) {
      if (isLandmark(p.type)) { for (const [sx, sz] of landmarkSamples(p)) if (Math.hypot(sx - x, sz - z) < r + 0.55) return true; }
      else if (Math.hypot(p.x - x, p.z - z) < (PROP_INFO[p.type]?.r ?? 0.5) + r + 0.3) return true;
    }
    for (const n of world.nodes.values()) if (Math.hypot(n.x - x, n.z - z) < 1.2 + r) return true;
    for (const e of world.edges.values()) {
      const a = world.nodes.get(e.a), b = world.nodes.get(e.b); if (!a || !b) continue;
      const dx = b.x - a.x, dz = b.z - a.z, L2 = dx * dx + dz * dz; if (L2 < 1e-3) continue;
      const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / L2));
      if (Math.hypot(a.x + dx * t - x, a.z + dz * t - z) < e.width / 2 + r + 0.3) return true;
    }
    return false;
  };
  for (let j = 1; j < N - 1; j++) for (let i = 1; i < N - 1; i++) {
    const h = hash2(i, j, 1);
    const lvl = world.level(i, j);
    const green = world.paint[(j * N + i) * 4 + 2] / 255, paved = (world.paint[(j * N + i) * 4] + world.paint[(j * N + i) * 4 + 1]) / 255;
    if (paved > 0.3) continue;
    const top = lvl >= 13, low = lvl >= 7 && lvl < 13;
    const dens = green > 0.4 ? 0.3 : top ? 0.16 : low ? 0.06 : 0;
    if (h > dens) continue;
    const x = i + 0.2 + hash2(i, j, 2) * 0.6, z = j + 0.2 + hash2(i, j, 3) * 0.6;
    const y = world.height(x, z);
    if (y < WATER_Y + 0.9) continue;
    const east = world.height(x + 0.4, z), west = world.height(x - 0.4, z);
    const south = world.height(x, z + 0.4), north = world.height(x, z - 0.4);
    const ledge = y - Math.min(east, west, south, north) > 0.2;
    if (ledge) {
      // The outer edge may fall away, but the roots must sit on the shelf, not the riser.
      if (Math.min(world.height(x + 0.14, z), world.height(x - 0.14, z),
                   world.height(x, z + 0.14), world.height(x, z - 0.14)) < y - 0.06) continue;
    } else if (Math.max(Math.abs(east - west), Math.abs(south - north)) > 0.12) continue;
    const pick = hash2(i, j, 4);
    const kind = green > 0.4 ? (pick < 0.3 ? "bloom" : "scrub")
      : ledge ? (pick < 0.35 ? "rock" : pick < 0.6 ? "agave" : "scrub")
      : top && pick < 0.12 ? "tree" : pick < 0.23 ? "agave" : pick < 0.35 ? "rock" : "scrub";
    if (blocked(x, z, kind === "tree" ? 1.3 : 0.4)) continue;
    const rr = rng(h * 1000 + i);
    const sc = (ledge ? 0.55 : 0.7) + rr() * (ledge ? 0.32 : 0.6);
    const prev = mb.xf;
    // Align ledge clusters along the contour, with local +z facing downhill.
    const rot = ledge ? Math.atan2(east - west, north - south) : rr() * Math.PI * 2;
    const c = Math.cos(rot), s = Math.sin(rot);
    mb.xf = (q: V3) => [x + (q[0] * c - q[2] * s) * sc, y + q[1] * sc - 0.03, z + (q[0] * s + q[2] * c) * sc];
    if (kind === "tree") coastalTree(mb, rr);
    else if (kind === "scrub" || kind === "bloom") {
      const height = 0.2 + rr() * 0.16;
      mb.paint(hexRGB(rr() < 0.5 ? "#587645" : "#788647"), M.leaf);
      mb.blob([0, height * 0.6, 0], [0.33, height, 0.28], rr() * 99, 0);
      mb.paint(hexRGB(rr() < 0.5 ? "#8e9c56" : "#9e994f"), M.leaf);
      mb.blob([0.26, 0.1, 0.07], [0.22, 0.18, 0.19], rr() * 99, 0);
      if (ledge) mb.blob([-0.1, 0, 0.21], [0.17, 0.28, 0.16], rr() * 99, 0);
      if (kind === "bloom") for (let k = 0; k < 3; k++) {
        mb.paint(hexRGB(["#c9577a", "#d36f8f", "#e08a4a"][k]), M.leaf);
        mb.blob([(k - 1) * 0.13, height * 1.3, rr() * 0.2 - 0.1], [0.09, 0.07, 0.09], rr() * 99, 0);
      }
    } else {
      if (kind === "agave") agave(mb, rr);
      else {
        mb.paint(hexRGB(rr() < 0.5 ? "#cb925f" : "#d9a36c"), M.rock);
        mb.blob([0, 0.06, 0], [0.36, 0.17 + rr() * 0.16, 0.26], rr() * 99, 0);
      }
      mb.paint(hexRGB("#e3b780"), M.rock);
      mb.blob([-0.29, 0.04, 0.09], [0.18, 0.13, 0.14], rr() * 99, 0);
    }
    mb.xf = prev;
  }
  seagrass(world, mb, blocked);
}

// ---------- seagrass: meadows that take root wherever the shallows are dug ----------
const GRASS_MIN = 0.2, GRASS_MAX = 0.95;
const meadow = (x: number, z: number) => fbm(x * 0.17 + 3.1, z * 0.17 + 9.4);
/** Cells of shallow sea that grow seagrass: depth .2-.95 below the surface, patchy. */
export function seagrassCells(world: World): [number, number][] {
  const out: [number, number][] = [];
  for (let j = 1; j < N - 1; j++) for (let i = 1; i < N - 1; i++) {
    const x = i + 0.5, z = j + 0.5, d = WATER_Y - world.height(x, z);
    if (d < GRASS_MIN || d > GRASS_MAX) continue;
    if (meadow(x, z) < 0.5) continue;
    out.push([x, z]);
  }
  return out;
}
function seagrass(world: World, mb: MeshBuilder, blocked: (x: number, z: number, r: number) => boolean) {
  const cols = ["#4f6b3a", "#5d7840", "#46613a", "#6a7f45"];
  for (const [cx, cz] of seagrassCells(world)) {
    const i = Math.floor(cx), j = Math.floor(cz);
    const tufts = 3 + Math.floor(hash2(i, j, 7) * 4);
    for (let k = 0; k < tufts; k++) {
      const x = i + 0.1 + hash2(i, j, 10 + k) * 0.8, z = j + 0.1 + hash2(i, j, 20 + k) * 0.8;
      const y = world.height(x, z), d = WATER_Y - y;
      if (d < GRASS_MIN || d > GRASS_MAX) continue;
      if (blocked(x, z, -0.2)) continue;
      const rr = rng(hash2(i, j, 30 + k) * 1000);
      mb.paint(hexRGB(cols[Math.floor(rr() * 4)]), M.leaf);
      const blades = 6 + Math.floor(rr() * 5);
      for (let b = 0; b < blades; b++) {
        const a = rr() * Math.PI * 2, r0 = rr() * 0.12;
        const bx = x + Math.cos(a) * r0, bz = z + Math.sin(a) * r0;
        const h = Math.min(d - 0.06, 0.25 + rr() * 0.4), w = 0.025 + rr() * 0.015;
        const lean = (rr() - 0.5) * 0.25, la = rr() * Math.PI;
        const px = -Math.sin(la) * w, pz = Math.cos(la) * w;
        const tip: V3 = [bx + Math.cos(la) * lean, y + h, bz + Math.sin(la) * lean];
        const p0: V3 = [bx - px, y - 0.02, bz - pz], p1: V3 = [bx + px, y - 0.02, bz + pz];
        const n: V3 = [-pz, 0.3, px];
        mb.tri([p0, p1, tip], n); mb.tri([p1, p0, tip], [pz, 0.3, -px]);
      }
    }
  }
}
