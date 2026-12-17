import { test } from "node:test";
import assert from "node:assert/strict";
import { World, newVolume, DECK_Y } from "@grotto/game/model/world.ts";
import { WorldOps } from "@grotto/game/model/world-ops.ts";
import { houseLayout, makeHouse, doorOf } from "@grotto/game/model/house-model.ts";
import { deckAt, deckHit, platformOutline, walkProfile } from "@grotto/game/model/walk-profile.ts";

function dock(x = 12, gap = 0.6) {
  const world = new World(), ops = new WorldOps(world);
  const h = makeHouse("cottage", 0.5, [newVolume(10, 10, 14, 14)]);
  world.houses.set(h.id, h);
  const n = ops.addNode(x, 14 + gap, DECK_Y);
  return { world, ops, h, n };
}

for (const degrees of [0, 35, 90, 145, 180]) {
  test(`door apron at ${degrees}° meets the span without crossing its cut or the wall`, () => {
    const { world, ops, n } = dock();
    const ux = Math.cos(degrees * Math.PI / 180), uz = Math.sin(degrees * Math.PI / 180);
    const o = ops.addNode(n.x + ux * 5, n.z + uz * 5, n.y + 1);
    const e = ops.addEdge(o, n, "deck", 1.1, true);
    const { s1, yAt } = walkProfile(world, e, o, n);
    const outline = platformOutline(world, n)!;
    assert.ok(outline.length >= 3);
    assert.ok(outline.every(([x, z]) => z >= 14 && (x - n.x) * ux + (z - n.z) * uz <= 5 - s1 + 1e-6));
    for (const side of [-1, 1]) {
      const x = n.x + ux * (5 - s1) - uz * side * 0.55, z = n.z + uz * (5 - s1) + ux * side * 0.55;
      assert.ok(outline.some(([a, b]) => Math.hypot(a - x, b - z) < 1e-6), "full width at seam");
      assert.equal(deckAt(world, n.x + side * 0.27, 14.01), n.y, "sill is walkable");
    }
    const p = (t: number) => ({ x: n.x + ux * t, z: n.z + uz * t, y: 10 });
    const hit = deckHit(world, p(5 - s1 + 0.01), { x: 0, y: -1, z: 0 });
    assert.ok(hit && Math.abs(hit.y - yAt(s1 - 0.01)) < 1e-6);
    assert.equal(deckAt(world, n.x, 13.99), -Infinity);
    if (degrees === 0 || degrees === 180) {
      assert.ok(5 - s1 >= 0.4, "turn on a level landing before the rail starts");
      assert.equal(deckAt(world, n.x - ux * 0.45, 14.3), -Infinity, "no unsupported half-width rectangle past the end");
    }
  });
}

for (const x of [11.9, 12.1]) test(`side approach at ${x} covers the offset doorway, not just the snapped point`, () => {
  const { world, ops, h, n } = dock(x, 0.65);
  ops.addEdge(n, ops.addNode(18, n.z, n.y), "deck", 1.1, true);
  const door = houseLayout(world, h).bays.find(b => b.kind === "door")!;
  const center = (door.a[0] + door.b[0]) / 2;
  assert.equal(deckAt(world, center - 0.26, 14.01), n.y);
  assert.equal(deckAt(world, center + 0.26, 14.01), n.y);
});

test("a doorway on a split run fills exactly the gap between both trimmed mouths", () => {
  const { world, ops, n } = dock();
  for (const x of [9, 16]) ops.addEdge(n, ops.addNode(x, n.z, n.y), "deck", 1.1, true);
  const pts = platformOutline(world, n)!;
  assert.ok(pts.every(([x, z]) => Math.abs(x - n.x) <= 1.1 * 0.42 + 1e-6 && z >= 14));
  assert.equal(deckAt(world, n.x, n.z + 0.53), n.y);
  assert.equal(deckAt(world, n.x, 14.01), n.y);
});

test("two walkway ends on the same wall and floor open two door bays", () => {
  const world = new World(), ops = new WorldOps(world);
  world.heights.fill(8);
  const h = makeHouse("long", 0.5, [newVolume(10, 10, 14, 14)]);
  world.houses.set(h.id, h);
  const base = houseLayout(world, h).base;
  const n1 = ops.addNode(11, 14.6, base), n2 = ops.addNode(13, 14.6, base);
  ops.addEdge(n1, ops.addNode(11, 17, base), "deck", 1.1);
  ops.addEdge(n2, ops.addNode(13, 17, base), "deck", 1.1);
  const d1 = doorOf(world, n1), d2 = doorOf(world, n2);
  assert.ok(d1 && d2, "both wall-ending posts satisfy doorOf");
  const bays = houseLayout(world, h).bays.filter(b => b.kind === "door");
  assert.equal(bays.length, 2, "each wall-ending walkway opens a door bay");
  for (const [n, d] of [[n1, d1!], [n2, d2!]] as const) {
    const bay = bays.find(b => b.vi === d.hit.vi && b.side === d.hit.side && b.floor === d.hit.floor &&
      Math.min(b.a[0], b.b[0]) - 1e-6 <= n.x && n.x <= Math.max(b.a[0], b.b[0]) + 1e-6);
    assert.ok(bay, `a door bay matches nodeWall for the post at x=${n.x}`);
  }
});

test("a straight span splitting at one threshold still opens one centred door", () => {
  const world = new World(), ops = new WorldOps(world);
  world.heights.fill(8);
  const h = makeHouse("wide", 0.5, [newVolume(10, 10, 15, 14)]);
  world.houses.set(h.id, h);
  const base = houseLayout(world, h).base;
  const n = ops.addNode(12.5, 14.6, base);
  ops.addEdge(n, ops.addNode(8, 14.6, base), "deck", 1.1, true);
  ops.addEdge(n, ops.addNode(17, 14.6, base), "deck", 1.1, true);
  const bays = houseLayout(world, h).bays.filter(b => b.kind === "door");
  assert.equal(bays.length, 1, "one threshold opens one door");
  assert.ok(Math.abs((bays[0].a[0] + bays[0].b[0]) / 2 - n.x) < 1e-6, "the door bay is centred on the post");
});
