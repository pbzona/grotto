import { hullAccess } from "./hull-access.ts";
import { WATER_Y, N, propOpt, HULL_OPTS, GROTTO_OPTS, GROTTO_SINK, GROTTO_DECK, ARM_Z0, ARM_Z1, grottoQuays, grottoProfile, grottoWall, grottoDims, fbm, type World, type Prop } from "./world.ts";
import { MeshBuilder, M, hexRGB, rng, lerp3, add, type V3 } from "./mesh.ts";
import type { Light } from "./houses.ts";
import { PALETTES } from "./houses.ts";
import { hull, hullDeck, hullFloor, barrel } from "./props.ts";

/**
 * Landmarks (hull tavern, sea grotto, lighthouse) are big enough that they have to be sited, not dropped:
 * a solver searches around the cursor for a position and heading that suits the ground and clears
 * everything else, and the builders read the terrain so the result sits into it.
 */

const clampN = (v: number) => Math.min(N - 0.01, Math.max(0.01, v));
const H = (w: World, x: number, z: number) => w.height(clampN(x), clampN(z));

export { fitLandmark, grottoSites, landmarkClash, type Fit } from "./placement.ts";
export { grottoCells } from "./world.ts";

export function buildGrotto(mb: MeshBuilder, w: World, p: Prop, L: Light[]) {
  const r = rng(p.seed);
  const g = grottoDims(p), { D, T, chan, size } = g;
  const dock = propOpt(p, "dock", GROTTO_OPTS.dock);
  const deckY = GROTTO_DECK;
  const NU = 28, NV = 12;
  const noise = (u: number, v: number, k: number) => fbm(u * 4.2 + k * 0.7 + p.seed * 13, v * 3.1 + k * 0.3) - 0.5;
  /** vault point: f 0 is the inner face, f 1 the outer rock; the shell is never thinner than 3/4 of T */
  const shell = (f: number, u: number, v: number): V3 => {
    const th = Math.PI * u, cs = Math.cos(th), sn = Math.sin(th);
    const rin = 1 + (noise(u, v, 0) + 0.5) * 0.1, thick = T * (0.75 + (noise(u, v, 3) + 0.5) * 0.5) * f;
    const k = grottoProfile(v);
    const ax = (g.a * rin + thick) * k, by = (g.b * rin + thick) * k;
    return [Math.sign(cs) * Math.pow(Math.abs(cs), 2 / g.n) * ax, Math.pow(sn, 2 / g.n) * by - GROTTO_SINK, -D * v];
  };
  // non-planar rough quads are split so each half is lit by its own facing
  const face = (q: V3[], out: V3) => { mb.tri([q[0], q[1], q[2]], out); mb.tri([q[0], q[2], q[3]], out); };
  // nothing hangs into the space a person on the dock or a sloop's mast needs
  const floorAt = (x: number) => size === 2 && Math.abs(x) < chan + 0.3 ? 4.7 : deckY + 1.45;
  const prev = mb.xf!;
  mb.paint(hexRGB("#dba46b"), M.rock);
  for (let i = 0; i < NU; i++) for (let j = 0; j < NV; j++) {
    const u0 = i / NU, u1 = (i + 1) / NU, v0 = j / NV, v1 = (j + 1) / NV;
    const inn = [shell(0, u0, v0), shell(0, u1, v0), shell(0, u1, v1), shell(0, u0, v1)];
    const outr = [shell(1, u0, v0), shell(1, u1, v0), shell(1, u1, v1), shell(1, u0, v1)];
    const cI = lerp3(inn[0], inn[2], 0.5), cO = lerp3(outr[0], outr[2], 0.5);
    face(inn, [-cI[0], -cI[1] - GROTTO_SINK, 0]);
    face(outr, [cO[0], cO[1] + GROTTO_SINK, 0]);
  }
  // A broken lip rather than a flat cut. One shoulder projects further; the other
  // wears back into the bank. Keep the inner wall and the dock return untouched.
  const stone = rng(p.seed + 51.3);
  const shoulder = stone() < 0.5 ? 0.26 : 0.74;
  const lip = (u: number): V3 => {
    const q = shell(0.42 + 0.24 * noise(u, 0, 6), u, 0);
    const rise = Math.exp(-Math.pow((u - shoulder) / 0.19, 2));
    q[2] = Math.min(ARM_Z0 - 0.06, 0.18 + 0.3 * noise(u * 3, 0, 7)) +
      Math.min(1, Math.max(0, (q[1] - deckY - 1.65) * 2)) * (0.18 + 0.48 * rise);
    return q;
  };
  for (let i = 0; i < NU; i++) {
    const a = shell(0, i / NU, 0), b = shell(0, (i + 1) / NU, 0), c = shell(1, (i + 1) / NU, 0), d = shell(1, i / NU, 0);
    const m = lip(i / NU), n = lip((i + 1) / NU);
    face([a, b, n, m], [0, 0, 1]);
    face([m, n, c, d], [0, 0, 1]);
    const e = shell(0, i / NU, 1), f = shell(0, (i + 1) / NU, 1);
    mb.tri([[0, -GROTTO_SINK, -D * 0.95], e, f], [0, 0, 1]);
    const gg = shell(1, i / NU, 1), hh = shell(1, (i + 1) / NU, 1);
    face([e, f, hh, gg], [0, 0, -1]);
  }
  // The cave floor slopes into the carved seabed at the mouth rather than ending as a raised underwater shelf.
  const c = Math.cos(p.rot), s = Math.sin(p.rot), floorBase = -GROTTO_SINK - 0.05;
  const floorY = (lx: number, lz: number) => {
    const wx = p.x + lx * c - 0.15 * s, wz = p.z + lx * s + 0.15 * c;
    const mouth = Math.min(floorBase, w.height(clampN(wx), clampN(wz)) - WATER_Y);
    const t = Math.max(0, Math.min(1, (lz + D * 0.35) / (D * 0.35 + 0.15)));
    return floorBase + (mouth - floorBase) * t * t * (3 - 2 * t);
  };
  mb.paint(hexRGB("#b98d5c"), M.rock);
  for (let j = 0; j < NV; j++) {
    const a = shell(0, 0, j / NV), b = shell(0, 1, j / NV), cc = shell(0, 1, (j + 1) / NV), d = shell(0, 0, (j + 1) / NV);
    const z0 = j ? a[2] : 0.15, z1 = d[2], across = 12;
    for (let i = 0; i < across; i++) {
      const x0 = a[0] + (b[0] - a[0]) * i / across, x1 = a[0] + (b[0] - a[0]) * (i + 1) / across;
      const x2 = d[0] + (cc[0] - d[0]) * (i + 1) / across, x3 = d[0] + (cc[0] - d[0]) * i / across;
      mb.quad([[x0, floorY(x0, z0), z0], [x1, floorY(x1, z0), z0],
        [x2, floorY(x2, z1), z1], [x3, floorY(x3, z1), z1]], [0, 1, 0]);
    }
  }
  // the rock brow: from the shell's outer rim up to the cliff it is set into
  const ground = (lx: number, lz: number) => w.height(clampN(p.x + lx * c - lz * s), clampN(p.z + lx * s + lz * c), true) - WATER_Y;
  mb.paint(hexRGB("#dba46b"), M.rock);
  const BZ = -0.08, BU = NU * 2;
  for (let i = 0; i < BU; i++) {
    const q0 = shell(1, i / BU, 0), q1 = shell(1, (i + 1) / BU, 0);
    const t0 = ground(q0[0], BZ) + 0.05, t1 = ground(q1[0], BZ) + 0.05;
    if (t0 <= q0[1] && t1 <= q1[1]) continue;
    face([[q0[0], q0[1], BZ], [q1[0], q1[1], BZ], [q1[0], Math.max(q1[1], t1), BZ], [q0[0], Math.max(q0[1], t0), BZ]], [0, 0, 1]);
  }
  // Interlock low shelves with the sides of the vault. Bury the lowest one in
  // the seabed, then taper the stack back into the cliff, behind the quay.
  for (const sd of [-1, 1]) {
    const count = (sd > 0) === (shoulder < 0.5) ? 5 : 3;
    for (let i = 0; i < count; i++) {
      const u = (i + 0.5) * 0.052;
      const [x, y] = shell(0.78, sd > 0 ? u : 1 - u, 0);
      const depth = 0.48 + stone() * 0.42;
      const z = 0.26 - depth * 1.15 - stone() * 0.15;
      const bottom = i ? y - 0.53 : Math.min(-GROTTO_SINK, ground(x, z)) - 0.3;
      const top = y + 0.36 + stone() * 0.35;
      mb.blob([x, (top + bottom) / 2, z], [0.48 + stone() * 0.27, (top - bottom) / 2, depth], stone() * 99);
    }
  }
  // greenery trailing from the face of the arch and a few stalactites, all kept clear of heads and masts
  const vines = 3 + Math.floor(r() * 5);
  for (let i = 0; i < vines; i++) {
    const u = (0.15 + r() * 0.7) * NU, i0 = Math.floor(u);
    const q = lerp3(lip(i0 / NU), lip((i0 + 1) / NU), u - i0);
    const len = Math.min(0.3 + r() * 0.8, q[1] - floorAt(q[0]));
    if (len < 0.2) continue;
    const pts: V3[] = []; for (let k = 0; k <= 5; k++) pts.push([q[0] + Math.sin(k * 1.7 + i) * 0.04, q[1] + 0.05 - (k / 5) * len, q[2] + k * 0.012]);
    mb.paint(hexRGB("#5d7a3c"), M.leaf); mb.tube(pts, 0.02, 3);
    mb.paint(hexRGB("#6f8a45"), M.leaf); mb.blob([q[0], q[1] + 0.02, q[2]], [0.14, 0.09, 0.07], r() * 99, 0);
    mb.paint(hexRGB(r() < 0.3 ? "#c9577a" : "#6f8a45"), M.leaf);
    for (let k = 1; k < 5; k++) { const t = k / 4; mb.blob([pts[0][0] + (r() - 0.5) * 0.12, q[1] - t * len, q[2] + t * 0.06], [0.08, 0.07, 0.05], r() * 99, 0); }
  }
  mb.paint(hexRGB("#c99561"), M.rock);
  for (let i = 0; i < 8; i++) {
    const u = 0.2 + r() * 0.6, v = 0.2 + r() * 0.7; const q = shell(0, u, v);
    const len = Math.min(0.3 + r() * 0.35, q[1] - floorAt(q[0]));
    if (len > 0.12) mb.cyl(q[0] * 0.97, q[2], q[1] - len, q[1] + 0.1, 0.015, 0.1, 5);
  }
  /** signed x of the inner wall at height y and depth fraction v on side sd */
  const wallX = (sd: number, y: number, v: number) => {
    let lo = 0, hi = 0.5; // u from the foot (0) up to the crown (0.5), mirrored for the left side
    for (let k = 0; k < 24; k++) { const m = (lo + hi) / 2; if (shell(0, m, v)[1] < y) lo = m; else hi = m; }
    const q = shell(0, sd > 0 ? lo : 1 - lo, v); return q[0];
  };
  // the hidden dock runs from the channel edge to the wall
  const wallAtDeck = grottoWall(g, deckY) - 0.08;
  const lampY = deckY + 1.35;
  const sides = dock === "both" ? [-1, 1] : dock === "left" ? [-1] : [1];
  for (const sd of sides) {
    const xa = sd * wallAtDeck, xb = sd * chan;
    const x0 = Math.min(xa, xb), x1 = Math.max(xa, xb), xin = sd < 0 ? x0 : x1, xout = sd < 0 ? x1 : x0;
    mb.paint(hexRGB("#9c7b58"), M.plank);
    // planks run out past the mouth and turn along the cliff foot to the quay
    const z0 = ARM_Z1, nb = Math.floor((D * 0.85 + z0) / 0.24);
    const plank = (k: number) => {
      const z = z0 - 0.1 - k * 0.24, v = Math.max(0, -z / D);
      return { z, xw: sd * Math.min(Math.abs(xa), Math.abs(wallX(sd, deckY, v)) - 0.06) };
    };
    for (let k = 0; k < nb; k++) {
      const { xw, z } = plank(k);
      mb.box([Math.min(xw, xb), deckY - 0.06, z - 0.1], [Math.max(xw, xb), deckY, z + 0.1]);
    }
    mb.paint(hexRGB("#4c3b2e"), M.plank);
    const pile = (x: number, z: number) => {
      const seabed = H(w, p.x + x * c - z * s, p.z + x * s + z * c) - WATER_Y;
      const bed = z < 0 ? Math.max(seabed, floorY(x, z)) : seabed;
      if (bed < deckY - 0.06) mb.cyl(x, z, bed - 0.12, deckY - 0.05, 0.07, 0.07, 6);
    };
    // Keep even the last pair under a real plank as the cave narrows.
    for (let k = 0; k < 5; k++) {
      const { xw, z } = plank(Math.round(k * (nb - 1) / 4));
      pile(xw - sd * 0.1, z); pile(xb + sd * 0.1, z);
    }
    const q = grottoQuays(p).find(o => Math.sign(o.lx) === sd)!;
    const qa = Math.abs(q.qx) - q.half, qb = Math.abs(q.qx) + q.half, za = q.qz - q.half, zb2 = q.qz + q.half;
    mb.paint(hexRGB("#9c7b58"), M.plank);
    for (let x = Math.abs(xa) - 0.02; x < qa; x += 0.24) { const e = Math.min(qa, x + 0.22); mb.box([Math.min(sd * x, sd * e), deckY - 0.06, ARM_Z0], [Math.max(sd * x, sd * e), deckY, ARM_Z1]); }
    for (let z = za; z < zb2 - 0.01; z += 0.235) mb.box([Math.min(sd * qa, sd * qb), deckY - 0.06, z], [Math.max(sd * qa, sd * qb), deckY, Math.min(zb2, z + 0.215)]);
    mb.paint(hexRGB("#4c3b2e"), M.plank);
    for (const z of [za, zb2]) mb.box([Math.min(sd * qa, sd * qb), deckY - 0.18, z - 0.05], [Math.max(sd * qa, sd * qb), deckY - 0.06, z + 0.05]);
    for (const x of [qa, qb]) mb.box([sd * x - 0.05, deckY - 0.18, za], [sd * x + 0.05, deckY - 0.06, zb2]);
    for (let x = Math.abs(xa) + 0.4; x < qa - 0.2; x += 0.9) for (const z of [ARM_Z0 + 0.08, ARM_Z1 - 0.08]) pile(sd * x, z);
    for (const x of [qa + 0.08, qb - 0.08]) for (const z of [za + 0.08, zb2 - 0.08]) pile(sd * x, z);
    // a lamp on the quay's outer corner, against the cliff
    { const lx2 = sd * (qb - 0.12), lz2 = za + 0.12; mb.cyl(lx2, lz2, deckY, deckY + 1.5, 0.045, 0.05, 6); mb.beam([lx2, deckY + 1.45, lz2], [lx2, deckY + 1.45, lz2 + 0.3], [1, 0, 0], 0.02, 0.02);
      mb.paint(hexRGB("#ffd08a"), M.lamp); mb.box([lx2 - 0.07, deckY + 1.15, lz2 + 0.24], [lx2 + 0.07, deckY + 1.38, lz2 + 0.38]); L.push({ x: lx2, y: deckY + 1.3, z: lz2 + 0.3, r: 2.6, i: 0.7 }); }
    // bollards along the channel edge
    for (const z of [0.0, -D * 0.5]) mb.cyl(xout - sd * 0.12, z, deckY, deckY + 0.22, 0.06, 0.07, 6);
    const zb = -D * 0.72, xw = xin - sd * 0.1;
    if (r() < 0.7) { mb.paint(hexRGB("#9a7650"), M.plank); const xc = xw - sd * 0.2; mb.box([xc - 0.2, deckY, zb], [xc + 0.2, deckY + 0.45, zb + 0.4]); mb.box([xc - 0.15, deckY + 0.45, zb + 0.05], [xc + 0.15, deckY + 0.75, zb + 0.35]); }
    barrel(mb, xw - sd * 0.3, -D * 0.55, deckY, r);
    if (r() < 0.6) barrel(mb, xw - sd * 0.62, -D * 0.47, deckY, r);
    if (r() < 0.5) { const xc = xw - sd * 0.3; mb.paint(hexRGB("#8a5a2a"), M.plank); mb.box([xc - 0.21, deckY, -D * 0.3], [xc + 0.21, deckY + 0.28, -D * 0.3 + 0.3]); mb.paint(hexRGB("#ffd070"), M.lamp); mb.box([xc - 0.17, deckY + 0.28, -D * 0.3 + 0.04], [xc + 0.17, deckY + 0.31, -D * 0.3 + 0.26]); L.push({ x: xc, y: deckY + 0.4, z: -D * 0.3, r: 1.4, i: 0.4 }); }
    for (const z of [-0.3, -D * 0.4, -D * 0.75]) {
      const xl = wallX(sd, lampY + 0.4, -z / D);
      mb.paint(hexRGB("#3b332c"), M.metal); mb.beam([xl + sd * 0.12, lampY + 0.4, z], [xl - sd * 0.3, lampY + 0.4, z], [0, 0, 1], 0.02, 0.02);
      mb.box([xl - 0.03, lampY + 0.3, z - 0.06], [xl + 0.03, lampY + 0.5, z + 0.06]);
      mb.paint(hexRGB("#ffd08a"), M.lamp); mb.box([xl - sd * 0.36 - 0.06, lampY, z - 0.07], [xl - sd * 0.36 + 0.06, lampY + 0.23, z + 0.07]);
      L.push({ x: xl - sd * 0.36, y: lampY + 0.1, z, r: 3.1 + size * 0.5, i: 0.85 });
    }
  }
  // a boat tied up alongside when there's room: a skiff, or in the big cave a sloop with her sails furled
  if (dock !== "both" && r() < (size === 2 ? 0.85 : 0.75)) {
    const sd = sides[0], big = size === 2, bx = sd * (chan - (big ? 0.8 : 0.5)), bz = -D * (big ? 0.42 : 0.45);
    const sm = mb.xf!;
    mb.xf = (q: V3) => sm([q[0] + bx, q[1] + (big ? 0.32 : 0.2), q[2] + bz]);
    const col = hexRGB(["#3f8783", "#c0643f", "#e9dcbc"][Math.floor(r() * 3)]);
    if (big) {
      hull(mb, 3.8, 1.35, 0.6, col, hexRGB("#8a6a48"), hexRGB("#efe4cc"));
      mb.paint(hexRGB("#9c7b58"), M.plank); mb.box([-0.55, -0.05, -1.4], [0.55, 0.02, 1.2]);
      mb.paint(hexRGB("#6b4a33"), M.plank); mb.cyl(0, 0.35, 0, 4.1, 0.06, 0.045, 7);
      mb.beam([0, 0.75, 0.35], [0, 0.77, -1.7], [1, 0, 0], 0.035, 0.035);
      mb.paint(hexRGB("#ece0c4"), M.cloth); mb.tube([[0, 0.86, 0.3], [0.03, 0.88, -0.6], [0, 0.86, -1.6]], 0.09, 6);
      // floorboards just above the waterline keep the sea out of the hull
      mb.paint(hexRGB("#7d5f42"), M.plank); hullFloor(mb, 3.8, 1.35, 0.6, -0.32 + 0.05);
    } else {
      hull(mb, 1.8, 0.72, 0.28, col, hexRGB("#8a6a48"), hexRGB("#efe4cc"));
      mb.paint(hexRGB("#7d5f42"), M.plank); hullFloor(mb, 1.8, 0.72, 0.28, -0.2 + 0.04);
    }
    mb.xf = sm;
  }
  mb.xf = prev;
  void add;
}

