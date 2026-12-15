import type { Prop } from "./world.ts";
import type { Light } from "./houses.ts";
import { type MeshBuilder, M, hexRGB, rng } from "./mesh.ts";

const timber = "#543d33", iron = "#393837", brass = "#d99c49";

/** The quay is at +z; the low, unmarked goods hatch faces the water. */
export function storehouse(m: MeshBuilder, p: Prop, L: Light[]) {
  const r = rng(p.seed);
  const [roof, siding, doors] = [
    ["#487477", "#977359", "#a64f36"],
    ["#a45c47", "#ae8861", "#386460"],
    ["#546479", "#92705a", "#ba803d"],
  ][Math.floor(r() * 3)];
  const cargo = r() < 0.5 ? -1 : 1;
  const wood = (hex: string) => m.paint(hexRGB(hex), M.plank);
  const metal = (hex: string) => m.paint(hexRGB(hex), M.metal);
  wood("#876347").box([-2.1, -0.18, -1.6], [2.1, 0, 1.6]);
  wood(siding).box([-1.82, 0, -1.12], [1.82, 1.83, 1.12], "-y+y");
  for (const s of [-1, 1]) {
    const x = 1.82 * s, z = 1.12 * s;
    wood(timber);
    for (const end of [-1.12, 1.12]) m.box([x - 0.075, 0, end - 0.07], [x + 0.075, 1.86, end + 0.07]);
    m.box([-1.94, 1.74, z - 0.085], [1.94, 1.88, z + 0.085]);
    // High barred side lights above a stout diagonal brace.
    m.box([x - 0.05, 1.02, -0.83], [x + 0.05, 1.58, 0.83]);
    m.beam([x, 0.1, -1.1], [x, 1.04, 1.1], [1, 0, 0], 0.06, 0.065);
    for (const pane of [-0.49, 0, 0.49]) {
      m.paint(hexRGB("#698380"), M.glass).box([x - 0.06, 1.1, pane - 0.21], [x + 0.06, 1.5, pane + 0.21]);
    }
  }

  // A shallow gambrel, with copper seams at the change of pitch.
  const ridge = 2.46 + 0.17 * r();
  for (const s of [-1, 1]) {
    const z = s * 1.12;
    wood(siding);
    m.quad([[-1.96, 1.83, z], [1.96, 1.83, z], [1.42, 2.23, z], [-1.42, 2.23, z]], [0, 0, s]);
    m.tri([[-1.42, 2.23, z], [1.42, 2.23, z], [0, ridge, z]], [0, 0, s]);
    const knee = s * 1.42, edge = s * 2.05;
    m.paint(hexRGB(roof), M.tile);
    m.quad([[0, ridge, -1.34], [0, ridge, 1.34], [knee, 2.23, 1.34], [knee, 2.23, -1.34]], [0, 1, 0]);
    m.quad([[knee, 2.23, -1.34], [knee, 2.23, 1.34], [edge, 1.76, 1.34], [edge, 1.76, -1.34]], [0, 1, 0]);
    wood(timber);
    for (const end of [-1.34, 1.34]) {
      m.beam([0, ridge, end], [knee, 2.23, end], [0, 0, 1], 0.045, 0.05);
      m.beam([knee, 2.23, end], [edge, 1.76, end], [0, 0, 1], 0.045, 0.05);
    }
    m.box([edge - 0.045, 1.69, -1.36], [edge + 0.045, 1.78, 1.36]);
    metal("#987052").box([knee - 0.035, 2.2, -1.35], [knee + 0.035, 2.27, 1.35]);
  }
  wood(timber).box([-0.065, ridge - 0.06, -1.39], [0.065, ridge + 0.055, 1.39]);

  // Paired loading doors, brass pulls and hooded oil lamps.
  wood(timber).box([-1, 0, 1.11], [1, 1.75, 1.2]);
  for (const s of [-1, 1]) {
    const x = s * 0.46, lamp = s * 1.32;
    wood(doors).box([x - 0.44, 0.025, 1.19], [x + 0.44, 1.68, 1.24]);
    wood("#d0a46e").beam([s * 0.83, 0.26, 1.26], [s * 0.08, 1.44, 1.26], [0, 0, 1], 0.025, 0.055);
    for (const y of [0.2, 1.5]) metal(iron).box([s * 0.69 - 0.26, y - 0.04, 1.23], [s * 0.69 + 0.26, y + 0.04, 1.29]);
    metal(brass).cyl(s * 0.12, 1.28, 0.72, 0.89, 0.04, 0.04, 6);
    metal(iron).box([lamp - 0.04, 1.53, 1.1], [lamp + 0.04, 1.61, 1.39]);
    m.cyl(lamp, 1.35, 1.41, 1.55, 0.14, 0.045, 6);
    m.paint(hexRGB("#ffc579"), M.lamp).cyl(lamp, 1.35, 1.18, 1.41, 0.09, 0.1, 6);
    metal(iron).cyl(lamp, 1.35, 1.14, 1.18, 0.11, 0.11, 6);
    L.push({ x: lamp, y: 1.3, z: 1.35, r: 2.4, i: 0.65 });
  }

  // Hoist lashed high above the approach, with the fall tied off on a jamb.
  wood(timber).box([-0.075, 2.22, 1.09], [0.075, 2.34, 1.59]);
  metal(iron).box([-0.04, 2.06, 1.43], [0.04, 2.23, 1.5]);
  metal(brass).tube([[0, 2.08, 1.42], [0, 2.08, 1.53]], 0.13, 10);
  // Tubes are open-ended; close the two cheeks of the wheel around its pin.
  for (const z of [1.42, 1.53]) for (let i = 0; i < 10; i++) {
    const a = i * Math.PI / 5, b = (i + 1) * Math.PI / 5;
    m.tri([[0, 2.08, z], [0.13 * Math.cos(a), 2.08 + 0.13 * Math.sin(a), z],
      [0.13 * Math.cos(b), 2.08 + 0.13 * Math.sin(b), z]], [0, 0, z - 1.48]);
  }
  metal(iron).box([-0.035, 2.045, 1.41], [0.035, 2.115, 1.56]);
  m.paint(hexRGB("#dfbf84"), M.plain).tube([[-0.95, 1.54, 1.24], [-0.09, 2.18, 1.48], [0, 2.22, 1.48], [0.12, 2.15, 1.48], [0.14, 1.91, 1.48]], 0.021);
  metal(iron).tube([[0.14, 1.92, 1.48], [0.14, 1.84, 1.48], [0.22, 1.82, 1.48], [0.25, 1.89, 1.48]], 0.025);

  // A sliver of gold under an otherwise ordinary boarded-up rear shutter.
  const hatch = -cargo * 0.57, gap = 0.08 + r() * 0.22;
  wood("#332c2c").box([hatch - 0.71, 0, -1.17], [hatch + 0.71, 1.2, -1.11]);
  m.paint(hexRGB("#e79942"), M.lamp).box([hatch - 0.54, 0.03, -1.18], [hatch + 0.54, gap, -1.16]);
  wood(siding).box([hatch - 0.64, gap, -1.23], [hatch + 0.64, 1.16, -1.15]);
  for (const y of [gap + 0.08, 1.08]) wood(timber).box([hatch - 0.68, y - 0.045, -1.26], [hatch + 0.68, y + 0.045, -1.21]);
  L.push({ x: hatch, y: gap / 2, z: -1.39, r: 1.65, i: 0.43 });
  // Wax-sealed contraband bales and a little coopered keg, well off the landing.
  for (let i = 0, count = r() < 0.5 ? 1 : 2; i < count; i++) {
    const x = cargo * (1.49 - 0.08 * i), y = i * 0.33;
    m.paint(hexRGB(i ? "#b88a56" : "#d7b883"), M.cloth).box([x - 0.28, y, 1.16], [x + 0.28, y + 0.33, 1.56], "-y");
    for (const strap of [x - 0.16, x + 0.16]) wood(timber).box([strap - 0.022, y, 1.15], [strap + 0.022, y + 0.34, 1.57], "-y");
    m.paint(hexRGB("#a23e31"), M.plain).blob([x, y + 0.17, 1.56], [0.07, 0.07, 0.025], p.seed + i, 0);
  }
  const keg = -cargo * 1.47;
  wood("#a16940").cyl(keg, 1.36, 0, 0.53, 0.213, 0.213, 9);
  for (const y of [0.07, 0.42]) metal(iron).cyl(keg, 1.36, y, y + 0.045, 0.224, 0.224, 9);
}
