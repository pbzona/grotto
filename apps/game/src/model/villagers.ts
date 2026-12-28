import { hullAccess } from "./hull-access.ts";
import { DECK_Y, type ShopType, type World, type WalkNode, type WalkEdge } from "./world.ts";
import { grottoTieAt, grottoDockWalk } from "./grotto.ts";
import { isShop, shopEntrance, shopBase } from "./shop-rules.ts";
import { shopActivityAt } from "./shop-life.ts";
import { isStairs, ropeSag } from "./walkway-rules.ts";

/** The builder knows where landings end. Keep its geometry out of the simulation. */
interface Profile {
  yAt(d: number): number;
  steps?: number;
}
type ProfileFor = (edge: WalkEdge, a: WalkNode, b: WalkNode) => Profile;

/** The walkable network: walkway nodes and edges, plus any grotto docks they tie on to. */
export type Paths = Pick<World, "nodes" | "edges"> & Partial<Pick<World, "height" | "edgesOf">> & {
  profile?: (edge: WalkEdge) => Profile | undefined;
};

/** A tread is level with its higher end. Ease over each riser instead of popping up a whole step. */
function stairHeight(low: number, high: number, progress: number, steps: number) {
  const t = Math.max(0, Math.min(1, progress)) * steps;
  const i = Math.floor(t), f = Math.min(1, (t - i) * 2);
  return low + (high - low) * (i + f * f * (3 - 2 * f)) / steps;
}

/**
 * Villagers: a few people per house, living only on the walkway network. They are derived from the
 * world (never saved, never in undo). A house needs a walkway reaching one of its walls (a door) to
 * have anyone; its people stroll the walkways connected to that door, pause, and sometimes go home.
 * Three-free so it can be tested in node; the renderer reads `people` each frame.
 */

/** A house with a walkway at its door: `node` is the walk node against the wall. */
export interface Home { house: string; node: string; seed: number; size: number }

export type Phase = "in" | "walk" | "idle" | "out" | "home" | "visit" | "enter" | "inside" | "emerge";
export interface Visit { id: string; node: string; mode: "linger" | "enter"; type?: ShopType | "hull" | "lighthouse" }

/** Only real walkway ends at an accessible entrance attract residents. */
export function villagerVisits(world: World): Visit[] {
  const live = [...world.nodes.values()].filter(n => world.edgesOf(n.id).length === 1);
  const out: Visit[] = [];
  for (const p of world.props.values()) {
    let point: { x: number; z: number }, y: number, reach: number;
    if (isShop(p.type)) {
      point = shopEntrance(p); y = shopBase(world, p); reach = 0.3;
    } else if (p.type === "hull") {
      const { landing } = hullAccess(world, p);
      point = landing; y = landing.y; reach = 0.06;
    } else if (p.type === "lighthouse") {
      point = { x: p.x + Math.cos(p.rot) * 1.4, z: p.z + Math.sin(p.rot) * 1.4 };
      y = world.height(point.x, point.z) + 0.2; reach = 0.65;
    } else continue;
    const at = live.find(n => Math.hypot(n.x - point.x, n.z - point.z) < reach && Math.abs(n.y - y) < 0.45);
    if (at) out.push({ id: p.id, node: at.id, mode: p.type === "market" || p.type === "netYard" || p.type === "lighthouse" ? "linger" : "enter", type: p.type });
  }
  return out;
}
export interface Villager {
  id: string;
  house: string;
  seed: number;
  /** Lateral lane on the deck, as a fraction of half the width. */
  lane: number;
  speed: number;
  phase: Phase;
  /** 0 → 1 while appearing, 1 → 0 while leaving. */
  vis: number;
  /** Node ids still to walk; `from` is where the current leg started. */
  from: string;
  path: string[];
  /** Distance travelled along the current leg. */
  d: number;
  wait: number;
  /** Leaving for good (house gone) rather than just ducking indoors. */
  gone: boolean;
  /** A chosen shop, only while traveling to or visiting it. */
  visit?: string;
  x: number; y: number; z: number; heading: number;
  /** Walk cycle phase, advances with distance. */
  stride: number;
}

export const MAX_VILLAGERS = 14;
const SPEED = 0.55, FADE = 1.6;

/** How busy the walkways get: people per unit of walkway length. */
export const CROWDS = [
  { name: "Quiet", density: 0.12 },
  { name: "Lively", density: 0.22 },
  { name: "Bustling", density: 0.36 },
] as const;
export const DEFAULT_CROWD = 1;
/** localStorage key for the chosen crowd level. */
export const CROWD_KEY = "grotto.crowd";

