import { housePoint, FLOOR_H, PLINTH, DECK_Y, WATER_Y, N, type World, type House } from "./world.ts";

export function houseGround(world: World, h: House) {
  let gmin = Infinity, gmax = -Infinity, over = false;
  for (const v of h.volumes) for (let z = v.z0 + 0.1; z <= v.z1 - 0.1 + 1e-6; z += Math.max(0.3, (v.z1 - v.z0 - 0.2) / Math.ceil((v.z1 - v.z0) / 0.5)))
    for (let x = v.x0 + 0.1; x <= v.x1 - 0.1 + 1e-6; x += Math.max(0.3, (v.x1 - v.x0 - 0.2) / Math.ceil((v.x1 - v.x0) / 0.5))) {
      const q = housePoint(h, x, z);
      const g = world.height(Math.min(N, Math.max(0, q.x)), Math.min(N, Math.max(0, q.z)));
      gmin = Math.min(gmin, g); gmax = Math.max(gmax, g);
      if (g < WATER_Y + 0.05) over = true;
    }
  return { gmin, gmax, over };
}

export function houseFoundation(world: World, h: House) {
  const { gmin, gmax, over } = houseGround(world, h);
  let base: number, stilts = false, plinth = false, rock = false;
  if (h.benchY !== undefined) { base = h.benchY; plinth = true; }
  else if (h.foundation === "stilts") { base = Math.max(DECK_Y, gmax + 0.8); stilts = true; }
  else if (h.foundation === "rock" || (h.foundation === "auto" && !over && gmax - gmin > 1.1)) {
    // perched on a sandstone outcrop, keyed into the slope: the floor sits a little below the high side
    // never so deep the hill climbs past the lowest storey's windows
    const sink = Math.min(1.6, Math.min(...h.volumes.map(v => v.floors)) * FLOOR_H - 0.75);
    base = Math.max(gmin + PLINTH, gmax - Math.min(sink, (gmax - gmin) * 0.55)); rock = true;
    if (over) base = Math.max(base, DECK_Y);
  }
  else if (h.foundation === "keyed") {
    // Seat the plinth in a gentle slope, but don't bury the first storey when
    // an uphill brush stroke raises the back of the lot.
    base = Math.max(gmin + PLINTH, gmax - (FLOOR_H - 0.75), over ? DECK_Y : -Infinity);
    plinth = true;
  }
  else if (over) { base = Math.max(DECK_Y, gmax + PLINTH); stilts = true; }
  else if (gmax - gmin > 0.55) { base = gmax + PLINTH; stilts = true; }
  else { base = gmax + PLINTH; plinth = true; }
  if (h.benchY === undefined) base = h.extension?.y ?? Math.round(base * 20) / 20;
  return { base, gmin, gmax, over, stilts, plinth, rock };
}
