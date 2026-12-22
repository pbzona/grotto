import { arcade, arcadeWalls } from "./arcade.ts";
import { passageLift } from "../model/passages.ts";
import { housePoint, World, FLOOR_H, WATER_Y, N, fbm, type House, type Volume } from "../model/world.ts";
import { MeshBuilder, M, hexRGB, rng, hsh, add, scl, lerp3, sub, norm, cross, type V3, type Light, type Anchor, type Face } from "./mesh.ts";
import { PALETTES, sideLine, houseLayout, inside, vkind, walledFloors, roofProfile, lookoutRoof, terraceLayout, LOOKOUT_DECK, AWNING_TOP, PENNANT, SPIRE, type Bay } from "../model/house-model.ts";
import { ROOF_ROWS, roofSeat, houseRoofInfo, planRoofJoins, subtractSpans, type RoofJoinPlan, type SlopeBound, type SlopeNotch } from "./roof-joins.ts";

/**
 * Parametric houses. A house is a few rectangular volumes plus parameters; everything visible —
 * stilts or plinth, walls, bays, windows, shutters, doors, roofs, chimneys — is regenerated from that
 * description. Houses over water or on slopes stand on tarred stilts at deck height, so the walkway
 * network meets their floors flush; a walkway ending at a wall opens a door there.
 */

const WOOD = "#7a5438", TAR = "#4c3b2e", STONE = "#b9a78b";

export interface HouseBuild { chimney?: V3; mb: MeshBuilder; lights: Light[]; anchors: Anchor[]; foam: { x: number; z: number; r: number }[]; faces?: Face[] }

export function buildHouses(world: World): HouseBuild {
  const mb = new MeshBuilder();
  const out: HouseBuild = { mb, lights: [], anchors: [], foam: [] };
  for (const h of world.houses.values()) buildHouse(world, h, out);
  return out;
}

