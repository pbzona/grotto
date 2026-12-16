import { test } from "node:test";
import assert from "node:assert/strict";
import { World, newVolume, DECK_Y } from "@grotto/game/model/world.ts";
import { WorldOps } from "@grotto/game/model/world-ops.ts";
import { makeHouse } from "@grotto/game/model/house-model.ts";

function coast() {
  const w = new World(); w.heights.fill(8); // land at y = 1.5
  for (let j = 30; j < 40; j++) for (let i = 30; i < 40; i++) w.setLevel(i, j, 0); // water at y = -2.5
  const ops = new WorldOps(w);
  w.houses.set("home", makeHouse("home", 0.2, [newVolume(24, 24, 27, 27)]));
  const boat = ops.addProp("rowboat", 35, 35, 0.1, 0.3);
  const palm = ops.addProp("palm", 18, 18, 0, 0.4);
  const barrel = ops.addProp("barrels", 21, 21, 0, 0.5);
  return { w, ops, boat, palm, barrel };
}

test("dragging props enforces the same water, land and overlap rules as placement", () => {
  const { w, ops, boat, palm, barrel } = coast();
  const before = w.save();

  assert.equal(ops.reviseProp(boat.id, { x: 20, z: 20 }).ok, false, "boats cannot move onto land");
  assert.deepEqual(w.save(), before);
  assert.equal(ops.reviseProp(palm.id, { x: 35, z: 35 }).ok, false, "greenery cannot move into water");
  assert.deepEqual(w.save(), before);
  assert.equal(ops.reviseProp(palm.id, { x: 25, z: 25 }).ok, false, "greenery cannot move into a house");
  assert.deepEqual(w.save(), before);
  assert.equal(ops.reviseProp(barrel.id, { x: 35, z: 35 }).ok, false, "dock props cannot move into open water");
  assert.deepEqual(w.save(), before);
  for (const [x, z] of [[-1, 20], [20, 0], [54, 20], [20, 54]] as const) {
    assert.equal(ops.reviseProp(palm.id, { x, z }).ok, false, `out of bounds ${x},${z}`);
    assert.deepEqual(w.save(), before);
  }

  // Valid moves still work, and a dock prop can stand on a deck over the water.
  const a = ops.addNode(35, 32, DECK_Y), b = ops.addNode(35, 38, DECK_Y);
  ops.addEdge(a, b, "deck", 1.4);
  const onDeck = ops.reviseProp(barrel.id, { x: 35, z: 35 });
  assert.equal(onDeck.ok, true);
  assert.deepEqual([onDeck.ok ? onDeck.value.x : 0, onDeck.ok ? onDeck.value.z : 0], [35, 35]);
  assert.equal(ops.reviseProp(boat.id, { x: 35.5, z: 34 }).ok, false, "a boat cannot move under the deck");
  assert.equal(ops.reviseProp(palm.id, { x: 19, z: 18 }).ok, true);
});
