import { isWing, passageChangeProblem, passageProblem } from "./passages.ts";
import { junctionProblem, walkProfile } from "./walk-profile.ts";
import { World, N, uid, WATER_Y, MAX_LEVEL, PAINT_CH, validVolume, type House, type PaintType, type PropType, type Prop, type WalkNode, type WalkEdge } from "./world.ts";
import { grottoTieAt } from "./grotto.ts";
import { isGreenery, isLandmark, isShop, houseRoofReach, shopDoorAt } from "./shop-rules.ts";
import { defaultDeckY, defaultPathY, pathProblem, WALK_W, MAX_STAIR, slopeOf, isStairs, clampStair } from "./walkway-rules.ts";
import { doorOf, houseLayout, nodeWall, siteDrop, MAX_SITE_DROP } from "./house-model.ts";
import { boardingRoutes, clearApproach, hullAccess, hullPlan, tavernTie } from "./hull-access.ts";
import { fitLandmark, landmarkClash, siteScore, type Fit } from "./placement.ts";
import { propProblem } from "./prop-rules.ts";
import { editHouse as nextHouse, followedDoors, type DoorEnd, type HouseEdit } from "./house-ops.ts";
import { planHouseSnap, benchProblem } from "./house-snap.ts";

export type WorldChange = { terrain?: true; paint?: true; structures?: true };
export type TerrainOp = "raise" | "lower" | "flatten" | "smooth";
export type WalkTarget =
  | { kind: "node"; id: string }
  | { kind: "edge"; id: string; t: number }
  | { kind: "new"; x: number; z: number; y: number; pad: number };
export type EditResult<T> = { ok: true; value: T; change: WorldChange } | { ok: false; why: string };
/** Something a player can remove: a house or one of its parts, a post, a stretch of walkway or a prop. */
export type RemoveTarget = { kind: "house"; id: string; vi: number } | { kind: "node" | "edge" | "prop"; id: string };
/**
 * The records a removal takes with it. `house.vi` is the one part that goes, or null for the whole
 * house. `relaid` are stretches that survive but leave where they lie now, to bridge a removed post.
 */
export type Removal = { house: { id: string; vi: number | null } | null; nodes: string[]; edges: string[]; relaid: string[]; props: string[] };
const propChange = (type: PropType): WorldChange => type === "grotto" ? { terrain: true, structures: true } : { structures: true };

/** Three-free editing rules shared by gestures and cove generation. Does not own history or rendering. */
export class WorldOps {
  readonly world: World;
  constructor(world: World) { this.world = world; }
  // ---------- helpers used by tools and the starter ----------
  addNode(x: number, z: number, y?: number, pad = 0): WalkNode {
    const n: WalkNode = { id: uid("n"), x, z, y: y ?? defaultDeckY(this.world, x, z), pad };
    this.world.nodes.set(n.id, n); return n;
  }
  addEdge(a: WalkNode, b: WalkNode, style: WalkEdge["style"] = "deck", width = WALK_W, rail = false): WalkEdge {
    const e: WalkEdge = { id: uid("e"), a: a.id, b: b.id, width, style, rail };
    this.world.edges.set(e.id, e); return e;
  }
  private structureChange(carves: boolean): WorldChange {
    if (!carves) return { structures: true };
    this.world.rebuildCarving();
    return { structures: true, terrain: true };
  }
  private onPath(id: string) { return this.world.edgesOf(id).some(e => e.style === "path"); }
  /** Landmarks whose placement is currently clear of walkways and other structures. */
  private clearLandmarks(): Prop[] {
    return [...this.world.props.values()].filter(p => isLandmark(p.type) && !landmarkClash(this.world, p));
  }
  /** First previously clear landmark that a walkway edit now clashes with. */
  private walkwayClash(clear: Prop[]): string | null {
    for (const p of clear) {
      const why = landmarkClash(this.world, p);
      if (why) return why;
    }
    return null;
  }

  /** Moving a post also changes the angle at every adjacent post. */
  private postProblem(node: WalkNode) {
    const candidate: World = Object.create(this.world);
    candidate.nodes = new Map(this.world.nodes).set(node.id, node);
    const affected = new Set([node.id]);
    for (const e of candidate.edgesOf(node.id)) { affected.add(e.a); affected.add(e.b); }
    return junctionProblem(candidate, affected, this.world);
  }

  /** Check candidate endpoints before publishing a node move, including mixed path/deck junctions. */
  private pathMoveProblem(node: WalkNode) {
    for (const e of this.world.edgesOf(node.id)) {
      const other = this.world.nodes.get(e.a === node.id ? e.b : e.a)!;
      if (e.style === "path") {
        const why = pathProblem(this.world, node, other, e.width);
        if (why) return why;
      } else if (slopeOf(node, other) > MAX_STAIR + 1e-6) return "That would make the adjoining walkway too steep";
    }
    return null;
  }
  private walkTarget(target: WalkTarget): WalkNode | null {
    if (target.kind === "node") return this.world.nodes.get(target.id) ?? null;
    if (target.kind === "edge") {
      const edge = this.world.edges.get(target.id);
      const a = edge && this.world.nodes.get(edge.a), b = edge && this.world.nodes.get(edge.b);
      if (!a || !b || !Number.isFinite(target.t) || target.t < 0.08 || target.t > 0.92) return null;
      const x = a.x + (b.x - a.x) * target.t, z = a.z + (b.z - a.z) * target.t, y = a.y + (b.y - a.y) * target.t;
      if (edge?.style === "path" && (pathProblem(this.world, a, { x, z, y }, edge.width) || pathProblem(this.world, { x, z, y }, b, edge.width))) return null;
      const n = this.addNode(x, z, y);
      this.world.splitEdge(edge!.id, n);
      return n;
    }
    const { x, z, y, pad } = target;
    if (![x, z, y, pad].every(Number.isFinite) || x < -1 || z < -1 || x > N + 1 || z > N + 1 || y < -3 || y > 20 || pad < 0 || pad > 5) return null;
    return this.addNode(x, z, y, pad);
  }

  /** Settling can insert posts or change neighbours. Keep the original records
   * until the entire graph clears the wings, including any new path cut. */
  private beforeWalk() {
    const before: World = Object.create(this.world);
    before.nodes = new Map(this.world.nodes);
    before.edges = new Map(this.world.edges);
    return before;
  }

  private restoreWalk({ nodes, edges }: World) {
    this.world.nodes.clear(); this.world.edges.clear();
    for (const [id, n] of nodes) this.world.nodes.set(id, n);
    for (const [id, e] of edges) this.world.edges.set(id, e);
  }

  private rollbackBlockedWalk(before: World | null, carves = false) {
    if (!before || ![...this.world.houses.values()].some(h => h.volumes.some(v => isWing(h, v)))) return null;
    const why = passageChangeProblem(before, carves ? this.previewWorld() : this.world);
    if (why) this.restoreWalk(before);
    return why;
  }

  /** The first click may only name a pending post; it is inserted when a segment is committed. */
  startWalk(target: WalkTarget): EditResult<{ node: WalkNode; pending: WalkNode | null }> {
    const before = target.kind === "edge" ? this.beforeWalk() : null;
    const n = this.walkTarget(target);
    if (!n) return { ok: false, why: "No walkway here" };
    const pending = target.kind === "new" && !this.world.edgesOf(n.id).length ? n : null;
    if (pending) this.world.nodes.delete(n.id);
    const path = target.kind === "edge" && this.onPath(n.id);
    const why = this.rollbackBlockedWalk(before, path);
    if (why) return { ok: false, why };
    return { ok: true, value: { node: n, pending }, change: this.structureChange(path) };
  }

