import { hullAccess } from "./hull-access.ts";
import { segDist } from "./schema.ts";
import { WATER_Y, N, type World, type Prop, type PropType } from "./world.ts";
import { grottoDims, quaySamples, grottoTies } from "./grotto.ts";
import { hullAccessFootprint, hullDims, landmarkSamples, isLandmark, isShop, isGreenery, shopHouseOverlap, shopShopOverlap, shopNodeClash, houseRoofReach, SHOP_DIMS, BOATYARD_SLIP, shopEntrance, shopFrontage, shopBase, bakeryDock, bathTerrace } from "./shop-rules.ts";

const clampN = (v: number) => Math.min(N - 0.01, Math.max(0.01, v));
const H = (w: World, x: number, z: number) => w.height(clampN(x), clampN(z));

export interface Fit {
  boarding?: { graph: World; join: { x: number; y: number; z: number } };
  /** Resolved grotto dock and the rest of the supplied variant options. */
  opts?: Prop["opts"];
  x: number; z: number; rot: number; ok: boolean; why?: string;
}

/** Prefer a nearby walk (including the middle of a span), then a low bank
 * beyond the quay. Keep this choice local to a site: don't move the mouth. */
function preferredDock(w: World, p: Prop) {
  const [left, right] = grottoTies({ ...p, opts: { ...p.opts, dock: "both" } });
  function distance(q: { x: number; z: number }, side: number) {
    let nearest = 8;
    for (const e of w.edges.values()) {
      const a = w.nodes.get(e.a)!, b = w.nodes.get(e.b)!;
      nearest = Math.min(nearest, segDist(q.x, q.z, a.x, a.z, b.x, b.z));
    }
    if (nearest < 8) return nearest;
    for (let d = 0; d <= 4; d++) {
      const x = q.x + side * d * Math.cos(p.rot), z = q.z + side * d * Math.sin(p.rot);
      if (x < 0 || z < 0 || x >= N || z >= N) break;
      const y = w.height(x, z, true);
      if (y >= WATER_Y && y <= WATER_Y + 1.5) return 8 + d;
    }
    return Infinity;
  }
  return distance(right, 1) < distance(left, -1) ? "right" : "left";
}

