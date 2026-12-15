import { type MeshBuilder, type V3, M, hexRGB, rng } from "./mesh.ts";
import type { Prop } from "./world.ts";
import type { Light } from "./houses.ts";

// A low barrel vault disappears into the hillside. The flanking spring pools
// sit forward of the facade, clear of the central path to the changing rooms.
export function bathhouse(m: MeshBuilder, p: Prop, lights: Light[]) {
  const r = rng(p.seed);
  const [tile, curtain, bloom] = [
    ["#468a87", "#b75541", "#e57877"], ["#b46547", "#497977", "#cd547e"], ["#57768b", "#d89b45", "#eeac65"],
  ][Math.floor(r() * 3)];
  const limestone = "#e5bd86", stone = "#ce9764", dark = "#563831";
  const paint = (hex: string, mat: number) => m.paint(hexRGB(hex), mat);
  paint(stone, M.stone).box([-1.96, -0.12, -1.5], [1.96, 1.64, 0.43]);
  paint(limestone, M.stone).box([-2, 1.64, -1.5], [2, 1.78, 0.52]);
  paint(tile, M.tile).box([-1.97, 1.78, -1.47], [1.97, 1.84, 0.49]);
  // A low copper-green half dome, tucked into the rock. Its ribs echo the bays below.
  const dome = (i: number, j: number): V3 => {
    const a = Math.PI * i / 10, h = Math.PI * j / 10;
    return [1.24 * Math.cos(a) * Math.cos(h), 1.84 + 0.74 * Math.sin(h), -0.61 + 0.96 * Math.sin(a) * Math.cos(h)];
  };
  for (let i = 0; i < 10; i++) {
    const a = Math.PI * (i + 0.5) / 10;
    for (let j = 0; j < 5; j++) {
      const v = dome(i, j), u = dome(i + 1, j), top = dome(i, j + 1);
      m.paint(hexRGB(tile, 0.86 + 0.13 * (i % 2)), M.metal);
      if (j === 4) m.tri([v, u, top], [0, 1, 0]);
      else m.quad([v, u, dome(i + 1, j + 1), top], [Math.cos(a), 1, Math.sin(a)]);
    }
    if (i % 2 === 1) paint("#b7834a", M.metal).tube(Array.from({ length: 6 }, (_, j) => dome(i, j)), 0.025, 4);
  }
  for (let j = 0; j < 5; j++) {
    const v = dome(0, j), u = dome(10, j), top = dome(0, j + 1);
    paint(stone, M.stone);
    if (j === 4) m.tri([v, u, top], [0, 0, -1]);
    else m.quad([v, u, dome(10, j + 1), top], [0, 0, -1]);
  }
  paint("#d8a654", M.metal).cyl(0, -0.61, 2.54, 2.73, 0.1, 0.03, 8);

  // Each arch has a deep reveal, a fan of cut stones and a projecting keystone.
  function arch(x: number, radius: number, spring: number, door: boolean) {
    const rim = door ? 0.155 : 0.115, z = 0.57;
    const point = (a: number, rad: number, depth: number): V3 => [x + Math.cos(a) * rad, spring + Math.sin(a) * rad, depth];
    paint(dark, M.plank).box([x - radius, 0, 0.43], [x + radius, spring, 0.455]);
    for (const side of [-1, 1]) {
      const jamb = x + side * (radius + rim / 2);
      paint(limestone, M.stone).box([jamb - rim / 2, 0, 0.42], [jamb + rim / 2, spring, z]);
      m.box([jamb - rim * 0.72, spring - 0.09, 0.42], [jamb + rim * 0.72, spring, z + 0.04]);
    }
    for (let i = 0; i < 11; i++) {
      const a = Math.PI * i / 11, b = Math.PI * (i + 1) / 11;
      const outer = radius + rim + (i === 5 ? 0.055 : 0), front = z + (i === 5 ? 0.045 : 0);
      paint(door ? dark : "#fac277", door ? M.plank : M.glass);
      m.tri([[x, spring, 0.455], point(a, radius, 0.455), point(b, radius, 0.455)], [0, 0, 1]);
      m.paint(hexRGB(limestone, 0.86 + r() * 0.24), M.stone);
      m.quad([point(a, radius, front), point(a, outer, front), point(b, outer, front), point(b, radius, front)], [0, 0, 1]);
      for (const rad of [radius, outer]) {
        const sign = rad === radius ? -1 : 1;
        m.quad([point(a, rad, 0.43), point(a, rad, front), point(b, rad, front), point(b, rad, 0.43)], [sign * Math.cos((a + b) / 2), sign * Math.sin((a + b) / 2), 0]);
      }
    }
    if (door) {
      for (const side of [-1, 1]) {
        const edge = side * 0.49;
        paint(curtain, M.cloth).quad([[edge, 1, 0.49], [side * 0.025, 1, 0.49], [side * 0.32, 0.12, 0.54], [edge, 0.1, 0.53]], [0, 0, 1]);
      }
      paint(dark, M.plank).box([-0.53, 0.98, 0.46], [0.53, 1.04, 0.55]);
      paint("#f5cd83", M.lamp).blob([0, 1.26, 0.47], [0.12, 0.12, 0.04], 2, 1);
      return;
    }
    // Turquoise tile, a copper spout and a little bright thread of running water.
    paint(tile, M.tile).box([x - 0.35, 0.1, 0.455], [x + 0.35, spring, 0.47]);
    paint("#ba7742", M.metal).beam([x, 0.76, 0.46], [x, 0.72, 0.8], [1, 0, 0], 0.045, 0.045);
    paint("#a1dcd3", M.plain).tube([[x, 0.72, 0.8], [x, 0.66, 0.86], [x, 0.39, 0.94]], 0.025, 5);
    paint(stone, M.stone).cyl(x, 0.97, 0, 0.32, 0.46, 0.53, 12);
    paint(limestone, M.stone).cyl(x, 0.97, 0.31, 0.39, 0.55, 0.55, 12);
    paint("#5cb7ad", M.plain).cyl(x, 0.97, 0.39, 0.4, 0.45, 0.45, 12);
  }
  arch(0, 0.49, 1.06, true);
  for (const side of [-1, 1]) {
    arch(side * 1.29, 0.36, 0.9, false);
    const x = side * 0.77;
    paint(dark, M.metal).beam([x, 1.43, 0.42], [x, 1.43, 0.79], [1, 0, 0], 0.025, 0.025);
    m.cyl(x, 0.77, 1.32, 1.43, 0.13, 0.035, 6);
    paint("#ffd284", M.lamp).cyl(x, 0.77, 1.09, 1.32, 0.09, 0.1, 6);
    lights.push({ x, y: 1.21, z: 0.84, r: 2.5, i: 0.72 });
    const length = 3 + Math.floor(r() * 6);
    for (let i = 0; i < length; i++) {
      const u = side * (1.85 - i * 0.085);
      paint(i % 3 ? "#77964b" : bloom, M.leaf).blob([u, 1.84 + r() * 0.09, 0.48], [0.155, 0.13, 0.16], r(), 0);
    }
  }
  for (let i = 0; i < 3; i++) paint(tile, M.tile).box([-0.41, 0, 0.58 + i * 0.3], [0.41, 0.018, 0.86 + i * 0.3]);
}