  /** Keep derived terrain and graph changes in the preview. Existing records are immutable
   * except for the grotto's transient list of capped cells. */
  private previewWorld() {
    const w = new World();
    w.heights.set(this.world.heights);
    w.houses = new Map(this.world.houses);
    w.nodes = new Map(this.world.nodes);
    w.edges = new Map(this.world.edges);
    for (const [id, p] of this.world.props) w.props.set(id, p.type === "grotto" ? { ...p } : p);
    w.rebuildCarving();
    return w;
  }

  /** Run the same splits, terrain settling and rejection rules as the click. */
  previewWalk(start: WalkTarget, end: WalkTarget, style: WalkEdge["style"], width: number, rail: boolean) {
    const w = this.previewWorld();
    const ops = new WorldOps(w);
    const first = ops.startWalk(start);
    if (!first.ok) return first;
    const { node, pending } = first.value;
    const result = ops.connectWalk(node.id, end, style, width, pending, rail);
    if (!result.ok) return result;
    return { ok: true as const, graph: w, start: w.nodes.get(node.id) ?? node, end: result.value };
  }

  /** One attempted connection: resolve, split, settle and reject or publish it as a single model edit. */
  connectWalk(fromId: string, target: WalkTarget, style: WalkEdge["style"], width: number, pending?: WalkNode | null, rail = false): EditResult<WalkNode> {
    const from = this.world.nodes.get(fromId) ?? (pending?.id === fromId ? pending : null);
    if (!from || !["deck", "rope", "path"].includes(style) || typeof rail !== "boolean" || !Number.isFinite(width) || width < 0.1 || width > 5) return { ok: false, why: "Invalid walkway" };
    // Graph operations replace records; shallow snapshots also restore their identities on rejection.
    const previous = this.beforeWalk();
    const clear = this.clearLandmarks();
    if (pending && !this.world.nodes.has(pending.id)) this.world.nodes.set(pending.id, pending);
    const known = new Set(this.world.nodes.keys());
    const reject = (why: string): EditResult<WalkNode> => {
      this.restoreWalk(previous);
      return { ok: false, why };
    };
    // A short final click on the stair should seat the free tip, not try to
    // wedge a tiny extra flight between two practically coincident posts.
    if (style === "deck") {
      const tip = pending && target.kind === "node" ? this.world.nodes.get(target.id) : !pending && target.kind === "new" ? from : null;
      const stair = pending ?? (target.kind === "new" ? target : null);
      if (tip && stair && Math.hypot(stair.x - tip.x, stair.z - tip.z) < 1.35 &&
          tavernTie(this.world, stair.x, stair.z, 0.01) && !this.fixedLanding(tip)) {
        const es = this.world.edgesOf(tip.id);
        if (es.length === 1 && es[0].style === "deck" && !es[0].tavern) {
          if (pending) this.world.nodes.delete(pending.id);
          return this.moveNode(tip.id, stair.x, stair.z, stair.y);
        }
      }
    }
    const next = this.walkTarget(target);
    if (!next) return reject("No walkway here");
    const distance = Math.hypot(next.x - from.x, next.z - from.z);
    if (next.id === fromId || distance < 0.3) return reject("Pick another post");
    if (distance > 14) return reject("That's a long way — add a post in between");
    const edges = new Set(this.world.edges.keys());
    if (!this.world.edgesOf(fromId).some(e => e.a === next.id || e.b === next.id)) {
      if (style === "path") {
        const why = pathProblem(this.world, from, next, width);
        if (why) return reject(why);
      }
      this.addEdge(from, next, style, width, rail);
      if (style !== "path") this.settleWalks(new Set([fromId, next.id]));
    }
    const fresh = [...this.world.nodes.keys()].filter(id => !known.has(id));
    if (style !== "path") this.mergeInline([fromId, ...fresh].filter(id => id !== next.id));
    // Settling can insert intermediate posts or change an existing neighbour's slope.
    const affected = new Set([fromId, next.id]);
    for (const e of this.world.edges.values()) {
      if (previous.edges.get(e.id) !== e || previous.nodes.get(e.a) !== this.world.nodes.get(e.a) || previous.nodes.get(e.b) !== this.world.nodes.get(e.b)) {
        affected.add(e.a); affected.add(e.b);
      }
    }
    if (style === "deck") {
      this.seatTurn(fromId, previous);
      this.seatTurn(next.id, previous);
      if (pending && Math.abs(defaultDeckY(this.world, from.x, from.z) - from.y) < 0.01) this.seatFreeEnd(fromId);
      if (target.kind === "new" && Math.abs(defaultDeckY(this.world, target.x, target.z) - target.y) < 0.01) this.seatFreeEnd(next.id);
    }
    for (const e of this.world.edges.values()) {
      if (edges.has(e.id)) continue;
      const a = this.world.nodes.get(e.a), b = this.world.nodes.get(e.b);
      if (a && b && slopeOf(a, b) > MAX_STAIR + 1e-6) return reject("Too steep for stairs — start them further out, or lift the post with [ ]");
    }
    const invalid = junctionProblem(this.world, affected, previous);
    if (invalid) return reject(invalid);
    const path = this.onPath(fromId) || this.onPath(next.id);
    const clash = this.walkwayClash(clear) ?? passageChangeProblem(previous, path ? this.previewWorld() : this.world);
    if (clash) return reject(clash);
    return { ok: true, value: this.world.nodes.get(next.id) ?? next, change: this.structureChange(path) };
  }