/** Does this landmark (at its current x/z/rot) collide with houses, walkways or other props? */
export function landmarkClash(w: World, p: Prop): string | null {
  const basePts = landmarkSamples(p);
  const pts: [number, number][] = p.type === "hull" ? [...basePts] : basePts as [number, number][];
  let stair: { x: number; z: number } | undefined;
  let hullLanding: { x: number; z: number } | undefined;
  const boardingEdges = new Set<string>();
  if (p.type === "hull") {
    const { landing, footLx, dz, at } = hullAccess(w, p);
    hullLanding = landing;
    stair = at(footLx + 0.84, dz);
    pts.push([stair.x, stair.z]);
    if (w.houseAt(landing.x, landing.z, 0.5) || Math.min(landing.x, landing.z, N - landing.x, N - landing.z) < 0.55) return "The boarding deck needs room";
    for (const o of w.props.values()) {
      if (o.id === p.id || isGreenery(o.type)) continue;
      const clearance = o.type === "sloop" ? 1.9 : 0.95;
      if (Math.hypot(o.x - landing.x, o.z - landing.z) < clearance || (isLandmark(o.type) && landmarkSamples(o).some(([x, z]) => Math.hypot(x - landing.x, z - landing.z) < 0.75))) return "The boarding deck is blocked";
    }
    for (const n of w.nodes.values()) {
      const d = Math.hypot(n.x - landing.x, n.z - landing.z);
      if (d < 0.06 && Math.abs(n.y - landing.y) < 0.1 && n.pad <= 1) continue;
      if (d < 0.42 + n.pad / 2) return "A post blocks the boarding deck";
    }
    for (const e of w.edges.values()) {
      const a = w.nodes.get(e.a)!, b = w.nodes.get(e.b)!;
      const dx = b.x - a.x, dz = b.z - a.z;
      const atA = Math.hypot(a.x - landing.x, a.z - landing.z) < 0.06;
      const atB = Math.hypot(b.x - landing.x, b.z - landing.z) < 0.06;
      if (atA || atB) {
        // The end of a wide dock stops at the landing, not a full half-width
        // past its post. Only exempt the stair sample on an outward approach.
        const outward = (atA ? -1 : 1) * (dx * Math.cos(p.rot) + dz * Math.sin(p.rot));
        if (outward > 0.5 * Math.hypot(dx, dz)) boardingEdges.add(e.id);
        continue;
      }
      const t = Math.min(1, Math.max(0, ((landing.x - a.x) * dx + (landing.z - a.z) * dz) / (dx * dx + dz * dz || 1)));
      if (Math.hypot(a.x + dx * t - landing.x, a.z + dz * t - landing.z) < 0.4 + e.width / 2) return "A walk blocks the boarding deck";
    }
  }
  if (isShop(p.type)) for (const h of w.houses.values()) for (const v of h.volumes)
    if (shopHouseOverlap(p, v, houseRoofReach(v), h)) return "Too close to a house roof";
  for (const [x, z] of pts) {
    if (x < 0.4 || z < 0.4 || x > N - 0.4 || z > N - 0.4) return "Too close to the edge";
    if (w.houseAt(x, z, 0.2)) return "A house is in the way";
  }
  if (isShop(p.type)) for (const n of w.nodes.values()) if (shopNodeClash(w, p, n)) return "A dock landing is in the way";
  const quay = p.type === "grotto" ? quaySamples(p) : [];
  for (const [x, z] of quay) {
    if (x < 0.4 || z < 0.4 || x > N - 0.4 || z > N - 0.4) return "The quay would run off the edge";
    if (w.houseAt(x, z, 0.1)) return "A house is in the way of the quay";
  }
  // walkways may already be tied onto the quay; anything else crossing it is in the way
  const ties = p.type === "grotto" ? grottoTies(p) : [];
  const tied = (n: { x: number; z: number }) => ties.some(t => Math.hypot(t.x - n.x, t.z - n.z) < 0.35);
  for (const e of w.edges.values()) {
    const a = w.nodes.get(e.a), b = w.nodes.get(e.b); if (!a || !b) continue;
    if (quay.length && !tied(a) && !tied(b)) for (const [x, z] of quay) {
      const dx = b.x - a.x, dz = b.z - a.z, L2 = dx * dx + dz * dz || 1e-6, t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / L2));
      if (Math.hypot(a.x + dx * t - x, a.z + dz * t - z) < e.width / 2 + 0.1) return "A walkway is in the way of the quay";
    }
    const dx = b.x - a.x, dz = b.z - a.z, L2 = dx * dx + dz * dz || 1e-6;
    const frontage = p.type === "bakery" && shopFrontage(w, p.type, p.x, p.z, p.rot, e);
    const tieEdge = p.type === "grotto" && (tied(a) || tied(b));
    const c = Math.cos(p.rot), s = Math.sin(p.rot);
    for (const [x, z] of pts) {
      if (stair && x === stair.x && z === stair.z && boardingEdges.has(e.id)) continue;
      const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / L2));
      if (Math.hypot(a.x + dx * t - x, a.z + dz * t - z) < e.width / 2 + 0.25) {
        if (isShop(p.type)) {
          const { d } = SHOP_DIMS[p.type];
          const lx = (x - p.x) * c + (z - p.z) * s, lz = -(x - p.x) * s + (z - p.z) * c;
          // Only the outer lip of the bakery's full-width stone apron can abut a parallel deck.
          if (frontage && lz >= d / 2 + 0.5) continue;
          // Split approach edges may no longer touch the door node. Keep their central corridor open.
          if ((p.type === "boatyard" ? lz < -d / 2 + 0.32 : lz > d / 2 - 0.32) && Math.abs(lx) < Math.max(0.9, e.width / 2 + 0.35)) continue;
        }
        // A walkway tied to a grotto quay may approach across the mouth front and graze the rock beside the tie,
        // but it must not cut through the vault.
        if (tieEdge && (ties.some(q => Math.hypot(q.x - x, q.z - z) < 1.1) || -(x - p.x) * s + (z - p.z) * c > 0.8 + 1e-6)) continue;
        return "A walkway is in the way";
      }
    }
  }
  for (const o of w.props.values()) {
    if (o.id === p.id) continue;
    if (isLandmark(o.type)) {
      if (isShop(p.type) && isShop(o.type) && shopShopOverlap(p, o)) return "Too close to another roof";
      const op = landmarkSamples(o);
      const overlaps = (ax: number, az: number, bx: number, bz: number) => Math.abs(ax - bx) < 0.6 && Math.abs(az - bz) < 0.6;
      for (const [x, z] of pts) {
        for (const [ox, oz] of op) if (overlaps(x, z, ox, oz)) return "Too close to another landmark";
        if (o.type === "grotto") for (const [ox, oz] of quaySamples(o)) if (overlaps(x, z, ox, oz)) return "Too close to another landmark";
        if (o.type === "hull") {
          const { landing, stair: ost } = hullAccessFootprint(o);
          if (Math.hypot(x - landing.x, z - landing.z) < 0.75 || overlaps(x, z, ost.x, ost.z)) return "Too close to another landmark";
        }
      }
      for (const [x, z] of quay) for (const [ox, oz] of op) if (overlaps(x, z, ox, oz)) return "Too close to another landmark";
      if (hullLanding) {
        if (o.type === "grotto") for (const [ox, oz] of quaySamples(o)) if (Math.hypot(hullLanding.x - ox, hullLanding.z - oz) < 0.75) return "The boarding deck is blocked";
        if (o.type === "hull") {
          const { landing } = hullAccessFootprint(o);
          if (Math.hypot(hullLanding.x - landing.x, hullLanding.z - landing.z) < 0.85) return "The boarding deck is blocked";
        }
      }
    } else if (o.type === "rowboat" || o.type === "sloop") {
      for (const [x, z] of pts) if (Math.hypot(o.x - x, o.z - z) < (o.type === "sloop" ? 1.4 : 0.8)) return "A boat is moored there";
    } else if (!isGreenery(o.type)) { // trees and shrubs just get covered
      for (const [x, z] of pts) if (Math.hypot(o.x - x, o.z - z) < 0.45) return "Something is in the way";
    }
  }
  return null;
}

