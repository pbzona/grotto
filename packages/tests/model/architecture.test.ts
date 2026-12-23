import { test } from "node:test";
import assert from "node:assert/strict";
import { World, newVolume, DECK_Y, WATER_Y, FLOOR_H, type Prop, type Volume } from "@grotto/game/model/world.ts";
import { carveCove } from "@grotto/game/model/coves.ts";
import { WorldOps, type RemoveTarget } from "@grotto/game/model/world-ops.ts";
import { route } from "@grotto/game/model/villagers.ts";
import { Edits } from "@grotto/game/model/edits.ts";
import { seedCove, seedStarter } from "@grotto/game/model/seed.ts";
import { villagerHomes, houseLayout, makeHouse, roofTop, terraceLayout } from "@grotto/game/model/house-model.ts";
import { doorEnds } from "@grotto/game/model/house-ops.ts";
import { ropeSag, ROPE_CLEAR } from "@grotto/game/model/walkway-rules.ts";
import { previewWorld, shallowWorld } from "@grotto/game/model/walk-settle.ts";
import { houseRoofInfo, planRoofJoins } from "@grotto/game/geometry/roof-joins.ts";

function blank() { const world = new World(); world.heights.fill(8); return { world, ops: new WorldOps(world) }; }

test("rejected revisions leave an existing shop unchanged; accepted changes undo as one edit", () => {
  const { world, ops } = blank();
  const p: Prop = { id: "market", type: "market", x: 24, z: 24, rot: 0, seed: 0.3 };
  world.props.set(p.id, p);
  const saved = world.save();
  const original = world.props.get(p.id)!;
  const fail = ops.reviseProp(p.id, { x: -20, z: -20 });
  assert.equal(fail.ok, false);
  assert.deepEqual(world.save(), saved);
  const edits = new Edits(world);
  edits.begin();
  const change = ops.reviseProp(p.id, { seed: 0.4, opts: { vendor: "fruit" } });
  assert.equal(change.ok, true);
  assert.equal(original.seed, 0.3);
  assert.notStrictEqual(world.props.get(p.id), original);
  if (change.ok) assert.deepEqual(change.change, { structures: true });
  assert.equal(edits.commit(), true);
  assert.equal(edits.undo(), true);
  assert.deepEqual(world.save(), saved);
  assert.equal(edits.redo(), true);
  assert.equal(world.props.get(p.id)?.opts?.vendor, "fruit");
});

test("house panel edits copy records, reject bad values and undo a wing", () => {
  const { world, ops } = blank();
  const h = makeHouse("home", 0.2, [newVolume(20, 20, 23, 23)]);
  world.houses.set(h.id, h);
  const before = world.save(), edits = new Edits(world);
  assert.equal(ops.editHouse(h.id, 0, { kind: "pitch", value: NaN }).ok, false);
  assert.equal(ops.editHouse(h.id, 0, { kind: "floors", value: 0.5 }).ok, false);
  assert.equal(ops.editHouse(h.id, 10, { kind: "ridge" }).ok, false);
  assert.deepEqual(world.save(), before);
  edits.begin();
  const roof = ops.editHouse(h.id, 0, { kind: "roof", value: "flat" });
  const wing = ops.editHouse(h.id, 0, { kind: "wing", value: "tower" });
  assert.equal(roof.ok, true); assert.equal(wing.ok, true);
  assert.equal(h.volumes[0].roof, "gable", "old house references stay unchanged");
  assert.equal(h.volumes.length, 1);
  assert.equal(world.houses.get(h.id)!.volumes.length, 2);
  edits.commit(); edits.undo(); assert.deepEqual(world.save(), before);
});

test("moving a house copies its records and follows connected doors", () => {
  const { world, ops } = blank();
  const h = makeHouse("home", 0.2, [newVolume(20, 20, 23, 23)]);
  world.houses.set(h.id, h);
  const y = houseLayout(world, h).base;
  const door = ops.addNode(21.5, 23.6, y), other = ops.addNode(21.5, 26, y);
  ops.addEdge(door, other);
  const connected = doorEnds(world, h);
  assert.equal(connected.length, 1);
  const move = ops.replaceHouse(h.id, { ...h, volumes: h.volumes.map(v => ({ ...v, z0: v.z0 + 1, z1: v.z1 + 1 })) }, { origin: h, doors: connected });
  assert.equal(move.ok, true);
  assert.equal(h.volumes[0].z0, 20);
  assert.equal(door.z, 23.6);
  assert.ok(Math.abs(world.nodes.get(door.id)!.z - 24.6) < 1e-6);
});