const byId = (a: Home, b: Home) => (a.house < b.house ? -1 : a.house > b.house ? 1 : 0);

/**
 * One person per house, a second for larger houses when there's room. Each connected
 * stretch of walkway holds at most `density` people per unit of its length (at least one),
 * and the whole town at most MAX_VILLAGERS. Earliest house ids win, so counts stay stable.
 */
export function headcount(homes: Home[], world?: Paths, density = Infinity) {
  const out = new Map<string, number>();
  const groups = new Map<string, { room: number; homes: Home[] }>();
  if (world && Number.isFinite(density)) {
    const adj = adjacency(world), compOf = new Map<string, string>();
    for (const h of homes) {
      let key = compOf.get(h.node);
      if (!key) {
        const seen = new Set([h.node]), q = [h.node];
        while (q.length) for (const n of adj.get(q.pop()!) ?? []) if (!seen.has(n)) { seen.add(n); q.push(n); }
        let len = 0;
        for (const e of world.edges.values()) if (seen.has(e.a) && seen.has(e.b)) {
          const a = world.nodes.get(e.a)!, b = world.nodes.get(e.b)!;
          len += Math.hypot(b.x - a.x, b.z - a.z);
        }
        key = h.node;
        for (const n of seen) compOf.set(n, key);
        groups.set(key, { room: Math.max(1, Math.floor(len * density)), homes: [] });
      }
      groups.get(key)!.homes.push(h);
    }
  } else groups.set("", { room: Infinity, homes: [...homes] });
  let total = 0;
  for (const g of groups.values()) {
    g.homes.sort(byId);
    for (const h of g.homes) if (g.room > 0 && total < MAX_VILLAGERS) { out.set(h.house, 1); g.room--; total++; }
  }
  for (const g of groups.values()) for (const h of [...g.homes].sort((a, b) => b.size - a.size || byId(a, b))) {
    if (h.size < 2 || !out.has(h.house) || g.room <= 0 || total >= MAX_VILLAGERS) continue;
    out.set(h.house, 2); g.room--; total++;
  }
  return out;
}

function rand(seed: number) {
  let s = (Math.floor(seed * 2654435761) >>> 0) || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}

const GIVEN = ["Alba", "Bram", "Cora", "Dario", "Elio", "Fern", "Gilda", "Hugo", "Inez", "Joss", "Luca", "Mara", "Nico", "Orla", "Pietro", "Rosa"];
const FAMILY = ["Reed", "Bass", "Vale", "Costa", "Finch", "Sands", "Marin", "Riva", "Pike", "West", "Grey", "Rook", "Shaw", "Flint", "Cruz", "Bell"];
const TRADES = ["Fisher", "Baker", "Boatbuilder", "Merchant", "Net mender", "Sailmaker", "Cooper", "Fishmonger", "Dockhand", "Carpenter"];

/** Independent of the route RNG, so inspection never changes a walk. */
export function villagerProfile(seed: number) {
  const r = rand(seed);
  const pick = (list: string[]) => list[Math.floor(r() * list.length)];
  return { name: `${pick(GIVEN)} ${pick(FAMILY)}`, age: 18 + Math.floor(r() * 60), job: pick(TRADES) };
}

export class Villagers {
  people: Villager[] = [];
  private homes = new Map<string, Home>();
  private visits = new Map<string, Visit>();
  private r = rand(7);
  private hour?: number;
  /** People per unit of walkway; see CROWDS. */
  density: number = CROWDS[DEFAULT_CROWD].density;

  /** Reconcile with the world: new houses send someone out, removed ones fade, broken paths reset. */
  sync(world: Paths, homes: Home[], visits: Visit[] = []) {
    this.homes = new Map(homes.map(h => [h.house, h]));
    const previous = this.visits;
    this.visits = new Map(visits.filter(v => world.nodes.has(v.node)).map(v => [v.id, v]));
    const adj = adjacency(world);
    const compCache = new Map<string, Set<string>>();
    const comp = (id: string) => {
      let c = compCache.get(id);
      if (!c) {
        c = componentFrom(adj, id);
        for (const n of c) compCache.set(n, c);
      }
      return c;
    };
    const want = headcount(homes, world, this.density);
    const have = new Map<string, number>();
    for (const v of this.people) {
      const k = Number(v.id.split("#")[1]);
      const home = this.homes.get(v.house);
      const limit = want.get(v.house) ?? 0;
      if (v.gone) {
        if (home && k < limit) {
          v.gone = false;
          have.set(v.house, Math.max(have.get(v.house) ?? 0, k + 1));
          const reach = comp(home.node);
          if (!this.validWith(world, v, reach)) this.leave(v, false);
          else { v.phase = v.path.length ? "walk" : "in"; this.place(world, v); }
        }
        continue;
      }
      if (!home || k >= limit) { this.leave(v, true); continue; }
      have.set(v.house, Math.max(have.get(v.house) ?? 0, k + 1));
      const reach = comp(home.node);
      if (!this.validWith(world, v, reach) || (v.visit && (!this.visits.has(v.visit) || previous.get(v.visit)?.node !== this.visits.get(v.visit)!.node || !reach.has(this.visits.get(v.visit)!.node)))) this.leave(v, false);
      else if (v.phase !== "home" && v.phase !== "out") this.place(world, v);
    }
    for (const [house, n] of want) for (let k = have.get(house) ?? 0; k < n; k++) {
      const home = this.homes.get(house)!;
      this.people.push(this.spawn(world, home, k));
    }
  }