export function buildHouse(world: World, h: House, out: HouseBuild, ghost = false) {
  const mb = out.mb;
  const lay = houseLayout(world, h, true);
  const height = (x: number, z: number) => {
    const q = housePoint(h, x, z);
    return world.height(q.x, q.z);
  };
  const turn = ([x, y, z]: V3): V3 => {
    const q = housePoint(h, x, z);
    return [q.x, y, q.z];
  };
  const lights = out.lights.length, anchors = out.anchors.length, foam = out.foam.length;
  const pal = PALETTES[h.palette % PALETTES.length];
  const wall = hexRGB(pal.wall), trim = hexRGB(pal.trim), roofC = hexRGB(pal.roof), wood = hexRGB(WOOD), tar = hexRGB(TAR), stone = hexRGB(STONE);
  const r = rng(h.seed);
  const base = lay.base;
  mb.setOwner(`h:${h.id}:0`);

  // ---------- foundations ----------
  mb.xf = h.frame ? turn : null;
  const limits = arcadeWalls(out, h, lay.passages, base, wall);
  const [lx, lz] = lay.lean;
  function volumeFrame(vi: number, lean: boolean) {
    const cuts = limits.get(vi);
    if (!lean && !cuts) return h.frame ? turn : null;
    return ([x, y, z]: V3): V3 => {
      const k = lean ? Math.max(0, y - base) : 0;
      const q: V3 = [x + k * lx, y, z + k * lz];
      if (cuts) for (const cut of cuts) cut(q);
      return h.frame ? turn(q) : q;
    };
  }
  const posts: [number, number][] = [];
  if (lay.stilts) {
    for (const [vi, v] of h.volumes.entries()) {
      if (lay.passages.has(vi)) continue;
      const nx = Math.max(1, Math.ceil((v.x1 - v.x0) / 1.4)), nz = Math.max(1, Math.ceil((v.z1 - v.z0) / 1.4));
      for (let i = 0; i <= nx; i++) for (let j = 0; j <= nz; j++) {
        const edge = i === 0 || j === 0 || i === nx || j === nz;
        if (!edge && (nx < 3 || nz < 3 || (i + j) % 2)) continue;
        const x = v.x0 + 0.12 + (v.x1 - v.x0 - 0.24) * i / nx, z = v.z0 + 0.12 + (v.z1 - v.z0 - 0.24) * j / nz;
        if (!posts.some(p => Math.hypot(p[0] - x, p[1] - z) < 0.35)) posts.push([x, z]);
      }
    }
    mb.paint(tar, M.plank);
    for (const [x, z] of posts) {
      const g = height(x, z);
      if (base - g < 0.12) continue;
      mb.setOwner(`h:${h.id}:0`);
      mb.cyl(x, z, g - 0.35, base, 0.1, 0.085, 7, false, hsh(x * 9 + z));
      if (g < WATER_Y) out.foam.push({ x, z, r: 0.06 });
    }
    // bracing between neighbouring perimeter posts when they're tall
    mb.paint(hexRGB(WOOD, 0.8), M.plank);
    for (let i = 0; i < posts.length; i++) for (let j = i + 1; j < posts.length; j++) {
      const [ax, az] = posts[i], [bx, bz] = posts[j];
      const d = Math.hypot(ax - bx, az - bz);
      if (d > 1.6 || d < 0.6) continue;
      const ga = height(ax, az), gb = height(bx, bz);
      const lo = Math.max(ga, gb, WATER_Y - 0.1) + 0.15;
      if (base - lo < 0.9) continue;
      const side: V3 = norm([-(bz - az), 0, bx - ax]);
      mb.beam([ax, lo, az], [bx, base - 0.25, bz], side, 0.03, 0.035);
      if (base - lo > 1.6) mb.beam([bx, lo, bz], [ax, base - 0.25, az], side, 0.03, 0.035);
    }
  }
  for (const [vi, v] of h.volumes.entries()) {
    mb.xf = volumeFrame(vi, false);
    const passage = lay.passages.get(vi);
    if (passage) {
      mb.setOwner(`h:${h.id}:${vi}`);
      arcade(out, v, passage, base + FLOOR_H + passageLift(passage, base), height, wall, trim);
      continue;
    }
    mb.setOwner(`h:${h.id}:0`);
    if (h.benchY !== undefined) {
      // The downhill edge can drop a terrace beyond houseGround's inset samples.
      // Bed the sandstone in that edge and keep the coping below the path's seated sill.
      let low = Math.min(lay.gmin, base - 0.18);
      for (let side = 0; side < 4; side++) {
        const { a, b, n } = sideLine(v, side);
        const count = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.25);
        for (let i = 0; i <= count; i++) {
          const x = a[0] + (b[0] - a[0]) * i / count + n[0] * 0.06;
          const z = a[1] + (b[1] - a[1]) * i / count + n[1] * 0.06;
          low = Math.min(low, height(x, z));
        }
      }
      mb.paint(hexRGB("#b38b63"), M.stone);
      mb.box([v.x0 - 0.06, low - 0.25, v.z0 - 0.06], [v.x1 + 0.06, base - 0.15, v.z1 + 0.06], "+y-y");
      mb.paint(hexRGB("#d2ae80"), M.stone);
      mb.box([v.x0 - 0.11, base - 0.15, v.z0 - 0.11], [v.x1 + 0.11, base - 0.045, v.z1 + 0.11]);
      mb.box([v.x0, base - 0.045, v.z0], [v.x1, base, v.z1], "-y");
    } else if (lay.rock) {
      // A flared rock shoulder would swallow the lane beside this house.
      if (limits.has(vi)) mb.paint(stone, M.stone).box([v.x0, lay.gmin - 0.3, v.z0], [v.x1, base - 0.1, v.z1]);
      else rockBase(mb, height, v, base, lay.gmin, h.seed);
      mb.paint(wood, M.plank);
      mb.box([v.x0 - 0.06, base - 0.12, v.z0 - 0.06], [v.x1 + 0.06, base, v.z1 + 0.06]);
    } else if (lay.plinth) {
      mb.paint(stone, M.stone);
      mb.box([v.x0 - 0.05, lay.gmin - 0.3, v.z0 - 0.05], [v.x1 + 0.05, base, v.z1 + 0.05]);
    } else {
      // floor frame: rim joists + plank underside
      mb.paint(wood, M.plank);
      mb.box([v.x0 - 0.1, base - 0.2, v.z0 - 0.1], [v.x1 + 0.1, base, v.z1 + 0.1]);
    }
  }

  // ---------- walls ----------
  const frames = h.volumes.map((_, vi) => volumeFrame(vi, true));
  for (const bay of lay.bays) {
    mb.xf = frames[bay.vi];
    mb.setOwner(`h:${h.id}:${bay.vi}`);
    const v = h.volumes[bay.vi];
    const styleStone = h.style === "stone" && bay.floor === 0 || vkind(v) === "tower";
    const wm = styleStone ? M.stone : h.style === "plank" ? M.plank : M.plaster;
    const wc = styleStone ? stone : wall;
    wallBay(mb, bay, wm, wc, trim, wood, h, r, out, lay.lived);
  }
  // corner posts, floor bands and eave beams (skip for stone)
  const ybs = h.volumes.map((v, vi) => {
    const passage = lay.passages.get(vi);
    return base + (passage ? passageLift(passage, base) : 0) + walledFloors(v) * FLOOR_H;
  });
  const clearances = h.volumes.map((_, vi) => lay.passages.get(vi)?.ceiling ?? -Infinity);
  const roofInfos = houseRoofInfo(h, ybs, clearances);
  h.volumes.forEach((v, vi) => {
    mb.setOwner(`h:${h.id}:${vi}`);
    mb.xf = frames[vi];
    const kind = vkind(v);
    const wallFloors = walledFloors(v);
    const passage = lay.passages.get(vi);
    const floorBase = base + (passage ? passageLift(passage, base) : 0);
    const wallBase = passage ? floorBase + FLOOR_H : base;
    const topY = ybs[vi];
    const pitched = kind === "tower" || (kind === "room" && v.roof !== "flat");
    const seat = pitched ? roofSeat(v) : null;
    const tc = kind === "tower" ? stone : h.style === "plank" ? hexRGB(pal.trim, 0.9) : wood;
    mb.paint(tc, kind === "tower" ? M.stone : M.plank);
    for (const [x, z] of [[v.x0, v.z0], [v.x1, v.z0], [v.x1, v.z1], [v.x0, v.z1]] as const) {
      if (h.volumes.some((o, oi) => oi !== vi && inside(o, x + Math.sign(x - (v.x0 + v.x1) / 2) * 0.05, z + Math.sign(z - (v.z0 + v.z1) / 2) * 0.05))) continue;
      // A shed's high corners are nowhere near the low eave.
      const high = seat?.shed && (seat.alongX ? z === v.z0 : x === v.x0);
      const cap = seat && !high ? Math.min(0.02, seat.clearance(0.08)) : 0.02;
      if (wallBase < topY) mb.box([x - 0.08, wallBase, z - 0.08], [x + 0.08, topY + cap, z + 0.08]);
    }
    mb.paint(wood, M.plank);
    for (let f = 1; f <= wallFloors; f++) {
      const y = floorBase + f * FLOOR_H;
      const t = f === wallFloors ? 0.14 : 0.09;
      const cap = seat && f === wallFloors ? Math.min(0, seat.clearance(0.05)) : 0;
      mb.box([v.x0 - 0.05, y - t, v.z0 - 0.05], [v.x1 + 0.05, y + cap, v.z1 + 0.05], "-y");
    }
    // ---------- roofs ----------
    if (kind === "lookout") lookoutTop(mb, v, base, wallFloors, trim, wood, roofC, h, out);
    else roofFor(mb, v, topY, h, r, roofC, wood, wall, trim, out, clearances[vi], planRoofJoins(h, vi, roofInfos));
    const enclosed = wallFloors - (passage ? 1 : 0);
    if (kind === "room" && enclosed > 0) for (let sd = 0; sd < 4; sd++) {
      const L = sideLine(v, sd, h);
      (out.faces ??= []).push({ house: h.id, a: L.a, b: L.b, n: L.n, base: wallBase, floors: enclosed });
    }
    out.anchors.push(...[[v.x0 - 0.1, v.z0 - 0.1], [v.x1 + 0.1, v.z0 - 0.1], [v.x1 + 0.1, v.z1 + 0.1], [v.x0 - 0.1, v.z1 + 0.1]].map(([x, z]) => ({ x, y: topY - 0.1, z, house: h.id })));
  });
  mb.xf = null;
  if (h.frame) for (const p of [...out.lights.slice(lights), ...out.anchors.slice(anchors), ...out.foam.slice(foam)])
    Object.assign(p, housePoint(h, p.x, p.z));
  void ghost; void cross; void sub;
}