test("terrain strokes report changes and edit the base beneath a grotto", () => {
  const { world, ops } = blank();
  const p: Prop = { id: "g", type: "grotto", x: 24, z: 24, rot: 0, seed: 0.3 };
  world.props.set(p.id, p); world.rebuildCarving();
  const [i, j] = p.carved![0];
  assert.deepEqual(ops.terrainStroke("raise", i + 0.5, j + 0.5, 0.5), { terrain: true });
  assert.equal(world.baseLevel(i, j), 9);
  assert.ok(world.level(i, j) < 9);
  assert.equal(ops.terrainStroke("flatten", i + 0.5, j + 0.5, 0.5, 9), null);
  assert.deepEqual(ops.removeProp(p.id), { terrain: true, structures: true });
  assert.equal(world.level(i, j), 9);
});

test("terrain smoothing reads one pre-stroke snapshot and stays symmetric", () => {
  const w = new World(); w.heights.fill(6);
  for (let j = 10; j <= 30; j++) w.setLevel(20, j, 16);
  const ops = new WorldOps(w);
  assert.deepEqual(ops.terrainStroke("smooth", 20.5, 20.5, 3), { terrain: true });
  assert.equal(w.baseLevel(19, 20), w.baseLevel(21, 20));
  assert.equal(w.baseLevel(18, 20), w.baseLevel(22, 20));
  assert.equal(w.baseLevel(19, 18), w.baseLevel(21, 22));
  assert.equal(w.baseLevel(19, 22), w.baseLevel(21, 18));

  const w2 = new World(); w2.heights.fill(6);
  for (let i = 10; i <= 30; i++) w2.setLevel(i, 20, 16);
  new WorldOps(w2).terrainStroke("smooth", 20.5, 20.5, 3);
  assert.equal(w2.baseLevel(20, 19), w2.baseLevel(20, 21));
  assert.equal(w2.baseLevel(18, 19), w2.baseLevel(18, 21));
  assert.equal(w2.baseLevel(22, 19), w2.baseLevel(22, 21));
  assert.equal(w2.baseLevel(20, 20), w.baseLevel(20, 20));
});

test("walkway settling clears the terrain and preserves a climbable grade", () => {
  const { world, ops } = blank();
  world.heights.fill(2);
  for (let z = 18; z < 25; z++) for (let x = 21; x <= 27; x++) world.setLevel(x, z, 16);
  const a = ops.addNode(24, 16, DECK_Y), b = ops.addNode(24, 27, DECK_Y);
  ops.addEdge(a, b);
  assert.equal(ops.settleWalks(), true);
  assert.ok(world.nodes.size > 2);
  for (const e of world.edges.values()) {
    const x = world.nodes.get(e.a)!, y = world.nodes.get(e.b)!;
    assert.ok(Math.abs(y.y - x.y) / Math.hypot(y.x - x.x, y.z - x.z) <= 0.75 + 1e-6);
  }
});

test("dragging and settling posts replace records without changing old references", () => {
  const { world, ops } = blank(); world.heights.fill(2);
  const original = ops.addNode(12, 12, DECK_Y);
  const moved = ops.moveNode(original.id, 13, 12);
  assert.equal(moved.ok, true);
  assert.equal(original.x, 12);
  assert.equal(world.nodes.get(original.id)?.x, 13);
  const end = ops.addNode(13, 20, DECK_Y);
  ops.addEdge(world.nodes.get(original.id)!, end);
  for (let z = 10; z <= 18; z++) for (let x = 11; x <= 15; x++) world.setLevel(x, z, 16);
  const previous = world.nodes.get(original.id)!;
  ops.settleWalks();
  assert.equal(previous.y, DECK_Y);
  assert.notStrictEqual(world.nodes.get(original.id), previous);
});

test("post and walkway panel operations settle the graph and undo together", () => {
  const { world, ops } = blank(); world.heights.fill(2);
  const a = ops.addNode(10, 10, DECK_Y), b = ops.addNode(10, 15, DECK_Y);
  const edge = ops.addEdge(a, b);
  const before = structuredClone(world.save()), edits = new Edits(world);
  assert.equal(ops.editEdge(edge.id, { width: NaN }).ok, false);
  assert.equal(ops.editNode(a.id, { pad: -1 }).ok, false);
  assert.deepEqual(world.save(), before);
  edits.begin();
  const raised = ops.editNode(a.id, { lift: 0.25, pad: 1 });
  const widened = ops.editEdge(edge.id, { width: 1.5, rail: true });
  assert.equal(raised.ok, true); assert.equal(widened.ok, true);
  assert.equal(edits.commit(), true);
  assert.equal(world.nodes.get(a.id)?.pad, 1);
  assert.equal(world.edges.get(edge.id)?.width, 1.5);
  assert.equal(edge.width, before.edges[0].width);
  assert.equal(a.pad, before.nodes[0].pad);
  edits.undo(); assert.deepEqual(world.save(), before);
  edits.redo(); assert.equal(world.edges.get(edge.id)?.rail, true);
});