  addProp(type: PropType, x: number, z: number, rot = 0, seed = Math.random(), scale = 1): Prop {
    const p: Prop = { id: uid("p"), type, x, z, rot, seed, ...(scale === 1 ? {} : { scale }) };
    this.world.props.set(p.id, p);
    if (type === "grotto") this.carveGrotto(p);
    return p;
  }
  /**
   * Keep walkways out of the ground. Samples each stretch across its full width; where the ground rises through the deck,
   * a post goes in at the worst point, lifted clear (recursively). Posts buried on a side slope are raised.
   * Returns true if anything changed.
   */
  settleWalks(only?: Set<string>): boolean {
    const w = this.world;
    let changed = false;
    const touched = new Set<string>();
    const Hc = (x: number, z: number) => w.height(Math.min(N - 0.01, Math.max(0.01, x)), Math.min(N - 0.01, Math.max(0.01, z)));
    const nearHouse = (n: WalkNode) => !!doorOf(w, n) || !!grottoTieAt(w, n.x, n.z) || !!shopDoorAt(w, n.x, n.z, 0.3) || !!tavernTie(w, n.x, n.z, 0.06);
    // posts: a deck sitting in a side slope comes up to clear the ground under its footprint
    for (const n of w.nodes.values()) {
      if (only && !only.has(n.id)) continue;
      if (!w.edgesOf(n.id).length || this.onPath(n.id) || nearHouse(n)) continue;
      const r = Math.max(0.5, w.edgesOf(n.id).reduce((m, e) => Math.max(m, e.width), 0.6) / 2);
      let g = -Infinity;
      for (let k = 0; k < 8; k++) g = Math.max(g, Hc(n.x + Math.cos(k * 0.785) * r, n.z + Math.sin(k * 0.785) * r));
      g = Math.max(g, Hc(n.x, n.z));
      if (g + 0.1 > n.y) { w.nodes.set(n.id, { ...n, y: Math.round((g + 0.16) * 20) / 20 }); changed = true; touched.add(n.id); }
    }
    const settle = (e: WalkEdge, depth: number) => {
      const A = w.nodes.get(e.a), B = w.nodes.get(e.b); if (!A || !B || e.style !== "deck") return;
      const L = Math.hypot(B.x - A.x, B.z - A.z); if (L < 0.9 || depth > 5) return;
      const ux = (B.x - A.x) / L, uz = (B.z - A.z) / L, hw = e.width / 2;
      let worst = 0, wt = 0, wg = 0;
      const ground = (t: number) => {
        const x = A.x + (B.x - A.x) * t, z = A.z + (B.z - A.z) * t;
        let g = -Infinity;
        for (const o of [-hw, -hw / 2, 0, hw / 2, hw]) g = Math.max(g, Hc(x - uz * o, z + ux * o));
        return g;
      };
      for (let t = 0.06; t < 0.95; t += 0.04) {
        const g = ground(t), over = g + 0.1 - (A.y + (B.y - A.y) * t);
        if (over > worst) { worst = over; wt = t; wg = g; }
      }
      if (worst < 0.06) return;
      // A small lip may sit entirely beneath the higher end of each tread. Check
      // before splitting, but keep the original ridge position for real obstructions.
      const { steps, s0, s1, yAt } = walkProfile(w, e, A, B);
      if (steps && worst < 0.06 + Math.abs(A.y - B.y) / steps) {
        let clear = true;
        for (let i = 0; i < steps && clear; i++) {
          const start = s0 + (s1 - s0) * i / steps, end = s0 + (s1 - s0) * (i + 1) / steps;
          const top = Math.max(yAt(start), yAt(end));
          for (const d of [start, (start + end) / 2, end]) {
            if (d >= 0 && d <= L && ground(d / L) + 0.04 >= top) clear = false;
          }
        }
        if (clear) return;
      }
      // never right against an end: that makes stubby sawtooth steps (or a post on top of a post)
      const t = Math.min(1 - 0.4 / L, Math.max(0.4 / L, wt));
      const q = (a: number, b: number) => Math.abs(a - b) < 1e-6 ? a : Math.round((a + (b - a) * t) * 4) / 4; // a straight run stays on its line
      const x = q(A.x, B.x), z = q(A.z, B.z);
      if (Math.hypot(x - A.x, z - A.z) < 0.24 || Math.hypot(x - B.x, z - B.z) < 0.24) return;
      let g = wg;
      for (const o of [-hw, 0, hw]) g = Math.max(g, Hc(x - uz * o, z + ux * o));
      const m = this.addNode(x, z, Math.round((g + 0.18) * 20) / 20);
      const [e1, e2] = w.splitEdge(e.id, m);
      changed = true; touched.add(m.id);
      settle(e1, depth + 1); settle(e2, depth + 1);
    };
    for (const e of [...w.edges.values()]) if (!only || only.has(e.a) || only.has(e.b)) settle(e, 0);
    if (changed) this.easeStairs(touched);
    return changed;
  }
  /**
   * Where a stretch next to one of `from` climbs steeper than MAX_STAIR, lift its lower post until it doesn't,
   * and carry on along the walkway from there. Dead ends at a house (doors) keep their height.
   * With no `from`, every stretch is checked.
   */
  easeStairs(from?: Set<string>) {
    const w = this.world;
    const live = from ? new Set(from) : new Set(w.nodes.keys());
    for (let pass = 0; pass < 40 && live.size; pass++) {
      const next = new Set<string>();
      for (const id of live) for (const e of w.edgesOf(id)) {
        const A = w.nodes.get(e.a), B = w.nodes.get(e.b); if (!A || !B) continue;
        const L = Math.hypot(B.x - A.x, B.z - A.z);
        if (slopeOf(A, B) <= MAX_STAIR + 1e-6) continue;
        const [lo, hi] = A.y < B.y ? [A, B] : [B, A];
        if (this.onPath(lo.id)) continue;
        if (w.edgesOf(lo.id).length === 1 && doorOf(w, lo)) continue; // a door: the floor sets it
        if (grottoTieAt(w, lo.x, lo.z) || tavernTie(w, lo.x, lo.z, 0.06)) continue; // a grotto quay sits at deck height
        w.nodes.set(lo.id, { ...lo, y: Math.ceil((hi.y - MAX_STAIR * L) * 20 - 1e-6) / 20 });
        next.add(lo.id);
      }
      live.clear(); for (const id of next) live.add(id);
    }
  }