/** `lived`: a walkway reaches the house, so someone's home — its windows and door lamp light up at night. */
function wallBay(mb: MeshBuilder, bay: Bay, wm: number, wc: V3, trim: V3, wood: V3, h: House, r: () => number, out: HouseBuild, lived: boolean) {
  const [ax, az] = bay.a, [bx, bz] = bay.b;
  const n: V3 = [bay.n[0], 0, bay.n[1]];
  const bw = Math.hypot(bx - ax, bz - az);
  const u: V3 = [(bx - ax) / bw, 0, (bz - az) / bw];
  const y0 = bay.y0, H = FLOOR_H;
  const P = (s: number, y: number, d = 0): V3 => [ax + u[0] * s + n[0] * d, y, az + u[2] * s + n[2] * d];
  const uOff = bay.side % 2 ? az : ax;
  const rect = (s0: number, s1: number, v0: number, v1: number) => {
    if (s1 - s0 < 1e-3 || v1 - v0 < 1e-3) return;
    mb.quad([P(s0, y0 + v0), P(s1, y0 + v0), P(s1, y0 + v1), P(s0, y0 + v1)], n,
      [[uOff + s0, y0 + v0], [uOff + s1, y0 + v0], [uOff + s1, y0 + v1], [uOff + s0, y0 + v1]]);
  };
  mb.paint(wc, wm);
  if (bay.kind === "wall") { rect(0, bw, 0, H); return; }
  const isDoor = bay.kind === "door";
  const ow = isDoor ? Math.min(0.56, bw - 0.3) : Math.min(0.5, bw * 0.48);
  const oh = isDoor ? 0.9 : 0.52;
  const v0 = isDoor ? 0 : 0.42, v1 = v0 + oh;
  const s0 = (bw - ow) / 2, s1 = s0 + ow;
  rect(0, s0, 0, H); rect(s1, bw, 0, H); rect(s0, s1, 0, v0); rect(s0, s1, v1, H);
  const dep = -0.08;
  // reveals
  mb.quad([P(s0, y0 + v0), P(s0, y0 + v1), P(s0, y0 + v1, dep), P(s0, y0 + v0, dep)], u);
  mb.quad([P(s1, y0 + v0), P(s1, y0 + v1), P(s1, y0 + v1, dep), P(s1, y0 + v0, dep)], scl(u, -1));
  mb.quad([P(s0, y0 + v1), P(s1, y0 + v1), P(s1, y0 + v1, dep), P(s0, y0 + v1, dep)], [0, -1, 0]);
  if (!isDoor) mb.quad([P(s0, y0 + v0), P(s1, y0 + v0), P(s1, y0 + v0, dep), P(s0, y0 + v0, dep)], [0, 1, 0]);
  const mid = P((s0 + s1) / 2, y0 + (v0 + v1) / 2, 0.3);
  if (isDoor) {
    mb.paint(trim, M.plank);
    mb.quad([P(s0, y0 + v0, dep), P(s1, y0 + v0, dep), P(s1, y0 + v1, dep), P(s0, y0 + v1, dep)], n,
      [[0, 0], [0, ow], [oh, ow], [oh, 0]].map(([a, b]) => [b * 1.0, a] as [number, number]));
    // little awning over the door
    mb.paint(h.awning ? hexRGB("#e9dcbc") : wood, h.awning ? M.cloth : M.plank);
    const aw = 0.36;
    mb.quad([P(s0 - 0.12, y0 + v1 + 0.2), P(s1 + 0.12, y0 + v1 + 0.2), P(s1 + 0.12, y0 + v1 + 0.08, aw), P(s0 - 0.12, y0 + v1 + 0.08, aw)], [0, 1, 0]);
    mb.quad([P(s0 - 0.12, y0 + v1 + 0.2), P(s1 + 0.12, y0 + v1 + 0.2), P(s1 + 0.12, y0 + v1 + 0.08, aw), P(s0 - 0.12, y0 + v1 + 0.08, aw)], [0, -1, 0]);
    // wall lantern
    const lp = P(s1 + 0.18, y0 + v1 - 0.05, 0.08);
    mb.paint(hexRGB("#2e2a26"), M.metal); mb.box([lp[0] - 0.06, lp[1] + 0.12, lp[2] - 0.06], [lp[0] + 0.06, lp[1] + 0.15, lp[2] + 0.06]);
    mb.paint(lived ? hexRGB("#ffd08a") : hexRGB("#6d6658"), lived ? M.lamp : M.unlit); mb.box([lp[0] - 0.045, lp[1] - 0.04, lp[2] - 0.045], [lp[0] + 0.045, lp[1] + 0.12, lp[2] + 0.045]);
    if (lived) out.lights.push({ x: lp[0], y: lp[1], z: lp[2], r: 2.4, i: 0.75 });
  } else {
    mb.paint([0.2, 0.3, 0.33], lived ? M.glass : M.unlit);
    mb.quad([P(s0, y0 + v0, dep), P(s1, y0 + v0, dep), P(s1, y0 + v1, dep), P(s0, y0 + v1, dep)], n);
    // mullion cross
    mb.paint(trim, M.plank);
    const mc = (s0 + s1) / 2;
    mb.quad([P(mc - 0.018, y0 + v0, dep + 0.01), P(mc + 0.018, y0 + v0, dep + 0.01), P(mc + 0.018, y0 + v1, dep + 0.01), P(mc - 0.018, y0 + v1, dep + 0.01)], n);
    if (lived) out.lights.push({ x: mid[0], y: mid[1], z: mid[2], r: 1.5, i: 0.28 });
    if (h.shutters && bw > 1.0) {
      const sw = ow * 0.5 - 0.01;
      for (const side of [-1, 1]) {
        const hinge = side < 0 ? s0 - 0.04 : s1 + 0.04;
        const ajar = hsh(ax * 5.7 + az * 3.1 + bay.floor * 11 + side * 0.47);
        const angle = ajar > 0.63 ? (ajar - 0.63) * 2.4 : 0;
        const end = hinge + side * sw * Math.cos(angle), depth = 0.03 + sw * Math.sin(angle);
        const [a, b, da, db] = side < 0 ? [end, hinge, depth, 0.03] : [hinge, end, 0.03, depth];
        mb.quad([P(a, y0 + v0 - 0.02, da), P(b, y0 + v0 - 0.02, db), P(b, y0 + v1 + 0.02, db), P(a, y0 + v1 + 0.02, da)], n,
          [[a * 1, 0], [b * 1, 0], [b * 1, 0.4], [a * 1, 0.4]].map(([x, y]) => [y + x * 0.02, x * 4] as [number, number]));
      }
    }
    // sill
    mb.paint(hexRGB("#e8dcc2"), M.plain);
    // top sits just proud of the reveal floor so the two never share a plane
    const st = y0 + v0 + 0.012;
    mb.box(minV(P(s0 - 0.06, y0 + v0 - 0.05, -0.02), P(s1 + 0.06, st, 0.08)), maxV(P(s0 - 0.06, y0 + v0 - 0.05, -0.02), P(s1 + 0.06, st, 0.08)));
    if (h.boxes && hsh(ax * 3.1 + az * 5.7 + bay.floor) < 0.55) flowerBox(mb, P(s0, y0 + v0 - 0.05, 0), P(s1, y0 + v0 - 0.05, 0), n, r);
  }
  // chunky frame
  mb.paint(trim, M.plank);
  const fr = 0.05;
  const fb = (sa: number, sb: number, va: number, vb: number) => mb.box(minV(P(sa, y0 + va, 0), P(sb, y0 + vb, 0.035)), maxV(P(sa, y0 + va, 0), P(sb, y0 + vb, 0.035)));
  fb(s0 - fr, s0, v0, v1 + fr); fb(s1, s1 + fr, v0, v1 + fr); fb(s0 - fr, s1 + fr, v1, v1 + fr);
}
const minV = (a: V3, b: V3): V3 => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.min(a[2], b[2])];
const maxV = (a: V3, b: V3): V3 => [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.max(a[2], b[2])];

