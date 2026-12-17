import { test } from "node:test";
import assert from "node:assert/strict";
import { World, newVolume, DECK_Y } from "@grotto/game/model/world.ts";
import { WorldOps } from "@grotto/game/model/world-ops.ts";
import { makeHouse, houseLayout, doorOf } from "@grotto/game/model/house-model.ts";
import { shopEntrance, shopBase, shopDoorAt } from "@grotto/game/model/shop-rules.ts";
import { villagerVisits } from "@grotto/game/model/villagers.ts";
import { easeStairs, fairStairs, mergeInline } from "@grotto/game/model/walk-settle.ts";

function shopOnLand() {
  const w = new World(), ops = new WorldOps(w); w.heights.fill(8);
  const placed = ops.placeLandmark("market", 24, 24, 0.25);
  assert.equal(placed.ok, true);
  if (!placed.ok) throw new Error(placed.why);
  return { w, ops, shop: placed.value };
}

test("stair easing and terrain settling keep a shop doorway at its sill", () => {
  const { w, ops, shop } = shopOnLand();
  const door = shopEntrance(shop), base = shopBase(w, shop);
  const post = ops.addNode(door.x, door.z, base);
  const far = ops.addNode(door.x, door.z + 5, base + 4.5);
  ops.addEdge(post, far, "deck", 1.1);
  const visits = () => villagerVisits(w).filter(v => v.id === shop.id).length;
  assert.equal(visits(), 1);
  ops.easeStairs();
  assert.equal(w.nodes.get(post.id)!.y, base, "easeStairs does not lift a shop entrance");
  assert.equal(visits(), 1);
  for (let i = 0; i < 4; i++) {
    ops.terrainStroke("raise", door.x + 0.5, door.z + 0.4, 0.8);
    ops.settleTerrainWalks();
    assert.equal(w.nodes.get(post.id)!.y, base, `terrain stroke ${i + 1} keeps the shop sill`);
    assert.equal(visits(), 1, `terrain stroke ${i + 1} keeps the market reachable`);
  }
});

test("easeStairs keeps a two-edge house threshold at floor height", () => {
  const w = new World(), ops = new WorldOps(w); w.heights.fill(8);
  const h = makeHouse("home", 0.5, [newVolume(10, 10, 14, 14)]);
  w.houses.set(h.id, h);
  const base = houseLayout(w, h).base;
  const door = ops.addNode(12, 14.6, base);
  const left = ops.addNode(8, 14.6, base);
  const right = ops.addNode(15, 14.6, base + 3);
  ops.addEdge(door, left, "deck", 1.1);
  ops.addEdge(door, right, "deck", 1.1);
  assert.ok(doorOf(w, door), "the post starts as a house door");
  ops.easeStairs(); ops.fairStairs(); ops.mergeInline();
  const kept = w.nodes.get(door.id);
  assert.ok(kept, "the threshold post is not merged away");
  assert.equal(kept!.y, base, "the threshold keeps its floor height");
  assert.ok(doorOf(w, kept!), "the post is still a door");
});

test("stair easing, fairing and merging preserve an explicit pad", () => {
  const w = new World(), ops = new WorldOps(w); w.heights.fill(0);
  const pad = ops.addNode(27, 27, DECK_Y, 1.5);
  const high = ops.addNode(27, 30, 4);
  ops.addEdge(pad, high, "deck", 1.1);
  ops.easeStairs();
  assert.equal(w.nodes.get(pad.id)!.y, DECK_Y, "easeStairs leaves the pad height alone");
  ops.fairStairs(); ops.mergeInline();
  assert.ok(w.nodes.has(pad.id), "the pad post is not merged away");
  assert.equal(w.nodes.get(pad.id)!.y, DECK_Y);
});

test("fairStairs and mergeInline leave a shop entrance in a through walkway alone", () => {
  const { w, ops, shop } = shopOnLand();
  const door = shopEntrance(shop), base = shopBase(w, shop);
  // A short steep stub beside the shop post would otherwise regrade it to the neighbours' grade.
  const n = ops.addNode(door.x, door.z, base);
  const short = ops.addNode(door.x - 1, door.z, base + 0.8);
  const long = ops.addNode(door.x + 3, door.z, base + 0.8);
  ops.addEdge(n, short, "deck", 1.1); ops.addEdge(n, long, "deck", 1.1);
  ops.fairStairs();
  assert.equal(w.nodes.get(n.id)!.y, base, "fairStairs leaves the shop entrance height alone");
  assert.ok(shopDoorAt(w, door.x, door.z, 0.3));

  const straight = shopOnLand();
  const door2 = shopEntrance(straight.shop), base2 = shopBase(straight.w, straight.shop);
  const mid = straight.ops.addNode(door2.x, door2.z, base2);
  const left = straight.ops.addNode(door2.x - 2, door2.z, base2);
  const right = straight.ops.addNode(door2.x + 2, door2.z, base2);
  straight.ops.addEdge(mid, left, "deck", 1.1); straight.ops.addEdge(mid, right, "deck", 1.1);
  straight.ops.mergeInline();
  assert.ok(straight.w.nodes.has(mid.id), "mergeInline keeps the shop entrance post");
  assert.equal(straight.w.edgesOf(mid.id).length, 2, "both through edges remain");
});

test("connecting a walkway over a ridge beside a shop keeps the sill and lays the walk", () => {
  const { w, ops, shop } = shopOnLand();
  const door = shopEntrance(shop), base = shopBase(w, shop);
  // Raise the ground just beyond the threshold so settling steps up beside the fixed landing.
  for (let x = 22; x <= 26; x++) for (let z = 26; z <= 28; z++) w.setLevel(x, z, 9);
  const start = ops.startWalk({ kind: "new", x: door.x, z: door.z, y: base, pad: 0 });
  assert.equal(start.ok, true);
  if (!start.ok) return;
  const joined = ops.connectWalk(start.value.node.id, { kind: "new", x: door.x, z: door.z + 2, y: base, pad: 0 }, "deck", 1.1, start.value.pending);
  assert.equal(joined.ok, true);
  const post = w.nodes.get(start.value.node.id);
  assert.ok(post && Math.abs(post.y - base) < 1e-6, "the shop sill stays at its height");
  assert.ok(villagerVisits(w).some(v => v.id === shop.id));
});
