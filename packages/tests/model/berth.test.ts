import { test } from "node:test";
import assert from "node:assert/strict";
import { World, DECK_Y, N } from "@grotto/game/model/world.ts";
import { carveCove } from "@grotto/game/model/coves.ts";
import { WorldOps } from "@grotto/game/model/world-ops.ts";
import { seedStarter, seedCove } from "@grotto/game/model/seed.ts";
import { planSloop, sloopAt } from "@grotto/game/model/voyages.ts";

test("the starter sloop clears the pier and its posts through both turns and overnight", () => {
  const w = new World();
  seedStarter(new WorldOps(w));
  const plan = planSloop(w);
  assert.ok(plan);
  const pad = w.nodes.get(plan.pad)!;
  for (const start of [plan.depart, plan.back]) for (let i = 0; i <= 160; i++) {
    const pose = sloopAt(plan, start + plan.travel * i / 160);
    if (!pose.vis) continue;
    // Project a box enclosing the 3.8 x 1.35 hull onto the normal of the starter pier's south face.
    const extent = 1.9 * Math.abs(Math.cos(pose.rot)) + 0.675 * Math.abs(Math.sin(pose.rot));
    assert.ok(pose.z - extent > pad.z + pad.pad + 0.08, `pier contact at ${start} + ${i}/160`);
  }
  const home = sloopAt(plan, 23);
  assert.ok(home.z - pad.z - pad.pad > 0.8 && home.z - pad.z - pad.pad < 1.1);
});

test("the berth follows the first edge of a rotated landing", () => {
  const w = new World(), ops = new WorldOps(w);
  w.heights.fill(0);
  const pad = ops.addNode(24, 24, DECK_Y, 2);
  ops.addEdge(pad, ops.addNode(21, 21, DECK_Y));
  const plan = planSloop(w);
  assert.ok(plan);
  const { x, z, rot } = plan.berth;
  assert.ok(Math.abs(Math.cos(2 * rot)) < 1e-6);
  assert.ok(Math.abs((x - pad.x) * Math.cos(rot) + (z - pad.z) * Math.sin(rot)) > pad.pad + 0.8);
});

test("an open pier in a landlocked basin has no viable route", () => {
  const w = new World(), ops = new WorldOps(w);
  w.heights.fill(0);
  const pad = ops.addNode(24, 24, DECK_Y, 1.5);
  ops.addEdge(pad, ops.addNode(24, 18, DECK_Y));
  assert.ok(planSloop(w));
  for (let z = 0; z < N; z++) for (let x = 0; x < N; x++) {
    if (Math.max(Math.abs(x - 24), Math.abs(z - 24)) >= 10) w.heights[z * N + x] = 10;
  }
  assert.equal(planSloop(w), null);
});

test("most generated villages have a reachable berth clear of the pier through both turns", t => {
  const w = new World(), ops = new WorldOps(w);
  let count = 0;
  for (const kind of ["classic", "fjord", "islets", "estuary"] as const) for (let seed = 1; seed <= 12; seed++) {
    w.clear();
    carveCove(w, kind, seed);
    seedCove(ops, seed);
    w.version++;
    const plan = planSloop(w);
    if (!plan) continue;
    count++;
    const pad = w.nodes.get(plan.pad)!;
    assert.ok(plan.length > 0 && plan.path[0].some(x => x < 0 || x > N));
    for (const start of [plan.depart, plan.back]) for (let i = 0; i <= 160; i++) {
      const pose = sloopAt(plan, start + plan.travel * i / 160);
      if (!pose.vis) continue;
      const c = Math.abs(Math.cos(pose.rot)), s = Math.abs(Math.sin(pose.rot));
      const dx = Math.abs(pose.x - pad.x) - c * 0.68 - s * 1.9;
      const dz = Math.abs(pose.z - pad.z) - s * 0.68 - c * 1.9;
      assert.ok(Math.max(dx, dz) > pad.pad + 0.08, `${kind} ${seed}: pier contact at ${start} + ${i}/160`);
    }
  }
  t.diagnostic(`${count} of 48 villages have a berth`);
  assert.ok(count >= 28, `only ${count} of 48 villages have a berth`);
});
