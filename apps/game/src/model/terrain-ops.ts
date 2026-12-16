import { MAX_LEVEL, N, PAINT_CH, type PaintType, type World } from "./world.ts";

export type TerrainOp = "raise" | "lower" | "flatten" | "smooth";

/** Apply one brush sample against a snapshot of the affected cells (smoothing must not read its own writes). */
export function applyTerrainStroke(world: World, op: TerrainOp, x: number, z: number, r: number, flat?: number): boolean {
  const cells: [number, number][] = [];
  for (let j = Math.floor(z - r); j <= Math.ceil(z + r); j++) for (let i = Math.floor(x - r); i <= Math.ceil(x + r); i++) {
    if (i >= 0 && j >= 0 && i < N && j < N && Math.hypot(i + 0.5 - x, j + 0.5 - z) <= r) cells.push([i, j]);
  }
  const orig = cells.map(([i, j]) => world.baseLevel(i, j));
  const next = cells.map(([i, j], k) => {
    const l = orig[k];
    let value = l;
    if (op === "raise") value = l + 1;
    else if (op === "lower") value = l - 1;
    else if (op === "flatten") value = l + Math.sign((flat ?? l) - l);
    else {
      // Read every neighbour from the pre-stroke world: writing as we went smeared the result.
      let sum = 0;
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) sum += world.baseLevel(i + di, j + dj);
      value = Math.round(sum / 9);
    }
    return Math.max(0, Math.min(MAX_LEVEL, value));
  });
  let changed = false;
  cells.forEach(([i, j], k) => {
    if (next[k] !== orig[k]) { world.setLevel(i, j, next[k]); changed = true; }
  });
  return changed;
}

export function applyPaintDisc(world: World, type: PaintType | "erase", x: number, z: number, r: number, strength = 1) {
  for (let j = Math.floor(z - r - 1); j <= Math.ceil(z + r); j++) for (let i = Math.floor(x - r - 1); i <= Math.ceil(x + r); i++) {
    if (i < 0 || j < 0 || i >= N || j >= N) continue;
    const d = Math.hypot(i + 0.5 - x, j + 0.5 - z);
    if (d > r + 0.5) continue;
    const f = Math.min(1, (r + 0.5 - d) / 1.0) * strength;
    const k = (j * N + i) * 4;
    if (type === "erase") { for (let c = 0; c < 4; c++) world.paint[k + c] = Math.max(0, world.paint[k + c] - f * 255); continue; }
    const ch = PAINT_CH[type];
    world.paint[k + ch] = Math.min(255, Math.max(world.paint[k + ch], f * 255));
    for (let c = 0; c < 4; c++) if (c !== ch) world.paint[k + c] = Math.max(0, world.paint[k + c] - f * 180);
  }
}
