import { test } from "node:test";
import assert from "node:assert/strict";
import { World, newVolume, type Prop } from "@grotto/game/model/world.ts";
import { WorldOps } from "@grotto/game/model/world-ops.ts";
import { houseLayout, makeHouse, villagerHomes } from "@grotto/game/model/house-model.ts";
import { shopBase, shopEntrance } from "@grotto/game/model/shop-rules.ts";
import { shopActivityAt, shopVenues, venueIntensity, type VenueType } from "@grotto/game/model/shop-life.ts";
import { Villagers, villagerVisits } from "@grotto/game/model/villagers.ts";

test("shopActivityAt bounds schedules cleanly across 24h including midnight wrap", () => {
  const types: VenueType[] = ["bakery", "market", "netYard", "boatyard", "bathhouse", "storehouse", "hull"];
  for (const type of types) {
    for (let h = -4; h <= 28; h += 0.5) {
      const v = shopActivityAt(type, h);
      assert.ok(Number.isFinite(v) && v >= 0 && v <= 1, `${type}@${h} = ${v}`);
    }
    assert.equal(shopActivityAt(type, 8), shopActivityAt(type, 32));
  }
  assert.ok(shopActivityAt("bakery", 8) > 0.9 && shopActivityAt("bakery", 21) === 0, "bakery peaks in morning");
  assert.ok(shopActivityAt("market", 12) > 0.9 && shopActivityAt("market", 2) === 0, "market peaks midday");
  assert.ok(shopActivityAt("bathhouse", 19) > shopActivityAt("bathhouse", 10), "bathhouse peaks in evening");
  assert.ok(shopActivityAt("hull", 21) > 0.9 && shopActivityAt("hull", 0.5) > 0.5 && shopActivityAt("hull", 9) === 0, "tavern peaks evening into night");
});

test("shopVenues gates activity on walkway connectivity to a home without changing saves", () => {
  const w = new World(); w.heights.fill(8);
  const ops = new WorldOps(w);
  const house = makeHouse("h1", 0.2, [newVolume(16, 20, 19, 23)]);
  w.houses.set(house.id, house);
  const base = houseLayout(w, house).base;

  const bakery: Prop = { id: "bak", type: "bakery", x: 24, z: 20, rot: 0, seed: 0.3 };
  const market: Prop = { id: "mkt", type: "market", x: 34, z: 20, rot: 0, seed: 0.4 };
  w.props.set(bakery.id, bakery);
  w.props.set(market.id, market);

  // Disconnected venues stay quiet at every hour.
  const before = shopVenues(w, villagerHomes(w), villagerVisits(w));
  assert.equal(before.length, 2);
  assert.ok(before.every(v => !v.connected && venueIntensity(v, 8) === 0 && venueIntensity(v, 12) === 0));

  // Connect the home to the bakery, leaving the market unconnected.
  const door = ops.addNode(19.5, 21.5, base);
  const entry = shopEntrance(bakery);
  const sill = ops.addNode(entry.x, entry.z, shopBase(w, bakery));
  ops.addEdge(door, sill);
  const saved = w.save();

  const after = shopVenues(w, villagerHomes(w), villagerVisits(w));
  const bakCue = after.find(v => v.id === "bak")!;
  const mktCue = after.find(v => v.id === "mkt")!;
  assert.equal(bakCue.connected, true);
  assert.ok(bakCue.chimney && bakCue.chimney[1] > bakCue.y + 3.5);
  assert.ok(venueIntensity(bakCue, 8) > 0.9 && venueIntensity(bakCue, 20) === 0);
  assert.equal(mktCue.connected, false);
  assert.equal(venueIntensity(mktCue, 12), 0);

  // Scrubbing hours & running villagers never alters persisted world data.
  const villagers = new Villagers();
  villagers.sync(w, villagerHomes(w), villagerVisits(w));
  for (const hour of [7, 13, 21]) villagers.update(w, 0.2, hour);
  assert.deepEqual(w.save(), saved);
});