function flowerBox(mb: MeshBuilder, a: V3, b: V3, n: V3, r: () => number) {
  const lo = add(a, scl(n, 0.02)), hi = add(add(b, scl(n, 0.16)), [0, -0.14, 0]);
  mb.paint(hexRGB("#8a5a3a"), M.plank);
  mb.box(minV(lo, hi), maxV(lo, hi));
  const k = 3;
  for (let i = 0; i < k; i++) {
    const t = (i + 0.5) / k;
    const c = add(lerp3(a, b, t), add(scl(n, 0.1), [0, 0.02, 0]));
    mb.paint(hexRGB("#6f8a45"), M.leaf); mb.blob(c, [0.1, 0.08, 0.08], r() * 100, 0);
    if (r() < 0.8) { mb.paint(hexRGB(r() < 0.6 ? "#c9577a" : "#e08a4a"), M.leaf); mb.blob(add(c, [0, 0.05, 0.02]), [0.05, 0.04, 0.05], r() * 100, 0); }
  }
}

function roofFor(mb: MeshBuilder, v: Volume, yb: number, h: House, r: () => number, roofC: V3, wood: V3, wall: V3, trim: V3, out: HouseBuild, clearance = -Infinity, join?: RoofJoinPlan) {
  const kind = vkind(v);
  const w = v.x1 - v.x0, d = v.z1 - v.z0;
  const alongX = v.ridgeX ?? w >= d;
  const span = alongX ? d : w;
  const ov = v.overhang;
  const roofType = kind === "tower" ? "hip" : v.roof;
  if (roofType === "flat") { flatRoof(mb, v, yb, h, trim, wood, r); return; }
  const { rise: H, drop: normalDrop } = roofSeat(v);
  // The lowest barge board hangs 0.14 below the tile edge.
  const drop = Math.min(normalDrop, yb - clearance - 0.085);
  const half = span / 2;
  const yE = yb + 0.06 - drop;
  const Ht = H + drop;
  // local frame: a = along the ridge, c = across it
  const A: V3 = alongX ? [1, 0, 0] : [0, 0, 1], C: V3 = alongX ? [0, 0, 1] : [1, 0, 0];
  const cx = (v.x0 + v.x1) / 2, cz = (v.z0 + v.z1) / 2;
  const lenA = alongX ? w : d;
  const W = (a: number, c: number, y: number): V3 => [cx + A[0] * a + C[0] * c, y, cz + A[2] * a + C[2] * c];
  const rows = ROOF_ROWS;
  const tile = roofC, under = hexRGB("#6b4a33");
  const dotA = (p: V3) => p[0] * A[0] + p[2] * A[2];
  const dn = (p: V3): V3 => [p[0], p[1] - 0.08, p[2]];
  const plane = (E0: V3, E1: V3, R0: V3, R1: V3, out3: V3, lenFn: number) => {
    // rows from eave (t=0) to ridge (t=1); y from the profile
    const pts: V3[][] = [];
    for (let k = 0; k <= rows; k++) {
      const t = k / rows;
      const y = yE + Ht * roofProfile(t, v.curve);
      const p0 = lerp3(E0, R0, t), p1 = lerp3(E1, R1, t);
      pts.push([[p0[0], y, p0[2]], [p1[0], y, p1[2]]]);
    }
    for (let k = 0; k < rows; k++) {
      const [a0, a1] = pts[k], [b0, b1] = pts[k + 1];
      const s0 = (k / rows) * lenFn, s1 = ((k + 1) / rows) * lenFn;
      const ua0 = dotA(a0), ua1 = dotA(a1), ub0 = dotA(b0), ub1 = dotA(b1);
      mb.paint(tile, M.tile);
      mb.quad([a0, a1, b1, b0], add(out3, [0, 1.5, 0]), [[ua0, lenFn - s0], [ua1, lenFn - s0], [ub1, lenFn - s1], [ub0, lenFn - s1]]);
      mb.paint(under, M.plank);
      mb.quad([dn(a0), dn(a1), dn(b1), dn(b0)], [0, -1, 0]);
    }
    // fascia along the eave
    mb.paint(wood, M.plank);
    const [e0, e1] = pts[0];
    mb.quad([e0, e1, [e1[0], e1[1] - 0.13, e1[2]], [e0[0], e0[1] - 0.13, e0[2]]], out3);
    return pts;
  };
  /** Build one gable/shed slope with exact linear end bounds and optional V-notches for T-junctions. */
  const joinedSlope = (cE: number, cR: number, out3: V3, lo: SlopeBound, hi: SlopeBound, notches: SlopeNotch[]) => {
    const lenFn = Math.abs(cE - cR);
    const topOut = add(out3, [0, 1.5, 0]);
    const at = (t: number, a: number): V3 => W(a, cE + (cR - cE) * t, yE + Ht * roofProfile(t, v.curve));
    const aLo = (t: number) => lo.eave + (lo.ridge - lo.eave) * t;
    const aHi = (t: number) => hi.eave + (hi.ridge - hi.eave) * t;
    const pts: V3[][] = [];
    for (let k = 0; k <= rows; k++) {
      const t = k / rows;
      pts.push([at(t, aLo(t)), at(t, aHi(t))]);
    }
    for (let k = 0; k < rows; k++) {
      const t0 = k / rows, t1 = (k + 1) / rows;
      const ts = [t0];
      for (const n of notches) if (n.tMeet > t0 + 1e-4 && n.tMeet < t1 - 1e-4) ts.push(n.tMeet);
      ts.push(t1);
      ts.sort((a, b) => a - b);
      for (let ti = 0; ti < ts.length - 1; ti++) {
        const ta = ts[ti], tb = ts[ti + 1];
        if (tb - ta < 1e-5) continue;
        const loA = aLo(ta), hiA = aHi(ta), loB = aLo(tb), hiB = aHi(tb);
        const s0 = ta * lenFn, s1 = tb * lenFn;
        const active = notches.filter(n => ta < n.tMeet - 1e-5);
        for (let m = 0; m <= active.length; m++) {
          const lA = m === 0 ? loA : Math.max(loA, active[m - 1].center + active[m - 1].halfWidth * (1 - ta / active[m - 1].tMeet));
          const rA = m === active.length ? hiA : Math.min(hiA, active[m].center - active[m].halfWidth * (1 - ta / active[m].tMeet));
          const lB = m === 0 ? loB : Math.max(loB, active[m - 1].center + active[m - 1].halfWidth * (1 - tb / active[m - 1].tMeet));
          const rB = m === active.length ? hiB : Math.min(hiB, active[m].center - active[m].halfWidth * (1 - tb / active[m].tMeet));
          const wA = rA - lA, wB = rB - lB;
          if (wA <= 1e-4 && wB <= 1e-4) continue;
          if (wA <= 1e-4) {
            const pA = at(ta, (lA + rA) / 2), b0 = at(tb, lB), b1 = at(tb, rB);
            mb.paint(tile, M.tile);
            mb.tri([pA, b1, b0], topOut, [[dotA(pA), lenFn - s0], [dotA(b1), lenFn - s1], [dotA(b0), lenFn - s1]]);
            mb.paint(under, M.plank);
            mb.tri([dn(pA), dn(b1), dn(b0)], [0, -1, 0]);
          } else if (wB <= 1e-4) {
            const a0 = at(ta, lA), a1 = at(ta, rA), pB = at(tb, (lB + rB) / 2);
            mb.paint(tile, M.tile);
            mb.tri([a0, a1, pB], topOut, [[dotA(a0), lenFn - s0], [dotA(a1), lenFn - s0], [dotA(pB), lenFn - s1]]);
            mb.paint(under, M.plank);
            mb.tri([dn(a0), dn(a1), dn(pB)], [0, -1, 0]);
          } else {
            const a0 = at(ta, lA), a1 = at(ta, rA), b0 = at(tb, lB), b1 = at(tb, rB);
            mb.paint(tile, M.tile);
            mb.quad([a0, a1, b1, b0], topOut, [[dotA(a0), lenFn - s0], [dotA(a1), lenFn - s0], [dotA(b1), lenFn - s1], [dotA(b0), lenFn - s1]]);
            mb.paint(under, M.plank);
            mb.quad([dn(a0), dn(a1), dn(b1), dn(b0)], [0, -1, 0]);
          }
        }
      }
    }
    // fascia along visible (unnotched) eave segments
    mb.paint(wood, M.plank);
    const cuts: [number, number][] = notches.map(n => [n.center - n.halfWidth, n.center + n.halfWidth]);
    for (const [f0, f1] of subtractSpans(lo.eave, hi.eave, cuts)) {
      const e0 = at(0, f0), e1 = at(0, f1);
      mb.quad([e0, e1, [e1[0], e1[1] - 0.13, e1[2]], [e0[0], e0[1] - 0.13, e0[2]]], out3);
    }
    return pts;
  };
  const endOv = ov * 0.7;
  const ridgeY = yE + Ht * roofProfile(1, v.curve);
  const aL = -lenA / 2 - endOv, aR = lenA / 2 + endOv;
  if (roofType === "gable" || roofType === "shed") {
    const vergeLo = join?.vergeLo ?? true, vergeHi = join?.vergeHi ?? true;
    const slopes: { cE: number; cR: number; out: V3; side: -1 | 1 }[] = roofType === "gable"
      ? [{ cE: half + ov, cR: 0, out: C, side: 1 }, { cE: -half - ov, cR: 0, out: scl(C, -1), side: -1 }]
      : [{ cE: half + ov, cR: -half - 0.05, out: C, side: 1 }];
    for (const s of slopes) {
      const lo = join?.slopeLo[s.side] ?? { eave: aL, ridge: aL };
      const hi = join?.slopeHi[s.side] ?? { eave: aR, ridge: aR };
      const pts = joinedSlope(s.cE, s.cR, s.out, lo, hi, join?.notches[s.side] ?? []);
      // barge boards along exposed verges only (chunky, trim coloured)
      mb.paint(trim, M.plank);
      for (let k = 0; k < rows; k++) for (const e of [0, 1]) {
        if ((e === 0 && !vergeLo) || (e === 1 && !vergeHi)) continue;
        const p = pts[k][e], q = pts[k + 1][e];
        const dir: V3 = e === 0 ? scl(A, -1) : A;
        mb.quad([[p[0], p[1] + 0.03, p[2]], [q[0], q[1] + 0.03, q[2]], [q[0], q[1] - 0.14, q[2]], [p[0], p[1] - 0.14, p[2]]], dir);
      }
      // gable-end walls under exposed ends only, clipped to the wall line
      mb.paint(h.style === "plank" ? hexRGB(PALETTES[h.palette % PALETTES.length].wall) : wall, h.style === "plank" ? M.plank : M.plaster);
      for (const aw of [-lenA / 2, lenA / 2]) {
        if ((aw < 0 && !vergeLo) || (aw > 0 && !vergeHi)) continue;
        const dir: V3 = aw < 0 ? scl(A, -1) : A;
        for (let k = 0; k < rows; k++) {
          const ca = s.cE + (s.cR - s.cE) * (k / rows), cb = s.cE + (s.cR - s.cE) * ((k + 1) / rows);
          const loC = Math.min(Math.abs(ca), Math.abs(cb));
          if (loC >= half) continue;
          const clip = (c: number) => Math.sign(c) * Math.min(Math.abs(c), half);
          const c0 = clip(ca), c1 = clip(cb);
          const yAt = (c: number) => { const t = (c - s.cE) / (s.cR - s.cE); return yE + Ht * roofProfile(Math.min(1, Math.max(0, t)), v.curve) - 0.08; };
          mb.quad([W(aw, c0, yb), W(aw, c1, yb), W(aw, c1, yAt(c1)), W(aw, c0, yAt(c0))], dir);
        }
      }
      if (roofType === "shed") {
        // back wall up to the high side
        const cB = -half;
        mb.quad([W(-lenA / 2, cB, yb), W(lenA / 2, cB, yb), W(lenA / 2, cB, ridgeY - 0.08), W(-lenA / 2, cB, ridgeY - 0.08)], scl(C, -1));
      }
    }
    if (roofType === "gable") {
      mb.paint(hexRGB(PALETTES[h.palette % PALETTES.length].roof, 0.78), M.tile);
      const rLo = join?.ridgeLo ?? (aL - 0.02), rHi = join?.ridgeHi ?? (aR + 0.02);
      if (rHi - rLo > 0.05) mb.beam(W(rLo, 0, ridgeY + 0.02), W(rHi, 0, ridgeY + 0.02), C, 0.09, 0.07);
      for (const cap of join?.hipCaps ?? []) {
        for (let k = 0; k < rows; k++) {
          const t0 = k / rows, t1 = (k + 1) / rows;
          const pt = (t: number): V3 => W(
            cap.a1 + (cap.a0 - cap.a1) * t,
            cap.c1 + (cap.c0 - cap.c1) * t,
            yE + Ht * roofProfile(t, v.curve) + 0.02,
          );
          const p0 = pt(t0), p1 = pt(t1);
          const side: V3 = norm([-(p1[2] - p0[2]), 0, p1[0] - p0[0]]);
          mb.beam(p0, p1, side, 0.08, 0.065);
        }
      }
    }
  } else {
    // hip: four planes meeting a (possibly zero-length) ridge
    const ridgeHalf = Math.max(0, lenA / 2 - half);
    const eA = lenA / 2 + ov, eC = half + ov;
    const R0 = W(-ridgeHalf, 0, 0), R1 = W(ridgeHalf, 0, 0);
    plane(W(-eA, eC, 0), W(eA, eC, 0), R0, R1, C, eC);
    plane(W(eA, -eC, 0), W(-eA, -eC, 0), R1, R0, scl(C, -1), eC);
    plane(W(eA, eC, 0), W(eA, -eC, 0), R1, R1, A, eC);
    plane(W(-eA, -eC, 0), W(-eA, eC, 0), R0, R0, scl(A, -1), eC);
    mb.paint(hexRGB(PALETTES[h.palette % PALETTES.length].roof, 0.78), M.tile);
    if (ridgeHalf > 0.05) mb.beam(W(-ridgeHalf, 0, ridgeY + 0.02), W(ridgeHalf, 0, ridgeY + 0.02), C, 0.08, 0.06);
    if (kind === "tower") {
      mb.paint(hexRGB("#3a3430"), M.metal);
      mb.cyl(cx, cz, ridgeY, ridgeY + SPIRE, 0.03, 0.01, 5);
    }
  }
  // chimney
  if (kind !== "tower" && hsh(h.seed * 3.3 + v.x0 * 1.3 + v.z0 * 2.1) < 0.6 && lenA > 1.6) {
    const a = (hsh(h.seed + v.x1) < 0.5 ? -1 : 1) * lenA * 0.28;
    const c = half * 0.35;
    const t = 1 - c / (half + ov);
    const loB = join?.slopeLo[1], hiB = join?.slopeHi[1];
    const minA = loB ? loB.eave + (loB.ridge - loB.eave) * t : aL;
    const maxA = hiB ? hiB.eave + (hiB.ridge - hiB.eave) * t : aR;
    const inNotch = (join?.notches[1] ?? []).some(n => t < n.tMeet && Math.abs(a - n.center) < n.halfWidth * (1 - t / n.tMeet) + 0.25);
    if (a > minA + 0.22 && a < maxA - 0.22 && !inNotch) {
      const yRoof = yE + Ht * roofProfile(t, v.curve);
      const p = W(a, c, 0);
      mb.paint(hexRGB(PALETTES[h.palette % PALETTES.length].wall, 1.05), M.plaster);
      mb.box([p[0] - 0.17, Math.max(yRoof - 0.4, clearance + 0.01), p[2] - 0.17], [p[0] + 0.17, ridgeY + 0.45, p[2] + 0.17]);
      mb.paint(hexRGB("#8d7f6c"), M.stone);
      mb.box([p[0] - 0.21, ridgeY + 0.45, p[2] - 0.21], [p[0] + 0.21, ridgeY + 0.52, p[2] + 0.21]);
      mb.paint(hexRGB("#a55a3a"), M.plain);
      mb.cyl(p[0], p[2], ridgeY + 0.52, ridgeY + 0.66, 0.06, 0.05, 6);
      // Keep one smoke source per house, including the mesh's actual lean.
      const vent: V3 = [p[0], ridgeY + 0.66, p[2]];
      out.chimney ??= mb.xf ? mb.xf(vent) : vent;
    }
  }
}

