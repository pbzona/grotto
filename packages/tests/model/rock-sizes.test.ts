import { test } from "node:test";
import assert from "node:assert/strict";
import { World, newVolume } from "@grotto/game/model/world.ts";
import { WorldOps } from "@grotto/game/model/world-ops.ts";
import { makeHouse } from "@grotto/game/model/house-model.ts";
import { propProblem, ROCK_SIZES, greeneryHidden } from "@grotto/game/model/prop-rules.ts";

test("rocks nest together, retain their sizes, and never silently vanish on enlargement", () => {
  const w = new World(), ops = new WorldOps(w);
  w.heights.fill(8);
  const boulder = ops.addProp("rock", 15, 15, 0, 0.4, ROCK_SIZES.Large);
  const small = ops.addProp("rock", 16, 15, 0, 0.7, ROCK_SIZES.Small);
  assert.equal(propProblem(w, small), null);
  assert.equal(propProblem(w, boulder), null);
  const saved = w.save(); w.load(saved);
  assert.deepEqual(w.save(), saved);
  ops.addEdge(ops.addNode(17.5, 12, 1.7), ops.addNode(17.5, 18, 1.7));
  assert.equal(greeneryHidden(w, small), false);
  const before = w.save();
  assert.ok(!ops.reviseProp(small.id, { scale: ROCK_SIZES.Large }).ok);
  assert.deepEqual(w.save(), before);
  assert.equal(greeneryHidden(w, w.props.get(small.id)!), false);
  w.houses.set("h", makeHouse("h", 0.5, [newVolume(12, 14, 14, 16)]));
  assert.equal(greeneryHidden(w, boulder), false, "a wall grazing the shoulder leaves the rock visible");
  assert.ok(greeneryHidden(w, { ...boulder, x: 13 }), "a house over the centre still covers the rock");
  assert.ok(propProblem(w, boulder));
  ops.removeHouse("h");
  assert.equal(greeneryHidden(w, boulder), false);
});

test("rocks stay visible when an adjacent cliff path grazes the shoulder, in either build order", () => {
  const w = new World(), ops = new WorldOps(w);
  w.heights.fill(8);
  const rock = ops.addProp("rock", 19, 19, 0, 0.5, ROCK_SIZES.Large);
  ops.addEdge(ops.addNode(16, 20.65, 1.62), ops.addNode(23, 20.65, 1.62), "path", 1.1);
  w.rebuildCarving();
  assert.equal(greeneryHidden(w, rock), false);
  assert.equal(propProblem(w, rock), null);
  assert.ok(ops.reviseProp(rock.id, { scale: ROCK_SIZES.Small }).ok);
  assert.ok(ops.reviseProp(rock.id, { scale: ROCK_SIZES.Large }).ok);
  w.load(w.save());
  assert.equal(greeneryHidden(w, w.props.get(rock.id)!), false);
});