test("a pending walkway start becomes one undoable graph edit", () => {
  const { world, ops } = blank(); world.heights.fill(2);
  const edits = new Edits(world), before = world.save();
  edits.begin();
  const start = ops.startWalk({ kind: "new", x: 12, z: 12, y: DECK_Y, pad: 0 });
  assert.equal(start.ok, true);
  if (!start.ok) return;
  assert.equal(world.nodes.size, 0, "an isolated first click is pending, not saved");
  const joined = ops.connectWalk(start.value.node.id, { kind: "new", x: 12, z: 16, y: DECK_Y, pad: 0 }, "deck", 1.1, start.value.pending);
  assert.equal(joined.ok, true);
  assert.equal(edits.commit(), true);
  assert.equal(world.edges.size, 1);
  edits.undo(); assert.deepEqual(world.save(), before);
  edits.redo(); assert.equal(world.edges.size, 1);
  edits.undo();
  edits.begin();
  const abandoned = ops.startWalk({ kind: "new", x: 13, z: 13, y: DECK_Y, pad: 0 });
  assert.equal(abandoned.ok, true);
  assert.equal(edits.cancel(), false, "an abandoned isolated post is a no-op");
  assert.equal(edits.redo(), true, "abandoning the chain preserves redo");
});

test("splitting a walkway to branch preserves its style, and invalid joins roll back", () => {
  const { world, ops } = blank(); world.heights.fill(2);
  const a = ops.addNode(10, 10, DECK_Y), b = ops.addNode(18, 10, DECK_Y);
  const e = ops.addEdge(a, b, "rope", 1.4);
  e.rail = true;
  const before = world.save(), edits = new Edits(world);
  edits.begin();
  const start = ops.startWalk({ kind: "edge", id: e.id, t: 0.5 });
  assert.equal(start.ok, true);
  if (!start.ok) return;
  assert.equal(world.edges.size, 2);
  assert.ok([...world.edges.values()].every(edge => edge.style === "rope" && edge.width === 1.4 && edge.rail));
  const version = world.version;
  const steep = ops.connectWalk(start.value.node.id, { kind: "new", x: 14, z: 12, y: 15, pad: 0 }, "deck", 1.1);
  assert.equal(steep.ok, false);
  assert.equal(world.version, version);
  assert.equal(world.edges.size, 2, "failed attempt restores the split start");
  edits.cancel(); assert.deepEqual(world.save(), before);
  const long = ops.connectWalk(a.id, { kind: "new", x: 30, z: 10, y: DECK_Y, pad: 0 }, "deck", 1.1);
  assert.equal(long.ok, false);
  assert.deepEqual(world.save(), before);
});

test("extending a post inherits style and settles as an undoable edit", () => {
  const { world, ops } = blank(); world.heights.fill(2);
  const a = ops.addNode(12, 12, DECK_Y), b = ops.addNode(12, 16, DECK_Y);
  const edge = ops.addEdge(a, b, "rope", 0.9);
  const edits = new Edits(world), before = world.save();
  edits.begin();
  assert.equal(ops.previewExtension(b.id, 12, 16.2).ok, false, "too-short preview is rejected without a post");
  assert.deepEqual(world.save(), before);
  const preview = ops.previewExtension(b.id, 12, 20);
  assert.equal(preview.ok, true);
  if (!preview.ok) return;
  const linked = world.edgesOf(preview.value.id);
  assert.equal(linked.length, 1);
  assert.equal(linked[0].style, edge.style);
  assert.equal(linked[0].width, edge.width);
  assert.equal(ops.finishExtension(b.id, preview.value.id).ok, true);
  edits.commit(); edits.undo(); assert.deepEqual(world.save(), before);
});

