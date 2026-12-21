import { test } from "node:test";
import assert from "node:assert/strict";
import { World, newVolume, DECK_Y, type Prop } from "@grotto/game/model/world.ts";
import { WorldOps } from "@grotto/game/model/world-ops.ts";
import { makeHouse } from "@grotto/game/model/house-model.ts";
import { greeneryHidden, propProblem } from "@grotto/game/model/prop-rules.ts";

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

test("landmarks keep boats, palms and small props out of their footprint", () => {
  const market: Prop = { id: "market", type: "market", x: 24, z: 24, rot: 0, seed: 0.3 };
  const land = new World(); land.heights.fill(8); land.props.set(market.id, market);
  for (const type of ["barrels", "crates", "lantern"] as const) {
    const prop = { id: "ghost", type, x: 24, z: 24, rot: 0, seed: 0.4 };
    assert.match(propProblem(land, prop) ?? "", /landmark/);
  }
  const palm = { id: "ghost", type: "palm" as const, x: 24, z: 24, rot: 0, seed: 0.4 };
  assert.match(propProblem(land, palm) ?? "", /landmark/);
  assert.equal(greeneryHidden(land, palm), true, "a palm inside a landmark would otherwise disappear");
  for (const type of ["rock", "scrub", "bougainvillea"] as const) {
    assert.ok(propProblem(land, { id: "ghost", type, x: 24, z: 24, rot: 0, seed: 0.4 }), type);
  }
  assert.equal(propProblem(land, { id: "ghost", type: "barrels", x: 24, z: 19, rot: 0, seed: 0.4 }), null);
  assert.equal(propProblem(land, { id: "ghost", type: "palm", x: 24, z: 19, rot: 0, seed: 0.4 }), null);

  const sea = new World(); sea.heights.fill(0); sea.props.set(market.id, market);
  for (const type of ["rowboat", "sloop"] as const) {
    const boat = { id: "ghost", type, x: 24, z: 24, rot: 0, seed: 0.4 };
    assert.match(propProblem(sea, boat) ?? "", /landmark/);
    assert.equal(propProblem(sea, { ...boat, z: 30 }), null);
  }
});

test("moving a prop into a landmark is rejected like placing it there", () => {
  const market: Prop = { id: "market", type: "market", x: 24, z: 24, rot: 0, seed: 0.3 };
  const land = new World(); land.heights.fill(8);
  const ops = new WorldOps(land); land.props.set(market.id, market);
  const barrels = ops.addProp("barrels", 24, 19, 0, 0.4), palm = ops.addProp("palm", 25, 19, 0, 0.4);
  const before = land.save();
  assert.equal(ops.placeProp("barrels", 24, 24, 0, 0.4).ok, false);
  assert.equal(ops.reviseProp(barrels.id, { x: 24, z: 24 }).ok, false);
  assert.equal(ops.reviseProp(palm.id, { x: 24, z: 24 }).ok, false);
  assert.deepEqual(land.save(), before);
  assert.equal(ops.placeProp("barrels", 20, 19, 0, 0.4).ok, true);

  const sea = new World(); sea.heights.fill(0);
  const waterOps = new WorldOps(sea); sea.props.set(market.id, market);
  const boat = waterOps.addProp("rowboat", 24, 30, 0, 0.4);
  const seaBefore = sea.save();
  assert.equal(waterOps.reviseProp(boat.id, { x: 24, z: 24 }).ok, false);
  assert.deepEqual(sea.save(), seaBefore);
});
