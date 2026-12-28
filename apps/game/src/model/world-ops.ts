import { OPENING_KINDS, WALK_STYLES, cutFootprints } from "./schema.ts";
import { isWing, passageChangeProblem, passageProblem, passages } from "./passages.ts";
import { junctionProblem } from "./walk-profile.ts";
import { World, N, uid, WATER_Y, validVolume, type House, type Volume, type PaintType, type PropType, type Prop, type WalkNode, type WalkEdge } from "./world.ts";
import { isGreenery, houseRoofReach } from "./shop-rules.ts";
import { deckRunY, defaultDeckY, defaultPathY, houseWalkProblem, pathMoveProblem, pathProblem, walkwayHouseProblem, WALK_W, MAX_STAIR, slopeOf, clampStair } from "./walkway-rules.ts";
import { houseFoundation, nodeWall, siteDrop, MAX_SITE_DROP } from "./house-model.ts";
import { tavernTie } from "./hull-access.ts";
import type { Fit } from "./placement.ts";
import { anchorExtension, doorEnds, editHouse as nextHouse, followedDoors, type DoorEnd, type HouseEdit } from "./house-ops.ts";
import { planHouseSnap, benchProblem } from "./house-snap.ts";
import {
  addWalkEdge, addWalkNode, bridgeOver, clearLandmarks, easeStairs, fairStairs, fixedLanding,
  mergeInline, onPath, previewWorld, resolveWalkTarget, seatFreeEnd, seatTurn, settleWalks, shallowWorld, walkwayClash,
  type WalkTarget,
} from "./walk-settle.ts";
import { applyPaintDisc, applyTerrainStroke, type TerrainOp } from "./terrain-ops.ts";
import { detachTavern, placeLandmarkOp, placePropOp, planTavern, propChange, revisePropOp } from "./prop-ops.ts";

function carvesHouse(h: House) { return h.benchY !== undefined || h.extension !== undefined; }

/** Re-site against the hillside that will be exposed when the old cut goes away. */
function withoutExtension(world: World, h: House) {
  if (!carvesHouse(h)) return world;
  const site = previewWorld(world, false);
  site.houses.delete(h.id);
  site.rebuildCarving();
  return site;
}

export type { TerrainOp, WalkTarget };
export type WorldChange = { terrain?: true; paint?: true; structures?: true };
export type EditResult<T> = { ok: true; value: T; change: WorldChange } | { ok: false; why: string };
/** Something a player can remove: a house or one of its parts, a post, a stretch of walkway or a prop. */
export type RemoveTarget = { kind: "house"; id: string; vi: number } | { kind: "node" | "edge" | "prop"; id: string };
/**
 * The records a removal takes with it. `house.vi` is the one part that goes, or null for the whole
 * house. `relaid` are stretches that survive but leave where they lie now, to bridge a removed post.
 */
export type Removal = { house: { id: string; vi: number | null } | null; nodes: string[]; edges: string[]; relaid: string[]; props: string[] };

/** Three-free editing rules shared by gestures and cove generation. Does not own history or rendering. */
export class WorldOps {
  readonly world: World;
  private extensionOrigin = new Map<string, { fromId: string; y: number }>();
  constructor(world: World) { this.world = world; }

  // ---------- helpers used by tools and the starter ----------
  addNode(x: number, z: number, y?: number, pad = 0): WalkNode { return addWalkNode(this.world, x, z, y, pad); }
  addEdge(a: WalkNode, b: WalkNode, style: WalkEdge["style"] = "deck", width = WALK_W, rail = false): WalkEdge { return addWalkEdge(this.world, a, b, style, width, rail); }
  private structureChange(carves: boolean): WorldChange {
    if (!carves) return { structures: true };
    this.world.rebuildCarving();
    return { structures: true, terrain: true };
  }

  /** Moving a post also changes the angle at every adjacent post. */
  private postProblem(node: WalkNode) {
    const candidate = shallowWorld(this.world, { nodes: new Map(this.world.nodes).set(node.id, node) });
    const affected = new Set([node.id]);
    for (const e of candidate.edgesOf(node.id)) { affected.add(e.a); affected.add(e.b); }
    return junctionProblem(candidate, affected, this.world);
  }

