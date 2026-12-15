import { test } from "node:test";
import assert from "node:assert/strict";
import { World, newVolume } from "../../src/model/world.ts";
import { WorldOps } from "../../src/model/world-ops.ts";
import { makeHouse } from "../../src/model/house-model.ts";
import { propProblem, ROCK_SIZES, greeneryHidden } from "../../src/model/prop-rules.ts";

test("rocks nest together, retain their sizes, and never silently vanish on enlargement", () => {
  const w = new World(), ops = new WorldOps(w);
  w.heights.fill(8);
  const boulder = ops.addProp("rock", 15, 15, 0, 0.4, ROCK_SIZES.Boulder);
  const pebble = ops.addProp("rock", 16, 15, 0, 0.7, ROCK_SIZES.Pebble);
  assert.equal(propProblem(w, pebble), null);
  assert.equal(propProblem(w, boulder), null);
  const saved = w.save(); w.load(saved);
  assert.deepEqual(w.save(), saved);
  ops.addEdge(ops.addNode(17.5, 12, 1.7), ops.addNode(17.5, 18, 1.7));
  assert.equal(greeneryHidden(w, pebble), false);
  const before = w.save();
  assert.ok(!ops.reviseProp(pebble.id, { scale: ROCK_SIZES.Boulder }).ok);
  assert.deepEqual(w.save(), before);
  assert.ok(ops.reviseProp(pebble.id, { scale: ROCK_SIZES.Rock }).ok);
  w.houses.set("h", makeHouse("h", 0.5, [newVolume(12, 14, 14, 16)]));
  assert.ok(greeneryHidden(w, boulder));
  assert.ok(propProblem(w, boulder));
  ops.removeHouse("h");
  assert.equal(greeneryHidden(w, boulder), false);
});
