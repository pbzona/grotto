import { test } from "node:test";
import assert from "node:assert/strict";
import { World, WATER_Y, N } from "@grotto/game/model/world.ts";
import { carveCove, type CoveKind } from "@grotto/game/model/coves.ts";
import { WorldOps } from "@grotto/game/model/world-ops.ts";
import { seedCove, seedStarter } from "@grotto/game/model/seed.ts";
import { planSloop } from "@grotto/game/model/voyages.ts";
import { planSkiffs, skiffAt } from "@grotto/game/model/skiffs.ts";
import { shopBase, shopEntrance } from "@grotto/game/model/shop-rules.ts";

test("starter cove plans deterministic fishing skiffs clear of the sloop and open land", () => {
  const w = new World(), ops = new WorldOps(w);
  seedStarter(ops);
  const saved = w.save();
  const sloop = planSloop(w);
  const avoid: [number, number][] = sloop ? [[sloop.berth.x, sloop.berth.z]] : [];
  const plans = planSkiffs(w, avoid);
  assert.ok(plans.length >= 1, "starter cove should launch at least one fishing skiff");
  assert.deepEqual(planSkiffs(w, avoid), plans, "planning is deterministic");

  for (const plan of plans) {
    if (sloop) assert.ok(Math.hypot(plan.berth.x - sloop.berth.x, plan.berth.z - sloop.berth.z) >= 2.5);
    const night = skiffAt(plan, 2);
    assert.equal(night.vis, 1);
    assert.equal(night.moving, false);
    const midday = skiffAt(plan, plan.depart + plan.travel + 0.5);
    assert.equal(midday.vis, 0);
    let sawMoving = false;
    for (let h = plan.depart + 0.05; h < plan.depart + plan.travel; h += 0.08) {
      const p = skiffAt(plan, h);
      if (p.moving && p.vis > 0.1) sawMoving = true;
      if (p.x > 0.5 && p.z > 0.5 && p.x < N - 0.5 && p.z < N - 0.5) {
        assert.ok(w.height(p.x, p.z) < WATER_Y - 0.1, `skiff grounded at (${p.x.toFixed(1)}, ${p.z.toFixed(1)})`);
      }
    }
    assert.equal(sawMoving, true);
  }
  assert.deepEqual(w.save(), saved, "planning never mutates the saved world");
});

test("a connected boatyard launches a skiff from its slipway", () => {
  const w = new World(), ops = new WorldOps(w);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) w.setLevel(i, j, j < 24 ? 8 : 2);
  const yard = ops.placeLandmark("boatyard", 26, 23, 0.3, undefined, false, 0);
  assert.equal(yard.ok, true);
  if (!yard.ok) return;
  assert.equal(planSkiffs(w).some(p => p.source === "boatyard"), false, "unconnected boatyard stays quiet");

  const entry = shopEntrance(yard.value);
  const a = ops.addNode(entry.x, entry.z, shopBase(w, yard.value));
  const b = ops.addNode(entry.x, entry.z - 4, shopBase(w, yard.value));
  ops.addEdge(a, b);
  const plans = planSkiffs(w);
  assert.ok(plans.some(p => p.source === "boatyard" && p.id === yard.value.id), "connected boatyard launches a skiff");
});

test("representative generated coves keep planned skiffs over open water", () => {
  const seeds: [CoveKind, number][] = [["classic", 7], ["fjord", 11], ["islets", 19], ["estuary", 23]];
  let total = 0;
  for (const [kind, seed] of seeds) {
    const w = new World();
    carveCove(w, kind, seed);
    seedCove(new WorldOps(w), seed);
    const sloop = planSloop(w);
    const plans = planSkiffs(w, sloop ? [[sloop.berth.x, sloop.berth.z]] : []);
    total += plans.length;
    for (const plan of plans) {
      for (let h = plan.depart + 0.05; h < plan.depart + plan.travel; h += 0.1) {
        const p = skiffAt(plan, h);
        if (p.x > 0.5 && p.z > 0.5 && p.x < N - 0.5 && p.z < N - 0.5) {
          assert.ok(w.height(p.x, p.z) < WATER_Y - 0.1, `${kind}/${seed} skiff cleared land`);
        }
      }
    }
  }
  assert.ok(total > 0, "at least one representative generated cove launches fishing skiffs");
});