  private spawn(world: Paths, home: Home, k: number): Villager {
    const r = rand(home.seed * 13.7 + k * 3.1);
    const n = world.nodes.get(home.node)!;
    const v: Villager = {
      id: `${home.house}#${k}`, house: home.house, seed: r(), lane: (r() - 0.5) * 0.9, speed: SPEED * (0.8 + r() * 0.4),
      phase: "in", vis: 0, from: home.node, path: [], d: 0, wait: k * 2.5 + r() * 1.5, gone: false,
      x: n.x, y: n.y, z: n.z, heading: r() * Math.PI * 2, stride: 0,
    };
    return v;
  }

  /** Still standing on walkway that exists and reaches home? */
  private validWith(world: Paths, v: Villager, reach: Set<string>) {
    if (v.phase === "home" || v.phase === "out") return true;
    if (!world.nodes.has(v.from) || !reach.has(v.from)) return false;
    if (v.path.length) {
      if (!edgeBetween(world, v.from, v.path[0])) return false;
      for (let i = 0; i < v.path.length; i++) if (!reach.has(v.path[i]) || (i && !edgeBetween(world, v.path[i - 1], v.path[i]))) return false;
    }
    return true;
  }

  private leave(v: Villager, gone: boolean) {
    if (gone) v.gone = true;
    v.visit = undefined;
    if (v.phase !== "home") v.phase = "out";
  }

  update(world: Paths, dt: number, hour?: number) {
    this.hour = hour;
    dt = Math.min(dt, 0.25);
    for (const v of this.people) this.step(world, v, dt);
    this.people = this.people.filter(v => !(v.gone && v.phase === "home"));
  }

  private step(world: Paths, v: Villager, dt: number) {
    const home = this.homes.get(v.house);
    switch (v.phase) {
      case "out":
        v.vis = Math.max(0, v.vis - dt * FADE);
        if (v.vis <= 0) { v.phase = "home"; v.wait = 3 + this.r() * 6; v.path = []; }
        return;
      case "home": {
        if (v.gone || !home) return;
        v.wait -= dt;
        if (v.wait > 0) return;
        const n = world.nodes.get(home.node);
        if (!n) return;
        v.from = home.node; v.path = []; v.d = 0; v.x = n.x; v.y = n.y; v.z = n.z;
        v.phase = "in"; v.wait = 0.4 + this.r();
        return;
      }
      case "in":
        if (v.wait > 0) { v.wait -= dt; return; }
        v.vis = Math.min(1, v.vis + dt * FADE);
        if (v.vis >= 1) this.plan(world, v);
        return;
      case "idle":
        v.wait -= dt;
        if (v.wait <= 0) this.plan(world, v);
        return;
      case "visit":
        v.wait -= dt;
        if (v.wait <= 0) { v.visit = undefined; this.plan(world, v); }
        return;
      case "enter":
        v.vis = Math.max(0, v.vis - dt * FADE);
        if (v.vis <= 0) { v.phase = "inside"; v.wait = 2 + this.r() * 3; }
        return;
      case "inside":
        v.wait -= dt;
        if (v.wait <= 0) v.phase = "emerge";
        return;
      case "emerge":
        v.vis = Math.min(1, v.vis + dt * FADE);
        if (v.vis >= 1) { v.visit = undefined; this.plan(world, v); }
        return;
      case "walk": this.walk(world, v, dt);
    }
  }