function flatRoof(mb: MeshBuilder, v: Volume, yb: number, h: House, trim: V3, wood: V3, r: () => number) {
  // The floor band already closes the roof at the door threshold. Skin it just above the timber.
  const y = yb + 0.005;
  mb.paint(hexRGB("#d9c9a8"), M.plaster);
  mb.quad([[v.x0, y, v.z0], [v.x1, y, v.z0], [v.x1, y, v.z1], [v.x0, y, v.z1]], [0, 1, 0]);

  // Painted uprights shared at corners, with two straight timber rails between them.
  const { edges, area, awning } = terraceLayout(h, v);
  const posts: V3[] = [], inset = 0.08;
  for (const { side, start, end } of edges) {
    const { a, n } = sideLine(v, side);
    const length = end - start - 2 * inset;
    if (length < 0.08) continue;
    const point = (t: number, height: number): V3 => [a[0] + n[1] * t - n[0] * inset, y + height, a[1] - n[0] * t - n[1] * inset];
    const count = Math.ceil(length / 0.8);
    mb.paint(trim, M.plank);
    for (let i = 0; i <= count; i++) {
      const p = point(start + inset + length * i / count, 0);
      if (posts.some(q => Math.hypot(q[0] - p[0], q[2] - p[2]) < 0.001)) continue;
      posts.push(p);
      mb.box([p[0] - 0.035, y, p[2] - 0.035], [p[0] + 0.035, y + 0.4, p[2] + 0.035], "-y");
    }
    mb.paint(wood, M.plank);
    for (const height of [0.14, 0.35]) {
      const radius = height === 0.35 ? 0.028 : 0.018;
      mb.beam(point(start + inset, height), point(end - inset, height), [n[0], 0, n[1]], radius, radius, false);
    }
  }

  for (let i = 0; i < 2; i++) {
    const x = area.x0 + 0.35 + r() * (area.x1 - area.x0 - 0.7), z = area.z0 + 0.35 + r() * (area.z1 - area.z0 - 0.7);
    const seed = r() * 50, flower = r() < 0.6 ? r() * 50 : null;
    if (area.x1 - area.x0 < 0.7 || area.z1 - area.z0 < 0.7) continue;
    mb.paint(hexRGB("#b5603c"), M.plain); mb.cyl(x, z, y, y + 0.2, 0.1, 0.13, 7);
    mb.paint(hexRGB("#6f8a45"), M.leaf); mb.blob([x, y + 0.3, z], [0.18, 0.16, 0.18], seed, 0);
    if (flower !== null) { mb.paint(hexRGB("#c9577a"), M.leaf); mb.blob([x + 0.05, y + 0.38, z], [0.08, 0.07, 0.08], flower, 0); }
  }
  if (awning) {
    const { x0, z0, x1, z1 } = awning, ya = yb + AWNING_TOP;
    mb.paint(wood, M.plank);
    for (const [x, z] of [[x0, z0], [x1, z0], [x1, z1], [x0, z1]]) mb.cyl(x, z, y, ya, 0.035, 0.035, 5);
    mb.paint(trim, M.cloth);
    mb.quad([[x0, ya, z0], [x1, ya, z0], [x1, ya - 0.1, z1], [x0, ya - 0.1, z1]], [0, 1, 0]);
    mb.quad([[x0, ya, z0], [x1, ya, z0], [x1, ya - 0.1, z1], [x0, ya - 0.1, z1]], [0, -1, 0]);
  }
}

