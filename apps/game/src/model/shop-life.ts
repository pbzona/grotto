// Derived daily rhythm for shops and the hull tavern: completely computed from the world graph
// and the hour dial, with no persisted state. Unconnected venues stay quiet.

import { sstep, toWorld } from "./schema.ts";
import type { ShopType, World } from "./world.ts";
import { SHOP_DIMS, isShop, shopBase } from "./shop-rules.ts";
import { hullAccess } from "./hull-access.ts";
import type { Home, Visit } from "./villagers.ts";

export type VenueType = ShopType | "hull";

/** Smooth 0..1 activity window over a 24h clock; supports ranges wrapping past midnight (`close > 24`). */
function activeWindow(hour: number, open: number, peakStart: number, peakEnd: number, close: number): number {
  const sample = (h: number) => {
    if (h <= open || h >= close) return 0;
    if (h < peakStart) return sstep(open, peakStart, h);
    if (h > peakEnd) return 1 - sstep(peakEnd, close, h);
    return 1;
  };
  return Math.max(sample(hour), sample(hour + 24));
}

/** Smooth 0..1 hourly activity curve for a shop or hull tavern. */
export function shopActivityAt(type: VenueType, hour: number): number {
  const h = Number.isFinite(hour) ? ((hour % 24) + 24) % 24 : 0;
  switch (type) {
    case "bakery":     return activeWindow(h, 4.5, 6, 10.5, 13);
    case "market":     return activeWindow(h, 7.5, 9.5, 16.5, 19.5);
    case "netYard":    return activeWindow(h, 6.5, 8, 16, 18);
    case "boatyard":   return activeWindow(h, 7, 8.5, 16.5, 18.5);
    case "bathhouse":  return Math.max(0.35 * activeWindow(h, 6.5, 8, 13, 14.5), activeWindow(h, 13.5, 15.5, 21, 23));
    case "storehouse": return Math.max(0.75 * activeWindow(h, 8.5, 10, 15.5, 17), 0.9 * activeWindow(h, 19.5, 21, 24.5, 26));
    case "hull":       return activeWindow(h, 15.5, 18.5, 23.5, 26);
  }
}

export interface VenueCue {
  id: string;
  type: VenueType;
  node: string | null;
  connected: boolean;
  x: number;
  y: number;
  z: number;
  seed: number;
  chimney?: [number, number, number];
  steam?: [number, number, number][];
  glow?: { x: number; y: number; z: number; radius: number };
}

/** Walkable nodes reachable from any villager home on the current walkway graph. */
function homeReachable(world: World, homes: readonly Home[]): Set<string> {
  const seen = new Set<string>();
  const queue: string[] = [];
  for (const h of homes) {
    if (!world.nodes.has(h.node) || seen.has(h.node)) continue;
    seen.add(h.node);
    queue.push(h.node);
  }
  while (queue.length) {
    const id = queue.pop()!;
    for (const e of world.edgesOf(id)) {
      const other = e.a === id ? e.b : e.a;
      if (!seen.has(other) && world.nodes.has(other)) {
        seen.add(other);
        queue.push(other);
      }
    }
  }
  return seen;
}

/** Derived cue anchors and connectivity for every shop and hull tavern in the cove. */
export function shopVenues(world: World, homes: readonly Home[], visits: readonly Visit[]): VenueCue[] {
  const reachable = homeReachable(world, homes);
  const visitById = new Map(visits.map(v => [v.id, v]));
  const out: VenueCue[] = [];
  for (const p of world.props.values()) {
    if (!isShop(p.type) && p.type !== "hull") continue;
    const type: VenueType = p.type;
    const visit = visitById.get(p.id);
    const connected = !!visit && reachable.has(visit.node);
    if (type === "hull") {
      const access = hullAccess(world, p);
      const center = toWorld(p, 0, access.czm);
      const y = access.threshold;
      out.push({
        id: p.id, type, node: visit?.node ?? null, connected,
        x: p.x, y, z: p.z, seed: p.seed,
        glow: { x: center.x, y: y + 1.35, z: center.z, radius: 2.6 },
      });
      continue;
    }
    const base = shopBase(world, p);
    const { w, d } = SHOP_DIMS[type];
    const cue: VenueCue = { id: p.id, type, node: visit?.node ?? null, connected, x: p.x, y: base, z: p.z, seed: p.seed };
    if (type === "bakery") {
      // Matches the projecting oven chimney mouth in geometry/shops/shops.ts.
      const top = toWorld(p, w / 2 + 0.34, -d / 2 + 0.6);
      cue.chimney = [top.x, base + 4.08, top.z];
    } else if (type === "bathhouse") {
      // Matches the two flanking spring pools in geometry/shops/bathhouse.ts.
      cue.steam = [-1.29, 1.29].map(lx => {
        const pool = toWorld(p, lx, 0.97);
        return [pool.x, base + 0.4, pool.z] as [number, number, number];
      });
    } else if (type === "market") {
      cue.glow = { x: p.x, y: base + 1.55, z: p.z, radius: 2.2 };
    }
    out.push(cue);
  }
  return out.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** Activity strength (0..1) for a venue at `hour`: always 0 when unconnected. */
export function venueIntensity(venue: Pick<VenueCue, "type" | "connected">, hour: number): number {
  return venue.connected ? shopActivityAt(venue.type, hour) : 0;
}