  /** Choose somewhere to go: another node on the network, or back to the door to go in. */
  private plan(world: Paths, v: Villager) {
    const home = this.homes.get(v.house);
    if (!home) { this.leave(v, true); return; }
    const adj = adjacency(world);
    const reachSet = componentFrom(adj, home.node);
    const atHome = v.from === home.node;
    v.visit = undefined;
    let target: string;
    const destinations = [...this.visits.values()].filter(s => reachSet.has(s.node) && s.node !== v.from);
    if (destinations.length && this.r() < 0.5) {
      const weights = destinations.map(d => this.hour === undefined || !d.type || d.type === "lighthouse" ? 1 : 0.1 + shopActivityAt(d.type, this.hour));
      const total = weights.reduce((a, b) => a + b, 0);
      let pick = this.r() * total, dest = destinations[destinations.length - 1];
      for (let i = 0; i < destinations.length; i++) {
        pick -= weights[i];
        if (pick <= 0) { dest = destinations[i]; break; }
      }
      target = dest.node; v.visit = dest.id;
    } else if (!atHome && this.r() < 0.3) target = home.node;
    else {
      const others = [...reachSet].filter(id => id !== v.from);
      if (!others.length) { v.phase = "idle"; v.wait = 3 + this.r() * 4; return; }
      target = others[Math.floor(this.r() * others.length)];
    }
    const path = routeWith(world, adj, v.from, target);
    if (!path) { this.leave(v, false); return; }
    v.path = path; v.d = 0; v.phase = "walk";
  }

  private walk(world: Paths, v: Villager, dt: number) {
    let left = v.speed * dt;
    while (left > 0 && v.path.length) {
      const a = world.nodes.get(v.from), b = world.nodes.get(v.path[0]);
      if (!a || !b) { this.leave(v, false); return; }
      const L = Math.hypot(b.x - a.x, b.z - a.z);
      const go = Math.min(left, Math.max(0, L - v.d));
      v.d += go; left -= go; v.stride += go;
      if (v.d >= L - 1e-6) { v.from = v.path.shift()!; v.d = 0; }
    }
    this.place(world, v);
    if (!v.path.length) {
      const dest = v.visit && this.visits.get(v.visit);
      if (dest && v.from === dest.node) {
        v.phase = dest.mode === "linger" ? "visit" : "enter";
        v.wait = 2.5 + this.r() * 3;
        return;
      }
      v.visit = undefined;
      const home = this.homes.get(v.house);
      if (home && v.from === home.node && this.r() < 0.7) { v.phase = "out"; return; }
      v.phase = "idle"; v.wait = 2 + this.r() * 5;
    }
  }

  /** World position on the current leg, offset into the villager's lane, following rope-bridge sag. */
  private place(world: Paths, v: Villager) {
    const a = world.nodes.get(v.from)!;
    const b = v.path.length ? world.nodes.get(v.path[0]) : undefined;
    if (!b) { v.x = a.x; v.y = a.y; v.z = a.z; return; }
    const e = edgeBetween(world, a.id, b.id);
    const dx = b.x - a.x, dz = b.z - a.z, L = Math.max(1e-6, Math.hypot(dx, dz));
    v.d = Math.min(v.d, L); // a moved post may have shortened the current leg
    const t = v.d / L, ux = dx / L, uz = dz / L;
    // ease into the lane away from the posts so junctions don't make people jump sideways
    const lane = v.lane * ((e?.width ?? 1) / 2 - 0.15) * Math.min(1, Math.sin(Math.PI * t) * 3);
    v.x = a.x + dx * t - uz * lane; v.z = a.z + dz * t + ux * lane;
    v.y = e ? walkingHeight(world, e, a, b, v.d, v.x, v.z) : a.y + (b.y - a.y) * t;
    v.heading = Math.atan2(ux, uz);
  }
}

/** Sample a real or virtual leg in travel order. Profiles are stored in the edge's original order. */
export function walkingHeight(paths: Paths, e: WalkEdge, a: WalkNode, b: WalkNode, d: number, x: number, z: number) {
  const L = Math.max(1e-6, Math.hypot(b.x - a.x, b.z - a.z));
  const profile = paths.profile?.(e);
  const along = a.id === e.a ? d : L - d;
  const t = d / L;
  const y = profile ? profile.yAt(along) : a.y + (b.y - a.y) * t;
  if (e.style === "rope") {
    const deck = profile ? y : y - Math.sin(Math.PI * t) * ropeSag(L, a.y, b.y);
    return paths.height ? Math.max(deck, paths.height(x, z) + 0.05) : deck;
  }
  // The profile already accounts for both landing trims. Measure progress from the low end
  // so a tread has the same height in either direction, regardless of edge orientation.
  const steps = profile ? profile.steps : isStairs(a, b, e.style) ? Math.max(2, Math.ceil(Math.abs(b.y - a.y) / 0.21)) : 0;
  if (!steps || a.y === b.y) return y;
  const low = Math.min(a.y, b.y), high = Math.max(a.y, b.y);
  return stairHeight(low, high, (y - low) / (high - low), steps);
}