  /**
   * Fold away posts a walkway doesn't need: a post with two stretches that carry on in a straight line, at an even grade,
   * when the joined stretch would still clear the ground. Doors, grotto docks and landings stay.
   * With no `only`, every post is considered. Returns true if anything was removed.
   */
  /** does a deck from A to B clear the ground across its width? */
  private clears(A: { x: number; z: number; y: number }, B: { x: number; z: number; y: number }, width: number) {
    const w = this.world;
    const Hc = (x: number, z: number) => w.height(Math.min(N - 0.01, Math.max(0.01, x)), Math.min(N - 0.01, Math.max(0.01, z)));
    const L = Math.hypot(B.x - A.x, B.z - A.z) || 1, ux = (B.x - A.x) / L, uz = (B.z - A.z) / L, hw = width / 2;
    for (let t = 0.06; t < 0.95; t += 0.04) {
      const x = A.x + (B.x - A.x) * t, z = A.z + (B.z - A.z) * t, y = A.y + (B.y - A.y) * t;
      for (const o of [-hw, -hw / 2, 0, hw / 2, hw]) if (Hc(x - uz * o, z + ux * o) + 0.1 - y >= 0.06) return false;
    }
    return true;
  }
  /**
   * Smooth out stubby flights: a post partway along a walkway that sits off the even grade between its neighbours
   * (so one short stretch takes the whole climb as a few stairs) drops or rises onto that grade, if the deck still clears the ground.
   */
  fairStairs(only?: Iterable<string>): boolean {
    const w = this.world;
    const Hc = (x: number, z: number) => w.height(Math.min(N - 0.01, Math.max(0.01, x)), Math.min(N - 0.01, Math.max(0.01, z)));
    let changed = false;
    const ids = only ? [...only] : [...w.nodes.keys()];
    for (let pass = 0; pass < 3; pass++) for (const id of ids) {
      const n = w.nodes.get(id); if (!n || n.pad > 0) continue;
      const es = w.edgesOf(id); if (es.length !== 2 || es.some(e => e.style !== "deck")) continue;
      if (doorOf(w, n) || grottoTieAt(w, n.x, n.z) || tavernTie(w, n.x, n.z, 0.06)) continue;
      const A = w.nodes.get(es[0].a === id ? es[0].b : es[0].a)!, B = w.nodes.get(es[1].a === id ? es[1].b : es[1].a)!;
      const la = Math.hypot(n.x - A.x, n.z - A.z), lb = Math.hypot(n.x - B.x, n.z - B.z);
      const stub = (o: WalkNode, l: number) => l < 1.6 && isStairs(n, o);
      if (!stub(A, la) && !stub(B, lb)) continue;
      const y = Math.round((A.y + (B.y - A.y) * la / (la + lb)) * 20) / 20;
      const m = { ...n, y };
      if (isStairs(m, A) || isStairs(m, B)) continue;
      let g = Hc(n.x, n.z);
      for (let k = 0; k < 8; k++) g = Math.max(g, Hc(n.x + Math.cos(k * 0.785) * 0.55, n.z + Math.sin(k * 0.785) * 0.55));
      if (g + 0.1 > y || !this.clears(A, m, es[0].width) || !this.clears(m, B, es[1].width)) continue;
      w.nodes.set(n.id, { ...n, y }); changed = true;
    }
    return changed;
  }
  mergeInline(only?: Iterable<string>): boolean {
    const w = this.world;
    let changed = this.fairStairs(only);
    for (const id of only ? [...only] : [...w.nodes.keys()]) {
      const n = w.nodes.get(id); if (!n || n.pad > 0) continue;
      const es = w.edgesOf(id); if (es.length !== 2) continue;
      const [e1, e2] = es;
      if (e1.tavern || e2.tavern) continue;
      if (e1.style !== e2.style || e1.style !== "deck" || Math.abs(e1.width - e2.width) > 1e-3 || e1.rail !== e2.rail) continue;
      const A = w.nodes.get(e1.a === id ? e1.b : e1.a)!, B = w.nodes.get(e2.a === id ? e2.b : e2.a)!;
      if (A === B || w.edgesOf(A.id).some(e => e.a === B.id || e.b === B.id)) continue;
      if (doorOf(w, n) || grottoTieAt(w, n.x, n.z) || tavernTie(w, n.x, n.z, 0.06)) continue;
      const L = Math.hypot(B.x - A.x, B.z - A.z), la = Math.hypot(n.x - A.x, n.z - A.z);
      if (L > 14 || L < 0.1) continue;
      // in line: n sits within a few centimetres of the straight run from A to B
      const off = Math.abs((B.x - A.x) * (n.z - A.z) - (B.z - A.z) * (n.x - A.x)) / L;
      if (off > 0.05 || la <= 0 || la >= L) continue;
      // even grade: the joined deck passes through n's height
      if (Math.abs(A.y + (B.y - A.y) * la / L - n.y) > 0.06) continue;
      if (slopeOf(A, B) > MAX_STAIR + 1e-6) continue;
      if (!this.clears(A, B, e1.width)) continue;
      w.edges.delete(e2.id); w.nodes.delete(id);
      w.edges.set(e1.id, { ...e1, a: A.id, b: B.id });
      changed = true;
    }
    return changed;
  }
  /** take a post out of a walkway; a post in the middle of a run is bridged over rather than leaving a gap */
  /** A mid-run post can go without breaking its walkway: the stretch that takes over, and the posts it will join. */
  private bridgeOver(id: string) {
    const w = this.world, es = w.edgesOf(id);
    if (es.length !== 2 || es[0].style !== es[1].style) return null;
    const [e1, e2] = es, a = e1.a === id ? e1.b : e1.a, b = e2.a === id ? e2.b : e2.a;
    const A = w.nodes.get(a), B = w.nodes.get(b);
    if (!A || !B || a === b || w.edgesOf(a).some(e => e.a === b || e.b === b) || Math.hypot(B.x - A.x, B.z - A.z) > 14) return null;
    if (e1.style === "path" && pathProblem(w, A, B, e1.width)) return null;
    const candidate: World = Object.create(w);
    candidate.edges = new Map(w.edges);
    candidate.edges.delete(e2.id);
    candidate.edges.set(e1.id, { ...e1, a, b });
    if (junctionProblem(candidate, [a, b], w) || passageChangeProblem(w, candidate)) return null;
    for (const p of this.clearLandmarks()) if (landmarkClash(candidate, p)) return null;
    return { keep: e1, drop: e2, a, b };
  }
  removePost(id: string): WorldChange | null {
    const w = this.world;
    if (!w.nodes.has(id)) return null;
    const path = w.edgesOf(id).some(e => this.onPath(e.a) || this.onPath(e.b));
    const before = this.beforeWalk();
    const bridge = this.bridgeOver(id);
    if (bridge) {
      w.removeNode(id);
      w.edges.set(bridge.keep.id, { ...bridge.keep, a: bridge.a, b: bridge.b });
      if (!path) {
        this.easeStairs(new Set([bridge.a, bridge.b]));
        this.settleWalks(new Set([bridge.a, bridge.b]));
      }
    } else { w.removeNode(id); w.pruneNodes(); }
    if (this.rollbackBlockedWalk(before, path)) return null;
    return this.structureChange(path);
  }
  /**
   * What removing `target` would take, without changing the world: the same rules as `removeHouse`,
   * `removePost`, `removeEdge` and `removeProp`, so a preview can show exactly what a click will do.
   */
  removalOf(target: RemoveTarget): Removal | null {
    const w = this.world, out: Removal = { house: null, nodes: [], edges: [], relaid: [], props: [] };
    // posts left with no walkway go too, unless they carry a platform
    const orphaned = (gone: WalkEdge[], except?: string) => {
      const ids = new Set(gone.map(e => e.id)), ends = new Set(gone.flatMap(e => [e.a, e.b]));
      return [...ends].filter(n => n !== except && (w.nodes.get(n)?.pad ?? 1) <= 0 && w.edgesOf(n).every(e => ids.has(e.id)));
    };
    if (target.kind === "house") {
      const h = w.houses.get(target.id); if (!h) return null;
      out.house = { id: h.id, vi: target.vi > 0 && h.volumes.length > 1 ? target.vi : null };
    } else if (target.kind === "node") {
      if (!w.nodes.has(target.id)) return null;
      out.nodes.push(target.id);
      const bridge = this.bridgeOver(target.id);
      if (bridge) { out.edges.push(bridge.drop.id); out.relaid.push(bridge.keep.id); }
      else { const es = w.edgesOf(target.id); out.edges.push(...es.map(e => e.id)); out.nodes.push(...orphaned(es, target.id)); }
    } else if (target.kind === "edge") {
      const e = w.edges.get(target.id); if (!e) return null;
      out.edges.push(e.id); out.nodes.push(...orphaned([e]));
    } else {
      if (!w.props.has(target.id)) return null;
      out.props.push(target.id);
      const spur = [...w.edges.values()].filter(e => e.tavern === target.id);
      out.edges.push(...spur.map(e => e.id)); out.nodes.push(...orphaned(spur));
    }
    return out;
  }

  private fixedLanding(n: WalkNode) {
    const w = this.world;
    return n.pad > 0 || !!doorOf(w, n) || !!grottoTieAt(w, n.x, n.z) || !!shopDoorAt(w, n.x, n.z, 0.3) || !!tavernTie(w, n.x, n.z, 0.06);
  }

  /** A new lower post can stand a little taller on a slope. Use the actual
   * stair run, not centre distance, and leave deliberately set heights alone. */
  private seatFreeEnd(id: string) {
    const w = this.world, n = w.nodes.get(id), edges = w.edgesOf(id);
    if (!n || edges.length !== 1 || edges[0].style !== "deck" || this.fixedLanding(n)) return;
    const e = edges[0], high = w.nodes.get(e.a === id ? e.b : e.a)!;
    const base = defaultDeckY(w, n.x, n.z);
    if (high.y <= n.y || n.y < base - 0.01 || n.y > base + 0.65) return;
    const { s0, s1 } = walkProfile(w, e, n, high);
    const y = Math.ceil((high.y - MAX_STAIR * (s1 - s0) - 1e-6) * 20) / 20;
    if (y > n.y && y <= base + 1.25) w.nodes.set(id, { ...n, y });
  }

  /** A new turn trims the bottom tread off a previously legal staircase.
   * Borrow just that rise from the outgoing span. Never raise a connected
   * building, propagate a lift uphill, or change the player's explicit pads. */
  private seatTurn(id: string, before: World) {
    const w = this.world, post = w.nodes.get(id), old = before.nodes.get(id);
    if (!post || !old || this.fixedLanding(post)) return;
    const legs = w.edgesOf(id), prior = before.edgesOf(id);
    if (prior.length !== 1 || legs.length !== 2 || legs.some(e => e.style !== "deck" || e.tavern)) return;
    const flight = legs.find(e => e.id === prior[0].id);
    if (!flight) return;
    const high = w.nodes.get(flight.a === id ? flight.b : flight.a)!;
    if (high.y <= post.y || !isStairs(post, high)) return;
    const { s0, s1 } = walkProfile(w, flight, post, high);
    const y = Math.ceil((high.y - MAX_STAIR * (s1 - s0) - 1e-6) * 20) / 20;
    if (y <= post.y || y - post.y > 0.6 + 1e-6) return;
    w.nodes.set(id, { ...post, y });
  }