/** Terrain score for a site; -Infinity when the ground can't take it. */
export function siteScore(w: World, p: Prop): { s: number; why?: string } {
  const c = Math.cos(p.rot), sn = Math.sin(p.rot);
  const G = (lx: number, lz: number) => w.height(clampN(p.x + lx * c - lz * sn), clampN(p.z + lx * sn + lz * c), p.type === "grotto");
  if (p.type === "grotto") {
    const { W: R, D } = grottoDims(p);
    // the mouth must open onto water and the vault must run back into a cliff
    let wet = 0, n = 0, back = 0, nb = 0, minBack = Infinity;
    for (let lx = -R - 0.6; lx <= R + 0.6 + 1e-6; lx += (R + 0.6) / 3) for (let lz = 1; lz <= 5.6; lz += 0.9) { n++; if (G(lx, lz) < WATER_Y - 0.3) wet++; }
    for (let lx = -R; lx <= R + 1e-6; lx += R / 2) for (let lz = -1.4; lz >= -D; lz -= 1.1) { const g = G(lx, lz); nb++; back += Math.min(g, WATER_Y + 5); minBack = Math.min(minBack, g); }
    back /= nb;
    if (wet / n < 0.85) return { s: -Infinity, why: "Needs open water in front of the mouth" };
    if (minBack < WATER_Y + 0.9 || back < WATER_Y + 2) return { s: -Infinity, why: "Needs a cliff to cut into" };
    return { s: back * 0.6 + (wet / n) * 3 };
  }
  if (p.type === "hull") {
    const { len, wid } = hullDims(p);
    const gs: number[] = [];
    for (let lz = -len * 0.45; lz <= len * 0.45 + 1e-6; lz += len * 0.15) for (const lx of [-wid * 0.4, 0, wid * 0.4]) gs.push(G(lx, lz));
    const lo = Math.min(...gs), hi = Math.max(...gs), mean = gs.reduce((a, b) => a + b, 0) / gs.length;
    if (mean < WATER_Y - 1.1) return { s: -Infinity, why: "Too deep — beach it on sand or shallows" };
    // Deep water beside the keel is not a wall of rock. Limit the exposed
    // bank, but allow the seaward edge to overhang a submerged terrace.
    if (hi - Math.max(lo, WATER_Y - 0.65) > 1.95 || hi > mean + 1.65)
      return { s: -Infinity, why: "Too steep for a beached hull" };
    return { s: -(hi - lo) * 2 - Math.abs(mean - (WATER_Y + 0.15)) * 1.2 };
  }
  if (isShop(p.type)) {
    const { w: wid, d } = SHOP_DIMS[p.type], gs: number[] = [];
    if (p.type === "bathhouse") {
      const terrace = bathTerrace(w, p), sill = G(0, d / 2 + 0.6);
      // A rising bank makes a natural backdrop, but the stone terrace can stand alone.
      if (terrace.peak - terrace.high > 5 || terrace.rise < -2.5 || terrace.high - terrace.low > 2.5)
        return { s: -Infinity, why: "Try a gentler slope for the pools" };
      if (sill < WATER_Y - 2 || terrace.low < WATER_Y - 2 || Math.abs(sill - terrace.high) > 2)
        return { s: -Infinity, why: "The baths need land or shallows near the entrance" };
      return { s: -Math.abs(terrace.rise - 2.5) * 0.08 - (terrace.high - terrace.low) * 0.3 };
    }
    for (const x of [-wid * 0.43, 0, wid * 0.43, ...(p.type === "bakery" ? [wid / 2 + 0.7] : [])]) for (const z of [-d * 0.43, 0, d * 0.43]) gs.push(G(x, z));
    const lo = Math.min(...gs), hi = Math.max(...gs);
    if (p.type === "netYard" || p.type === "storehouse") {
      // Both timber platforms have piles and a front landing. Neither needs a coastline.
      const front = G(0, d / 2 + 0.6);
      if (lo < WATER_Y - 2.6 || hi - lo > 3.1 || hi - front > 2.5)
        return { s: -Infinity, why: "Try a gentler slope or shallower water" };
      if (front > hi + 1.25) return { s: -Infinity, why: "The entrance needs clear ground" };
      return { s: -(hi - lo) * 0.25 - Math.abs(front - hi) * 0.25 };
    }
    if (p.type === "market") {
      if (lo < WATER_Y - 3.1 || hi - lo > 3.2 || G(0, d / 2 + 0.6) < WATER_Y - 3.1) return { s: -Infinity, why: "Too deep or steep for market stilts" };
      return { s: -(hi - lo) * 0.8 - Math.abs(hi - WATER_Y) * 0.05 };
    }
    const dock = p.type === "bakery" && w.isWater(p.x, p.z) ? bakeryDock(w, p) : undefined;
    if (dock) {
      if (lo < WATER_Y - 3.1 || hi - lo > 3.2 || hi > dock.y + 0.7 || H(w, dock.x, dock.z) > dock.y + 0.15) return { s: -Infinity, why: "The quay needs clear water and a steady dock" };
      return { s: -(hi - lo) * 0.8 };
    }
    if (p.type === "boatyard" ? [-wid * 0.43, 0, wid * 0.43].some(x => G(x, -d * 0.43) < WATER_Y + 0.05) : G(0, 0) < WATER_Y + 0.05 || gs.filter(g => g >= WATER_Y).length < 5) return { s: -Infinity, why: p.type === "bakery" && w.isWater(p.x, p.z) ? "Needs a connected dock for a stone quay" : "Needs mostly dry land beneath it" };
    if (hi - lo > (p.type === "boatyard" ? 2.7 : 2.65) || lo < WATER_Y - 1) return { s: -Infinity, why: "Too steep for this building" };
    const door = shopEntrance(p), entry = H(w, door.x, door.z);
    if (entry < WATER_Y + 0.05 || Math.abs(entry - hi) > (p.type === "boatyard" ? 1.5 : 1.55)) return { s: -Infinity, why: "The entrance needs dry, reachable ground" };
    if (p.type === "boatyard") {
      const lip = G(0, d / 2 + 0.35);
      if (lip < WATER_Y - 1 || hi - lip > 2.5) return { s: -Infinity, why: "The slipway needs a gentle shore" };
      let wet = 0;
      for (const x of [-0.65, 0, 0.65]) {
        const sea = G(x, d / 2 + BOATYARD_SLIP - 0.2);
        if (sea < WATER_Y - 0.15 && sea > WATER_Y - 2.3) wet++;
      }
      if (wet < 2) return { s: -Infinity, why: "The boatyard needs shallow water in front" };
      return { s: -(hi - lo) * 1.1 - Math.abs(entry - hi) - Math.abs(lip - WATER_Y) * 0.45 };
    }
    return { s: -(hi - lo) * 1.1 - Math.abs(entry - hi) };
  }
  // lighthouse: prefers level, high ground
  const gs = [G(0, 0), G(1, 0), G(-1, 0), G(0, 1), G(0, -1)];
  const lo = Math.min(...gs), hi = Math.max(...gs);
  if (lo < WATER_Y - 0.6) return { s: -Infinity, why: "Needs land to stand on" };
  if (hi - lo > 1.3) return { s: -Infinity, why: "Too steep here" };
  return { s: lo * 0.3 - (hi - lo) * 2 };
}