  /** Build a candidate world with a house and any carried door posts applied. */
  private houseCandidate(id: string, house: House, moved: WalkNode[], carves: boolean) {
    const preview = carves
      ? previewWorld(this.world, false)
      : shallowWorld(this.world, { houses: new Map(this.world.houses), ...(moved.length ? { nodes: new Map(this.world.nodes) } : {}) });
    preview.houses.set(id, house);
    for (const n of moved) preview.nodes.set(n.id, n);
    if (carves) preview.rebuildCarving();
    return preview;
  }

  /** Verify every carried door post and its incident walkways in `preview`. */
  private movedDoorsProblem(preview: World, moved: WalkNode[]): string | null {
    if (!moved.length) return null;
    const affected = new Set(moved.map(n => n.id));
    for (const n of moved) for (const e of preview.edgesOf(n.id)) { affected.add(e.a); affected.add(e.b); }
    const invalid = junctionProblem(preview, affected, this.world);
    if (invalid) return invalid;
    for (const n of moved) if (onPath(preview, n.id)) {
      const why = pathMoveProblem(preview, n);
      if (why) return why;
    }
    return null;
  }

  /** Settling can insert posts or change neighbours. Keep the original records
   * until the entire graph clears the wings, including any new path cut. */
  private beforeWalk() {
    return shallowWorld(this.world, { nodes: new Map(this.world.nodes), edges: new Map(this.world.edges) });
  }

  private restoreWalk({ nodes, edges }: World) {
    this.world.nodes.clear(); this.world.edges.clear();
    for (const [id, n] of nodes) this.world.nodes.set(id, n);
    for (const [id, e] of edges) this.world.edges.set(id, e);
  }

  private rollbackBlockedWalk(before: World | null, carves = false) {
    if (!before || ![...this.world.houses.values()].some(h => h.volumes.some(v => isWing(h, v)))) return null;
    const why = passageChangeProblem(before, carves ? previewWorld(this.world) : this.world);
    if (why) this.restoreWalk(before);
    return why;
  }

  // ---------- walkways ----------
  /** The first click may only name a pending post; it is inserted when a segment is committed. */
  startWalk(target: WalkTarget): EditResult<{ node: WalkNode; pending: WalkNode | null }> {
    const before = target.kind === "edge" ? this.beforeWalk() : null;
    const n = resolveWalkTarget(this.world, target);
    if (!n) return { ok: false, why: "No walkway here" };
    const pending = target.kind === "new" && !this.world.edgesOf(n.id).length ? n : null;
    if (pending) this.world.nodes.delete(n.id);
    const path = target.kind === "edge" && onPath(this.world, n.id);
    if (target.kind === "edge" && [...this.world.houses.values()].some(h => [...passages(this.world, h).values()].some(p => p.inline?.includes(n.id)))) {
      if (before) this.restoreWalk(before);
      return { ok: false, why: "Keep the landing outside the wing" };
    }
    const why = this.rollbackBlockedWalk(before, path);
    if (why) return { ok: false, why };
    return { ok: true, value: { node: n, pending }, change: this.structureChange(path) };
  }