function lookoutTop(mb: MeshBuilder, v: Volume, base: number, wallFloors: number, trim: V3, wood: V3, roofC: V3, h: House, out: HouseBuild) {
  const y = base + wallFloors * FLOOR_H;
  const o = LOOKOUT_DECK;
  const x0 = v.x0 - o, x1 = v.x1 + o, z0 = v.z0 - o, z1 = v.z1 + o;
  mb.paint(wood, M.plank);
  mb.box([x0, y - 0.1, z0], [x1, y + 0.05, z1]);
  // brackets under the overhang
  for (const [x, z] of [[v.x0, v.z0], [v.x1, v.z0], [v.x1, v.z1], [v.x0, v.z1]]) {
    const dx = Math.sign(x - (v.x0 + v.x1) / 2), dz = Math.sign(z - (v.z0 + v.z1) / 2);
    mb.beam([x, y - 0.7, z], [x + dx * o * 0.9, y - 0.08, z + dz * o * 0.9], [dz, 0, -dx], 0.04, 0.04);
  }
  const top = lookoutRoof(v), yt = y + top.posts;
  for (const [x, z] of [[x0 + 0.08, z0 + 0.08], [x1 - 0.08, z0 + 0.08], [x1 - 0.08, z1 - 0.08], [x0 + 0.08, z1 - 0.08]]) mb.box([x - 0.06, y, z - 0.06], [x + 0.06, yt, z + 0.06]);
  // rail + rope
  mb.paint(hexRGB("#b89a70"), M.cloth);
  const rails: [V3, V3][] = [[[x0, 0, z0], [x1, 0, z0]], [[x1, 0, z0], [x1, 0, z1]], [[x1, 0, z1], [x0, 0, z1]], [[x0, 0, z1], [x0, 0, z0]]];
  for (const [a, b] of rails) {
    const pts: V3[] = [];
    for (let i = 0; i <= 8; i++) { const t = i / 8; const p = lerp3(a, b, t); pts.push([p[0], y + 0.55 - Math.sin(Math.PI * t) * 0.07, p[2]]); }
    mb.tube(pts, 0.022, 4);
  }
  // pyramid roof on posts
  const ov = 0.2, H = top.rise;
  const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
  const E = [[x0 - ov, z0 - ov], [x1 + ov, z0 - ov], [x1 + ov, z1 + ov], [x0 - ov, z1 + ov]];
  mb.paint(roofC, M.tile);
  for (let i = 0; i < 4; i++) {
    const [ax, az] = E[i], [bx, bz] = E[(i + 1) % 4];
    const out3: V3 = [(ax + bx) / 2 - cx, 0.5, (az + bz) / 2 - cz];
    mb.tri([[ax, yt, az], [bx, yt, bz], [cx, yt + H, cz]], out3);
    mb.tri([[ax, yt - 0.06, az], [bx, yt - 0.06, bz], [cx, yt + H - 0.06, cz]], [0, -1, 0]);
  }
  // pennant
  const yp = yt + H + PENNANT;
  mb.paint(hexRGB("#3a3430"), M.metal); mb.cyl(cx, cz, yt + H - 0.1, yp, 0.025, 0.02, 5);
  mb.paint(trim, M.cloth);
  mb.tri([[cx, yp - 0.02, cz], [cx, yp - 0.3, cz], [cx + 0.55, yp - 0.14, cz + 0.08]], [0, 0, 1]);
  mb.tri([[cx, yp - 0.02, cz], [cx, yp - 0.3, cz], [cx + 0.55, yp - 0.14, cz + 0.08]], [0, 0, -1]);
  // a hanging lantern
  mb.paint(hexRGB("#ffd08a"), M.lamp); mb.box([cx - 0.07, yt - 0.45, cz - 0.07], [cx + 0.07, yt - 0.25, cz + 0.07]);
  out.lights.push({ x: cx, y: yt - 0.35, z: cz, r: 3, i: 0.8 });
  void h;
}