// ---------------- hull tavern ----------------
export { hullPose } from "./hull-access.ts";

export function buildHullTavern(mb: MeshBuilder, w: World, p: Prop, L: Light[]) {
  const r = rng(p.seed);
  const pose = hullAccess(w, p);
  const { len, wid, dep, pitch, roll, y0 } = pose;
  const cabin = propOpt(p, "cabin", HULL_OPTS.cabin), roof = propOpt(p, "roof", HULL_OPTS.roof);
  const masts = propOpt(p, "masts", HULL_OPTS.masts), annex = propOpt(p, "annex", HULL_OPTS.annex);
  const hullCols = ["#3f5f63", "#2e4a52", "#5a3b2e", "#4d5a3a", "#6b4a33"];
  const hullC = hexRGB(hullCols[Math.floor(r() * hullCols.length)]), stripeC = hexRGB(["#b85a3a", "#d9a84e", "#efe4cc", "#3f8783"][Math.floor(r() * 4)]);
  const pal = PALETTES[Math.floor(r() * PALETTES.length)];
  const wallC = hexRGB(pal.wall), trimC = hexRGB(pal.trim), roofC = hexRGB(pal.roof);
  const c = Math.cos(p.rot), s = Math.sin(p.rot), cp = Math.cos(pitch), sp = Math.sin(pitch), cr = Math.cos(roll), sr = Math.sin(roll);
  // local (hull frame) → world
  const toWorld = (q: V3): V3 => {
    let [x, y, z] = q;
    [x, y] = [x * cr - y * sr, x * sr + y * cr];     // roll about the keel
    [y, z] = [y * cp + z * sp, -y * sp + z * cp];     // pitch bow up/down
    return [p.x + x * c - z * s, y0 + y, p.z + x * s + z * c];
  };
  const flat = (q: V3): V3 => [p.x + q[0] * c - q[2] * s, q[1], p.z + q[0] * s + q[2] * c]; // yaw only, absolute y
  const G = (lx: number, lz: number) => H(w, p.x + lx * c - lz * s, p.z + lx * s + lz * c);
  const Lp = (q: V3, rr: number, i: number, abs = false) => { const t = abs ? flat(q) : toWorld(q); L.push({ x: t[0], y: t[1], z: t[2], r: rr, i }); };
  mb.xf = toWorld;
  hull(mb, len, wid, dep, hullC, hexRGB("#6b4a33"), stripeC);
  mb.paint(hexRGB("#9c7b58"), M.plank);
  hullDeck(mb, len, wid, dep, 0.05, 0.13, -len * 0.42, len * 0.38);
  // portholes along the hull (the side toward the door gets them all)
  const nPort = Math.max(3, Math.round(len / 2));
  for (let i = 0; i < nPort; i++) {
    const z = -len * 0.33 + (i / (nPort - 1)) * len * 0.62;
    mb.paint([0.2, 0.3, 0.33], M.glass); mb.box([-wid * 0.5 - 0.02, -0.55, z - 0.18], [-wid * 0.5 + 0.2, -0.22, z + 0.18]);
    Lp([-wid * 0.5 - 0.4, -0.4, z], 1.8, 0.3);
  }
  // cabin: built level (only the hull follows the ground), anchored where the deck meets the cabin's middle
  const { cw, cz0, cz1, ch, base, ry, czm, dz, footLx, landing } = pose;
  const lvlY = pose.threshold - base;
  const level = (q: V3): V3 => { const hx = q[0], hz = q[2]; const b = toWorld([0, 0, 0]); return [b[0] + hx * c - hz * s, lvlY + q[1], b[2] + hx * s + hz * c]; };
  const Lv = (q: V3, rr: number, i: number) => { const t = level(q); L.push({ x: t[0], y: t[1], z: t[2], r: rr, i }); };
  mb.xf = level;
  mb.paint(wallC, r() < 0.5 ? M.plank : M.plaster); mb.box([-cw, base - 0.9, cz0], [cw, ry, cz1], "-y");
  mb.paint(hexRGB("#9c7b58"), M.plank); hullDeck(mb, len, wid, dep, base - 0.06, base, cz0 - 0.25, cz1 + 0.25, cw + 0.25, 0.1); // a level floor apron round the cabin, clipped to the hull
  if (cabin === "tall") { mb.paint(hexRGB("#7a5438"), M.plank); mb.box([-cw - 0.05, base + 1.1, cz0 - 0.05], [cw + 0.05, base + 1.2, cz1 + 0.05]); }
  // windows on both sides, both storeys
  const rows = cabin === "tall" ? [0.45, 1.55] : [0.42];
  for (const wy of rows) for (let k = 0; k < 3; k++) {
    const z = cz0 + (k + 0.5) * (cz1 - cz0) / 3;
    for (const side of [-1, 1]) {
      if (side < 0 && wy < 1 && Math.abs(z - dz) < 0.6) continue;
      const x = side * cw;
      mb.paint([0.2, 0.3, 0.33], M.glass);
      mb.box([x - 0.03, base + wy, z - 0.22], [x + 0.03, base + wy + 0.42, z + 0.22]);
      mb.paint(trimC, M.plank);
      mb.box([x + side * 0.04 - 0.02, base + wy - 0.05, z - 0.27], [x + side * 0.04 + 0.02, base + wy, z + 0.27]);
      if (side < 0) Lv([-cw - 0.3, base + wy + 0.2, z], 1.4, 0.22);
    }
  }
  // roof
  const ov = 0.28;
  if (roof === "gable" || roof === "hip") {
    const rh = cw * 0.85, ridge0 = roof === "hip" ? cz0 + cw * 0.8 : cz0 - ov, ridge1 = roof === "hip" ? cz1 - cw * 0.8 : cz1 + ov;
    mb.paint(roofC, M.tile);
    for (const sg of [-1, 1]) {
      mb.quad([[sg * (cw + ov), ry - 0.08, cz0 - ov], [sg * (cw + ov), ry - 0.08, cz1 + ov], [0, ry + rh, ridge1], [0, ry + rh, ridge0]], [sg, 1, 0]);
      mb.quad([[sg * (cw + ov), ry - 0.14, cz0 - ov], [sg * (cw + ov), ry - 0.14, cz1 + ov], [0, ry + rh - 0.06, ridge1], [0, ry + rh - 0.06, ridge0]], [0, -1, 0]);
    }
    if (roof === "hip") {
      for (const [ze, zr, sg] of [[cz0 - ov, ridge0, -1], [cz1 + ov, ridge1, 1]] as const)
        mb.tri([[-cw - ov, ry - 0.08, ze], [cw + ov, ry - 0.08, ze], [0, ry + rh, zr]], [0, 1, sg]);
    } else {
      mb.paint(wallC, M.plank);
      for (const zz of [cz0, cz1]) mb.tri([[-cw, ry, zz], [cw, ry, zz], [0, ry + rh - 0.1, zz]], [0, 0, zz - czm]);
    }
    // a patch or two of mismatched tiles
    mb.paint(hexRGB(pal.roof, 0.78), M.tile);
    for (let k = 0; k < 1 + Math.floor(r() * 2); k++) { const z = cz0 + r() * (cz1 - cz0 - 0.8); mb.box([cw * 0.15, ry + rh * 0.4, z], [cw * 0.75, ry + rh * 0.5, z + 0.6]); }
    // stove pipe
    mb.paint(hexRGB("#3b332c"), M.metal); mb.cyl(-cw * 0.4, cz0 + (cz1 - cz0) * 0.7, ry + rh * 0.4, ry + rh + 0.5, 0.07, 0.07, 6);
  } else {
    // flat roof terrace with a striped canvas awning and a rail
    mb.paint(hexRGB("#9c7b58"), M.plank); mb.box([-cw - 0.12, ry, cz0 - 0.12], [cw + 0.12, ry + 0.1, cz1 + 0.12]);
    mb.paint(hexRGB("#7a5438"), M.plank);
    for (const [x, z] of [[-cw, cz0], [cw, cz0], [cw, cz1], [-cw, cz1]]) mb.cyl(x, z, ry + 0.1, ry + 1.05, 0.04, 0.04, 5);
    mb.beam([-cw, ry + 0.5, cz0], [-cw, ry + 0.5, cz1], [1, 0, 0], 0.025, 0.025); mb.beam([cw, ry + 0.5, cz0], [cw, ry + 0.5, cz1], [1, 0, 0], 0.025, 0.025);
    const nS = 6;
    for (let k = 0; k < nS; k++) {
      const z0 = cz0 + (k / nS) * (cz1 - cz0), z1 = cz0 + ((k + 1) / nS) * (cz1 - cz0);
      mb.paint(k % 2 ? hexRGB("#efe4cc") : trimC, M.cloth);
      mb.quad([[-cw - 0.1, ry + 1.05, z0], [cw + 0.1, ry + 0.95, z0], [cw + 0.1, ry + 0.95, z1], [-cw - 0.1, ry + 1.05, z1]], [0, 1, 0]);
      mb.quad([[-cw - 0.1, ry + 1.05, z0], [cw + 0.1, ry + 0.95, z0], [cw + 0.1, ry + 0.95, z1], [-cw - 0.1, ry + 1.05, z1]], [0, -1, 0]);
    }
    barrel(mb, cw * 0.3, (cz0 + cz1) / 2, ry + 0.1, r);
    mb.paint(hexRGB("#ffcf80"), M.lamp); mb.box([-0.06, ry + 0.75, czm - 0.06], [0.06, ry + 0.92, czm + 0.06]); Lv([0, ry + 0.8, czm], 2.2, 0.5);
  }
  // door on the port side, at whichever deck end is free
  mb.paint(trimC, M.plank); mb.box([-cw - 0.04, base, dz - 0.3], [-cw + 0.01, base + 0.95, dz + 0.3]);
  mb.paint(hexRGB("#2e2a26"), M.metal); mb.box([-cw - 0.12, base + 1.02, dz - 0.35], [-cw - 0.04, base + 1.05, dz - 0.25]);
  mb.paint(hexRGB("#ffd08a"), M.lamp); mb.box([-cw - 0.14, base + 0.86, dz - 0.36], [-cw - 0.04, base + 1.02, dz - 0.24]);
  Lv([-cw - 0.4, base + 0.9, dz], 2.4, 0.7);
  // forward deck life for a stern cabin: barrel tables and a parasol
  if (cabin === "stern") {
    for (let k = 0; k < 2; k++) { const z = len * 0.08 + k * len * 0.14, x = (k ? 0.35 : -0.35); barrel(mb, x, z, base, r); }
    mb.paint(hexRGB("#7a5438"), M.plank); mb.cyl(0, len * 0.15, base, base + 1.5, 0.03, 0.03, 5);
    mb.paint(trimC, M.cloth); mb.cyl(0, len * 0.15, base + 1.3, base + 1.6, 0.9, 0.05, 8);
  }
  // masts
  const mastAt = masts === 2 ? [len * 0.3, -len * 0.05] : masts === 1 ? [len * 0.3] : [];
  const tips: V3[] = [];
  mb.paint(hexRGB("#6b4a33"), M.plank);
  if (masts === 0) mb.cyl(0.4, len * 0.3, base, base + 0.9 + r() * 0.4, 0.1, 0.09, 7); // broken stump
  for (const [k, mz] of mastAt.entries()) {
    const hgt = (k ? 2.6 : 3.4) + r() * 0.4, x = cabin !== "stern" && Math.abs(mz - czm) < (cz1 - cz0) / 2 ? cw + 0.2 : 0.3;
    mb.paint(hexRGB("#6b4a33"), M.plank); mb.cyl(x, mz, base, base + hgt, 0.1, 0.07, 7);
    mb.paint(hexRGB("#e9dcbc"), M.cloth);
    const top = base + hgt - 0.05;
    mb.tri([[x, top, mz], [x, top - 0.4, mz], [x, top - 0.2, mz + 1.0]], [1, 0, 0]); mb.tri([[x, top, mz], [x, top - 0.4, mz], [x, top - 0.2, mz + 1.0]], [-1, 0, 0]);
    tips.push([x, top - 0.2, mz]);
  }
  // strings of lanterns from the masts (or between them)
  const strands: [V3, V3][] = [];
  if (tips.length === 2) strands.push([tips[0], tips[1]]);
  for (const t of tips) strands.push([t, [-wid * 0.45, 0.4, len * 0.45]], [t, [-wid * 0.45, 0.4, -len * 0.25]]);
  mb.xf = null;
  for (const [k, [a, b]] of strands.slice(0, 3).entries()) {
    const A = level(a), B = k === 0 && tips.length === 2 ? level(b) : toWorld(b);
    const pts: V3[] = [];
    for (let i = 0; i <= 10; i++) { const t = i / 10; const q = lerp3(A, B, t); pts.push([q[0], q[1] - Math.sin(Math.PI * t) * 0.4, q[2]]); }
    mb.paint(hexRGB("#3b332c"), M.cloth); mb.tube(pts, 0.01, 3);
    for (let i = 2; i < 10; i += 2) { mb.paint(hexRGB(i % 4 ? "#ffcf80" : "#ff9f6a"), M.lamp); mb.blob(add(pts[i], [0, -0.07, 0]), [0.05, 0.07, 0.05], i, 0); L.push({ x: pts[i][0], y: pts[i][1], z: pts[i][2], r: 1.6, i: 0.28 }); }
  }
  // ---- things on the ground: yaw only, absolute heights ----
  mb.xf = flat;
  const doorW = level([-cw - 0.04, base, dz]);
  const gFoot = landing.y;
  // A supported half-landing receives either a new approach or a later walk.
  mb.paint(hexRGB("#604831"), M.plank);
  for (const x of [footLx - 0.28, footLx + 0.28]) for (const z of [dz - 0.32, dz + 0.32]) {
    const ground = G(x, z);
    if (ground < gFoot) mb.cyl(x, z, ground - 0.16, gFoot - 0.04, 0.065, 0.06, 6);
  }
  mb.paint(hexRGB("#9c7b58"), M.plank);
  for (let i = 0; i < 4; i++) mb.box([footLx - 0.4 + i * 0.2, gFoot - 0.1, dz - 0.43], [footLx - 0.21 + i * 0.2, gFoot, dz + 0.43]);
  const rise = doorW[1] - gFoot, steps = Math.max(1, Math.ceil(Math.abs(rise) / 0.2));
  const run = (-cw - 0.04 - footLx - 0.4) / steps;
  for (let i = 0; i < steps; i++) {
    const x = footLx + 0.4 + i * run, y = gFoot + rise * (i + 1) / steps;
    mb.box([x, y - 0.09, dz - 0.38], [x + run, y, dz + 0.38]);
  }
  for (const z of [dz - 0.29, dz + 0.29]) mb.beam([footLx + 0.3, gFoot - 0.08, z], [-cw, doorW[1] - 0.08, z], [0, 0, 1], 0.06, 0.09);
  // A beach stair is unnecessary once a walk occupies the approach.
  if (![...w.nodes.values()].some(n => Math.hypot(n.x - landing.x, n.z - landing.z) < 0.06)) {
    const beach = G(footLx - 0.75, dz), drop = gFoot - beach;
    if (beach > WATER_Y && drop > 0.18) {
      const count = Math.min(5, Math.ceil(drop / 0.2));
      for (let k = 1; k <= count; k++) {
        const x = footLx - 0.4 - k * 0.21;
        mb.box([x, beach - 0.15, dz - 0.38], [x + 0.21, gFoot - drop * k / (count + 1), dz + 0.38]);
      }
    }
  }
  // sign on a post
  const sgx = footLx + 0.75, sgz = dz + 0.86, gs = G(sgx, sgz);
  mb.paint(hexRGB("#6b4a33"), M.plank); mb.cyl(sgx, sgz, gs - 0.2, gs + 1.6, 0.04, 0.04, 6);
  mb.paint(hexRGB(["#e6a676", "#86b3a4", "#d9a84e"][Math.floor(r() * 3)]), M.plank); mb.box([sgx - 0.05, gs + 1.1, sgz - 0.4], [sgx + 0.03, gs + 1.5, sgz + 0.4]);
  Lp([footLx, gFoot + 1, dz], 3, 0.9, true);
  // annex beside the hull on the door side
  if (annex !== "none") {
    const ax0 = -wid / 2 - 2.3, ax1 = -wid / 2 - 0.15, az0 = 0.25, az1 = 3.05;
    const gMax = Math.max(G(ax0, az0), G(ax1, az0), G(ax0, az1), G(ax1, az1), WATER_Y);
    const dy = gMax + 0.35;
    mb.paint(hexRGB("#4c3b2e"), M.plank);
    for (const [x, z] of [[ax0 + 0.1, az0 + 0.1], [ax1 - 0.1, az0 + 0.1], [ax0 + 0.1, az1 - 0.1], [ax1 - 0.1, az1 - 0.1]]) mb.cyl(x, z, G(x, z) - 0.3, dy, 0.07, 0.07, 6);
    mb.paint(hexRGB("#a58461"), M.plank);
    for (let k = 0; k < Math.floor((az1 - az0) / 0.22); k++) { const z = az0 + k * 0.22 + 0.11; mb.box([ax0, dy - 0.05, z - 0.1], [ax1, dy, z + 0.1]); }
    if (annex === "deck") {
      for (let k = 0; k < 2; k++) { const x = ax0 + 0.6 + k * 1.0, z = az0 + 0.9 + k * 0.6; barrel(mb, x, z, dy, r); }
      mb.paint(hexRGB("#7a5438"), M.plank); mb.cyl(ax0 + 1.1, az0 + 1.2, dy, dy + 1.6, 0.03, 0.03, 5);
      mb.paint(trimC, M.cloth); mb.cyl(ax0 + 1.1, az0 + 1.2, dy + 1.35, dy + 1.7, 1.0, 0.05, 8);
      mb.paint(hexRGB("#6b4a33"), M.cloth);
      for (const x of [ax0 + 0.05, ax1 - 0.05]) { const pts: V3[] = []; for (let i = 0; i <= 6; i++) pts.push([x, dy + 0.55 - Math.sin(Math.PI * i / 6) * 0.06, az0 + (i / 6) * (az1 - az0)]); mb.tube(pts, 0.02, 4); }
    } else {
      // a little lean-to shack against the hull
      const sh = 1.3;
      mb.paint(wallC, M.plank); mb.box([ax0 + 0.2, dy, az0 + 0.2], [ax1, dy + sh, az1 - 0.3], "-y");
      mb.paint(roofC, M.tile);
      mb.quad([[ax0, dy + sh - 0.05, az0], [ax0, dy + sh - 0.05, az1], [ax1 + 0.1, dy + sh + 0.6, az1], [ax1 + 0.1, dy + sh + 0.6, az0]], [-1, 1, 0]);
      mb.quad([[ax0, dy + sh - 0.1, az0], [ax0, dy + sh - 0.1, az1], [ax1 + 0.1, dy + sh + 0.55, az1], [ax1 + 0.1, dy + sh + 0.55, az0]], [0, -1, 0]);
      mb.paint(wallC, M.plank);
      for (const z of [az0 + 0.2, az1 - 0.3]) mb.tri([[ax0 + 0.2, dy + sh, z], [ax1, dy + sh, z], [ax1, dy + sh + 0.55, z]], [0, 0, z - (az0 + az1) / 2]);
      mb.paint([0.2, 0.3, 0.33], M.glass); mb.box([ax0 + 0.17, dy + 0.5, az0 + 0.7], [ax0 + 0.22, dy + 0.9, az0 + 1.2]);
      Lp([ax0 - 0.2, dy + 0.7, az0 + 0.95], 1.6, 0.35, true);
    }
  }
  // bed the keel into the beach: a sand berm around the waterline, a few rocks and tufts
  for (let k = 0; k < 16; k++) {
    const a = (k / 16) * Math.PI * 2;
    const lx = Math.cos(a) * wid * 0.56, lz = Math.sin(a) * len * 0.5;
    const g = G(lx, lz);
    if (g < WATER_Y - 0.35) continue;
    mb.paint(hexRGB(g < WATER_Y + 0.15 ? "#c7a878" : "#dcc394"), M.plain);
    mb.blob([lx, g - 0.05, lz], [0.75, 0.22, 0.75], r() * 99, 0);
    if (r() < 0.25) { mb.paint(hexRGB("#d9a36c"), M.rock); mb.blob([lx * 1.15, g + 0.05, lz * 1.08], [0.3, 0.2, 0.26], r() * 99, 0); }
    else if (r() < 0.25 && g > WATER_Y + 0.3) { mb.paint(hexRGB("#8e9656"), M.leaf); mb.blob([lx * 1.12, g + 0.1, lz * 1.06], [0.25, 0.18, 0.25], r() * 99, 0); }
  }
  // props by the door
  barrel(mb, footLx + 0.72, dz - 0.9, G(footLx + 0.72, dz - 0.9), r);
  if (r() < 0.6) { mb.paint(hexRGB("#9a7650"), M.plank); const x = footLx + 0.8, z = dz - 1.6, g = G(x, z); mb.box([x - 0.25, g, z - 0.25], [x + 0.25, g + 0.45, z + 0.25]); }
}

export function buildLighthouseBase(mb: MeshBuilder, w: World, p: Prop, y: number) {
  // a stone plinth down to the lowest ground under the tower, so it never floats on a slope
  let lo = y;
  for (let k = 0; k < 12; k++) lo = Math.min(lo, H(w, p.x + Math.cos(k * 0.52) * 1.15, p.z + Math.sin(k * 0.52) * 1.15));
  if (lo < y - 0.05) { mb.paint(hexRGB("#b9a78b"), M.stone); mb.cyl(0, 0, lo - y - 0.4, 0.05, 1.25, 1.18, 14); }
}