  /** Run the same splits, terrain settling and rejection rules as the click. */
  previewWalk(start: WalkTarget, end: WalkTarget, style: WalkEdge["style"], width: number, rail: boolean) {
    const w = previewWorld(this.world);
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
    if (!from || !WALK_STYLES.includes(style) || typeof rail !== "boolean" || !Number.isFinite(width) || width < 0.1 || width > 5) return { ok: false, why: "Invalid walkway" };
    // Graph operations replace records; shallow snapshots also restore their identities on rejection.
    const previous = this.beforeWalk();
    const clear = clearLandmarks(this.world);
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
          tavernTie(this.world, stair.x, stair.z, 0.01) && !fixedLanding(this.world, tip)) {
        const es = this.world.edgesOf(tip.id);
        if (es.length === 1 && es[0].style === "deck" && !es[0].tavern) {
          if (pending) this.world.nodes.delete(pending.id);
          return this.moveNode(tip.id, stair.x, stair.z, stair.y);
        }
      }
    }
    const next = resolveWalkTarget(this.world, target);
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
      if (style !== "path") {
        const blocked = walkwayHouseProblem(this.world, from, next, style, width);
        if (blocked) return reject(blocked);
      }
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
      seatTurn(this.world, fromId, previous);
      seatTurn(this.world, next.id, previous);
      if (pending && Math.abs(defaultDeckY(this.world, from.x, from.z) - from.y) < 0.01) seatFreeEnd(this.world, fromId);
      if (target.kind === "new" && Math.abs(defaultDeckY(this.world, target.x, target.z) - target.y) < 0.01) seatFreeEnd(this.world, next.id);
    }
    for (const e of this.world.edges.values()) {
      if (edges.has(e.id)) continue;
      const a = this.world.nodes.get(e.a), b = this.world.nodes.get(e.b);
      if (!a || !b || slopeOf(a, b) <= MAX_STAIR + 1e-6) continue;
      // Settling over a ridge beside a fixed landing can leave a steep first segment: the landing may not rise.
      const direct = (a.id === fromId && b.id === next.id) || (a.id === next.id && b.id === fromId);
      if (!direct && (fixedLanding(this.world, a) || fixedLanding(this.world, b))) continue;
      return reject("Too steep for stairs — start them further out, or lift the post with [ ]");
    }
    const invalid = junctionProblem(this.world, affected, previous, (_e, a, b) => {
      const direct = (a.id === fromId && b.id === next.id) || (a.id === next.id && b.id === fromId);
      return !direct && (fixedLanding(this.world, a) || fixedLanding(this.world, b));
    });
    if (invalid) return reject(invalid);
    const path = onPath(this.world, fromId) || onPath(this.world, next.id);
    const clash = walkwayClash(this.world, clear) ?? passageChangeProblem(previous, path ? previewWorld(this.world) : this.world);
    if (clash) return reject(clash);
    return { ok: true, value: this.world.nodes.get(next.id) ?? next, change: this.structureChange(path) };
  }

  settleWalks(only?: Set<string>): boolean { return settleWalks(this.world, only); }
  easeStairs(from?: Set<string>) { easeStairs(this.world, from); }
  fairStairs(only?: Iterable<string>): boolean { return fairStairs(this.world, only); }
  mergeInline(only?: Iterable<string>): boolean { return mergeInline(this.world, only); }

  /** Update an extension preview. The pointer provides a target; model rules set its grade and inherited style. */
  previewExtension(fromId: string, x: number, z: number, endId?: string, dockY?: number): EditResult<WalkNode> {
    const rawFrom = this.world.nodes.get(fromId);
    if (!rawFrom || ![x, z, dockY ?? rawFrom.y].every(Number.isFinite) || x < -1 || x > N + 1 || z < -1 || z > N + 1 ||
        (endId && !this.world.edgesOf(endId).some(e => e.a === fromId || e.b === fromId))) return { ok: false, why: "Invalid walkway extension" };
    const saved = endId ? this.extensionOrigin.get(endId) : undefined;
    const from = saved && saved.fromId === fromId && saved.y !== rawFrom.y ? { ...rawFrom, y: saved.y } : rawFrom;
    const length = Math.hypot(x - from.x, z - from.z);
    if (length < 0.6 || length > 14) return { ok: false, why: "Add a post nearer the end" };
    const e = this.world.edgesOf(fromId).find(e => !endId || e.a === endId || e.b === endId);
    const path = e?.style === "path";
    let y = dockY;
    if (y === undefined) {
      if (path) y = defaultPathY(this.world, x, z, from);
      else if (e?.style === "rope") {
        const rise = defaultDeckY(this.world, x, z) - from.y, most = MAX_STAIR * length;
        y = Math.abs(rise) < 0.6 ? from.y : from.y + Math.max(-most, Math.min(most, rise));
      } else y = deckRunY(this.world, x, z, from, endId);
    }
    if (y < -3 || y > 20) return { ok: false, why: "Invalid walkway height" };
    if (endId && path) return this.moveNode(endId, x, z, y);
    const clear = clearLandmarks(this.world);
    if (path) {
      const why = pathProblem(this.world, from, { x, z, y }, e.width);
      if (why) return { ok: false, why };
    }
    const original = this.beforeWalk();
    if (from !== rawFrom) this.world.nodes.set(from.id, from);
    // Subsequent drag frames must use the same turn rules and starting post height as the first.
    const before = shallowWorld(this.world, { nodes: new Map(this.world.nodes), edges: new Map(this.world.edges) });
    const oldEnd = endId ? this.world.nodes.get(endId) : undefined;
    const node = oldEnd ? { ...oldEnd, x, z, y } : this.addNode(x, z, y);
    if (oldEnd) {
      this.world.nodes.set(node.id, node);
      for (const leg of this.world.edgesOf(node.id)) before.edges.delete(leg.id);
    } else this.addEdge(from, node, e?.style ?? "deck", e?.width ?? WALK_W, e?.rail);
    seatTurn(this.world, from.id, before);
    if (dockY === undefined) seatFreeEnd(this.world, node.id);
    let houseWhy: string | null = null;
    for (const edge of this.world.edgesOf(node.id)) {
      const other = this.world.nodes.get(edge.a === node.id ? edge.b : edge.a);
      if (other && (houseWhy = walkwayHouseProblem(this.world, node, other, edge.style, edge.width))) break;
    }
    const why = houseWhy ?? junctionProblem(this.world, [from.id, node.id]) ?? walkwayClash(this.world, clear);
    if (why) { this.restoreWalk(original); return { ok: false, why }; }
    const carves = onPath(this.world, fromId);
    const blocked = this.rollbackBlockedWalk(original, carves);
    if (blocked) return { ok: false, why: blocked };
    if (!oldEnd) this.extensionOrigin.set(node.id, { fromId, y: from.y });
    return { ok: true, value: this.world.nodes.get(node.id)!, change: this.structureChange(carves) };
  }

  finishExtension(fromId: string, endId: string): EditResult<WalkNode> {
    this.extensionOrigin.delete(endId);
    const end = this.world.nodes.get(endId);
    if (!end || !this.world.edgesOf(endId).some(e => e.a === fromId || e.b === fromId)) return { ok: false, why: "Invalid walkway extension" };
    const clear = clearLandmarks(this.world);
    if (onPath(this.world, endId)) {
      const why = pathMoveProblem(this.world, end) ?? walkwayClash(this.world, clear);
      if (why) return { ok: false, why };
      return { ok: true, value: end, change: this.structureChange(true) };
    }
    const before = this.beforeWalk();
    this.settlePosts(new Set([fromId, endId]));
    const node = this.world.nodes.get(endId);
    if (!node) { this.restoreWalk(before); return { ok: false, why: "Invalid walkway extension" }; }
    const touched = new Map<string, WalkEdge>();
    for (const id of [fromId, endId]) for (const e of this.world.edgesOf(id)) touched.set(e.id, e);
    for (const e of this.world.edges.values()) if (!before.edges.has(e.id)) touched.set(e.id, e);
    const affected = new Set<string>([fromId, endId]);
    for (const e of touched.values()) { affected.add(e.a); affected.add(e.b); }
    if (junctionProblem(this.world, affected) || [...touched.values()].some(e => {
      const a = this.world.nodes.get(e.a), b = this.world.nodes.get(e.b);
      return !a || !b || slopeOf(a, b) > MAX_STAIR + 1e-6;
    })) {
      this.restoreWalk(before);
      return { ok: false, why: "Too steep for stairs — start them further out" };
    }
    for (const e of touched.values()) {
      const a = this.world.nodes.get(e.a), b = this.world.nodes.get(e.b);
      const why = a && b && walkwayHouseProblem(this.world, a, b, e.style, e.width);
      if (why) { this.restoreWalk(before); return { ok: false, why }; }
    }
    const clash = walkwayClash(this.world, clear) ?? passageChangeProblem(before, this.world);
    if (clash) { this.restoreWalk(before); return { ok: false, why: clash }; }
    return { ok: true, value: node, change: { structures: true } };
  }

  finishWalkwayEdit(near?: Set<string>): WorldChange | null {
    if (near && [...near].some(id => onPath(this.world, id))) return this.structureChange(true);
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

  /** Drag preview: replace one post record without settling the graph until the gesture ends. */
  moveNode(id: string, x: number, z: number, y?: number): EditResult<WalkNode> {
    const old = this.world.nodes.get(id);
    if (!old) return { ok: false, why: "Post no longer exists" };
    if (![x, z, y ?? old.y].every(Number.isFinite) || x < -1 || x > N + 1 || z < -1 || z > N + 1 || (y !== undefined && (y < -3 || y > 20))) return { ok: false, why: "Invalid post position" };
    const node = { ...old, x, z, y: y ?? old.y };
    const path = onPath(this.world, id), clear = clearLandmarks(this.world);
    if (path) {
      const why = pathMoveProblem(this.world, node);
      if (why) return { ok: false, why };
    }
    const invalid = this.postProblem(node);
    if (invalid) return { ok: false, why: invalid };
    const before = this.beforeWalk();
    this.world.nodes.set(id, node);
    for (const e of this.world.edgesOf(id)) {
      const other = this.world.nodes.get(e.a === id ? e.b : e.a);
      const why = other && walkwayHouseProblem(this.world, node, other, e.style, e.width);
      if (why) { this.restoreWalk(before); return { ok: false, why }; }
    }
    const clash = walkwayClash(this.world, clear);
    if (clash) { this.restoreWalk(before); return { ok: false, why: clash }; }
    const blocked = this.rollbackBlockedWalk(before, path);
    if (blocked) return { ok: false, why: blocked };
    return { ok: true, value: node, change: this.structureChange(path) };
  }

  editNode(id: string, patch: { lift?: number; pad?: number }): EditResult<{ node: WalkNode; clamped: boolean }> {
    const node = this.world.nodes.get(id);
    if (!node) return { ok: false, why: "Post no longer exists" };
    if ((patch.lift !== undefined && !Number.isFinite(patch.lift)) ||
        (patch.pad !== undefined && (!Number.isFinite(patch.pad) || patch.pad < 0 || patch.pad > 5))) return { ok: false, why: "Invalid post edit" };
    const path = onPath(this.world, id);
    let clamped = false;
    let y = node.y;
    if (patch.lift !== undefined) {
      const want = Math.min(20, node.y + patch.lift);
      y = path ? want : clampStair(this.world, node, want);
      clamped = Math.abs(y - want) > 1e-6;
      if (!path) y = Math.max(Math.max(this.world.height(node.x, node.z), WATER_Y) + 0.2, y);
    }
    const next = { ...node, y, pad: patch.pad ?? node.pad };
    const clear = clearLandmarks(this.world);
    if (path) {
      const why = pathMoveProblem(this.world, next);
      if (why) return { ok: false, why };
    }
    const invalid = this.postProblem(next);
    if (invalid) return { ok: false, why: invalid };
    const before = this.beforeWalk();
    this.world.nodes.set(id, next);
    if (!path) this.settleWalks(new Set([id]));
    const postAffected = new Set<string>([id]);
    for (const e of this.world.edgesOf(id)) { postAffected.add(e.a); postAffected.add(e.b); }
    for (const e of this.world.edges.values()) if (!before.edges.has(e.id)) { postAffected.add(e.a); postAffected.add(e.b); }
    const postWhy = walkwayClash(this.world, clear) ?? junctionProblem(this.world, postAffected, before);
    if (postWhy) { this.restoreWalk(before); return { ok: false, why: postWhy }; }
    const blocked = this.rollbackBlockedWalk(before, path);
    if (blocked) return { ok: false, why: blocked };
    return { ok: true, value: { node: this.world.nodes.get(id) ?? next, clamped }, change: this.structureChange(path) };
  }

  /** Collect inline, same-style connected edges passing through `id`, stopping at junctions, pads, or style changes. */
  walkRun(id: string): WalkEdge[] {
    const start = this.world.edges.get(id);
    if (!start) return [];
    const seen = new Set<string>([start.id]);
    const out: WalkEdge[] = [start];
    const step = (nodeId: string, prevEdge: WalkEdge) => {
      let cur = nodeId, prev = prevEdge;
      for (;;) {
        const n = this.world.nodes.get(cur);
        if (!n || n.pad > 0) break;
        const es = this.world.edgesOf(cur);
        if (es.length !== 2) break;
        const next = es[0].id === prev.id ? es[1] : es[0];
        if (seen.has(next.id) || next.style !== start.style) break;
        seen.add(next.id);
        out.push(next);
        cur = next.a === cur ? next.b : next.a;
        prev = next;
      }
    };
    step(start.a, start);
    step(start.b, start);
    return out;
  }

  private applyEdgePatch(targets: WalkEdge[], patch: Partial<Pick<WalkEdge, "style" | "width" | "rail">>): EditResult<WalkEdge[]> {
    if (!targets.length) return { ok: false, why: "Walkway no longer exists" };
    if (patch.width !== undefined && (!Number.isFinite(patch.width) || patch.width < 0.1 || patch.width > 5) ||
        patch.style !== undefined && !WALK_STYLES.includes(patch.style) ||
        patch.rail !== undefined && typeof patch.rail !== "boolean") return { ok: false, why: "Invalid walkway edit" };
    const clear = clearLandmarks(this.world);
    const updated = targets.map(edge => ({ ...edge, ...patch }));
    const candidate = previewWorld(this.world, false);
    const affected = new Set<string>();
    let geometryChanged = false;
    let path = false;
    for (let i = 0; i < targets.length; i++) {
      const edge = targets[i], next = updated[i];
      candidate.edges.set(edge.id, next);
      affected.add(next.a); affected.add(next.b);
      if (next.width !== edge.width || next.style !== edge.style) geometryChanged = true;
      if (edge.style === "path" || next.style === "path") path = true;
    }
    if (!path) for (const nid of affected) if (onPath(candidate, nid)) { path = true; break; }
    // Converting stone to timber restores the hillside before validating and settling the deck.
    candidate.rebuildCarving();
    for (const next of updated) {
      if (next.style === "path") {
        const why = pathProblem(candidate, candidate.nodes.get(next.a)!, candidate.nodes.get(next.b)!, next.width);
        if (why) return { ok: false, why };
      }
    }
    if (geometryChanged) {
      for (let i = 0; i < targets.length; i++) {
        const edge = targets[i], next = updated[i];
        if (next.width === edge.width && next.style === edge.style) continue;
        const a = candidate.nodes.get(next.a), b = candidate.nodes.get(next.b);
        const house = a && b && walkwayHouseProblem(candidate, a, b, next.style, next.width);
        if (house) return { ok: false, why: house };
      }
    }
    const hadEdges = new Set(candidate.edges.keys());
    if (updated.some(e => e.style !== "path")) settleWalks(candidate, affected);
    const postAffected = new Set(affected);
    for (const e of candidate.edges.values()) {
      if (hadEdges.has(e.id)) continue;
      postAffected.add(e.a); postAffected.add(e.b);
      const a = candidate.nodes.get(e.a), b = candidate.nodes.get(e.b);
      if (!a || !b || slopeOf(a, b) > MAX_STAIR + 1e-6) return { ok: false, why: "Too steep for stairs — make a longer run" };
    }
    if (geometryChanged || candidate.edges.size !== hadEdges.size) {
      const why = junctionProblem(candidate, postAffected, this.world);
      if (why) return { ok: false, why };
    }
    const why = walkwayClash(candidate, clear) ?? passageChangeProblem(this.world, candidate);
    if (why) return { ok: false, why };
    this.world.nodes = candidate.nodes;
    this.world.edges = candidate.edges;
    const resultEdges = updated.map(e => candidate.edges.get(e.id)).filter((e): e is WalkEdge => !!e);
    for (const e of candidate.edges.values()) if (!hadEdges.has(e.id)) resultEdges.push(e);
    return { ok: true, value: resultEdges, change: this.structureChange(path) };
  }

  editEdge(id: string, patch: Partial<Pick<WalkEdge, "style" | "width" | "rail">>): EditResult<WalkEdge> {
    const edge = this.world.edges.get(id);
    if (!edge) return { ok: false, why: "Walkway no longer exists" };
    const result = this.applyEdgePatch([edge], patch);
    return result.ok ? { ok: true, value: result.value[0], change: result.change } : result;
  }

  /** Atomically apply a walkway edit across every inline, same-style span connected to `id`. */
  editWalkRun(id: string, patch: Partial<Pick<WalkEdge, "style" | "width" | "rail">>): EditResult<WalkEdge[]> {
    return this.applyEdgePatch(this.walkRun(id), patch);
  }

  // ---------- terrain & paint ----------
  terrainStroke(op: TerrainOp, x: number, z: number, r: number, flat?: number): WorldChange | null {
    return applyTerrainStroke(this.world, op, x, z, r, flat) ? { terrain: true } : null;
  }
  paintDisc(type: PaintType | "erase", x: number, z: number, r: number, strength = 1): WorldChange {
    applyPaintDisc(this.world, type, x, z, r, strength);
    return { paint: true };
  }

  // ---------- houses ----------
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
    const houseWhy = houseWalkProblem(this.world, house);
    if (houseWhy) return { ok: false, why: houseWhy };
    if (!plan && house.benchY === undefined) {
      const why = passageProblem(this.world, house);
      if (why) return { ok: false, why };
      return { ok: true, value: { world: this.world, house, dock: null }, change: { structures: true } };
    }

    const w = previewWorld(this.world, false);
    const dock = plan ? resolveWalkTarget(w, plan.target) : null;
    w.houses.set(house.id, house);
    w.rebuildCarving();
    if (plan && (!dock || !nodeWall(house, dock, houseFoundation(w, house).base))) return { ok: false, why: "No doorway at this height" };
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
    if (edit.kind === "wing") {
      const added = this.replaceHouse(id, result.house);
      return added.ok ? { ok: true, value: result, change: added.change } : added;
    }
    if (edit.kind === "foundation") {
      delete result.house.benchY;
      delete result.house.extension;
    }
    // Changing the foundation moves the floor; carry existing walkway doors onto the new sill.
    const moved = edit.kind === "foundation" ? followedDoors(withoutExtension(this.world, current), result.house, current, doorEnds(this.world, current)) : [];
    const carves = carvesHouse(current) && edit.kind === "foundation";
    const checksPassage = ["kind", "floors", "foundation"].includes(edit.kind);
    if (checksPassage || moved.length) {
      const preview = this.houseCandidate(id, result.house, moved, carves);
      if (checksPassage) {
        const why = passageProblem(preview, result.house) ?? (carves && passageChangeProblem(this.world, preview));
        if (why) return { ok: false, why };
      }
      const doorsWhy = this.movedDoorsProblem(preview, moved);
      if (doorsWhy) return { ok: false, why: doorsWhy };
    }
    this.world.houses.set(id, result.house);
    for (const n of moved) this.world.nodes.set(n.id, n);
    return { ok: true, value: result, change: this.structureChange(carves) };
  }

  reshapeHouse(origin: House, volumes: Volume[], doors?: DoorEnd[]): EditResult<House> {
    const next = { ...origin, volumes };
    const current = this.world.houses.get(origin.id);
    anchorExtension(current ? withoutExtension(this.world, current) : this.world, origin, next);
    if (next.extension && !cutFootprints(next).length) delete next.extension;
    return this.replaceHouse(origin.id, next, doors ? { origin, doors, resize: true } : undefined);
  }

  replaceHouse(id: string, candidate: House, from?: { origin: House; doors: DoorEnd[]; resize?: boolean }): EditResult<House> {
    const current = this.world.houses.get(id);
    if (!current) return { ok: false, why: "House no longer exists" };
    const next = structuredClone(candidate);
    if (from && !from.resize) delete next.extension;
    const site = (current.extension && !next.extension) || (current.benchY !== undefined && next.benchY === undefined) ? withoutExtension(this.world, current) : this.world;
    if (!candidate.volumes.length || !candidate.volumes.every(validVolume) ||
        !candidate.volumes.every(v => this.world.footprintFree(v.x0, v.z0, v.x1, v.z1, current, 0.5, houseRoofReach(v), candidate)) ||
        !carvesHouse(next) && siteDrop(site, next) > Math.max(MAX_SITE_DROP, siteDrop(this.world, from?.origin ?? current)) + 1e-6) return { ok: false, why: "That shape won't fit here" };
    const moved = from ? followedDoors(site, next, from.origin, from.doors) : [];
    const houseCheck = moved.length ? shallowWorld(this.world, { nodes: new Map(this.world.nodes) }) : this.world;
    for (const n of moved) houseCheck.nodes.set(n.id, n);
    const houseWhy = houseWalkProblem(houseCheck, next);
    if (houseWhy) return { ok: false, why: houseWhy };
    const path = moved.some(n => onPath(this.world, n.id));
    const carves = path || carvesHouse(current) || carvesHouse(next);
    if (moved.length || carves || next.volumes.some(v => isWing(next, v))) {
      // Check the moved door and foundation together, without publishing either first.
      const preview = this.houseCandidate(id, next, moved, carves);
      if (carvesHouse(next)) {
        const why = benchProblem(preview, next);
        if (why) return { ok: false, why };
      }
      const blocked = passageProblem(preview, next) ?? ((moved.length || carves) && passageChangeProblem(this.world, preview));
      if (blocked) return { ok: false, why: blocked };
      const doorsWhy = this.movedDoorsProblem(preview, moved);
      if (doorsWhy) return { ok: false, why: doorsWhy };
    }
    this.world.houses.set(id, next);
    for (const n of moved) this.world.nodes.set(n.id, n);
    return { ok: true, value: next, change: this.structureChange(carves) };
  }

  setOpening(id: string, vi: number, key: string, kind: "window" | "wall" | "door"): WorldChange | null {
    const house = this.world.houses.get(id), volume = house?.volumes[vi];
    if (!house || !volume || !/^\d+:\d+:\d+$/.test(key) || !OPENING_KINDS.includes(kind)) return null;
    const volumes = house.volumes.map((v, i) => i === vi ? { ...v, openings: { ...v.openings, [key]: kind } } : v);
    this.world.houses.set(id, { ...house, volumes });
    return { structures: true };
  }

  // ---------- props & landmarks ----------
  addProp(type: PropType, x: number, z: number, rot = 0, seed = Math.random(), scale = 1): Prop {
    const p: Prop = { id: uid("p"), type, x, z, rot, seed, ...(scale === 1 ? {} : { scale }) };
    this.world.props.set(p.id, p);
    if (type === "grotto") this.world.rebuildCarving();
    return p;
  }
  placeProp(type: PropType, x: number, z: number, rot = 0, seed = Math.random(), scale = 1): EditResult<Prop> {
    return placePropOp(this.world, type, x, z, rot, seed, scale);
  }
  planTavern(x: number, z: number, seed: number, opts: Prop["opts"], flip: boolean, bypass: boolean, id = "ghost"): Fit {
    return planTavern(this.world, x, z, seed, opts, flip, bypass, id);
  }
  placeLandmark(type: PropType, x: number, z: number, seed: number, opts?: Prop["opts"], flip = false, heading?: number, bypass = false): EditResult<Prop> {
    return placeLandmarkOp(this.world, type, x, z, seed, opts, flip, heading, bypass);
  }
  reviseProp(id: string, patch: Partial<Pick<Prop, "x" | "z" | "rot" | "seed" | "scale" | "opts">>, bypass = false): EditResult<Prop> {
    return revisePropOp(this.world, id, patch, bypass);
  }

  // ---------- removals ----------
  /** Take a post out of a walkway; a post in the middle of a run is bridged over rather than leaving a gap. */
  removePost(id: string): WorldChange | null {
    const w = this.world;
    if (!w.nodes.has(id)) return null;
    const path = w.edgesOf(id).some(e => onPath(w, e.a) || onPath(w, e.b));
    const clear = clearLandmarks(w);
    const before = this.beforeWalk();
    const bridge = bridgeOver(w, id);
    if (bridge) {
      w.removeNode(id);
      w.edges.set(bridge.keep.id, { ...bridge.keep, a: bridge.a, b: bridge.b });
      if (!path) {
        this.easeStairs(new Set([bridge.a, bridge.b]));
        this.settleWalks(new Set([bridge.a, bridge.b]));
      }
      const affected = new Set<string>([bridge.a, bridge.b]);
      for (const e of w.edges.values()) if (!before.edges.has(e.id)) { affected.add(e.a); affected.add(e.b); }
      if (walkwayClash(w, clear) || junctionProblem(w, affected, before)) { this.restoreWalk(before); return null; }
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
      const bridge = bridgeOver(w, target.id);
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

  removeEdge(id: string): WorldChange | null {
    const edge = this.world.edges.get(id);
    if (!edge) return null;
    const before = this.beforeWalk();
    this.world.edges.delete(id);
    this.world.pruneNodes();
    const path = edge.style === "path" || onPath(this.world, edge.a) || onPath(this.world, edge.b);
    return this.rollbackBlockedWalk(before, path) ? null : this.structureChange(path);
  }

  removeHouse(id: string, vi = 0): WorldChange | null {
    const h = this.world.houses.get(id);
    if (!h) return null;
    if (vi > 0 && h.volumes.length > 1) {
      const next = { ...h, volumes: h.volumes.filter((_, i) => i !== vi) };
      if (next.extension && !cutFootprints(next).length) delete next.extension;
      this.world.houses.set(id, next);
    } else this.world.houses.delete(id);
    return this.structureChange(carvesHouse(h));
  }

  removeProp(id: string): WorldChange | null {
    const p = this.world.props.get(id);
    if (!p) return null;
    if (p.type === "hull") detachTavern(this.world, id);
    this.world.props.delete(id);
    if (p.type === "grotto") this.world.rebuildCarving();
    return propChange(p.type);
  }

  clearBuildings() {
    const w = this.world;
    const carved = [...w.houses.values()].some(carvesHouse) || [...w.props.values()].some(p => p.type === "grotto") || [...w.edges.values()].some(e => e.style === "path");
    w.houses.clear(); w.nodes.clear(); w.edges.clear();
    for (const p of [...w.props.values()]) if (!isGreenery(p.type)) w.props.delete(p.id);
    if (carved) w.rebuildCarving();
    w.version++;
  }
}