/** A sandstone outcrop under a house: a noisy, rounded, stepped pedestal flaring into the slope,
 *  plus boulder shoulders hugging any wall that backs onto higher ground. */
function rockBase(mb: MeshBuilder, height: World["height"], v: Volume, base: number, gmin: number, seed: number) {
  const cx = (v.x0 + v.x1) / 2, cz = (v.z0 + v.z1) / 2, hw = (v.x1 - v.x0) / 2, hd = (v.z1 - v.z0) / 2;
  const M_ = 28, K = 7;
  const y0 = gmin - 0.8, y1 = base - 0.05;
  const ring = (k: number): V3[] => {
    const t = k / K; // 0 bottom .. 1 top
    const y = y0 + (y1 - y0) * t;
    const pts: V3[] = [];
    for (let i = 0; i < M_; i++) {
      const th = (i / M_) * Math.PI * 2, c = Math.cos(th), s = Math.sin(th);
      const step = (k % 2) * 0.07; // stepped strata ledges
      const off = 0.14 + Math.pow(1 - t, 1.6) * 1.0 + step + (fbm(th * 1.7 + seed * 9, t * 2.3 + cx * 0.3) - 0.5) * 0.45;
      const px = cx + (hw + off) * Math.sign(c) * Math.pow(Math.abs(c), 0.35);
      const pz = cz + (hd + off) * Math.sign(s) * Math.pow(Math.abs(s), 0.35);
      pts.push([px, k === K ? y1 : y + (fbm(th * 3.1, t * 5 + seed) - 0.5) * 0.18, pz]);
    }
    return pts;
  };
  const rings = Array.from({ length: K + 1 }, (_, k) => ring(k));
  mb.paint(hexRGB("#dba46b"), M.rock);
  for (let k = 0; k < K; k++) for (let i = 0; i < M_; i++) {
    const a = rings[k][i], b = rings[k][(i + 1) % M_], c = rings[k + 1][(i + 1) % M_], d = rings[k + 1][i];
    const mid = lerp3(lerp3(a, b, 0.5), lerp3(c, d, 0.5), 0.5);
    mb.quad([a, b, c, d], [mid[0] - cx, 0, mid[2] - cz]);
  }
  const top = rings[K];
  for (let i = 0; i < M_; i++) mb.tri([[cx, y1, cz], top[i], top[(i + 1) % M_]], [0, 1, 0]);
  // boulder shoulders on walls that back onto higher ground
  for (let s = 0; s < 4; s++) {
    const L = sideLine(v, s);
    const len = Math.hypot(L.b[0] - L.a[0], L.b[1] - L.a[1]);
    const n = Math.max(2, Math.round(len / 0.9));
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n;
      const px = L.a[0] + (L.b[0] - L.a[0]) * t, pz = L.a[1] + (L.b[1] - L.a[1]) * t;
      const out = height(Math.min(N, Math.max(0, px + L.n[0] * 1.3)), Math.min(N, Math.max(0, pz + L.n[1] * 1.3)));
      if (out < base + 0.35) continue;
      const topY = Math.min(out, base + FLOOR_H * 1.6);
      const r = rng(seed * 31 + i * 7 + s);
      const hgt = (topY - base) * 0.5 + 0.25;
      mb.blob([px + L.n[0] * (0.45 + r() * 0.2), base + hgt * 0.8, pz + L.n[1] * (0.45 + r() * 0.2)], [0.55 + r() * 0.3, hgt, 0.55 + r() * 0.3], r() * 99, 1);
    }
  }
}
