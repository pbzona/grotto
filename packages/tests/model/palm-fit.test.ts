import { test } from "node:test";
import assert from "node:assert/strict";
import { World, type Prop } from "@grotto/game/model/world.ts";
import { WorldOps } from "@grotto/game/model/world-ops.ts";
import { fitPalm, greeneryHidden, propProblem } from "@grotto/game/model/prop-rules.ts";

test("a palm turns away from a raised deck without changing the requested pose on clear ground", () => {
  const w = new World(), ops = new WorldOps(w);
  w.heights.fill(8);
  const p: Prop = { id: "p", type: "palm", x: 12.8, z: 33, rot: Math.PI, seed: 0.5 };
  assert.equal(fitPalm(w, p), p);
  ops.addEdge(ops.addNode(11.9, 31.5, 3.9), ops.addNode(11.9, 34.5, 3.9));
  assert.ok(propProblem(w, p));
  const fit = fitPalm(w, p);
  assert.notEqual(fit.rot, p.rot);
  assert.equal(propProblem(w, fit), null);
  assert.equal(greeneryHidden(w, fit), false);
  assert.deepEqual(fitPalm(w, p), fit);
  assert.ok(propProblem(w, fitPalm(w, { ...p, x: 11.9 })));
});