test("generation runs in Node against world rules, without App or a renderer", () => {
  const starter = blank(); seedStarter(starter.ops);
  const homes = villagerHomes(starter.world);
  const pier = [...starter.world.nodes.values()].find(n => n.pad >= 1.5)!;
  const connected = homes.filter(h => route(starter.world, h.node, pier.id));
  assert.ok(connected.length >= 8);
  assert.ok(connected.filter(h => starter.world.nodes.get(h.node)!.x > 40).length >= 3);
  for (const h of starter.world.houses.values()) assert.ok(Number.isFinite(houseLayout(starter.world, h).base));
  const make = () => { const w = new World(); carveCove(w, "fjord", 0.42); seedCove(new WorldOps(w), 0.42); return w; };
  const a = make(), b = make();
  assert.ok(a.houses.size > 0 && a.edges.size > 0);
  // IDs are intentionally not stable; topology and positions are.
  const positions = (w: World) => [...w.houses.values()].map(h => h.volumes.map(v => [v.x0, v.z0, v.x1, v.z1]));
  assert.deepEqual(positions(a), positions(b));
  for (const [kind, seed] of [["classic", 6.34], ["fjord", 7.291], ["islets", 0.634]] as const) {
    const w = new World(); carveCove(w, kind, seed); seedCove(new WorldOps(w), seed);
    for (const e of w.edges.values()) {
      const p = w.nodes.get(e.a)!, q = w.nodes.get(e.b)!;
      assert.ok(Math.abs(p.x - q.x) < 1e-6 || Math.abs(p.z - q.z) < 1e-6, `${kind} ${seed}: diagonal seeded walkway`);
    }
  }
});

test("terraces rail just the exposed spans, including reversed edges and unequal floors", () => {
  const deck = newVolume(10, 10, 16, 14, 2, "flat");
  const h = makeHouse("h", 0.5, [deck,
    newVolume(14, 14, 16, 16, 2, "flat"), // same-height seam
    newVolume(11, 14, 13, 16, 3),
    newVolume(16, 10, 18, 14, 1), // still a drop
    newVolume(11, 8, 13, 10, 3),
    newVolume(8, 9, 10, 15, 3), // full join
  ]);
  assert.deepEqual(terraceLayout(h, deck).edges, [
    { side: 0, start: 0, end: 1 }, { side: 0, start: 3, end: 4 },
    { side: 1, start: 0, end: 4 },
    { side: 2, start: 0, end: 3 }, { side: 2, start: 5, end: 6 },
  ]);
  assert.ok(!terraceLayout(h, h.volumes[1]).edges.some(e => e.side === 2));
});

test("terrace furnishings leave a landing for the upper door and stay clear of windows", () => {
  const deck = newVolume(10, 10, 13, 12, 1, "flat"), upper = newVolume(10, 8, 13, 10, 2);
  upper.openings = { "0:1:1": "window" };
  const h = { ...makeHouse("h", 0.5, [deck, upper]), awning: true };
  const bays = houseLayout(blank().world, h).bays.filter(b => b.floor === 1 && b.side === 0);
  assert.deepEqual(bays.slice(0, 2).map(b => b.kind), ["window", "door"]);
  const { area, awning, edges } = terraceLayout(h, deck);
  assert.ok(!edges.some(e => e.side === 2));
  assert.ok(area.z0 > deck.z0 + 0.5 && awning && awning.z0 > area.z0);
  const narrow = { ...deck, z1: 11 };
  const small = { ...h, volumes: [narrow, upper] };
  assert.equal(terraceLayout(small, narrow).awning, null);
  assert.equal(roofTop(small, narrow), roofTop({ ...small, awning: false }, narrow));
});

test("roofTop clears what each kind of volume builds over its middle", () => {
  const house = (v: Volume, awning = false) => ({ ...makeHouse("h", 0.2, [v]), awning });
  const top = (v: Volume, awning = false) => roofTop(house(v, awning), v);
  const hip = newVolume(0, 0, 2, 2, 3, "hip"), ridge = 3 * FLOOR_H + 0.06 + 2 * 0.5 * 0.95;
  assert.ok(Math.abs(top(hip) - ridge) < 1e-9);
  assert.ok(Math.abs(top({ ...hip, roof: "gable", pitch: 1.6 }) - (3 * FLOOR_H + 0.06 + 2 * 0.5 * 0.95 * 1.6)) < 1e-9);
  assert.ok(top({ ...hip, roof: "shed" }) < ridge);
  // a tower is always a steep hip with a spire, whatever roof it was given
  assert.ok(Math.abs(top({ ...hip, kind: "tower", roof: "flat" }) - (3 * FLOOR_H + 0.06 + 2 * 0.5 * 0.95 * 1.4 + 0.5)) < 1e-9);
  // a lookout's pyramid stands on posts over its deck, a storey above the walls, and carries a pennant
  const lookout: Volume = { ...hip, kind: "lookout" };
  assert.ok(Math.abs(top(lookout) - (2 * FLOOR_H + FLOOR_H * 1.1 + 2.7 * 0.55 + 0.9)) < 1e-9);
  assert.ok(top(lookout) > ridge + 1);
  assert.ok(top({ ...lookout, floors: 1 }) > top({ ...hip, floors: 1 }) + FLOOR_H);
  // only an awning near the middle of a flat roof lifts it
  const flat = newVolume(0, 0, 3, 2.5, 1, "flat"), wide = newVolume(0, 0, 6, 6, 1, "flat");
  assert.ok(Math.abs(top(flat) - (FLOOR_H + 0.2)) < 1e-9);
  assert.ok(Math.abs(top(flat, true) - (FLOOR_H + 1)) < 1e-9);
  assert.equal(top(wide, true), top(wide));
});

