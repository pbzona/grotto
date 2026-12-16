import { test } from "node:test";
import assert from "node:assert/strict";
import { World, housePoint, newVolume, type WalkStyle } from "@grotto/game/model/world.ts";
import { WorldOps } from "@grotto/game/model/world-ops.ts";
import { doorOf, houseLayout, makeHouse, villagerHomes } from "@grotto/game/model/house-model.ts";
import { liftVolumes } from "@grotto/game/model/house-ops.ts";
import { isWing, passages, passageProblem, PASSAGE_CLEAR } from "@grotto/game/model/passages.ts";
import { route, walkGraph, walkingHeight } from "@grotto/game/model/villagers.ts";
import { walkProfile } from "@grotto/game/model/walk-profile.ts";

function court(rot = 0, floors = 2) {
  const world = new World(), ops = new WorldOps(world);
  world.heights.fill(8);
  const h = makeHouse("court", 0.42, [newVolume(20, 16, 24, 19, 2)]);
  if (rot) h.frame = { x: 22, z: 18, rot };
  world.houses.set(h.id, h);
  const wing = { ...newVolume(21, 19, 23, 22, floors), wing: true };
  const extend = () => ops.replaceHouse(h.id, { ...h, volumes: [...h.volumes, wing] });
  const house = () => world.houses.get(h.id)!;
  const post = (x: number, z: number, y = 1.7) => ({ kind: "new" as const, ...housePoint(h, x, z), y, pad: 0 });
  const walk = (style: WalkStyle, z = 20.5, end = z, height = style === "path" ? 1.62 : 1.7) => {
    const start = ops.startWalk(post(16, z, height));
    assert.ok(start.ok);
    return ops.connectWalk(start.value.node.id, post(27, end, height), style, 1.1, start.value.pending, true);
  };
  return { world, ops, house, extend, walk, wing, post };
}

for (const style of ["path", "deck"] as const) for (const first of ["wing", "walk"]) {
  test(`${style}: ${first} first opens the same rotated passage with no phantom door`, () => {
    const { world, house, extend, walk } = court(0.41);
    if (first === "wing") assert.ok(extend().ok);
    assert.ok(walk(style, 20.1, 20.9).ok);
    if (first === "walk") assert.ok(extend().ok);
    const layout = houseLayout(world, house()), p = layout.passages.get(1);
    assert.ok(p?.alongX && p.lo < 19.9 && p.hi > 21.1);
    assert.ok(layout.bays.some(b => b.vi === 1 && b.floor === 1 && b.y0 > p.ceiling));
    assert.ok(!layout.bays.some(b => b.vi === 1 && !b.floor));
    assert.deepEqual(villagerHomes(world), []);
    const edge = world.edges.get(p.edge)!, a = world.nodes.get(edge.a)!, b = world.nodes.get(edge.b)!;
    const paths = walkGraph(world, (e, a, b) => walkProfile(world, e, a, b));
    assert.ok(route(paths, a.id, b.id));
    const L = Math.hypot(b.x - a.x, b.z - a.z);
    for (const d of [5, 6, 7]) {
      const y = walkingHeight(paths, edge, a, b, d, a.x + (b.x - a.x) * d / L, a.z + (b.z - a.z) * d / L);
      assert.ok(p.ceiling - y >= PASSAGE_CLEAR - 1e-6);
    }
    const save = world.save(), loaded = new World(); loaded.load(save);
    assert.deepEqual(loaded.save(), save);
    assert.deepEqual(passages(loaded, loaded.houses.get(house().id)!).get(1), p);
    assert.ok(!("passages" in save.houses[0]));
  });
}

test("a side-open arcade leaves a narrow lane against the parent wall", () => {
  const { world, house, extend, walk } = court(0, 1);
  assert.ok(walk("deck", 19.6).ok && extend().ok);
  const lay = houseLayout(world, house());
  assert.equal(lay.passages.get(1)?.lo, 19);
  assert.ok(!lay.bays.some(b => b.vi === 1));
  assert.equal(house().volumes[1].floors, 1);
});

test("an ordinary wall-ending walk still opens a door instead of a tunnel", () => {
  const { world, house, extend, ops } = court();
  assert.ok(extend().ok);
  const end = ops.addNode(20.4, 20.5, 1.7);
  ops.addEdge(ops.addNode(17, 20.5, 1.7), end);
  assert.equal(doorOf(world, end)?.hit.vi, 1);
  assert.equal(passages(world, house()).size, 0);
});

test("a clipped corner, bridge, junction, excessive height or missing support cannot swallow a walk", () => {
  const { world, ops, extend, house, walk, post } = court();
  assert.ok(extend().ok);
  const empty = world.save();
  assert.ok(!walk("rope").ok);
  assert.ok(!walk("deck", 21.75).ok);
  assert.ok(!walk("deck", 20.5, 20.5, 3).ok);
  assert.deepEqual(world.save(), empty);
  assert.ok(walk("deck").ok);
  const before = world.save(), [e] = world.edges.values();
  assert.ok(!ops.editEdge(e.id, { style: "rope" }).ok);
  assert.ok(!ops.editEdge(e.id, { width: 3 }).ok);
  assert.ok(!ops.startWalk({ kind: "edge", id: e.id, t: 0.55 }).ok);
  assert.ok(!ops.moveNode(e.a, 22, 20.5, 1.7).ok);
  assert.ok(!ops.previewWalk(post(16, 21), post(27, 21), "deck", 0.7, false).ok);
  assert.ok(!ops.editHouse(house().id, 1, { kind: "kind", value: "tower" }).ok);
  assert.ok(!ops.replaceHouse(house().id, { ...house(), frame: { x: 22, z: 18, rot: 1.3 } }).ok);
  assert.deepEqual(world.save(), before);
});

test("partial wing extrusion refuses the overlap but the same drag can reach a clear exit", () => {
  const { world, ops, house, walk, wing, extend } = court();
  assert.ok(walk("path").ok);
  const before = world.save();
  assert.ok(!ops.replaceHouse(house().id, { ...house(), volumes: [...house().volumes, { ...wing, z1: 20.5 }] }).ok);
  assert.deepEqual(world.save(), before);
  assert.ok(extend().ok);
  assert.equal(passageProblem(world, house()), null);
  const [e] = world.edges.values();
  ops.removeEdge(e.id);
  assert.ok(houseLayout(world, house()).bays.some(b => b.vi === 1 && b.floor === 0));
});

test("v2 wing identity is validated; old projections are recognized but split roofs are not", () => {
  const { world, house, extend, walk } = court();
  assert.ok(extend().ok && walk("deck").ok);
  const before = world.save(), old = structuredClone(before);
  Object.assign(old.houses[0].volumes[1], { wing: "bad" });
  assert.throws(() => world.load(old));
  assert.deepEqual(world.save(), before);
  delete old.houses[0].volumes[1].wing;
  world.load(old);
  assert.equal(passages(world, house()).size, 1);
  const split = liftVolumes(house(), 0, true, 21, 22, 1)!;
  const lifted = { ...house(), volumes: split.volumes.slice(0, 3) };
  assert.ok(lifted.volumes.every(v => !isWing(lifted, v)));
});
