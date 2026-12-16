import { test } from "node:test";
import assert from "node:assert/strict";
import { DECK_Y, World, housePoint, newVolume, type House } from "@grotto/game/model/world.ts";
import { WorldOps } from "@grotto/game/model/world-ops.ts";
import { makeHouse, nodeWall } from "@grotto/game/model/house-model.ts";
import { doorEnds, editHouse, followedDoors } from "@grotto/game/model/house-ops.ts";
import { benchProblem, nearestWallDock, planHouseSnap } from "@grotto/game/model/house-snap.ts";

function fixture() {
  const world = new World(), ops = new WorldOps(world);
  world.heights.fill(2);
  const h: House = makeHouse("home", 0.3, [newVolume(18, 18, 22, 22)]);
  h.frame = { x: 20, z: 20, rot: Math.PI / 4 };
  function post(x: number, z: number) {
    const p = housePoint(h, x, z);
    return ops.addNode(p.x, p.z, DECK_Y);
  }
  return { world, ops, h, post };
}

function close(a: { x: number; z: number }, b: { x: number; z: number }) {
  assert.ok(Math.hypot(a.x - b.x, a.z - b.z) < 1e-6, `${JSON.stringify(a)} vs ${JSON.stringify(b)}`);
}

test("angled snap: a parallel span touches the wall without crossing it; translation carries the pivot", () => {
  const { world, ops, h, post } = fixture();
  const edge = ops.addEdge(post(14, 23), post(26, 23), "deck", 1.2);
  const before = structuredClone(h);
  const plan = planHouseSnap(world, h);
  assert.ok(plan && plan.target.kind === "edge" && plan.house.frame);
  assert.equal(plan.target.id, edge.id);
  close(plan, housePoint(h, 20, 23));
  close(plan.house.frame, housePoint(h, 20, 20.4));
  const v = plan.house.volumes[0];
  close(housePoint(plan.house, v.x0, v.z1), housePoint(h, 18, 22.4));
  assert.deepEqual(h, before);
  ops.addEdge(post(17, 20), post(23, 20));
  assert.equal(planHouseSnap(world, h), null);
});

test("angled snap: a pier end and reverse wall snap agree, then the post follows a resized wall", () => {
  const { world, ops, h, post } = fixture();
  const end = post(17, 20.5);
  ops.addEdge(post(12, 20.5), end);
  const plan = planHouseSnap(world, h);
  assert.ok(plan);
  assert.deepEqual(plan.target, { kind: "node", id: end.id });
  world.houses.set(h.id, plan.house);
  const dock = nearestWallDock(world, housePoint(h, 17.7, 20.5), base => base);
  assert.ok(dock);
  close(dock, end);
  const resized = structuredClone(plan.house);
  resized.volumes[0].x0 -= 1;
  const [moved] = followedDoors(world, resized, plan.house, doorEnds(world, plan.house));
  close(moved, housePoint(h, 16, 20.5));
  assert.equal(nodeWall(resized, moved, DECK_Y)?.side, 3);
  close(end, housePoint(h, 17, 20.5));
});

test("angled bench: the feather reaches a neighbour at the rotated corner, not the old corner", () => {
  const { world, h } = fixture();
  world.heights.fill(12);
  h.benchY = 1.62;
  world.houses.set("near", makeHouse("near", 0.4, [newVolume(23.4, 19.5, 25, 20.5)]));
  assert.match(benchProblem(world, h) ?? "", /neighbouring house/);
  world.houses.set("near", makeHouse("near", 0.4, [newVolume(22.5, 22.5, 24, 24)]));
  assert.equal(benchProblem(world, h), null);
});

test("angled wings avoid a house in the path of the rotated extension", () => {
  const { world, h } = fixture();
  world.houses.set(h.id, h);
  const wing = () => editHouse(world, h, 0, { kind: "wing", value: "room" })?.house.volumes[1];
  const first = wing();
  assert.ok(first);
  const p = housePoint(h, (first.x0 + first.x1) / 2, first.z1);
  world.houses.set("other", makeHouse("other", 0.4, [newVolume(p.x - 0.5, p.z - 0.5, p.x + 0.5, p.z + 0.5)]));
  const alternate = wing();
  assert.ok(alternate);
  assert.notDeepEqual(alternate, first);
  assert.equal(h.volumes.length, 1);
});

test("angled homes persist their actual footprint and reject invalid frames atomically", () => {
  const { world, h, ops } = fixture();
  assert.ok(ops.placeHouse(h).ok);
  const saved = world.save(), restored = new World();
  restored.load(saved);
  assert.deepEqual(restored.save(), saved);
  assert.ok(restored.houseAt(22.6, 20));
  assert.equal(restored.houseAt(21.9, 21.9), undefined);
  assert.equal(restored.footprintFree(22.4, 19.5, 23.4, 20.5), false);
  for (const frame of [{ x: -1 }, { rot: Infinity }, { z: NaN }, { rot: 7 }]) {
    const broken = structuredClone(saved);
    Object.assign(broken.houses[0].frame!, frame);
    assert.throws(() => restored.load(broken));
    assert.deepEqual(restored.save(), saved);
  }
});