test("a rope bridge sags with its length but keeps its deck clear of the sea", () => {
  const lowest = (L: number, ay: number, by: number) => {
    const sag = ropeSag(L, ay, by); let y = Infinity;
    for (let i = 0; i <= 200; i++) { const t = i / 200; y = Math.min(y, ay + (by - ay) * t - Math.sin(Math.PI * t) * sag); }
    return y;
  };
  // short spans and high ones hang as they always did
  assert.ok(Math.abs(ropeSag(5, DECK_Y, DECK_Y) - 0.35) < 1e-9);
  assert.ok(Math.abs(ropeSag(20, 6, 7) - 0.9) < 1e-9);
  // long spans at dock height are held up, level or climbing
  for (const [L, ay, by] of [[12, DECK_Y, DECK_Y], [16, DECK_Y, DECK_Y], [30, DECK_Y, DECK_Y], [14, DECK_Y, DECK_Y + 0.6], [16, DECK_Y + 5, DECK_Y]]) {
    assert.ok(ropeSag(L, ay, by) > 0.3, `still sags at ${L}`);
    assert.ok(lowest(L, ay, by) >= WATER_Y + ROPE_CLEAR - 0.01, `${L} long from ${ay} to ${by} dips to ${lowest(L, ay, by)}`);
  }
  // a climbing span may hang lower than a level one from its low post
  assert.ok(ropeSag(16, DECK_Y, DECK_Y + 5) > ropeSag(16, DECK_Y, DECK_Y));
  // posts already at the waterline leave nothing to give
  assert.equal(ropeSag(10, WATER_Y, WATER_Y), 0);
});

