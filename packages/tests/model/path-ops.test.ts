import { test } from "node:test";
import assert from "node:assert/strict";
import { Edits } from "@grotto/game/model/edits.ts";
import { seedStarter } from "@grotto/game/model/seed.ts";
import { jointOf, walkProfile } from "@grotto/game/model/walk-profile.ts";
import { defaultDeckY, defaultPathY } from "@grotto/game/model/walkway-rules.ts";
import { World } from "@grotto/game/model/world.ts";
import { WorldOps, type EditResult } from "@grotto/game/model/world-ops.ts";

function accepted<T>(result: EditResult<T>) {
  if (!result.ok) assert.fail(result.why);
  return result;
}

function site() {
  const world = new World(); world.heights.fill(8);
  const ops = new WorldOps(world), edits = new Edits(world);
  const point = (x: number, z: number) => ({ kind: "new" as const, x, z, y: defaultPathY(world, x, z), pad: 0 });
  function start() {
    const { node, pending } = accepted(ops.startWalk(point(10, 12))).value;
    assert.ok(pending && !world.nodes.has(node.id), "a first click is not an isolated saved post");
    return pending;
  }
  function place() {
    const pending = start();
    const joined = accepted(ops.connectWalk(pending.id, point(20, 12), "path", 1.4, pending, true));
    assert.ok(joined.change.terrain && joined.change.structures);
    world.rebuildCarving();
    const [edge] = world.edgesOf(joined.value.id);
    return { edge, end: joined.value };
  }
  return { world, ops, edits, point, start, place };
}

test("path: follow a bank, continue the cut, then climb out or descend to lower ground", () => {
  const { world, ops, point } = site();
  world.heights.fill(9);
  for (let z = 0; z < 21; z++) for (let x = 0; x < 35; x++) {
    if (z < 19 || x >= 18) world.setLevel(x, z, 14);
  }
  const start = point(15, 20.5), lip = point(23, 20.5);
  assert.ok(lip.y > start.y + 1);
  const y = defaultPathY(world, lip.x, lip.z, start);
  assert.equal(y, start.y);
  const a = ops.addNode(start.x, start.z, start.y), b = ops.addNode(lip.x, lip.z, y);
  ops.addEdge(a, b, "path", 1.4); world.rebuildCarving();
  assert.equal(defaultPathY(world, 25, 20.5, b), y, "a short continuation stays level");
  const end = accepted(ops.previewExtension(b.id, 27, 20.5)).value;
  assert.equal(end.y, y);
  world.rebuildCarving();
  const top = point(27, 19);
  assert.equal(accepted(ops.previewExtension(b.id, top.x, top.z, end.id)).value.y, top.y);
  assert.equal(defaultPathY(world, 27, 25, top), point(27, 25).y);
  assert.equal(defaultPathY(world, 27, 19, point(27, 25)), top.y);
});

function ridge() {
  const fixture = site();
  for (let x = 13; x < 17; x++) for (let z = 8; z < 16; z++) fixture.world.setLevel(x, z, 11);
  return fixture;
}

test("path: a cut through a ridge is derived from one undoable connection, not painted into the terrain", () => {
  const { world, edits, place } = ridge();
  const before = world.save(), high = world.height(15, 12);
  edits.begin();
  const { edge } = place();
  assert.equal(world.edges.size, 1, "the ridge should be cut rather than inserting raised deck posts");
  assert.equal(edge.style, "path");
  assert.equal(edge.width, 1.4);
  assert.equal(edge.rail, true);
  const low = world.height(15, 12);
  assert.ok(low < high);
  assert.equal(world.uncutHeight(15, 12), high);
  assert.equal(world.height(15, 9), high, "the cut stays local to the path");
  assert.equal(edits.commit(), true);
  const after = world.save();
  assert.equal(after.heights, before.heights);
  assert.equal(after.paint, before.paint);
  assert.equal(edits.undo(), true);
  assert.deepEqual(world.save(), before);
  assert.equal(world.height(15, 12), high);
  edits.begin(); place();
  assert.equal(edits.cancel(), true);
  assert.deepEqual(world.save(), before);
  assert.equal(world.height(15, 12), high);
  assert.equal(edits.redo(), true, "cancelling a replacement preserves the original redo");
  assert.deepEqual(world.save(), after);
  assert.equal(world.height(15, 12), low);
});

test("path: a steep climb rejects atomically but the same start can climb at the stair limit", () => {
  const { world, ops, point, start } = site();
  // Three units of rise over four units of run is the maximum stair grade.
  for (let x = 12; x < 18; x++) for (let z = 9; z < 16; z++) world.setLevel(x, z, 14);
  const before = world.save(), version = world.version, pending = start();
  const top = point(14, 12);
  const result = ops.connectWalk(pending.id, { ...top, y: top.y + 0.01 }, "path", 1.4, pending);
  assert.equal(result.ok, false);
  if (!result.ok) assert.match(result.why, /steep/i);
  assert.equal(world.version, version);
  assert.deepEqual(world.save(), before);
  const joined = accepted(ops.connectWalk(pending.id, top, "path", 1.4, pending));
  assert.equal(joined.value.y, top.y);
  assert.equal(world.edgesOf(joined.value.id)[0].rail, false);
});