  /** Update an extension preview. The pointer provides a target; model rules set its grade and inherited style. */
  previewExtension(fromId: string, x: number, z: number, endId?: string, dockY?: number): EditResult<WalkNode> {
    const from = this.world.nodes.get(fromId);
    if (!from || ![x, z, dockY ?? from.y].every(Number.isFinite) || x < -1 || x > N + 1 || z < -1 || z > N + 1 ||
        (endId && !this.world.edgesOf(endId).some(e => e.a === fromId || e.b === fromId))) return { ok: false, why: "Invalid walkway extension" };
    const length = Math.hypot(x - from.x, z - from.z);
    if (length < 0.6 || length > 14) return { ok: false, why: "Add a post nearer the end" };
    const e = this.world.edgesOf(fromId).find(e => !endId || e.a === endId || e.b === endId);
    const path = e?.style === "path";
    const want = path ? defaultPathY(this.world, x, z) : defaultDeckY(this.world, x, z), most = MAX_STAIR * length;
    const y = dockY ?? (path ? want : Math.abs(want - from.y) < 0.6 ? from.y : from.y + Math.max(-most, Math.min(most, want - from.y)));
    if (y < -3 || y > 20) return { ok: false, why: "Invalid walkway height" };
    if (endId && path) return this.moveNode(endId, x, z, y);
    const clear = this.clearLandmarks();
    if (path) {
      const why = pathProblem(this.world, from, { x, z, y }, e.width);
      if (why) return { ok: false, why };
    }
    const original = this.beforeWalk();
    // Subsequent drag frames must use the same turn rules as the first.
    const before: World = Object.create(this.world);
    before.edges = new Map(this.world.edges);
    const oldEnd = endId ? this.world.nodes.get(endId) : undefined;
    const node = oldEnd ? { ...oldEnd, x, z, y } : this.addNode(x, z, y);
    if (oldEnd) {
      this.world.nodes.set(node.id, node);
      for (const leg of this.world.edgesOf(node.id)) before.edges.delete(leg.id);
    } else this.addEdge(from, node, e?.style ?? "deck", e?.width ?? WALK_W, e?.rail);
    this.seatTurn(from.id, before);
    if (dockY === undefined) this.seatFreeEnd(node.id);
    const why = junctionProblem(this.world, [from.id, node.id]) ?? this.walkwayClash(clear);
    if (why) {
      this.world.nodes.set(from.id, from);
      if (oldEnd) this.world.nodes.set(oldEnd.id, oldEnd);
      else this.world.removeNode(node.id);
      return { ok: false, why };
    }
    const carves = this.onPath(fromId);
    const blocked = this.rollbackBlockedWalk(original, carves);
    if (blocked) return { ok: false, why: blocked };
    return { ok: true, value: this.world.nodes.get(node.id)!, change: this.structureChange(carves) };
  }

  finishExtension(fromId: string, endId: string): EditResult<WalkNode> {
    const end = this.world.nodes.get(endId);
    if (!end || !this.world.edgesOf(endId).some(e => e.a === fromId || e.b === fromId)) return { ok: false, why: "Invalid walkway extension" };
    const clear = this.clearLandmarks();
    if (this.onPath(endId)) {
      const why = this.pathMoveProblem(end) ?? this.walkwayClash(clear);
      if (why) return { ok: false, why };
      return { ok: true, value: end, change: this.structureChange(true) };
    }
    const before = this.beforeWalk();
    this.settlePosts(new Set([fromId, endId]));
    const node = this.world.nodes.get(endId);
    const edges = this.world.edgesOf(endId);
    if (!node) { this.restoreWalk(before); return { ok: false, why: "Invalid walkway extension" }; }
    if (junctionProblem(this.world, [fromId, endId]) || edges.some(e => {
      const a = this.world.nodes.get(e.a), b = this.world.nodes.get(e.b);
      return !a || !b || slopeOf(a, b) > MAX_STAIR + 1e-6;
    })) {
      this.restoreWalk(before);
      return { ok: false, why: "Too steep for stairs — start them further out" };
    }
    const clash = this.walkwayClash(clear) ?? passageChangeProblem(before, this.world);
    if (clash) { this.restoreWalk(before); return { ok: false, why: clash }; }
    return { ok: true, value: node, change: { structures: true } };
  }

  finishWalkwayEdit(near?: Set<string>): WorldChange | null {
    if (near && [...near].some(id => this.onPath(id))) return this.structureChange(true);
    const before = this.beforeWalk();
    const change = this.settlePosts(near);
    return this.rollbackBlockedWalk(before) ? null : change;
  }

  private settlePosts(near?: Set<string>): WorldChange | null {
    const count = this.world.nodes.size;
    this.world.pruneNodes();
    return this.settleWalks(near) || this.world.nodes.size !== count ? { structures: true } : null;
  }

  settleTerrainWalks(): WorldChange | null {
    const before = this.beforeWalk();
    const changed = this.settleWalks();
    if (!this.mergeInline() && !changed) return null;
    return this.rollbackBlockedWalk(before) ? null : { structures: true };
  }

