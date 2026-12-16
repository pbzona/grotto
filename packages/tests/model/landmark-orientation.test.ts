import { test } from "node:test";
import assert from "node:assert/strict";
import { World, N, WATER_Y } from "@grotto/game/model/world.ts";
import { WorldOps } from "@grotto/game/model/world-ops.ts";
import { Edits } from "@grotto/game/model/edits.ts";
import { fitLandmark, landmarkClash } from "@grotto/game/model/placement.ts";
import { hullAccess } from "@grotto/game/model/hull-access.ts";

const cave = { size: 0, arch: "round" };
function cliff() {
  const w = new World();
  w.heights.fill(1);
  for (let x = 0; x < N; x++) for (let z = 0; z < 24; z++) w.setLevel(x, z, 18);
  return { w, ops: new WorldOps(w) };
}

for (const [x, dock] of [[18, "left"], [30, "right"]] as const) {
  test(`grotto favors the ${dock} walk span; preview, carving and saved dock agree`, () => {
    const { w, ops } = cliff(), edits = new Edits(w);
    ops.addEdge(ops.addNode(x, 14, 1), ops.addNode(x, 36, 1));
    const before = w.save();
    const fit = fitLandmark(w, "grotto", 24, 24, .34, cave, false);
    assert.ok(fit.ok);
    assert.deepEqual(fit.opts, { ...cave, dock });
    assert.deepEqual(w.save(), before);
    edits.begin();
    const result = ops.placeLandmark("grotto", 24, 24, .34, cave);
    assert.ok(result.ok);
    const { x: px, z, rot, opts, id } = result.value;
    assert.deepEqual({ x: px, z, rot, opts }, { x: fit.x, z: fit.z, rot: fit.rot, opts: fit.opts });
    assert.equal(landmarkClash(w, result.value), null);
    edits.commit();
    const saved = w.save();
    assert.ok(edits.undo()); assert.deepEqual(w.save(), before);
    assert.ok(edits.redo()); assert.deepEqual(w.save(), saved);
    w.load(saved); assert.deepEqual(w.props.get(id)?.opts, fit.opts);
    assert.deepEqual(cave, { size: 0, arch: "round" });
  });
}

test("grotto prefers a low shore, but an explicit side or double dock wins", () => {
  const { w } = cliff();
  for (let x = 29; x < 36; x++) for (let z = 22; z < 28; z++) w.setLevel(x, z, 6);
  assert.equal(fitLandmark(w, "grotto", 24, 24, .34, cave, false).opts?.dock, "right");
  for (const dock of ["left", "both"]) {
    const fit = fitLandmark(w, "grotto", 24, 24, .34, { ...cave, dock }, false);
    assert.ok(fit.ok); assert.equal(fit.opts?.dock, dock);
  }
});

test("blocked quay tries the other side at the same mouth unless manually pinned", () => {
  const { w, ops } = cliff();
  ops.addEdge(ops.addNode(28.7, 21, 1), ops.addNode(28.7, 30, 1));
  const exact = (opts: typeof cave & { dock?: string }) => fitLandmark(w, "grotto", 24, 24, .34, opts, false, "ghost", undefined, true);
  assert.equal(exact(cave).opts?.dock, "left");
  assert.equal(exact({ ...cave, dock: "right" }).ok, false);
});

for (const side of [-1, 1]) test(`hull meets a span squarely on either side (${side})`, () => {
  const w = new World(), ops = new WorldOps(w), x = 20 + side * 6;
  w.heights.fill(6);
  ops.addEdge(ops.addNode(x, 14, 1), ops.addNode(x, 26, 1));
  const opts = { size: 0, annex: "shack" }, before = w.save();
  const fit = ops.planTavern(20, 20, .34, opts, false, false);
  assert.ok(fit.boarding);
  assert.equal(Math.cos(fit.rot), -side);
  assert.equal(fit.boarding.join.x, x);
  assert.equal([...fit.boarding.graph.edges.values()].filter(e => e.tavern).length, 1);
  const flipped = ops.planTavern(20, 20, .34, opts, true, false);
  assert.ok(flipped.ok); assert.equal(flipped.rot, fit.rot + Math.PI);
  assert.deepEqual(w.save(), before);
});

test("unconnected hull falls back to the bank, unless flipped; a pier takes priority unless bypassed", () => {
  const w = new World(), ops = new WorldOps(w), opts = { size: 0, annex: "none" };
  w.heights.fill(3);
  for (let x = 18; x < N; x++) for (let z = 0; z < N; z++) w.setLevel(x, z, 6);
  const plan = (flip = false, bypass = false) => ops.planTavern(20, 20, .34, opts, flip, bypass);
  const bank = plan();
  assert.ok(bank.ok && !bank.boarding);
  const { landing } = hullAccess(w, { ...bank, type: "hull", id: "ghost", seed: .34, opts });
  assert.ok(w.height(landing.x, landing.z) >= WATER_Y);
  assert.equal(plan(true).rot, bank.rot + Math.PI);
  const tip = ops.addNode(17, 18.936, .95);
  ops.addEdge(ops.addNode(12, tip.z, .95), tip);
  assert.deepEqual(plan().boarding?.join, tip);
  assert.deepEqual(plan(false, true), bank);
});
