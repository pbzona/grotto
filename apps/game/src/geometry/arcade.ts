import { FLOOR_H, WATER_Y, type House, type Volume, type World } from "../model/world.ts";
import { M, hexRGB, type V3 } from "./mesh.ts";
import { passageLift, type Passage } from "../model/passages.ts";
import type { HouseBuild } from "./houses.ts";

/** A shared wall has no window bays. Close just the shared length and return
 * the limits for the neighbouring volume's overhanging stonework and trim. */
export function arcadeWalls(out: HouseBuild, h: House, openings: Map<number, Passage>, base: number, wall: V3) {
  const limits = new Map<number, ((q: V3) => void)[]>();
  for (const [vi, p] of openings) {
    const v = h.volumes[vi];
    const bounds = (r: Volume) => p.alongX ? [r.x0, r.x1, r.z0, r.z1] : [r.z0, r.z1, r.x0, r.x1];
    const [a0, a1, b0, b1] = bounds(v);
    for (const [i, other] of h.volumes.entries()) {
      if (vi === i || openings.has(i)) continue;
      const [start, end, low, high] = bounds(other);
      const from = Math.max(start, a0), to = Math.min(end, a1);
      if (to - from < 0.001) continue;
      const sign = Math.abs(high - b0) < 0.001 ? 1 : Math.abs(low - b1) < 0.001 ? -1 : 0;
      if (!sign) continue;
      const edge = sign > 0 ? b0 : b1, margin = sign > 0 ? p.lo - edge : edge - p.hi;
      const at = (a: number, b: number, y: number): V3 => p.alongX ? [a, y, b] : [b, y, a];
      const face = edge - sign * 0.004;
      // Even the shared upper bay can become exposed where the wing's roof was lifted.
      const top = base + Math.min(v.floors, other.floors) * FLOOR_H + passageLift(p, base);
      out.mb.setOwner(`h:${h.id}:${i}`);
      out.mb.paint(wall, M.plaster);
      // Leave the ground-floor door and its bays on the parent wall.
      const bottom = p.threshold ? base + FLOOR_H : base - 0.06;
      out.mb.quad([at(from, face, bottom), at(to, face, bottom), at(to, face, top), at(from, face, top)], at(0, sign, 0));
      // Compress only projecting details, instead of flattening them all onto one plane.
      const axis = p.alongX ? 2 : 0, stop = edge + sign * (margin - 0.055);
      const list = limits.get(i) ?? [];
      list.push(q => {
        const excess = (q[axis] - stop) * sign;
        if (excess > 0 && q[1] <= p.ceiling + 0.2) q[axis] = stop + sign * Math.min(0.045, excess * 0.05);
      });
      limits.set(i, list);
    }
  }
  return limits;
}

/** Local coordinates: a follows the walk, b runs across it. The existing walk is
 * the floor. Keep the frame plumb, before the house's decorative lean is applied. */
