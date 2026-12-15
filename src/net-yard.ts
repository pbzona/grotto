import type { Prop } from "./world.ts";
import type { Light } from "./houses.ts";
import { type MeshBuilder, type V3, M, hexRGB, lerp3, rng } from "./mesh.ts";

const timber = "#674735", hemp = "#d3aa6b", linen = "#edd8ae";

function coil(m: MeshBuilder, x: number, z: number, phase: number) {
  const turns: V3[] = [];
  for (let i = 0; i <= 30; i++) {
    const a = phase + i * Math.PI / 5, r = 0.085 + i * 0.006;
    turns.push([x + r * Math.cos(a), 0.032, z + 0.8 * r * Math.sin(a)]);
  }
  m.paint(hexRGB(hemp), M.plain).tube(turns, 0.031, 4);
}

export function netYard(m: MeshBuilder, p: Prop, L: Light[]) {
  const r = rng(p.seed), color = (hex: string, pattern: number) => m.paint(hexRGB(hex), pattern);
  const [canvas, patch] = [["#45898a", "#cc6949"], ["#bd6047", "#e9b453"], ["#557e99", "#d79044"]][Math.floor(r() * 3)];
  for (let i = 0; i < 12; i++) {
    const z = -1.5 + i * 0.25;
    m.paint(hexRGB("#a8805b", 0.85 + r() * 0.3), M.plank).box([-2, -0.12, z], [2, 0, z + 0.242]);
  }

  // A bent spar lashed across two posts. The net hangs from the bend as well as both ends.
  const left = 2.14 + r() * 0.18, right = 1.79 + r() * 0.22, bend = (left + right) / 2 - 0.12;
  for (const [x, y] of [[-1.72, left], [1.72, right]]) {
    color(timber, M.plank).cyl(x, -1.25, 0, y + 0.19, 0.096, 0.073);
    color(hemp, M.plain).cyl(x, -1.25, y - 0.1, y + 0.1, 0.083, 0.083, 7, false);
  }
  const mid: V3 = [0, bend, -1.14];
  color("#916340", M.plank).tube([[-1.91, left + 0.05, -1.14], mid, [1.91, right, -1.14]], t => 0.081 - t * 0.028, 6);
  const sag = 0.17 + r() * 0.09;
  // Staggered knots share the same curved surface; each diagonal runs through several diamonds.
  function knot(i: number, j: number): V3 {
    const u = i / 16, v = j / 6, scallop = Math.abs(Math.sin(2 * Math.PI * u));
    const top = (u < 0.5 ? left : right) * Math.abs(2 * u - 1) + bend * (1 - Math.abs(2 * u - 1));
    return [(u - 0.5) * (3.44 - 0.22 * v), top * (1 - v) + 0.65 * v - (sag + 0.12 * v) * scallop,
      -1.14 + 0.47 * v + 0.19 * Math.sin(Math.PI * v) + 0.08 * scallop];
  }
  color("#47736c", M.cloth);
  for (const direction of [-1, 1]) for (let start = -4; start < 16; start += 2) {
    const line: V3[] = [];
    for (let j = 0; j <= 6; j++) {
      const i = start + j;
      if (i >= 0 && i <= 16) line.push(knot(direction === 1 ? i : 16 - i, j));
    }
    m.tube(line, 0.015, 3);
  }
  color(hemp, M.plain);
  for (const j of [0, 6]) m.tube(Array.from({ length: 17 }, (_, i) => knot(i, j)), 0.025, 4);
  for (const i of [0, 16]) m.tube([knot(i, 0), knot(i, 2), knot(i, 4), knot(i, 6)], 0.021, 4);
  for (let i = 1; i < 16; i += 2) {
    color(i % 4 === 1 ? "#df7343" : linen, M.plain).blob(knot(i, 0), [0.1, 0.125, 0.1], p.seed + i, 0);
  }

  // Salvaged sailcloth over the workbench, cut narrower at the front and slack between ties.
  const back: V3 = [-1.72, left, -1.14], front: V3 = [-1.77, 1.62, 0.21], tip: V3 = [-0.69, 1.81, 0.15];
  for (const [x, y, z] of [front, tip]) color(timber, M.plank).cyl(x, z, 0, y + 0.09, 0.068, 0.054, 6);
  function sail(i: number, j: number): V3 {
    const u = i / 6, v = j / 5;
    const a = lerp3(lerp3(back, mid, u), lerp3(front, tip, u), v);
    a[1] -= 0.19 * Math.sin(Math.PI * v) + 0.11 * v * Math.sin(Math.PI * u);
    a[2] -= 0.12 * v * Math.sin(Math.PI * u);
    return a;
  }
  const seam = 1 + Math.floor(r() * 3);
  for (let i = 0; i < 6; i++) for (let j = 0; j < 5; j++) {
    const repair = i >= seam && i < seam + 2 && (j === 2 || j === 3);
    color(repair ? patch : i === 0 || j === 4 ? linen : canvas, M.cloth);
    m.quad([sail(i, j), sail(i + 1, j), sail(i + 1, j + 1), sail(i, j + 1)], [0, 1, 0]);
  }
  color(hemp, M.plain).tube(Array.from({ length: 7 }, (_, i) => sail(i, 5)), 0.023, 4);

  color(timber, M.plank).box([-1.8, 0.55, -0.44], [-0.65, 0.64, 0.21]);
  for (const x of [-1.72, -0.73]) m.cyl(x, -0.36, 0, 0.55, 0.055, 0.055, 6, false);
  // Spools of twine on the bench, a tub of spare corks and two loose hanks on deck.
  for (const [x, thread] of [[-1.49, linen], [-1.15, canvas]] as const) {
    color(thread, M.cloth).cyl(x, -0.1, 0.67, 0.86, 0.093, 0.093, 8, false);
    for (const y of [0.64, 0.86]) color("#ad794e", M.plank).cyl(x, -0.1, y, y + 0.03, 0.12, 0.12, 8);
  }
  color("#9c6945", M.plank).cyl(1.5, -0.15, 0, 0.47, 0.27, 0.34, 9);
  for (const y of [0.09, 0.4]) color("#51493e", M.metal).cyl(1.5, -0.15, y, y + 0.045, 0.28 + y * 0.15, 0.29 + y * 0.15, 9, false);
  for (let i = 0; i < 5; i++) {
    const a = i * Math.PI * 2 / 5;
    color(i % 2 ? linen : patch, M.plain).blob([1.5 + 0.18 * Math.cos(a), 0.5, -0.15 + 0.18 * Math.sin(a)], [0.11, 0.15, 0.11], p.seed + i, 0);
  }
  coil(m, 0.78, -0.04, r() * 6);
  coil(m, 0.22, -0.22, r() * 6);

  color("#493831", M.metal).tube([tip, [-0.93, 1.8, 0.15], [-0.93, 1.45, 0.15]], 0.024, 4);
  m.cyl(-0.93, 0.15, 1.41, 1.5, 0.134, 0.054, 6);
  m.cyl(-0.93, 0.15, 1.13, 1.18, 0.104, 0.116, 6);
  color("#ffc579", M.lamp).cyl(-0.93, 0.15, 1.18, 1.41, 0.097, 0.089, 6, false);
  L.push({ x: -0.93, y: 1.3, z: 0.15, r: 2.4, i: 0.65 });
}
