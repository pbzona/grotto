import { FLOOR_H, WATER_Y, type World, type Prop } from "../model/world.ts";
import { isGreenery, isShop, shopBase } from "../model/shop-rules.ts";
import { MeshBuilder, M, barrel, hexRGB, rng, add, scl, type V3, type Light } from "./mesh.ts";
import { houseLayout, sideLine } from "../model/house-model.ts";
import { lanternPost } from "./walks.ts";
import { PROP_INFO, surfaceAt, palmShape, groundBase, propBase, greeneryHidden } from "../model/prop-rules.ts";
import { buildHullTavern, buildGrotto, buildLighthouseBase } from "./landmarks.ts";
import { buildShop } from "./shops/shops.ts";

export interface PropBuild { lights: Light[]; foam: { x: number; z: number; r: number }[] }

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
    const y = p.type === "grotto" ? WATER_Y : isShop(p.type) ? shopBase(world, p)
      : p.type === "rock" && (p.scale ?? 1) > 1 ? world.visibleHeight(p.x, p.z) - 0.06
      : isGreenery(p.type) ? groundBase(world, p.x, p.z, (p.type === "palm" ? 0.16 : 0.3) * (p.scale ?? 1)) : propBase(world, p);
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
        const { a, b, n } = sideLine(v, s, h);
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
    case "rock": {
      // Keep the familiar pair at normal size. Larger stones grow an uneven
      // sandstone crown and a low shoulder rather than looking like giant pebbles.
      const size = p.scale ?? 1, bulk = Math.min(1, Math.max(0, (size - 1) / 1.5));
      const main = r() * 99, chip = r() * 99, rise = bulk * (0.04 + r() * 0.12);
      mb.paint(hexRGB("#d9a36c"), M.rock);
      mb.blob([0, 0.15 + rise, 0], [0.5, 0.35 + rise, 0.42], main, 1);
      mb.blob([0.35, 0.05 + foot(0.35, 0.25), 0.25], [0.25, 0.18, 0.22], chip, 0);
      if (bulk > 0) {
        mb.paint(hexRGB("#c58d5c"), M.rock);
        mb.blob([-0.33, 0.04 * bulk + foot(-0.33, 0.16), 0.16], [0.26 * bulk, 0.24 * bulk, 0.23 * bulk], r() * 99, 0);
      }
      break;
    }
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
  void y;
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
