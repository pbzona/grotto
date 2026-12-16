import { houseBox, N, WATER_Y, type House } from "./schema.ts";
import { isBuildingProp } from "./shop-rules.ts";
import type { World } from "./world.ts";
import type { WorldOps } from "./world-ops.ts";

// A wall on either axis can line up with a neighbour or a walk. Prefer the smaller turn.
function wallAngle(angle: number) {
  const quarter = Math.PI / 2;
  const rot = angle - Math.round(angle / quarter) * quarter;
  return Math.abs(rot) < 1e-5 ? 0 : rot;
}

/** Opposite land/water samples vote for the shore normal. Ignore weak signals
 * (tiny pools, open water, inland slopes) and never count the map edge as sea. */
function shoreAngle(world: World, x: number, z: number, longX: boolean) {
  let nx = 0, nz = 0;
  for (const radius of [2, 4]) for (let i = 0; i < 16; i++) {
    const a = i * Math.PI / 16, c = Math.cos(a), s = Math.sin(a);
    const dx = c * radius, dz = s * radius;
    if (Math.abs(dx) > Math.min(x, N - x) || Math.abs(dz) > Math.min(z, N - z)) continue;
    const land = Number(world.uncutHeight(x + dx, z + dz) > WATER_Y)
      - Number(world.uncutHeight(x - dx, z - dz) > WATER_Y);
    nx += c * land; nz += s * land;
  }
  if (Math.hypot(nx, nz) < 4) return 0;
  // Put the long wall along the coast, independent of which side is wet.
  const angle = longX ? Math.atan2(-nx, nz) : Math.atan2(nz, nx);
  const rot = angle - Math.round(angle / Math.PI) * Math.PI;
  return Math.abs(rot) < 1e-5 ? 0 : rot;
}

/** Opt-in for new homes only. Keep the proposal untouched for the actual placement. */
export function autoHouseBearing(world: World, proposal: House, ops: WorldOps): number {
  if (proposal.frame || proposal.volumes.length !== 1) return proposal.frame?.rot ?? 0;
  const v = proposal.volumes[0], { x, z } = houseBox(proposal, v);
  const radius = Math.hypot(v.x1 - x, v.z1 - z);
  const preview = (rot: number) => ops.previewHouse(rot ? { ...proposal, frame: { x, z, rot } } : proposal, true);

  // Keep a real doorway ahead of purely visual alignment, including axis-aligned snaps.
  let nearest = radius + 1.8, walk = 0;
  for (const e of world.edges.values()) {
    const a = world.nodes.get(e.a)!, b = world.nodes.get(e.b)!;
    const dx = b.x - a.x, dz = b.z - a.z;
    const t = Math.min(1, Math.max(0, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1)));
    const d = Math.hypot(a.x + t * dx - x, a.z + t * dz - z);
    if (d < nearest) { nearest = d; walk = wallAngle(Math.atan2(dz, dx)); }
  }
  if (walk) {
    const result = preview(walk);
    if (result.ok && result.value.dock) return walk;
  }
  const straight = preview(0);
  if (straight.ok && straight.value.dock) return 0;

  let neighbour: number | undefined;
  nearest = radius + 5;
  function consider(p: { x: number; z: number; rot: number }) {
    const d = Math.hypot(p.x - x, p.z - z);
    if (d < nearest) { nearest = d; neighbour = wallAngle(p.rot); }
  }
  for (const h of world.houses.values()) for (const volume of h.volumes) consider(houseBox(h, volume));
  for (const p of world.props.values()) if (isBuildingProp(p.type)) consider(p);
  if (neighbour !== undefined && (neighbour ? preview(neighbour).ok : straight.ok)) return neighbour;
  const shore = shoreAngle(world, x, z, v.x1 - v.x0 >= v.z1 - v.z0);
  return shore && preview(shore).ok ? shore : 0;
}