export function edgeBetween(world: Paths, a: string, b: string) {
  const edges = world.edgesOf ? world.edgesOf(a) : world.edges.values();
  for (const e of edges) if ((e.a === a && e.b === b) || (e.a === b && e.b === a)) return e;
  return undefined;
}

function adjacency(world: Paths) {
  const adj = new Map<string, string[]>();
  for (const e of world.edges.values()) {
    if (!world.nodes.has(e.a) || !world.nodes.has(e.b)) continue;
    (adj.get(e.a) ?? adj.set(e.a, []).get(e.a)!).push(e.b);
    (adj.get(e.b) ?? adj.set(e.b, []).get(e.b)!).push(e.a);
  }
  return adj;
}

function componentFrom(adj: Map<string, string[]>, start: string) {
  const seen = new Set<string>([start]), q = [start];
  while (q.length) for (const n of adj.get(q.pop()!) ?? []) if (!seen.has(n)) { seen.add(n); q.push(n); }
  return seen;
}

function routeWith(world: Paths, adj: Map<string, string[]>, a: string, b: string): string[] | null {
  if (a === b) return [];
  const dist = new Map<string, number>([[a, 0]]), prev = new Map<string, string>();
  const open = new Set([a]);
  const P = (id: string) => world.nodes.get(id) as WalkNode;
  while (open.size) {
    let cur = "", best = Infinity;
    for (const id of open) { const d = dist.get(id)!; if (d < best) { best = d; cur = id; } }
    open.delete(cur);
    if (cur === b) break;
    const A = P(cur);
    for (const n of adj.get(cur) ?? []) {
      const B = P(n), d = best + Math.hypot(B.x - A.x, B.z - A.z, B.y - A.y);
      if (d < (dist.get(n) ?? Infinity)) { dist.set(n, d); prev.set(n, cur); open.add(n); }
    }
  }
  if (!prev.has(b)) return null;
  const out: string[] = [];
  for (let c = b; c !== a; c = prev.get(c)!) out.unshift(c);
  return out;
}

/** Shortest walk (by length) from a to b, excluding a; null if unreachable. */
export function route(world: Paths, a: string, b: string): string[] | null {
  if (a === b) return [];
  return routeWith(world, adjacency(world), a, b);
}

/**
 * The walkways as people walk them: where a walkway ties on to a grotto's dock, the dock carries on
 * in under the arch as a couple of extra stops. Built per sync; shares the real nodes.
 */
export function walkGraph(world: World, profileFor?: ProfileFor): Paths {
  const grottos = [...world.props.values()].filter(p => p.type === "grotto");
  if (!grottos.length && !profileFor) return world;
  // Trims depend on neighbouring legs. Cache only visited edges, for the lifetime of this sync.
  const profiles = new Map<WalkEdge, Profile>();
  const profile = (e: WalkEdge) => {
    if (!profileFor || !world.edges.has(e.id)) return undefined;
    let p = profiles.get(e);
    if (!p) {
      p = profileFor(e, world.nodes.get(e.a)!, world.nodes.get(e.b)!);
      profiles.set(e, p);
    }
    return p;
  };
  const height = world.height.bind(world);
  if (!grottos.length) return { nodes: world.nodes, edges: world.edges, edgesOf: id => world.edgesOf(id), height, profile };
  const nodes = new Map(world.nodes), edges = new Map(world.edges);
  for (const tie of world.nodes.values()) {
    if (!world.edgesOf(tie.id).length) continue;
    const t = grottoTieAt(world, tie.x, tie.z);
    if (!t) continue;
    let prev = tie;
    // the arm along the cliff foot (quays only), then dock0 just inside the mouth and dock1 under the arch
    const stops = grottoDockWalk(t), names = ["arm", "dock0", "dock1"];
    stops.forEach((q, k) => {
      const n: WalkNode = { id: `${tie.id}~${names[k]}`, x: q.x, z: q.z, y: DECK_Y, pad: 0 };
      const e: WalkEdge = { id: `${n.id}~e`, a: prev.id, b: n.id, width: 0.5, style: "deck", rail: false };
      nodes.set(n.id, n); edges.set(e.id, e); prev = n;
    });
  }
  const byNode = new Map<string, WalkEdge[]>();
  for (const e of edges.values()) {
    (byNode.get(e.a) ?? byNode.set(e.a, []).get(e.a)!).push(e);
    if (e.b !== e.a) (byNode.get(e.b) ?? byNode.set(e.b, []).get(e.b)!).push(e);
  }
  return { nodes, edges, edgesOf: id => byNode.get(id) ?? [], height, profile };
}