/**
 * Search around (hx, hz) for the best site. `flip` turns the hull end-for-end.
 * Headings are free: the grotto faces out of its cliff, the hull lies along the shore.
 */
export function fitLandmark(w: World, type: PropType, hx: number, hz: number, seed: number, opts: Prop["opts"], flip: boolean, selfId = "ghost", heading?: number, exact = false, sites?: Fit[]): Fit {
  const ranked: { fit: Fit; score: number }[] = [];
  const probe: Prop = { id: selfId, type, x: hx, z: hz, rot: 0, seed, opts };
  // An existing grotto may still have a seed-derived dock; don't move it on a cosmetic edit.
  const autoDock = type === "grotto" && opts?.dock === undefined && !w.props.has(selfId);
  let best: Fit | null = null, bestS = -Infinity, why = "Won't fit here";
  const count = isShop(type) ? 24 : 16;
  const rots = type === "lighthouse" ? [0] : isShop(type) && heading !== undefined ? [heading] : Array.from({ length: count }, (_, i) => (i / count) * Math.PI * 2);
  const R = exact ? 0 : type === "hull" ? 4 : ["bathhouse", "boatyard", "storehouse"].includes(type) ? 4 : type === "lighthouse" || isShop(type) ? 2.5 : 3;
  const consider = (x: number, z: number, rot: number, dockY?: number) => {
    const d = Math.hypot(x - hx, z - hz); if (d > R + 1e-6) return;
    const precise = dockY !== undefined || exact && isShop(type);
    const px = precise ? x : Math.round(x * 10) / 10, pz = precise ? z : Math.round(z * 10) / 10;
    probe.x = px; probe.z = pz; probe.rot = rot + (flip && type === "hull" ? Math.PI : 0);
    const sc = siteScore(w, probe);
    if (sc.s === -Infinity) { if (d < 0.36 && rot === rots[0]) why = sc.why ?? why; return; }
    if (dockY !== undefined && Math.abs(shopBase(w, probe) - dockY) > 0.25) return;
    const score = sc.s - d * 0.35 + (dockY === undefined ? 0 : 1.2);
    if (score <= bestS && (!sites || ranked.length >= 24 && score <= ranked[23].score)) return;
    if (autoDock) probe.opts = { ...opts, dock: preferredDock(w, probe) };
    let clash = landmarkClash(w, probe);
    if (autoDock && clash) {
      probe.opts = { ...opts, dock: probe.opts?.dock === "left" ? "right" : "left" };
      clash = landmarkClash(w, probe);
    }
    if (clash) { if (d < 0.36) why = clash; return; }
    const fit: Fit = { x: px, z: pz, rot: probe.rot, ok: true };
    if (type === "grotto") fit.opts = probe.opts;
    if (sites) {
      ranked.push({ fit, score }); ranked.sort((a, b) => b.score - a.score);
      if (ranked.length > 24) ranked.pop();
    }
    if (score > bestS) { bestS = score; best = fit; }
  };
  if (isShop(type) && !exact && heading === undefined) {
    // Continue a pier's actual bearing, even between manual turn increments.
    const offset = (SHOP_DIMS[type].d / 2 + 0.6) * (type === "boatyard" ? -1 : 1);
    for (const n of w.nodes.values()) {
      const edges = w.edgesOf(n.id);
      if (edges.length !== 1 || n.pad > 0) continue;
      const e = edges[0], a = w.nodes.get(e.a === n.id ? e.b : e.a)!;
      const rot = Math.atan2(n.x - a.x, a.z - n.z) + (offset < 0 ? Math.PI : 0);
      consider(n.x + Math.sin(rot) * offset, n.z - Math.cos(rot) * offset, rot, n.y);
    }
  }
  if (isShop(type) && !exact) for (const e of w.edges.values()) {
    const front = shopFrontage(w, type, hx, hz, heading, e, 0.65);
    if (front && front.y > H(w, front.x, front.z) + 0.18) consider(front.x, front.z, front.rot, front.y);
  }
  if ((type === "hull" || isShop(type)) && !exact) {
    // Visit near sites first. A fixed grid keeps small pointer motions from
    // changing every terrain sample and swinging the hull end for end.
    const cx = Math.round(hx * 2) / 2, cz = Math.round(hz * 2) / 2;
    for (let ring = 0; ring <= R * 2; ring++) {
      // Even perfectly flat sand cannot beat this distance penalty.
      const cutoff = sites ? ranked[23]?.score : bestS;
      if (cutoff !== undefined && -(ring * 0.5 - 0.25) * 0.35 <= cutoff) break;
      for (let i = -ring; i <= ring; i++) for (let j = -ring; j <= ring; j++) {
        if (Math.max(Math.abs(i), Math.abs(j)) !== ring) continue;
        for (const rot of rots) consider(cx + i / 2, cz + j / 2, rot);
      }
    }
  } else for (let dz = -R; dz <= R + 1e-6; dz += 0.5) for (let dx = -R; dx <= R + 1e-6; dx += 0.5)
    for (const rot of rots) consider(hx + dx, hz + dz, rot);
  if (type === "bakery" && !exact) for (const n of w.nodes.values()) {
    if (!w.edgesOf(n.id).length || w.height(n.x, n.z) >= WATER_Y) continue;
    for (const rot of rots) {
      const offset = SHOP_DIMS.bakery.d / 2 + 0.6;
      consider(n.x + Math.sin(rot) * offset, n.z - Math.cos(rot) * offset, rot);
    }
  }
  const selected = best as Fit | null;
  if (!selected) return { x: hx, z: hz, rot: heading ?? 0, ok: false, why };
  if (sites) sites.push(...ranked.map(r => r.fit));
  return selected;
}

