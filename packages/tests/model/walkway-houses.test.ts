import { test } from "node:test";
import assert from "node:assert/strict";
import { World, newVolume, type House } from "@grotto/game/model/world.ts";
import { WorldOps } from "@grotto/game/model/world-ops.ts";
import { houseLayout, makeHouse } from "@grotto/game/model/house-model.ts";

function flat() {
  const world = new World();
  world.heights.fill(8);
  return { world, ops: new WorldOps(world) };
}

function houseAt(world: World, x0 = 20, z0 = 20, x1 = 23, z1 = 23): House {
  const h = makeHouse("house", 0.5, [newVolume(x0, z0, x1, z1)]);
  world.houses.set(h.id, h);
  return h;
}

test("deck and rope spans cannot be built through a main house, in either placement order", () => {
  for (const style of ["deck", "rope"] as const) {
    // House first: connectWalk rejects and restores the graph.
    const { world, ops } = flat();
    houseAt(world);
    const base = houseLayout(world, world.houses.get("house")!).base;
    const a = ops.addNode(17, 21.5, base), b = ops.addNode(26, 21.5, base);
    const before = world.save();
    const joined = ops.connectWalk(a.id, { kind: "node", id: b.id }, style, 1.1);
    assert.equal(joined.ok, false, `${style}: crossing a house should be rejected`);
    assert.match(joined.ok ? "" : joined.why, /house/i);
    assert.deepEqual(world.save(), before, "a rejected span leaves no edge or split behind");

    // Walk first: placing a house over an existing deck or rope is rejected too.
    const reverse = flat();
    const ra = reverse.ops.addNode(17, 21.5, 1.7), rb = reverse.ops.addNode(26, 21.5, 1.7);
    assert.ok(reverse.ops.addEdge(ra, rb, style, 1.1));
    const placed = reverse.ops.placeHouse(makeHouse("house", 0.5, [newVolume(20, 20, 23, 23)]));
    assert.equal(placed.ok, false, `${style}: a house cannot be placed over a walkway`);
  }
});

test("moving a post or widening/restyling a span cannot sweep a deck or rope through a house", () => {
  for (const style of ["deck", "rope"] as const) {
    const { world, ops } = flat();
    houseAt(world);
    const a = ops.addNode(17, 23.8, 1.7), b = ops.addNode(26, 23.8, 1.7);
    const edge = ops.addEdge(a, b, style, 1.1);
    const before = world.save();
    const moved = ops.moveNode(b.id, 26, 21.5);
    assert.equal(moved.ok, false, `${style}: moving one end through the house should be rejected`);
    assert.deepEqual(world.save(), before);

    const wide = ops.editEdge(edge.id, { width: 2 });
    assert.equal(wide.ok, false, `${style}: widening into the house should be rejected`);
    assert.deepEqual(world.save(), before);
    assert.ok(ops.editEdge(edge.id, { rail: true }).ok, "non-colliding edits still apply");
  }
});

test("previewing an extension through a house is rejected without mutating the graph", () => {
  const { world, ops } = flat();
  houseAt(world);
  const tail = ops.addNode(17, 21.5, 1.7), dock = ops.addNode(15, 21.5, 1.7);
  ops.addEdge(tail, dock, "deck", 1.1);
  const before = world.save();
  assert.equal(ops.previewExtension(tail.id, 26, 21.5).ok, false);
  assert.deepEqual(world.save(), before);
});

test("removing a detour post does not bridge a deck straight through a house", () => {
  const { world, ops } = flat();
  houseAt(world);
  const a = ops.addNode(17, 21.5, 1.7), m = ops.addNode(21.5, 16, 1.7), b = ops.addNode(26, 21.5, 1.7);
  ops.addEdge(a, m, "deck", 1.1);
  ops.addEdge(m, b, "deck", 1.1);
  assert.ok(ops.removePost(m.id));
  assert.equal([...world.edges.values()].some(e => (e.a === a.id && e.b === b.id) || (e.a === b.id && e.b === a.id)), false);
});

test("moving an existing house onto a deck is rejected atomically", () => {
  const { world, ops } = flat();
  const h = makeHouse("home", 0.5, [newVolume(10, 10, 13, 13)]);
  world.houses.set(h.id, h);
  const a = ops.addNode(20, 20, 1.7), b = ops.addNode(26, 20, 1.7);
  ops.addEdge(a, b, "deck", 1.1);
  const before = world.save();
  const moved = { ...h, volumes: h.volumes.map(v => ({ ...v, x0: v.x0 + 11, x1: v.x1 + 11, z0: v.z0 + 10, z1: v.z1 + 10 })) };
  assert.equal(ops.replaceHouse(h.id, moved).ok, false);
  assert.deepEqual(world.save(), before);
});