test("removalOf names exactly what each removal takes, without changing the world", () => {
  const setup = () => {
    const { world, ops } = blank();
    const node = (id: string, x: number, z: number, pad = 0) => world.nodes.set(id, { id, x, z, y: 8.2, pad });
    const edge = (id: string, a: string, b: string) => world.edges.set(id, { id, a, b, width: 1.1, style: "deck", rail: false });
    node("a", 10, 10); node("b", 14, 10); node("c", 18, 10); node("d", 18, 14); edge("ab", "a", "b"); edge("bc", "b", "c"); edge("cd", "c", "d");
    node("p", 30, 10, 1.2); node("q", 34, 10); edge("pq", "p", "q");
    world.houses.set("h", makeHouse("h", 0.3, [newVolume(20, 20, 23, 23), newVolume(23, 20, 25, 22)]));
    world.props.set("crate", { id: "crate", type: "crates", x: 5, z: 5, rot: 0, seed: 0.1 });
    return { world, ops };
  };
  const ids = (world: World) => ({ nodes: [...world.nodes.keys()], edges: [...world.edges.keys()], props: [...world.props.keys()], parts: [...world.houses.values()].flatMap(h => h.volumes.map(v => `${h.id}:${v.x0},${v.z0}`)) });
  const gone = (before: string[], after: string[]) => before.filter(id => !after.includes(id)).sort();
  const cases: [RemoveTarget, (ops: WorldOps) => unknown][] = [
    [{ kind: "node", id: "a" }, ops => ops.removePost("a")],
    [{ kind: "node", id: "c" }, ops => ops.removePost("c")],          // a corner is bridged: one stretch goes, the other is re-laid
    [{ kind: "node", id: "d" }, ops => ops.removePost("d")],          // a pier end takes its stretch with it
    [{ kind: "node", id: "p" }, ops => ops.removePost("p")],          // a platform goes with its walkway and the far post
    [{ kind: "edge", id: "cd" }, ops => ops.removeEdge("cd")],        // a stretch takes the post it leaves bare
    [{ kind: "edge", id: "pq" }, ops => ops.removeEdge("pq")],        // …but never a platform
    [{ kind: "edge", id: "bc" }, ops => ops.removeEdge("bc")],
    [{ kind: "prop", id: "crate" }, ops => ops.removeProp("crate")],
  ];
  for (const [target, remove] of cases) {
    const { world, ops } = setup(), saved = world.save(), before = ids(world);
    const r = ops.removalOf(target)!;
    assert.deepEqual(world.save(), saved, "previewing changes nothing");
    remove(ops);
    const after = ids(world), label = JSON.stringify(target);
    assert.deepEqual([...r.nodes].sort(), gone(before.nodes, after.nodes), `${label} posts`);
    assert.deepEqual([...r.edges].sort(), gone(before.edges, after.edges), `${label} stretches`);
    assert.deepEqual([...r.props].sort(), gone(before.props, after.props), `${label} props`);
    assert.equal(r.house, null);
  }
  const { world, ops } = setup();
  assert.deepEqual(ops.removalOf({ kind: "node", id: "p" })!.nodes.sort(), ["p", "q"]);
  assert.deepEqual(ops.removalOf({ kind: "edge", id: "pq" })!.nodes, ["q"]);
  // a mid-run post is bridged: it goes with one stretch, and the other is re-laid across the gap
  assert.deepEqual(ops.removalOf({ kind: "node", id: "b" }), { house: null, nodes: ["b"], edges: ["bc"], relaid: ["ab"], props: [] });
  ops.removePost("b");
  assert.ok(!world.nodes.has("b") && !world.edges.has("bc") && [world.edges.get("ab")!.a, world.edges.get("ab")!.b].sort().join() === "a,c");
  // a wing goes alone; the main part, or the only part, takes the whole house
  assert.deepEqual(ops.removalOf({ kind: "house", id: "h", vi: 1 })!.house, { id: "h", vi: 1 });
  assert.deepEqual(ops.removalOf({ kind: "house", id: "h", vi: 0 })!.house, { id: "h", vi: null });
  ops.removeHouse("h", 1);
  assert.equal(world.houses.get("h")!.volumes.length, 1);
  assert.deepEqual(ops.removalOf({ kind: "house", id: "h", vi: 1 })!.house, { id: "h", vi: null });
  for (const target of [{ kind: "house", id: "x", vi: 0 }, { kind: "node", id: "x" }, { kind: "edge", id: "x" }, { kind: "prop", id: "x" }] as RemoveTarget[]) assert.equal(ops.removalOf(target), null);
});

test("keyed stone keeps the ground floor above a raised bank after reload", () => {
  const { world } = blank();
  const h = makeHouse("home", 0.2, [newVolume(20, 20, 23, 23)]);
  h.foundation = "keyed";
  world.houses.set(h.id, h);
  const original = houseLayout(world, h).base;
  for (let x = 20; x <= 23; x++) for (const z of [20, 21]) world.setLevel(x, z, 13);
  const raised = houseLayout(world, h);
  assert.ok(raised.base > original + 1 && raised.gmax - raised.base <= 0.425);
  world.load(world.save());
  assert.equal(houseLayout(world, world.houses.get(h.id)!).base, raised.base);
  world.heights.fill(0);
  const quay = houseLayout(world, h);
  assert.ok(quay.plinth && !quay.stilts && quay.base === DECK_Y);
});

test("edgesOf adjacency index stays exact across mutations, overlays, rollbacks and load", () => {
  const { world, ops } = blank();
  const scan = (w: World, id: string) => [...w.edges.values()].filter(e => e.a === id || e.b === id);
  const same = (w: World, ...ids: string[]) => { for (const id of ids) assert.deepEqual(w.edgesOf(id), scan(w, id), `edgesOf(${id})`); };

  const a = ops.addNode(10, 10, DECK_Y), b = ops.addNode(14, 10, DECK_Y), c = ops.addNode(18, 10, DECK_Y), d = ops.addNode(14, 14, DECK_Y);
  const ab = ops.addEdge(a, b), bc = ops.addEdge(b, c), bd = ops.addEdge(b, d);
  same(world, a.id, b.id, c.id, d.id);

  // In-place replacement preserves exact Map insertion order.
  world.edges.set(ab.id, { ...ab, rail: true });
  same(world, a.id, b.id, c.id, d.id);
  assert.equal(world.edgesOf(b.id)[0].id, ab.id);

  // shallowWorld and previewWorld isolate edge mutations from the live world.
  const overlay = shallowWorld(world, { edges: new Map(world.edges) });
  overlay.edges.delete(bc.id);
  same(overlay, a.id, b.id, c.id, d.id);
  same(world, a.id, b.id, c.id, d.id);
  assert.equal(world.edgesOf(c.id).length, 1);

  const preview = previewWorld(world);
  preview.edges.delete(bd.id);
  same(preview, b.id, d.id);
  assert.equal(world.edgesOf(d.id).length, 1);

  // Split, relink, rollback (Edits), and load stay consistent.
  const m = ops.addNode(12, 10, DECK_Y);
  world.splitEdge(ab.id, m);
  same(world, a.id, m.id, b.id, c.id, d.id);

  const edits = new Edits(world);
  edits.begin();
  world.edges.set(bc.id, { ...bc, a: a.id, b: c.id });
  same(world, a.id, b.id, c.id);
  edits.cancel();
  same(world, a.id, m.id, b.id, c.id, d.id);

  const loaded = new World();
  loaded.load(world.save());
  same(loaded, a.id, m.id, b.id, c.id, d.id);
  loaded.clear();
  same(loaded, a.id, b.id);
});