export function arcade(out: HouseBuild, v: Volume, p: Passage, sill: number, height: World["height"], wall: V3, trim: V3) {
  const { mb } = out;
  const [a0, a1, b0, b1] = p.alongX ? [v.x0, v.x1, v.z0, v.z1] : [v.z0, v.z1, v.x0, v.x1];
  const at = (a: number, b: number, y: number): V3 => p.alongX ? [a, y, b] : [b, y, a];
  const box = (a: number, b: number, y: number, aa: number, bb: number, yy: number) => mb.box(at(a, b, y), at(aa, bb, yy));
  const oak = hexRGB("#855434"), dark = hexRGB("#57382b"), honey = hexRGB("#b47a46");
  const cap = sill - 0.19;
  // Deep lintels and a recessed limewashed soffit. No beam crosses below the clear height.
  mb.paint(hexRGB("#e5cfa6"), M.plaster);
  box(a0, b0, sill - 0.115, a1, b1, sill - 0.035);
  for (const a of [a0, a1]) {
    mb.paint(oak, M.plank);
    box(a - 0.085, b0 - 0.07, cap, a + 0.085, b1 + 0.07, sill - 0.025);
    mb.paint(trim, M.plank);
    box(a - 0.095, b0 - 0.085, cap + 0.09, a + 0.095, b1 + 0.085, cap + 0.13);
  }
  const bays = Math.ceil((a1 - a0) / 1.65);
  for (let i = 1; i < bays; i++) {
    const a = a0 + i * (a1 - a0) / bays;
    mb.paint(dark, M.plank);
    box(a - 0.055, b0, cap + 0.02, a + 0.055, b1, sill - 0.085);
  }

  // The narrow side may be the adjoining house wall. Never put a prop in the lane
  // to make the framing symmetric. On wider sides retain a plastered wall return.
  const cheek = (edge: number, sign: number, room: number) => {
    const infill = room > 0.72;
    const b = edge + sign * (infill ? room - 0.39 : 0.105);
    return { edge, sign, room, b, infill };
  };
  const sides = [cheek(b0, 1, p.lo - b0), cheek(b1, -1, b1 - p.hi)].sort((a, b) => b.room - a.room);
  for (const { edge, sign, room, b, infill } of sides) {
    if (room < 0.22) continue;
    if (infill) {
      const inner = b - sign * 0.025;
      const lo = Math.min(inner, edge + sign * 0.035), hi = Math.max(inner, edge + sign * 0.035);
      const foot = Math.min(...[a0, a1].flatMap(a => [lo, hi].map(t => {
        const [x, , z] = at(a, t, 0);
        return height(x, z);
      })), cap - 0.45);
      const plinth = Math.max(foot + 0.16, cap - 1.12);
      mb.paint(hexRGB("#b29674"), M.stone);
      box(a0 + 0.05, lo, foot - 0.24, a1 - 0.05, hi, plinth);
      mb.paint(wall, M.plaster);
      box(a0 + 0.04, lo, plinth, a1 - 0.04, hi, sill - 0.1);
      mb.paint(honey, M.plank);
      box(a0 + 0.025, lo - 0.02, plinth - 0.04, a1 - 0.025, hi + 0.02, plinth + 0.035);
    }
    mb.paint(dark, M.plank);
    box(a0 - 0.025, b - 0.085, cap - 0.02, a1 + 0.025, b + 0.085, sill - 0.08);
    for (let i = 0; i <= bays; i++) {
      const a = a0 + 0.075 + (a1 - a0 - 0.15) * i / bays;
      const [x, , z] = at(a, b, 0), g = height(x, z), boot = Math.min(cap - 0.32, Math.max(g + 0.18, WATER_Y + 0.12));
      mb.paint(hexRGB(g < WATER_Y ? "#48352b" : "#bda17c"), g < WATER_Y ? M.plank : M.stone);
      box(a - 0.105, b - 0.105, Math.min(g - 0.3, boot - 0.2), a + 0.105, b + 0.105, boot);
      if (g < WATER_Y) out.foam.push({ x, z, r: 0.06 });
      mb.paint(oak, M.plank);
      box(a - 0.08, b - 0.08, boot, a + 0.08, b + 0.08, cap);
      mb.paint(trim, M.plank);
      for (const y of [boot, cap - 0.105]) box(a - 0.097, b - 0.097, y, a + 0.097, b + 0.097, y + 0.06);
      // Knee braces run lengthwise when a cross-brace would steal headroom.
      mb.paint(honey, M.plank);
      const reach = Math.min(0.38, (a1 - a0 - 0.15) / bays * 0.4);
      for (const dir of [-1, 1]) {
        if (i + dir < 0 || i + dir > bays) continue;
        mb.beam(at(a, b, cap - reach), at(a + dir * reach, b, cap), at(0, 1, 0), 0.049, 0.048);
      }
      const knee = Math.min(0.36, room - Math.abs(b - edge) - 0.07);
      if (knee > 0.14 && (i === 0 || i === bays)) {
        mb.beam(at(a, b, cap - knee), at(a, b + sign * knee, cap + 0.04), at(1, 0, 0), 0.05, 0.05);
      }
    }
  }

  // A brass-capped lantern on the wider cheek, which has at least 0.24 of timber room.
  const { b } = sides[0];
  const a = a0 - 0.19, y = cap - 0.24;
  const [x, , z] = at(a, b, y), h = 0.09;
  mb.paint(hexRGB("#574332"), M.metal);
  box(a - 0.018, b - 0.018, y + h, a0, b + 0.018, y + h + 0.034);
  mb.cyl(x, z, y + h, y + h + 0.045, 0.088, 0.04, 6);
  mb.cyl(x, z, y - h - 0.025, y - h, 0.068, 0.08, 6);
  mb.paint(hexRGB("#ffd08a"), M.lamp).cyl(x, z, y - h, y + h, 0.06, 0.065, 6, false);
  out.lights.push({ x, y, z, r: 2.7, i: 0.78 });
}
