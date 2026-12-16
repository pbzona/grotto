import { test } from "node:test";
import assert from "node:assert/strict";
import { DECK_Y, N, World, newVolume } from "@grotto/game/model/world.ts";
import { WorldOps } from "@grotto/game/model/world-ops.ts";
import { makeHouse } from "@grotto/game/model/house-model.ts";
import { autoHouseBearing } from "@grotto/game/model/house-bearing.ts";

function site(x = 20, z = 20) {
  const world = new World(), ops = new WorldOps(world);
  world.heights.fill(4);
  const h = makeHouse("ghost", 0.3, [newVolume(x - 2, z - 1, x + 2, z + 1)]);
  const turn = (rot: number) => ({ ...h, frame: { x, z, rot } });
  return { world, ops, h, turn, bearing: () => autoHouseBearing(world, h, ops) };
}

test("auto bearing: align to the closest building, not decorations or distant homes; leave manual turns alone", () => {
  const { world, ops, h, turn, bearing } = site();
  world.props.set("p", { id: "p", type: "palm", x: 20, z: 23, rot: -0.3, seed: 1 });
  const other = makeHouse("other", 0.2, [newVolume(31, 19, 33, 21)]);
  other.frame = { x: 32, z: 20, rot: 0.1 };
  world.houses.set(other.id, other);
  assert.equal(bearing(), 0);
  world.props.set("shop", { id: "shop", type: "market", x: 26, z: 20, rot: 0.42, seed: 1 });
  assert.equal(bearing(), 0.42);
  const near = makeHouse("near", 0.2, [newVolume(19, 14, 21, 16)]);
  near.frame = { x: 20, z: 15, rot: -0.25 };
  world.houses.set(near.id, near);
  const before = world.save();
  assert.equal(bearing(), -0.25);
  assert.equal(autoHouseBearing(world, turn(0.73), ops), 0.73);
  assert.equal(autoHouseBearing(world, turn(0), ops), 0);
  assert.equal(h.frame, undefined);
  assert.deepEqual(world.save(), before);
});

test("auto bearing: follow a diagonal coastline from either side, not an inland hillside", () => {
  for (const offset of [-1, 1]) {
    const { world, bearing } = site();
    for (let x = 0; x < N; x++) for (let z = 0; z < N; z++) {
      if (z >= x + offset) world.setLevel(x, z, 7);
    }
    assert.ok(Math.abs(bearing() - Math.PI / 4) < 0.05);
    for (let i = 0; i < world.heights.length; i++) if (world.heights[i] === 4) world.heights[i] = 6;
    assert.equal(bearing(), 0);
  }
});

test("auto bearing: reject a turn outside the map without sacrificing valid straight placement", () => {
  const { world, ops, h, turn, bearing } = site(20, 1.5);
  world.props.set("shop", { id: "shop", type: "market", x: 20, z: 7, rot: 0.55, seed: 1 });
  assert.ok(ops.previewHouse(h, true).ok);
  assert.equal(ops.previewHouse(turn(0.55), true).ok, false);
  assert.equal(bearing(), 0);
});

test("auto bearing: a connected walk wins over a nearby shop, including at zero degrees", () => {
  for (const rot of [0, 0.35]) {
    const { world, ops, turn, bearing } = site();
    world.props.set("shop", { id: "shop", type: "market", x: 20, z: 14, rot: -0.25, seed: 1 });
    const c = Math.cos(rot), s = Math.sin(rot);
    const post = (t: number) => ops.addNode(20 + t * c - 1.6 * s, 20 + t * s + 1.6 * c, DECK_Y);
    ops.addEdge(post(-5), post(5), "deck", 1.1, true);
    const before = world.save();
    const angle = bearing();
    assert.ok(Math.abs(angle - rot) < 1e-6);
    const preview = ops.previewHouse(turn(angle), true);
    assert.ok(preview.ok && preview.value.dock);
    assert.deepEqual(world.save(), before);
  }
});