test("path: crossing open water between dry banks rejects atomically, including the target split", () => {
  const { world, ops, start } = site();
  // A shallow channel isolates the water rule from the maximum fill-height rule.
  world.heights.fill(6);
  for (let x = 12; x < 18; x++) for (let z = 8; z < 16; z++) world.setLevel(x, z, 4);
  assert.ok(!world.isWater(10, 12) && world.isWater(15, 12) && !world.isWater(20, 12));
  const y = defaultPathY(world, 20, 12);
  const edge = ops.addEdge(ops.addNode(20, 9, y), ops.addNode(20, 15, y));
  const before = world.save(), version = world.version, pending = start();
  const result = ops.connectWalk(pending.id, { kind: "edge", id: edge.id, t: 0.5 }, "path", 1.4, pending);
  assert.equal(result.ok, false);
  if (!result.ok) assert.match(result.why, /water|sea|dock/i);
  assert.equal(world.version, version);
  assert.deepEqual(world.save(), before);
});

test("path: a level span cannot float over a deep dry hollow", () => {
  const { world, ops, point, start } = site();
  world.heights.fill(14);
  for (let x = 12; x < 18; x++) for (let z = 8; z < 16; z++) world.setLevel(x, z, 8);
  assert.equal(world.isWater(15, 12), false);
  const before = world.save(), version = world.version, pending = start();
  const result = ops.connectWalk(pending.id, point(20, 12), "path", 1.4, pending);
  assert.equal(result.ok, false);
  if (!result.ok) assert.match(result.why, /high|ground/i);
  assert.equal(world.version, version);
  assert.deepEqual(world.save(), before);
});

test("path: widening and moving replace records, and deletion restores the ridge", () => {
  const { world, ops, edits, place } = ridge();
  const { edge, end } = place();
  const cut = world.height(15, 12), high = world.uncutHeight(15, 12), shoulder = world.height(15, 13.2);
  const widened = accepted(ops.editEdge(edge.id, { width: 2, rail: false }));
  assert.equal(widened.change.terrain, true);
  assert.equal(world.edges.get(edge.id)?.width, 2);
  assert.equal(world.edges.get(edge.id)?.rail, false);
  assert.equal(edge.width, 1.4);
  assert.equal(edge.rail, true);
  world.rebuildCarving();
  assert.ok(world.height(15, 13.2) < shoulder, "widening the path also widens its cut");
  edits.begin();
  const moved = accepted(ops.moveNode(end.id, 20, 20));
  assert.equal(moved.change.terrain, true);
  assert.equal(world.nodes.get(end.id)?.z, 20);
  assert.equal(end.z, 12);
  world.rebuildCarving();
  assert.equal(world.height(15, 12), high, "the cut follows the new route");
  assert.equal(edits.cancel(), true);
  assert.equal(world.height(15, 12), cut);
  edits.begin();
  const change = ops.removeEdge(edge.id);
  assert.ok(change?.terrain && change.structures);
  world.rebuildCarving();
  assert.equal(world.height(15, 12), high);
  assert.equal(world.nodes.size, 0, "no orphaned path ends");
  assert.equal(edits.commit(), true);
  assert.equal(edits.undo(), true);
  assert.equal(world.height(15, 12), cut);
  assert.equal(world.edges.get(edge.id)?.width, 2);
  assert.equal(edits.redo(), true);
  assert.equal(world.height(15, 12), high);
});

test("path: lowering an end deepens the cut; an unsupported lift leaves that edit intact", () => {
  const { world, ops, place } = ridge();
  const { end } = place(), cut = world.height(15, 12);
  const lowered = accepted(ops.editNode(end.id, { lift: -0.5 }));
  assert.equal(lowered.change.terrain, true);
  assert.equal(lowered.value.node.y, end.y - 0.5, "a path may descend into the hill");
  world.rebuildCarving();
  const deeper = world.height(15, 12), before = world.save();
  assert.ok(deeper < cut);
  assert.equal(ops.editNode(end.id, { lift: 3 }).ok, false);
  assert.deepEqual(world.save(), before);
  assert.equal(world.height(15, 12), deeper);
});

test("path: a rejected extension keeps the last valid preview and cancel restores the start", () => {
  const { world, ops, edits, place } = site();
  for (let x = 17; x < 23; x++) for (let z = 17; z < 22; z++) world.setLevel(x, z, 2);
  const { end } = place(), before = world.save();
  edits.begin();
  const preview = accepted(ops.previewExtension(end.id, 20, 15));
  const valid = world.save(), version = world.version;
  const rejected = ops.previewExtension(end.id, 20, 20, preview.value.id);
  assert.equal(rejected.ok, false);
  assert.equal(world.version, version);
  assert.deepEqual(world.save(), valid);
  assert.equal(edits.cancel(), true);
  assert.deepEqual(world.save(), before);
});