test("editWalkRun edits a connected same-style run atomically with cliff carving and single-step undo", () => {
  const { world, ops } = blank(); // flat land at level 8 (y = 1.5)
  const n0 = ops.addNode(10, 20, 1.7), n1 = ops.addNode(15, 20, 1.7), n2 = ops.addNode(20, 20, 1.7);
  const n3 = ops.addNode(25, 20, 1.7), n4 = ops.addNode(20, 25, 1.7);
  const e1 = ops.addEdge(n0, n1, "deck", 1.1, false);
  const e2 = ops.addEdge(n1, n2, "deck", 1.1, false);
  // n2 is a 3-way junction, so e3 and e4 are outside e1/e2's inline run.
  const e3 = ops.addEdge(n2, n3, "deck", 1.1, false);
  const e4 = ops.addEdge(n2, n4, "deck", 1.1, false);
  assert.deepEqual(ops.walkRun(e1.id).map(e => e.id).sort(), [e1.id, e2.id].sort());

  const edits = new Edits(world), before = world.save();
  edits.begin();
  const carved = ops.editWalkRun(e1.id, { style: "path", rail: true });
  assert.equal(carved.ok, true);
  if (carved.ok) assert.deepEqual(carved.change, { structures: true, terrain: true });
  assert.equal(world.edges.get(e1.id)?.style, "path");
  assert.equal(world.edges.get(e2.id)?.style, "path");
  assert.equal(world.edges.get(e2.id)?.rail, true);
  assert.equal(world.edges.get(e3.id)?.style, "deck", "stops at 3-way junction");
  assert.equal(world.edges.get(e4.id)?.style, "deck");
  assert.equal(edits.commit(), true);
  edits.undo();
  assert.deepEqual(world.save(), before);

  // Atomic rejection: if one span in a run crosses water, converting the run to cliff path leaves every span unchanged.
  for (let z = 18; z <= 22; z++) for (let x = 16; x <= 20; x++) world.setLevel(x, z, 0);
  const waterBefore = world.save();
  const fail = ops.editWalkRun(e1.id, { style: "path" });
  assert.equal(fail.ok, false);
  assert.deepEqual(world.save(), waterBefore);
});

test("pitched wing roofs suppress upper windows where they meet a taller wall", () => {
  const { world } = blank();
  const main = newVolume(10, 10, 14, 12, 2, "flat");
  // Force windows on every bay of side 0, floor 1 so we verify both procedural and explicit openings are suppressed.
  main.openings = { "0:1:1": "window", "0:1:4": "window", "0:1:7": "window" };
  const wing = newVolume(10, 12, 12, 15, 1, "gable"); // ridge runs along Z into main's side 0 left half
  const h = makeHouse("h", 0.5, [main, wing]);
  const upperBays = houseLayout(world, h).bays.filter(b => b.vi === 0 && b.side === 0 && b.floor === 1);
  assert.ok(upperBays.length >= 2);
  // Bays over the wing's gable ridge are blocked and turned to plain wall.
  const overWing = upperBays.filter(b => (b.a[0] + b.b[0]) / 2 < 12.1);
  const clearOfWing = upperBays.filter(b => (b.a[0] + b.b[0]) / 2 > 12.5);
  assert.ok(overWing.length > 0 && overWing.every(b => b.kind === "wall" && b.blocked));
  assert.ok(clearOfWing.length > 0 && clearOfWing.every(b => b.kind === "window" && !b.blocked));
  // Removing the wing restores the explicit openings immediately.
  const plainBays = houseLayout(world, { ...h, volumes: [main] }).bays.filter(b => b.side === 0 && b.floor === 1);
  assert.ok(plainBays.every(b => !b.blocked));
});