/**
 * Search the whole map for grotto sites: cliffs with open water in front, clear of everything else.
 * Best first; `near` (when given) pulls the ranking toward a point, e.g. the village.
 */
export function grottoSites(w: World, seed: number, opts: Prop["opts"], near?: [number, number], limit = 12): Fit[] {
  const probe: Prop = { id: "ghost", type: "grotto", x: 0, z: 0, rot: 0, seed, opts };
  const found: (Fit & { s: number })[] = [];
  for (let z = 1.5; z < N - 1.5; z += 1) for (let x = 1.5; x < N - 1.5; x += 1) for (let i = 0; i < 16; i++) {
    const rot = (i / 16) * Math.PI * 2, c = Math.cos(rot), sn = Math.sin(rot);
    // cheap gate: dry behind, wet in front
    const G = (lx: number, lz: number) => w.height(clampN(x + lx * c - lz * sn), clampN(z + lx * sn + lz * c), true);
    if (G(0, -1.6) < WATER_Y + 0.9 || G(0, 2.5) > WATER_Y - 0.3) continue;
    probe.x = x; probe.z = z; probe.rot = rot;
    const sc = siteScore(w, probe);
    if (sc.s === -Infinity) continue;
    found.push({ x, z, rot, ok: true, s: sc.s - (near ? Math.hypot(x - near[0], z - near[1]) * 0.25 : 0) });
  }
  found.sort((a, b) => b.s - a.s);
  const out: Fit[] = [];
  for (const f of found) {
    if (out.length >= limit) break;
    if (out.some(o => Math.hypot(o.x - f.x, o.z - f.z) < 2.5)) continue;
    probe.x = f.x; probe.z = f.z; probe.rot = f.rot;
    if (landmarkClash(w, probe)) continue;
    out.push({ x: f.x, z: f.z, rot: f.rot, ok: true });
  }
  return out;
}