  carveGrotto(_p: Prop) { this.world.rebuildCarving(); }
  /** Apply one brush sample against a snapshot of the affected cells (smoothing must not read its own writes). */
  terrainStroke(op: TerrainOp, x: number, z: number, r: number, flat?: number): WorldChange | null {
    const cells: [number, number][] = [];
    for (let j = Math.floor(z - r); j <= Math.ceil(z + r); j++) for (let i = Math.floor(x - r); i <= Math.ceil(x + r); i++) {
      if (i >= 0 && j >= 0 && i < N && j < N && Math.hypot(i + 0.5 - x, j + 0.5 - z) <= r) cells.push([i, j]);
    }
    const orig = cells.map(([i, j]) => this.world.baseLevel(i, j));
    const next = cells.map(([i, j], k) => {
      const l = orig[k];
      let value = l;
      if (op === "raise") value = l + 1;
      else if (op === "lower") value = l - 1;
      else if (op === "flatten") value = l + Math.sign((flat ?? l) - l);
      else {
        // Read every neighbour from the pre-stroke world: writing as we went smeared the result.
        let sum = 0;
        for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) sum += this.world.baseLevel(i + di, j + dj);
        value = Math.round(sum / 9);
      }
      return Math.max(0, Math.min(MAX_LEVEL, value));
    });
    let changed = false;
    cells.forEach(([i, j], k) => {
      if (next[k] !== orig[k]) { this.world.setLevel(i, j, next[k]); changed = true; }
    });
    return changed ? { terrain: true } : null;
  }

  paintDisc(type: PaintType | "erase", x: number, z: number, r: number, strength = 1): WorldChange {
    const w = this.world;
    for (let j = Math.floor(z - r - 1); j <= Math.ceil(z + r); j++) for (let i = Math.floor(x - r - 1); i <= Math.ceil(x + r); i++) {
      if (i < 0 || j < 0 || i >= N || j >= N) continue;
      const d = Math.hypot(i + 0.5 - x, j + 0.5 - z);
      if (d > r + 0.5) continue;
      const f = Math.min(1, (r + 0.5 - d) / 1.0) * strength;
      const k = (j * N + i) * 4;
      if (type === "erase") { for (let c = 0; c < 4; c++) w.paint[k + c] = Math.max(0, w.paint[k + c] - f * 255); continue; }
      const ch = PAINT_CH[type];
      w.paint[k + ch] = Math.min(255, Math.max(w.paint[k + ch], f * 255));
      for (let c = 0; c < 4; c++) if (c !== ch) w.paint[k + c] = Math.max(0, w.paint[k + c] - f * 180);
    }
    return { paint: true };
  }

  /** A door in the middle of a span needs a real graph node. Test the split and the
   * foundation together, so a rejected placement can never leave an extra junction. */
  previewHouse(proposal: House, snap = false): EditResult<{ house: House; world: World; dock: WalkNode | null }> {
    const plan = snap ? planHouseSnap(this.world, proposal) : null;
    const house = plan?.house ?? proposal;
    if (!house.volumes.length || !house.volumes.every(v => this.world.footprintFree(v.x0, v.z0, v.x1, v.z1, undefined, 1, houseRoofReach(v), house)))
      return { ok: false, why: "Not enough room there" };
    if (house.benchY !== undefined) {
      const why = benchProblem(this.world, house);
      if (why) return { ok: false, why };
    } else if (siteDrop(this.world, house) > MAX_SITE_DROP) return { ok: false, why: "Too steep here" };
    if (!plan && house.benchY === undefined) {
      const why = passageProblem(this.world, house);
      if (why) return { ok: false, why };
      return { ok: true, value: { world: this.world, house, dock: null }, change: { structures: true } };
    }

    const w = this.previewWorld();
    const dock = plan ? new WorldOps(w).walkTarget(plan.target) : null;
    w.houses.set(house.id, house);
    w.rebuildCarving();
    if (plan && (!dock || !nodeWall(house, dock, houseLayout(w, house).base))) return { ok: false, why: "No doorway at this height" };
    if (dock && plan?.target.kind === "edge") {
      const why = junctionProblem(w, [dock.id]);
      if (why) return { ok: false, why };
    }
    const blocked = passageProblem(w, house) ?? passageChangeProblem(this.world, w);
    if (blocked) return { ok: false, why: blocked };
    const terrain = house.benchY !== undefined || dock && w.edgesOf(dock.id).some(e => e.style === "path");
    return { ok: true, value: { world: w, house, dock }, change: terrain ? { terrain: true, structures: true } : { structures: true } };
  }

  placeHouse(proposal: House, snap = false): EditResult<House> {
    const result = this.previewHouse(proposal, snap);
    if (!result.ok) return result;
    const { world, dock } = result.value;
    const house = { ...structuredClone(result.value.house), id: uid("h") };
    if (dock && !this.world.nodes.has(dock.id)) {
      this.world.nodes.set(dock.id, dock);
      for (const id of this.world.edges.keys()) if (!world.edges.has(id)) this.world.edges.delete(id);
      for (const e of world.edgesOf(dock.id)) this.world.edges.set(e.id, e);
    }
    this.world.houses.set(house.id, house);
    return { ok: true, value: house, change: this.structureChange(!!result.change.terrain) };
  }

  editHouse(id: string, vi: number, edit: HouseEdit): EditResult<{ house: House; vi: number }> {
    const current = this.world.houses.get(id);
    if (!current) return { ok: false, why: "House no longer exists" };
    const result = nextHouse(this.world, current, vi, edit);
    if (!result) return { ok: false, why: edit.kind === "wing" ? "No free side for a wing" : "Invalid house edit" };
    if (!result.house.volumes.every(validVolume)) return { ok: false, why: "Invalid house edit" };
    if (["roof", "overhang", "wing", "floors", "pitch", "kind"].includes(edit.kind) &&
        !result.house.volumes.every(v => this.world.footprintFree(v.x0, v.z0, v.x1, v.z1, current, 0.5, houseRoofReach(v), result.house)))
      return { ok: false, why: "That roof would overlap another building" };
    if (edit.kind === "foundation") delete result.house.benchY;
    if (edit.kind === "wing" && result.house.benchY !== undefined) {
      const why = benchProblem(this.world, result.house);
      if (why) return { ok: false, why };
    }
    const carves = current.benchY !== undefined && (edit.kind === "wing" || edit.kind === "foundation");
    if (["wing", "kind", "floors", "foundation"].includes(edit.kind)) {
      const preview = carves ? this.previewWorld() : this.world;
      if (carves) {
        preview.houses.set(id, result.house);
        preview.rebuildCarving();
      }
      const why = passageProblem(preview, result.house) ?? (carves && passageChangeProblem(this.world, preview));
      if (why) return { ok: false, why };
    }
    this.world.houses.set(id, result.house);
    return { ok: true, value: result, change: this.structureChange(carves) };
  }

  replaceHouse(id: string, candidate: House, from?: { origin: House; doors: DoorEnd[] }): EditResult<House> {
    const current = this.world.houses.get(id);
    if (!current) return { ok: false, why: "House no longer exists" };
    if (!candidate.volumes.length || !candidate.volumes.every(validVolume) ||
        !candidate.volumes.every(v => this.world.footprintFree(v.x0, v.z0, v.x1, v.z1, current, 0.5, houseRoofReach(v), candidate)) ||
        candidate.benchY === undefined && siteDrop(this.world, candidate) > Math.max(MAX_SITE_DROP, siteDrop(this.world, from?.origin ?? current)) + 1e-6) return { ok: false, why: "That shape won't fit here" };
    const next = structuredClone(candidate);
    const moved = from ? followedDoors(this.world, next, from.origin, from.doors) : [];
    const path = moved.some(n => this.onPath(n.id));
    const carves = path || current.benchY !== undefined || next.benchY !== undefined;
    if (moved.length || carves || next.volumes.some(v => isWing(next, v))) {
      // Check the moved door and foundation together, without publishing either first.
      const preview: World = carves ? this.previewWorld() : Object.create(this.world);
      preview.houses = new Map(this.world.houses).set(id, next);
      preview.nodes = new Map(this.world.nodes);
      for (const n of moved) preview.nodes.set(n.id, n);
      if (next.benchY !== undefined) {
        const why = benchProblem(preview, next);
        if (why) return { ok: false, why };
      }
      if (carves) preview.rebuildCarving();
      const blocked = passageProblem(preview, next) ?? ((moved.length || carves) && passageChangeProblem(this.world, preview));
      if (blocked) return { ok: false, why: blocked };
      const affected = new Set(moved.map(n => n.id));
      for (const n of moved) for (const e of preview.edgesOf(n.id)) { affected.add(e.a); affected.add(e.b); }
      const invalid = junctionProblem(preview, affected, this.world);
      if (invalid) return { ok: false, why: invalid };
      const ops = new WorldOps(preview);
      for (const n of moved) if (ops.onPath(n.id)) {
        const why = ops.pathMoveProblem(n);
        if (why) return { ok: false, why };
      }
    }
    this.world.houses.set(id, next);
    for (const n of moved) this.world.nodes.set(n.id, n);
    return { ok: true, value: next, change: this.structureChange(carves) };
  }

  removeEdge(id: string): WorldChange | null {
    const edge = this.world.edges.get(id);
    if (!edge) return null;
    const before = this.beforeWalk();
    this.world.edges.delete(id);
    this.world.pruneNodes();
    const path = edge.style === "path" || this.onPath(edge.a) || this.onPath(edge.b);
    return this.rollbackBlockedWalk(before, path) ? null : this.structureChange(path);
  }

  removeHouse(id: string, vi = 0): WorldChange | null {
    const h = this.world.houses.get(id);
    if (!h) return null;
    if (vi > 0 && h.volumes.length > 1) this.world.houses.set(id, { ...h, volumes: h.volumes.filter((_, i) => i !== vi) });
    else this.world.houses.delete(id);
    return this.structureChange(h.benchY !== undefined);
  }

  setOpening(id: string, vi: number, key: string, kind: "window" | "wall" | "door"): WorldChange | null {
    const house = this.world.houses.get(id), volume = house?.volumes[vi];
    if (!house || !volume) return null;
    const volumes = house.volumes.map((v, i) => i === vi ? { ...v, openings: { ...v.openings, [key]: kind } } : v);
    this.world.houses.set(id, { ...house, volumes });
    return { structures: true };
  }

  /** Rank only legal shore sites. All graph writes, including span splits, are provisional. */
  planTavern(x: number, z: number, seed: number, opts: Prop["opts"], flip: boolean, bypass: boolean, id = "ghost"): Fit {
    const sites: Fit[] = [];
    let standalone: Fit;
    if (flip) {
      const original = this.planTavern(x, z, seed, opts, false, bypass, id);
      const turned = { x: original.x, z: original.z, rot: original.rot + Math.PI };
      const why = landmarkClash(this.world, { ...turned, id, type: "hull", seed, opts });
      if (!original.ok || why) return { ...turned, ok: false, why: why ?? original.why };
      standalone = { ...turned, ok: true }; sites.push(standalone);
    } else standalone = fitLandmark(this.world, "hull", x, z, seed, opts, false, id, undefined, false, bypass ? undefined : sites);
    if (bypass || !this.world.edges.size) return standalone;
    let best = standalone, cost = Infinity;
    // Solve backwards from actual pier tips, rather than hoping a half-cell
    // search lands inside the tiny gap between a valid join and a clash.
    const { footLx, dz } = hullPlan({ seed, opts });
    if (!flip) for (const n of this.world.nodes.values()) {
      if (n.pad || Math.hypot(n.x - x, n.z - z) > 8) continue;
      const edges = this.world.edgesOf(n.id);
      if (edges.length !== 1 || edges[0].tavern || edges[0].style !== "deck" || doorOf(this.world, n) ||
          grottoTieAt(this.world, n.x, n.z) || shopDoorAt(this.world, n.x, n.z, 0.35) || tavernTie(this.world, n.x, n.z, 0.1)) continue;
      const e = edges[0], other = this.world.nodes.get(e.a === n.id ? e.b : e.a)!;
      const heading = Math.atan2(n.z - other.z, n.x - other.x);
      for (const turn of [0, -1, 1, -2, 2, -3, 3, -4, 4]) {
        const rot = heading + turn * Math.PI / 12, c = Math.cos(rot), s = Math.sin(rot);
        const px = n.x - footLx * c + dz * s, pz = n.z - footLx * s - dz * c;
        const d = Math.hypot(px - x, pz - z);
        if (d > 4.25) continue;
        const p: Prop = { id, type: "hull", seed, opts, x: px, z: pz, rot };
        const terrain = siteScore(this.world, p).s;
        const score = d + 0.12 * Math.abs(turn) - 0.16 * terrain;
        if (score >= cost || landmarkClash(this.world, p)) continue;
        const graph = this.previewWorld(); graph.props.set(id, p);
        if (junctionProblem(graph, [n.id], this.world)) continue;
        best = { x: px, z: pz, rot, ok: true, boarding: { graph, join: n } };
        cost = score;
      }
    }
    const clear = this.clearLandmarks();
    for (const [rank, site] of sites.entries()) {
      const p: Prop = { id, type: "hull", seed, opts, x: site.x, z: site.z, rot: site.rot };
      for (const { points, target, join, length } of boardingRoutes(this.world, p)) {
        const score = length * 0.65 + Math.hypot(x - p.x, z - p.z) + rank * 0.035;
        if (score >= cost) break;
        if (!clearApproach(this.world, points, join, target)) continue;
        const graph = this.previewWorld(), ops = new WorldOps(graph);
        const junction = ops.walkTarget(target);
        if (!junction) continue;
        const nodes = points.map(q => ops.addNode(q.x, q.z, q.y));
        nodes.push(junction);
        for (let i = 1; i < nodes.length; i++) ops.addEdge(nodes[i - 1], nodes[i], "deck", 0.85).tavern = id;
        graph.props.set(id, p);
        if (junctionProblem(graph, nodes.map(n => n.id), this.world) || landmarkClash(graph, p) || ops.walkwayClash(clear) || passageChangeProblem(this.world, graph)) continue;
        best = { ...site, boarding: { graph, join } }; cost = score;
      }
    }
    return best;
  }

  /** Remove only the auto-built spur. Keep player branches and their posts. */
  private detachTavern(id: string) {
    const w = this.world, ends = new Set<string>();
    for (const e of w.edges.values()) if (e.tavern === id) {
      ends.add(e.a); ends.add(e.b); w.edges.delete(e.id);
    }
    for (const key of ends) if (!w.edgesOf(key).length && !w.nodes.get(key)?.pad) w.nodes.delete(key);
    this.mergeInline(ends);
  }

  /** Fit, validate and add a landmark using the same solver as the placement ghost. */
  placeLandmark(type: PropType, x: number, z: number, seed: number, opts?: Prop["opts"], flip = false, heading?: number, bypass = false): EditResult<Prop> {
    if (!isLandmark(type) || ![x, z, seed].every(Number.isFinite)) return { ok: false, why: "Invalid landmark" };
    const id = uid("p");
    const fit = type === "hull" ? this.planTavern(x, z, seed, opts, flip, bypass, id)
      : fitLandmark(this.world, type, x, z, seed, opts, flip, "ghost", heading);
    if (!fit.ok) return { ok: false, why: fit.why ?? "Won't fit here" };
    if (fit.boarding) {
      this.world.nodes = fit.boarding.graph.nodes;
      this.world.edges = fit.boarding.graph.edges;
    }
    const p: Prop = { id, type, x: fit.x, z: fit.z, rot: fit.rot, seed, ...(opts && Object.keys(opts).length ? { opts: { ...opts } } : {}) };
    this.world.props.set(p.id, p);
    if (type === "grotto") this.world.rebuildCarving();
    return { ok: true, value: p, change: fit.boarding ? this.structureChange(true) : propChange(type) };
  }

  /** A rejected revision leaves the live prop untouched, including its grotto carving. */
  reviseProp(id: string, patch: Partial<Pick<Prop, "x" | "z" | "rot" | "seed" | "scale" | "opts">>, bypass = false): EditResult<Prop> {
    const current = this.world.props.get(id);
    if (!current) return { ok: false, why: "Prop no longer exists" };
    const candidate = { ...current, ...patch };
    if (![candidate.x, candidate.z, candidate.rot, candidate.seed].every(Number.isFinite)) return { ok: false, why: "Invalid prop position or variant" };
    const scratch = current.type === "hull" && [...this.world.edges.values()].some(e => e.tavern === id) ? this.previewWorld() : null;
    if (scratch) new WorldOps(scratch).detachTavern(id);
    if (candidate.scale !== undefined && (!Number.isFinite(candidate.scale) || candidate.scale < 0.1 || candidate.scale > 5)) return { ok: false, why: "Invalid prop size" };
    if (candidate.type === "hull" && (patch.x !== undefined || patch.z !== undefined)) {
      const graph = scratch ?? this.previewWorld();
      graph.props.delete(id);
      const fit = new WorldOps(graph).planTavern(candidate.x, candidate.z, candidate.seed, candidate.opts, false, bypass, id);
      if (!fit.ok) return { ok: false, why: fit.why ?? "No beach here" };
      const next = { ...candidate, x: fit.x, z: fit.z, rot: fit.rot };
      this.world.nodes = (fit.boarding?.graph ?? graph).nodes;
      this.world.edges = (fit.boarding?.graph ?? graph).edges;
      this.world.props.set(id, next);
      return { ok: true, value: next, change: this.structureChange(true) };
    }
    if (isLandmark(candidate.type)) {
      const moving = patch.x !== undefined || patch.z !== undefined;
      // Cosmetic/rotation edits validate in place. Only an already-clashing legacy site may search nearby to repair.
      const conflicted = !moving && !!landmarkClash(this.world, current);
      // A pier-aligned pose need not lie on the tenth-unit placement grid.
      // Cosmetic changes must retain its exact heading and point of contact.
      const fit = candidate.type === "hull" && !conflicted
        ? { ...candidate, ok: Number.isFinite(siteScore(scratch ?? this.world, candidate).s), why: "That hull won't fit this beach" }
        : fitLandmark(scratch ?? this.world, candidate.type, candidate.x, candidate.z, candidate.seed, candidate.opts, false, id, candidate.rot, moving || !conflicted);
      if (!fit.ok) return { ok: false, why: fit.why ?? "Won't fit here" };
      if (isShop(candidate.type) && patch.rot !== undefined && Math.cos(fit.rot - candidate.rot) < 0.99) return { ok: false, why: "That entrance won't fit here" };
      candidate.x = moving || conflicted ? fit.x : current.x;
      candidate.z = moving || conflicted ? fit.z : current.z;
      if (candidate.type !== "lighthouse") candidate.rot = fit.rot + (candidate.type === "hull" && Math.cos(fit.rot - candidate.rot) < 0 ? Math.PI : 0);
      if (!moving && !conflicted) {
        const clash = landmarkClash(scratch ?? this.world, candidate);
        if (clash) return { ok: false, why: clash };
      }
    } else {
      const why = propProblem(this.world, candidate);
      if (why) return { ok: false, why };
    }
    if (scratch) {
      if (landmarkClash(scratch, candidate)) return { ok: false, why: "That approach is blocked" };
      const a = hullAccess(this.world, current).landing, b = hullAccess(scratch, candidate).landing;
      if (Math.hypot(a.x - b.x, a.z - b.z) > 0.01) {
        this.world.nodes = scratch.nodes; this.world.edges = scratch.edges;
      } else if (landmarkClash(this.world, candidate)) return { ok: false, why: "That change would block the boarding walk" };
    }
    this.world.props.set(id, candidate);
    if (candidate.type === "grotto") this.world.rebuildCarving();
    return { ok: true, value: candidate, change: propChange(candidate.type) };
  }

  /** Drag preview: replace one post record without settling the graph until the gesture ends. */
  moveNode(id: string, x: number, z: number, y?: number): EditResult<WalkNode> {
    const old = this.world.nodes.get(id);
    if (!old) return { ok: false, why: "Post no longer exists" };
    if (![x, z, y ?? old.y].every(Number.isFinite) || x < -1 || x > N + 1 || z < -1 || z > N + 1 || (y !== undefined && (y < -3 || y > 20))) return { ok: false, why: "Invalid post position" };
    const node = { ...old, x, z, y: y ?? old.y };
    const path = this.onPath(id), clear = this.clearLandmarks();
    if (path) {
      const why = this.pathMoveProblem(node);
      if (why) return { ok: false, why };
    }
    const invalid = this.postProblem(node);
    if (invalid) return { ok: false, why: invalid };
    const before = this.beforeWalk();
    this.world.nodes.set(id, node);
    const clash = this.walkwayClash(clear);
    if (clash) { this.world.nodes.set(id, old); return { ok: false, why: clash }; }
    const blocked = this.rollbackBlockedWalk(before, path);
    if (blocked) return { ok: false, why: blocked };
    return { ok: true, value: node, change: this.structureChange(path) };
  }

  editNode(id: string, patch: { lift?: number; pad?: number }): EditResult<{ node: WalkNode; clamped: boolean }> {
    const node = this.world.nodes.get(id);
    if (!node) return { ok: false, why: "Post no longer exists" };
    if ((patch.lift !== undefined && !Number.isFinite(patch.lift)) ||
        (patch.pad !== undefined && (!Number.isFinite(patch.pad) || patch.pad < 0 || patch.pad > 5))) return { ok: false, why: "Invalid post edit" };
    const path = this.onPath(id);
    let clamped = false;
    let y = node.y;
    if (patch.lift !== undefined) {
      const want = Math.min(20, node.y + patch.lift);
      y = path ? want : clampStair(this.world, node, want);
      clamped = Math.abs(y - want) > 1e-6;
      if (!path) y = Math.max(Math.max(this.world.height(node.x, node.z), WATER_Y) + 0.2, y);
    }
    const next = { ...node, y, pad: patch.pad ?? node.pad };
    const clear = this.clearLandmarks();
    if (path) {
      const why = this.pathMoveProblem(next);
      if (why) return { ok: false, why };
    }
    const invalid = this.postProblem(next);
    if (invalid) return { ok: false, why: invalid };
    const before = this.beforeWalk();
    this.world.nodes.set(id, next);
    const clash = this.walkwayClash(clear);
    if (clash) { this.world.nodes.set(id, node); return { ok: false, why: clash }; }
    if (!path) this.settleWalks(new Set([id]));
    const blocked = this.rollbackBlockedWalk(before, path);
    if (blocked) return { ok: false, why: blocked };
    return { ok: true, value: { node: next, clamped }, change: this.structureChange(path) };
  }

  editEdge(id: string, patch: Partial<Pick<WalkEdge, "style" | "width" | "rail">>): EditResult<WalkEdge> {
    const edge = this.world.edges.get(id);
    if (!edge) return { ok: false, why: "Walkway no longer exists" };
    if (patch.width !== undefined && (!Number.isFinite(patch.width) || patch.width < 0.1 || patch.width > 5) ||
        patch.style !== undefined && patch.style !== "deck" && patch.style !== "rope" && patch.style !== "path" ||
        patch.rail !== undefined && typeof patch.rail !== "boolean") return { ok: false, why: "Invalid walkway edit" };
    const next = { ...edge, ...patch };
    const clear = this.clearLandmarks();
    if (next.style === "path") {
      const why = pathProblem(this.world, this.world.nodes.get(next.a)!, this.world.nodes.get(next.b)!, next.width);
      if (why) return { ok: false, why };
    }
    const candidate = this.previewWorld();
    candidate.edges.set(id, next);
    if (next.width !== edge.width || next.style !== edge.style) {
      const why = junctionProblem(candidate, [next.a, next.b], this.world);
      if (why) return { ok: false, why };
    }
    const draft = new WorldOps(candidate);
    const path = edge.style === "path" || draft.onPath(edge.a) || draft.onPath(edge.b);
    // Converting stone to timber restores the hillside before settling the deck.
    if (path) candidate.rebuildCarving();
    if (next.style !== "path") draft.settleWalks(new Set([next.a, next.b]));
    const why = draft.walkwayClash(clear) ?? passageChangeProblem(this.world, candidate);
    if (why) return { ok: false, why };
    this.world.nodes = candidate.nodes;
    this.world.edges = candidate.edges;
    return { ok: true, value: next, change: this.structureChange(path) };
  }

  removeProp(id: string): WorldChange | null {
    const p = this.world.props.get(id);
    if (!p) return null;
    if (p.type === "hull") this.detachTavern(id);
    this.world.props.delete(id);
    if (p.type === "grotto") this.world.rebuildCarving();
    return propChange(p.type);
  }

  clearBuildings() {
    const w = this.world;
    const carved = [...w.houses.values()].some(h => h.benchY !== undefined) || [...w.props.values()].some(p => p.type === "grotto") || [...w.edges.values()].some(e => e.style === "path");
    w.houses.clear(); w.nodes.clear(); w.edges.clear();
    for (const p of [...w.props.values()]) if (!isGreenery(p.type)) w.props.delete(p.id);
    if (carved) w.rebuildCarving();
    w.version++;
  }
}