test("procedural roof joins miter L-corners, valley-notch T-junctions, and trim wall butts", () => {
  // L-corner: two perpendicular equal-height gable wings sharing outer wall z=10 (plus a tall wall at z=15).
  const a = newVolume(10, 10, 14, 12, 1, "gable"); // alongX=true, cx=12, cz=11
  const b = newVolume(14, 10, 16, 15, 1, "gable"); // alongX=false, cx=15, cz=12.5
  const tall = newVolume(13, 15, 17, 18, 2, "flat");
  const lHouse = makeHouse("l", 0.2, [a, b, tall]);
  const ybs = [FLOOR_H, FLOOR_H, 2 * FLOOR_H];
  const infos = houseRoofInfo(lHouse, ybs, [-Infinity, -Infinity, -Infinity]);
  const pa = planRoofJoins(lHouse, 0, infos);
  const pb = planRoofJoins(lHouse, 1, infos);
  // Wing A's +x end joins B as a mitered L-corner: no verge, ridge stops at B's ridge (x=15 -> a=+3), emits hip cap.
  assert.equal(pa.vergeLo, true);
  assert.equal(pa.vergeHi, false);
  assert.ok(Math.abs(pa.ridgeHi - 3) < 1e-6);
  assert.equal(pa.hipCaps.length, 1);
  // Wing B's -z end mirrors the exact L-corner (ridge starts at z=11 -> a=-1.5), and +z butts the tall wall cleanly.
  assert.equal(pb.vergeLo, false);
  assert.equal(pb.vergeHi, false);
  assert.ok(Math.abs(pb.ridgeLo - (-1.5)) < 1e-6);
  assert.ok(Math.abs(pb.ridgeHi - 2.52) < 1e-6);
  // Exact 3D match at outer eave corner and inner valley corner between A and B.
  const aOuterX = 12 + pa.slopeHi[-1].eave, bOuterZ = 12.5 + pb.slopeLo[1].eave;
  const aInnerX = 12 + pa.slopeHi[1].eave, bInnerZ = 12.5 + pb.slopeLo[-1].eave;
  assert.ok(Math.abs(aOuterX - (16 + b.overhang)) < 1e-6 && Math.abs(bOuterZ - (10 - a.overhang)) < 1e-6);
  assert.ok(Math.abs(aInnerX - (14 - b.overhang)) < 1e-6 && Math.abs(bInnerZ - (12 + a.overhang)) < 1e-6);

  // T-junction: gable wing hitting the middle of a perpendicular gable roof cuts a matching V-notch.
  const stem = newVolume(10, 12, 14, 14, 1, "gable");
  const bar = newVolume(14, 10, 16, 16, 1, "gable");
  const tHouse = makeHouse("t", 0.2, [stem, bar]);
  const tInfos = houseRoofInfo(tHouse, [FLOOR_H, FLOOR_H], [-Infinity, -Infinity]);
  const pStem = planRoofJoins(tHouse, 0, tInfos);
  const pBar = planRoofJoins(tHouse, 1, tInfos);
  assert.equal(pStem.vergeHi, false);
  assert.equal(pStem.hipCaps.length, 0);
  assert.equal(pBar.notches[-1].length, 1);
  assert.ok(Math.abs(pBar.notches[-1][0].center - 0) < 1e-6);
  assert.ok(Math.abs(pBar.notches[-1][0].tMeet - 1) < 1e-6);

  // Equal-width perpendicular wings (flushLo && flushHi) and passage-lifted neighbours must never
  // cut a destructive notch across the entire host slope or invert slopeLo >= slopeHi.
  const sq = { ...newVolume(10, 10, 12, 12, 1, "gable"), ridgeX: false };
  const side = { ...newVolume(12, 10, 15, 12, 1, "gable"), ridgeX: true };
  const eqHouse = makeHouse("eq", 0.2, [sq, side]);
  const eqInfos = houseRoofInfo(eqHouse, [FLOOR_H, FLOOR_H], [-Infinity, -Infinity]);
  const pSq = planRoofJoins(eqHouse, 0, eqInfos);
  assert.equal(pSq.notches[1].length, 0);
  for (const s of [-1, 1] as const) {
    assert.ok(pSq.slopeLo[s].eave < pSq.slopeHi[s].eave - 0.1);
    assert.ok(pSq.slopeLo[s].ridge < pSq.slopeHi[s].ridge - 0.1);
  }
  const liftedInfos = houseRoofInfo(eqHouse, [FLOOR_H + 0.1, FLOOR_H], [-Infinity, -Infinity]);
  assert.equal(planRoofJoins(eqHouse, 0, liftedInfos).notches[1].length, 0);
});
