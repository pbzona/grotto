import test from "node:test";
import assert from "node:assert/strict";
import { World, WATER_Y, type Prop } from "@grotto/game/model/world.ts";
import { greeneryHidden, groundBase, propBase, propProblem } from "@grotto/game/model/prop-rules.ts";

function cliff(level: number) {
  const world = new World();
  world.heights.fill(level);
  const cave: Prop = { id: "cave", type: "grotto", x: 20, z: 20, rot: Math.PI / 2, seed: 0.2, opts: { size: 1 } };
  world.props.set(cave.id, cave);
  world.rebuildCarving();
  return world;
}

const palm: Prop = { id: "tree", type: "palm", x: 22, z: 20, rot: 0, seed: 0.5 };

test("land props stand above a rotated grotto without filling the boat channel", () => {
  const w = cliff(18), top = w.height(22, 20, true);
  assert.ok(w.height(22, 20) < WATER_Y);
  assert.equal(propProblem(w, { ...palm, type: "rowboat" }), null);
  for (const type of ["palm", "scrub", "bougainvillea", "rock", "crates"] as const) {
    const p = { ...palm, type };
    assert.equal(propProblem(w, p), null);
    assert.equal(greeneryHidden(w, p), false);
    assert.equal(propBase(w, p), top);
  }
  assert.equal(groundBase(w, 22, 20, 0.16), top - 0.06);
  w.props.set(palm.id, palm);
  w.load(w.save());
  assert.equal(w.visibleHeight(22, 20), top);
  assert.equal(greeneryHidden(w, palm), false);
});

test("the open mouth and exposed vault do not supply planting ground", () => {
  const w = cliff(18);
  assert.ok(propProblem(w, { ...palm, x: 19 }));
  w.heights.fill(8);
  assert.ok(propProblem(w, palm));
  assert.ok(propProblem(w, { ...palm, type: "barrels" }));
  w.props.clear(); w.rebuildCarving();
  assert.equal(propProblem(w, palm), null);
});
