import { FLOOR_H, WATER_Y, N, fbm, type World } from "../model/world.ts";
import { isLandmark, landmarkSamples } from "../model/shop-rules.ts";
import { MeshBuilder, M, hexRGB, rng, hsh, add, lerp3, type V3, type Light, type Anchor, type Face } from "./mesh.ts";
import { propRadius } from "../model/prop-rules.ts";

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
}

// ---------- washing strung across the gap between two facing walls ----------
const CLOTHES = ["#f2ede0", "#e9e2cf", "#3f6f8f", "#b5523b", "#d9a441", "#8fb4c9", "#c9577a", "#6d8a5a", "#f6f3ea"];
/** Pairs of walls from different houses that look at each other across a narrow gap, at a common height. */
export function linePairs(world: World, faces: Face[]) {
  const out: { a: V3; b: V3; key: string; seed: number }[] = [];
  const per = new Map<string, number>(), done = new Set<string>();
  const cands: { A: Face; B: Face; gap: number; lo: number; hi: number; ya: number; yb: number }[] = [];
  for (const A of faces) for (const B of faces) {
    if (A.house >= B.house || Math.abs(A.n[0] + B.n[0]) > 1e-4 || Math.abs(A.n[1] + B.n[1]) > 1e-4) continue;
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
      mb.tri([edge, base, tip]);
    }
  }
}

export function buildScatter(world: World, mb: MeshBuilder) {
  mb.setOwner("scatter");
  // Precompute landmark bounding boxes + samples, non-landmark props, nodes, and edges once per scatter build.
  const landmarks: { pts: readonly [number, number][]; x0: number; x1: number; z0: number; z1: number }[] = [];
  const smallProps: { x: number; z: number; r: number }[] = [];
  for (const p of world.props.values()) {
    if (isLandmark(p.type)) {
      const pts = landmarkSamples(p);
      let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
      for (const [sx, sz] of pts) { if (sx < x0) x0 = sx; if (sx > x1) x1 = sx; if (sz < z0) z0 = sz; if (sz > z1) z1 = sz; }
      landmarks.push({ pts, x0, x1, z0, z1 });
    } else smallProps.push({ x: p.x, z: p.z, r: propRadius(p) + 0.3 });
  }
  const nodes = [...world.nodes.values()];
  const edges: { ax: number; az: number; dx: number; dz: number; invL2: number; hw: number; x0: number; x1: number; z0: number; z1: number }[] = [];
  for (const e of world.edges.values()) {
    const a = world.nodes.get(e.a), b = world.nodes.get(e.b); if (!a || !b) continue;
    const dx = b.x - a.x, dz = b.z - a.z, L2 = dx * dx + dz * dz; if (L2 < 1e-3) continue;
    edges.push({ ax: a.x, az: a.z, dx, dz, invL2: 1 / L2, hw: e.width / 2 + 0.3, x0: Math.min(a.x, b.x), x1: Math.max(a.x, b.x), z0: Math.min(a.z, b.z), z1: Math.max(a.z, b.z) });
  }
  const blocked = (x: number, z: number, r: number) => {
    if (world.houseAt(x, z, r + 0.6)) return true;
    const lmR = r + 0.55, lmR2 = lmR * lmR;
    for (const lm of landmarks) {
      if (x < lm.x0 - lmR || x > lm.x1 + lmR || z < lm.z0 - lmR || z > lm.z1 + lmR) continue;
      for (const [sx, sz] of lm.pts) { const dx = sx - x, dz = sz - z; if (dx * dx + dz * dz < lmR2) return true; }
    }
    for (const p of smallProps) { const rr = p.r + r; const dx = p.x - x, dz = p.z - z; if (dx * dx + dz * dz < rr * rr) return true; }
    const nr = 1.2 + r, nr2 = nr * nr;
    for (const n of nodes) { const dx = n.x - x, dz = n.z - z; if (dx * dx + dz * dz < nr2) return true; }
    for (const e of edges) {
      const er = e.hw + r;
      if (x < e.x0 - er || x > e.x1 + er || z < e.z0 - er || z > e.z1 + er) continue;
      const t = Math.max(0, Math.min(1, ((x - e.ax) * e.dx + (z - e.az) * e.dz) * e.invL2));
      const dx = e.ax + e.dx * t - x, dz = e.az + e.dz * t - z;
      if (dx * dx + dz * dz < er * er) return true;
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
        mb.tri([p0, p1, tip], n);
      }
    }
  }
}