test("path: extension previews inherit the path, update in place and commit as one edit", () => {
  const { world, ops, edits, place } = site();
  const { edge, end } = place(), before = world.save();
  edits.begin();
  const preview = accepted(ops.previewExtension(end.id, 20, 16));
  assert.equal(preview.change.terrain, true);
  const updated = accepted(ops.previewExtension(end.id, 20, 18, preview.value.id));
  assert.equal(updated.value.id, preview.value.id);
  assert.equal(world.edges.size, 2);
  const finished = accepted(ops.finishExtension(end.id, updated.value.id));
  assert.equal(finished.change.terrain, true);
  const [extension] = world.edgesOf(finished.value.id);
  assert.equal(extension.style, "path");
  assert.equal(extension.width, edge.width);
  assert.equal(extension.rail, edge.rail);
  assert.equal(finished.value.z, 18);
  assert.equal(edits.commit(), true);
  const after = world.save();
  assert.equal(edits.undo(), true);
  assert.deepEqual(world.save(), before);
  assert.equal(edits.redo(), true);
  assert.deepEqual(world.save(), after);
});


test("preview settles a deck over a ridge without editing the live graph", () => {
  const { ops, world, point } = ridge();
  const before = world.save(), revision = world.pathRevision;
  const a = { ...point(10, 12), y: 1.7 }, b = { ...point(20, 12), y: 1.7 };
  const candidate = ops.previewWalk(a, b, "deck", 1.1, true);
  if (!candidate.ok) assert.fail(candidate.why);
  assert.ok(candidate.graph.nodes.size > 2, "ridge needs intermediate supports");
  assert.deepEqual(world.save(), before);
  assert.equal(world.pathRevision, revision);
  const { node, pending } = accepted(ops.startWalk(a)).value;
  accepted(ops.connectWalk(node.id, b, "deck", 1.1, pending, true));
  const spans = (w: World) => [...w.edges.values()].map(e => {
    const pos = (id: string) => { const n = w.nodes.get(id)!; return [n.x, n.y, n.z]; };
    return [pos(e.a), pos(e.b), e.rail];
  });
  assert.deepEqual(spans(candidate.graph), spans(world));
});


test("lighthouse: a material seam is not a level landing, in either conversion order", () => {
  for (const reverse of [false, true]) {
    const world = new World(), ops = new WorldOps(world); seedStarter(ops);
    const a = ops.addNode(3, 44.5, 6.7), m = ops.addNode(3, 45.5, 6.2), b = ops.addNode(3, 48, 4.4);
    const edges = [ops.addEdge(a, m), ops.addEdge(m, b)];
    if (reverse) edges.reverse();
    for (const edge of edges) {
      accepted(ops.editEdge(edge.id, { style: "path" }));
      assert.equal(jointOf(world, m), "through");
      const profile = walkProfile(world, world.edges.get(edge.id)!, m, edge.a === m.id ? b : a);
      assert.equal(profile.s0, 0);
    }
    assert.equal(world.nodes.get(m.id), m);
  }
});

test("lighthouse: allow a shallow shoulder and an uphill-supported lip, not a cut through the tower", () => {
  const world = new World(), ops = new WorldOps(world); seedStarter(ops);
  for (const [x, z, y, end] of [[2, 44, 7.1, 4.65], [3.8, 45, 6.5, 4.35]]) {
    const edge = ops.addEdge(ops.addNode(x, z, y), ops.addNode(x, 48, end));
    accepted(ops.editEdge(edge.id, { style: "path" }));
  }
  const blocked = ops.addEdge(ops.addNode(3.8, 43, 7), ops.addNode(3.8, 46, 5.5));
  const result = ops.editEdge(blocked.id, { style: "path" });
  assert.ok(!result.ok && /landmark/.test(result.why));
  assert.equal(world.edges.get(blocked.id), blocked);
});


test("small terrace lips beneath the treads leave one editable flight in either direction", () => {
  const world = new World(), ops = new WorldOps(world); seedStarter(ops);
  const point = (x: number, z: number) => ({ kind: "new" as const, x, z, y: defaultDeckY(world, x, z), pad: 0 });
  for (const top of [point(3, 45), point(2, 44)]) {
    const low = point(3, 48);
    for (const [a, b] of [[top, low], [low, top]]) {
      const plan = ops.previewWalk(a, b, "deck", 1.1, true);
      if (!plan.ok) assert.fail(plan.why);
      const added = [...plan.graph.edges.values()].filter(e => !world.edges.has(e.id));
      assert.equal(added.length, 1);
      assert.equal(plan.graph.nodes.size, world.nodes.size + 2);
      accepted(new WorldOps(plan.graph).editEdge(added[0].id, { style: "path" }));
    }
  }
});
