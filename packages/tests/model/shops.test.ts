import { test } from "node:test";
import assert from "node:assert/strict";
import { World, newVolume, DECK_Y, type Prop, type ShopType } from "@grotto/game/model/world.ts";
import { grottoTies } from "@grotto/game/model/grotto.ts";
import { SHOP_DIMS, BOATYARD_SLIP, bakeryDock, isShop, isBuildingProp, landmarkSamples, shopEntrance, shopBase } from "@grotto/game/model/shop-rules.ts";
import { carveCove } from "@grotto/game/model/coves.ts";
import { villagerVisits } from "@grotto/game/model/villagers.ts";
import { seedStarter } from "@grotto/game/model/seed.ts";
import { makeHouse } from "@grotto/game/model/house-model.ts";
import { fitLandmark, landmarkClash } from "@grotto/game/model/placement.ts";
import { Edits } from "@grotto/game/model/edits.ts";
import { WorldOps } from "@grotto/game/model/world-ops.ts";

for (const type of Object.keys(SHOP_DIMS) as ShopType[]) test(`${type} footprint, entrance, save and overlap`, () => {
  const w = new World(); w.heights.fill(8);
  const p: Prop = { id: type, type, x: 24, z: 24, rot: Math.PI / 2, seed: 0.3 };
  const { w: width, d } = SHOP_DIMS[type], entry = shopEntrance(p), pts = landmarkSamples(p);
  assert.equal(isShop(type), true); assert.equal(isBuildingProp(type), true);
  assert.ok(Math.abs(entry.x - (24 + (type === "boatyard" ? 1 : -1) * (d / 2 + 0.6))) < 0.001 && Math.abs(entry.z - 24) < 0.001);
  assert.ok(pts.length > 20 && pts.some(([x, z]) => Math.abs(z - 24) >= width / 2 - 0.1));
  if (type === "boatyard") assert.ok(pts.some(([x]) => x < 24 - d / 2 - BOATYARD_SLIP + 0.3), "slipway reserves its water footprint");
  assert.ok(shopBase(w, p) > w.height(24, 24));
  w.props.set(p.id, p);
  assert.equal(w.footprintFree(23, 23, 25, 25), false);
  const copy = new World(); copy.load(w.save()); assert.deepEqual(copy.props.get(p.id), p);
});

test("water market stands above the sea; bakery needs a fixed deck for its stone quay", () => {
  const w = new World(); w.heights.fill(2);
  const market: Prop = { id: "market", type: "market", x: 24, z: 24, rot: 0, seed: 0.3 };
  assert.equal(shopBase(w, market), DECK_Y);
  const bakery: Prop = { ...market, id: "bakery", type: "bakery", z: 21.9 };
  assert.equal(bakeryDock(w, bakery), undefined);
  for (const [id, z] of [["dock", 24], ["end", 27]] as const) w.nodes.set(id, { id, x: 24, z, y: 1.25, pad: 0 });
  w.edges.set("pier", { id: "pier", a: "dock", b: "end", width: 1.1, style: "deck", rail: false });
  assert.equal(bakeryDock(w, bakery)?.id, "dock");
  assert.equal(shopBase(w, bakery), 1.25);
  w.edges.get("pier")!.style = "rope";
  assert.equal(bakeryDock(w, bakery), undefined);
});

test("market decorations survive save and load", () => {
  const w = new World();
  w.props.set("fruit", { id: "fruit", type: "fruitGarland", x: 12, z: 14, rot: 0.5, seed: 0.25 });
  w.props.set("flag", { id: "flag", type: "pennant", x: 16, z: 14, rot: 1.2, seed: 0.55 });
  const restored = new World(); restored.load(w.save());
  assert.deepEqual(restored.save(), w.save());
});

test("a market cannot cover the wide landing of a nearby dock", () => {
  const w = new World(); w.heights.fill(2);
  w.nodes.set("pad", { id: "pad", x: 27, z: 24, y: DECK_Y, pad: 1.5 });
  w.nodes.set("out", { id: "out", x: 32, z: 24, y: DECK_Y, pad: 0 });
  w.edges.set("pier", { id: "pier", a: "pad", b: "out", width: 1.1, style: "deck", rail: false });
  const market: Prop = { id: "market", type: "market", x: 24, z: 24, rot: 0, seed: 0.25 };
  assert.ok(landmarkClash(w, market), "the landing extends under the market even though the edge centreline is clear");
});

test("widening a post cannot grow its landing into a market", () => {
  const w = new World(); w.heights.fill(2);
  w.props.set("market", { id: "market", type: "market", x: 24, z: 24, rot: 0, seed: 0.25 });
  const ops = new WorldOps(w), pad = ops.addNode(27, 24, DECK_Y), out = ops.addNode(32, 24, DECK_Y);
  ops.addEdge(pad, out);
  const before = w.save();
  assert.equal(ops.editNode(pad.id, { pad: 1.5 }).ok, false);
  assert.deepEqual(w.save(), before);
});

test("extending a dock cannot put its end posts inside a market", () => {
  const w = new World(); w.heights.fill(2);
  w.props.set("market", { id: "market", type: "market", x: 24.3, z: 24, rot: 0, seed: 0.25 });
  const ops = new WorldOps(w), from = ops.addNode(32, 24, DECK_Y);
  const before = w.save();
  const extension = ops.previewExtension(from.id, 27, 24);
  assert.equal(extension.ok, false);
  assert.deepEqual(w.save(), before);
});

test("adding a dock later cannot push a landing into an existing market", () => {
  const w = new World(); w.heights.fill(2);
  w.props.set("market", { id: "market", type: "market", x: 24, z: 24, rot: 0, seed: 0.25 });
  const ops = new WorldOps(w), from = ops.addNode(32, 24, DECK_Y);
  const before = w.save();
  const joined = ops.connectWalk(from.id, { kind: "new", x: 27, z: 24, y: DECK_Y, pad: 1.5 }, "deck", 1.1);
  assert.equal(joined.ok, false);
  assert.deepEqual(w.save(), before, "a rejected dock leaves no edge or landing behind");
});

test("market canopy clears a neighboring two-storey house roof", () => {
  const w = new World(); w.heights.fill(2);
  const house = makeHouse("home", 0.3, [newVolume(20, 20, 23, 23, 2, "hip")]);
  w.houses.set(house.id, house);
  const touching: Prop = { id: "market", type: "market", x: 17.9, z: 21.5, rot: 0, seed: 0.25 };
  assert.ok(landmarkClash(w, touching), "the canvas and house eave intersect although their floor footprints do not");
  const fit = fitLandmark(w, "market", touching.x, touching.z, touching.seed, {}, false, touching.id, 0);
  assert.equal(fit.ok, true);
  assert.ok(20 - (fit.x + SHOP_DIMS.market.w / 2) >= house.volumes[0].overhang - 1e-6, "a fitted market leaves room for the roof eave");
  const reverse = new World(); reverse.heights.fill(2);
  reverse.props.set(touching.id, { ...touching, x: 17.8 });
  assert.equal(reverse.footprintFree(20, 20, 23, 23), false, "placing a house after the market also keeps roofs apart");
  w.props.set(touching.id, touching);
  const repaired = new WorldOps(w).reviseProp(touching.id, { seed: 0.5 });
  assert.equal(repaired.ok, true, "rerolling an old overlapping market can move it to a valid site");
  if (repaired.ok) assert.equal(landmarkClash(w, repaired.value), null);
});

test("a roof edit cannot grow into a neighboring market", () => {
  const w = new World(); w.heights.fill(2);
  w.props.set("market", { id: "market", type: "market", x: 17.55, z: 21.5, rot: 0, seed: 0.25 });
  const ops = new WorldOps(w);
  const placed = ops.placeHouse(makeHouse("ghost", 0.3, [newVolume(20, 20, 23, 23, 2, "flat")]));
  assert.equal(placed.ok, true);
  if (!placed.ok) return;
  const edit = ops.editHouse(placed.value.id, 0, { kind: "roof", value: "hip" });
  assert.equal(edit.ok, false);
  assert.equal(w.houses.get(placed.value.id)?.volumes[0].roof, "flat");
});

test("moving a shop prefers a valid cursor position over a prettier distant site", () => {
  const w = new World(); carveCove(w);
  const p: Prop = { id: "market", type: "market", x: 19, z: 7, rot: 0, seed: 0.3 };
  w.props.set(p.id, p);
  const moved = new WorldOps(w).reviseProp(p.id, { x: 19, z: 8 });
  assert.equal(moved.ok, true);
  if (moved.ok) assert.deepEqual([moved.value.x, moved.value.z], [19, 8]);
  const before = w.save();
  const invalid = new WorldOps(w).reviseProp(p.id, { x: 18, z: 10 });
  assert.equal(invalid.ok, false, "dragging over an unsuitable site should hold position, not jump to another terrace");
  assert.deepEqual(w.save(), before);
});

function flatMarket() {
  const w = new World(); w.heights.fill(8);
  const market: Prop = { id: "market", type: "market", x: 24, z: 24, rot: 0, seed: 0.25 };
  w.props.set(market.id, market);
  return { w, ops: new WorldOps(w), market };
}

test("walkway edits cannot cut into a clear market", () => {
  // connectWalk: a deck or rope bridge straight through the market
  {
    const { w, ops, market } = flatMarket();
    assert.equal(landmarkClash(w, market), null);
    const from = ops.addNode(20, 24, 2);
    const before = w.save();
    assert.equal(ops.connectWalk(from.id, { kind: "new", x: 28, z: 24, y: 2, pad: 0 }, "deck", 1.1).ok, false);
    assert.deepEqual(w.save(), before);
    assert.equal(ops.connectWalk(from.id, { kind: "new", x: 28, z: 24, y: 2, pad: 0 }, "rope", 1.1).ok, false);
    assert.deepEqual(w.save(), before);
  }
  // moveNode: dragging a post swings its incident stretch through the market
  {
    const { w, ops, market } = flatMarket();
    const a = ops.addNode(20, 24, 2), b = ops.addNode(20, 28, 2);
    ops.addEdge(a, b);
    assert.equal(landmarkClash(w, market), null);
    const before = w.save();
    assert.equal(ops.moveNode(b.id, 28, 24).ok, false);
    assert.deepEqual(w.save(), before);
  }
  // editEdge: widening a clear stretch grows its deck into the market
  {
    const { w, ops, market } = flatMarket();
    const a = ops.addNode(21, 20, 2), b = ops.addNode(21, 28, 2);
    const e = ops.addEdge(a, b, "deck", 0.5);
    assert.equal(landmarkClash(w, market), null);
    const before = w.save();
    assert.equal(ops.editEdge(e.id, { width: 2 }).ok, false);
    assert.deepEqual(w.save(), before);
    assert.equal(ops.editEdge(e.id, { rail: true }).ok, true, "non-colliding edits still apply");
  }
  // previewExtension / finishExtension: dragging a dead end through the market
  {
    const { w, ops, market } = flatMarket();
    const tail = ops.addNode(20, 24, 2), dock = ops.addNode(18, 24, 2);
    ops.addEdge(tail, dock, "deck", 1.1);
    assert.equal(landmarkClash(w, market), null);
    const before = w.save();
    assert.equal(ops.previewExtension(tail.id, 28, 24).ok, false);
    assert.deepEqual(w.save(), before, "a rejected preview leaves no post or edge behind");
    const good = ops.previewExtension(tail.id, 20, 20);
    assert.equal(good.ok, true);
    if (!good.ok) return;
    const mid = w.save();
    assert.equal(ops.previewExtension(tail.id, 28, 24, good.value.id).ok, false, "moving the preview across the market is rejected");
    assert.deepEqual(w.save(), mid);
    assert.equal(ops.finishExtension(tail.id, good.value.id).ok, true);
  }
  // removePost / bridgeOver: removing a detour post would bridge straight through the market
  {
    const { w, ops, market } = flatMarket();
    const a = ops.addNode(18, 24, 2), m = ops.addNode(24, 17, 2), b = ops.addNode(30, 24, 2);
    ops.addEdge(a, m, "deck", 1.1); ops.addEdge(m, b, "deck", 1.1);
    assert.equal(landmarkClash(w, market), null);
    assert.equal(ops.removalOf({ kind: "node", id: m.id })?.relaid.length, 0);
    assert.ok(ops.removePost(m.id));
    assert.equal([...w.edges.values()].some(e => (e.a === a.id && e.b === b.id) || (e.a === b.id && e.b === a.id)), false);
    assert.equal(landmarkClash(w, market), null);
  }
  // A clear bridge still works.
  {
    const w = new World(); w.heights.fill(8);
    const ops = new WorldOps(w);
    const a = ops.addNode(18, 18, 2), m = ops.addNode(22, 18, 2), b = ops.addNode(26, 18, 2);
    ops.addEdge(a, m); ops.addEdge(m, b);
    assert.ok(ops.removePost(m.id));
    assert.ok([...w.edges.values()].some(e => (e.a === a.id && e.b === b.id) || (e.a === b.id && e.b === a.id)));
  }
});

test("walkway edits check every landmark, not only shops", () => {
  for (const type of ["lighthouse", "hull"] as const) {
    const w = new World(); w.heights.fill(8);
    const p: Prop = { id: type, type, x: 24, z: 24, rot: 0, seed: 0.4 };
    w.props.set(p.id, p);
    assert.equal(landmarkClash(w, p), null);
    const ops = new WorldOps(w), from = ops.addNode(20, 24, 2);
    const before = w.save();
    assert.equal(ops.connectWalk(from.id, { kind: "new", x: 28, z: 24, y: 2, pad: 0 }, "deck", 1.1).ok, false, `${type} blocks a walkway through it`);
    assert.deepEqual(w.save(), before);
  }
});

test("walkway edits keep shop doorways and grotto quay ties open", () => {
  // A walkway may still land at a shop's doorway.
  {
    const { w, ops, market } = flatMarket();
    const door = shopEntrance(market);
    const from = ops.addNode(door.x, door.z + 3, 2);
    const tied = ops.connectWalk(from.id, { kind: "new", x: door.x, z: door.z, y: 2, pad: 0 }, "deck", 1.1);
    assert.equal(tied.ok, true);
    assert.equal(landmarkClash(w, market), null);
  }
  // A walkway may still tie onto a grotto quay, even when its approach grazes the rock beside the tie.
  {
    const w = new World(); w.heights.fill(8);
    const grotto: Prop = { id: "grotto", type: "grotto", x: 24, z: 24, rot: 0, seed: 0.4, opts: { size: 0, dock: "left" } };
    w.props.set(grotto.id, grotto);
    assert.equal(landmarkClash(w, grotto), null);
    const ops = new WorldOps(w), tie = grottoTies(grotto)[0];
    const start = ops.addNode(tie.x - 2.5, tie.z - 1.0, 2);
    const tied = ops.connectWalk(start.id, { kind: "new", x: tie.x, z: tie.z, y: 2, pad: 0 }, "deck", 1.1);
    assert.equal(tied.ok, true);
    assert.equal(landmarkClash(w, grotto), null);
  }
});

test("placement order is symmetric: a landmark cannot be placed over a walkway", () => {
  const w = new World(); w.heights.fill(8);
  const ops = new WorldOps(w), a = ops.addNode(20, 24, 2), b = ops.addNode(28, 24, 2);
  ops.addEdge(a, b);
  assert.equal(fitLandmark(w, "market", 24, 24, 0.25, {}, false, "ghost", 0, true).ok, false);
  assert.equal(fitLandmark(w, "lighthouse", 24, 24, 0.4, {}, false, "ghost", undefined, true).ok, false);
  assert.equal(fitLandmark(w, "hull", 24, 24, 0.4, {}, false, "ghost", undefined, true).ok, false);
});

test("cosmetic variants, rerolls and turns keep a placed landmark at its site", () => {
  // Recreate the reported far-shore market without depending on generated buildings.
  const w = new World(); carveCove(w, "classic", 5);
  const market = new WorldOps(w).addProp("market", 38, 44.5, 0, 0.125);
  assert.ok(fitLandmark(w, "market", market.x, market.z, market.seed, {}, false, market.id, market.rot, true).ok);
  const at = (p: Prop) => [p.x, p.z];
  const fixed = at(market);
  const vendor = new WorldOps(w).reviseProp(market.id, { opts: { ...market.opts, vendor: "flower" } });
  assert.equal(vendor.ok, true);
  if (vendor.ok) { assert.deepEqual(at(vendor.value), fixed); assert.equal(vendor.value.opts?.vendor, "flower"); }
  const reroll = new WorldOps(w).reviseProp(market.id, { seed: 0.77 });
  assert.equal(reroll.ok, true);
  if (reroll.ok) assert.deepEqual(at(reroll.value), fixed);
  const turned = new WorldOps(w).reviseProp(market.id, { rot: market.rot + Math.PI / 2 });
  assert.equal(turned.ok, true);
  if (turned.ok) assert.deepEqual(at(turned.value), fixed);
  assert.equal(landmarkClash(w, w.props.get(market.id)!), null);

  // Starter hull, lighthouse and grotto: cosmetic/seed/rotation edits stay put or reject in place.
  const starter = new World(), ops = new WorldOps(starter); seedStarter(ops);
  for (const type of ["hull", "lighthouse", "grotto"] as const) {
    const p = [...starter.props.values()].find(x => x.type === type)!;
    assert.ok(p);
    const patches: Partial<Pick<Prop, "opts" | "seed" | "rot">>[] = type === "hull"
      ? [{ opts: { ...p.opts, cabin: "tall" } }, { opts: { ...p.opts, roof: "hip" } }, { seed: p.seed + 0.17 }, { rot: p.rot + Math.PI }]
      : type === "grotto"
        ? [{ opts: { ...p.opts, arch: "tall" } }, { seed: p.seed + 0.11 }]
        : [{ seed: p.seed + 0.23 }];
    for (const patch of patches) {
      const cur = starter.props.get(p.id)!, before = at(cur), result = ops.reviseProp(p.id, patch);
      assert.deepEqual(at(starter.props.get(p.id)!), before, `${type} stayed at its site`);
      if (result.ok) assert.deepEqual(at(result.value), before, `${type} accepted ${JSON.stringify(patch)} in place`);
      else assert.equal(landmarkClash(starter, starter.props.get(p.id)!), null, `${type} rejection changed nothing`);
    }
  }
});

test("older coves and existing landmarks remain valid", () => {
  const w = new World();
  for (const type of ["hull", "lighthouse", "grotto"] as const) {
    assert.equal(isBuildingProp(type), type !== "grotto");
    w.props.set(type, { id: type, type, x: 20, z: 20, rot: 0, seed: 0.4 });
  }
  const copy = new World(); copy.load(w.save()); assert.equal(copy.props.size, 3);
});

for (const type of ["netYard", "bathhouse", "storehouse"] as const) {
  test(`${type}: fit the shore, keep the threshold accessible in either build order`, () => {
    const w = new World(), ops = new WorldOps(w);
    w.heights.fill(6);
    for (let x = 18; x <= 30; x++) for (let z = 17; z < 24; z++) w.setLevel(x, z, type === "bathhouse" ? 11 : 4);
    const terrain = w.save().heights;
    const placed = ops.placeLandmark(type, 24, 24, .34, {}, false, 0);
    assert.ok(placed.ok);
    const p = placed.value, entry = shopEntrance(p), y = shopBase(w, p);
    const start = ops.addNode(entry.x, entry.z + 3, y);
    assert.ok(ops.connectWalk(start.id, { kind: "new", ...entry, y, pad: 0 }, "deck", 1.1).ok);
    assert.equal(landmarkClash(w, p), null);
    const visits = villagerVisits(w);
    assert.equal(visits.find(v => v.id === p.id)?.mode, type === "netYard" ? "linger" : "enter");
    ops.removeProp(p.id);
    assert.equal(w.save().heights, terrain);
    assert.ok(fitLandmark(w, type, p.x, p.z, p.seed, {}, false, "ghost", 0, true).ok);
    const n = ops.addNode(p.x + 1.6, p.z + 1.9, y, 1.5);
    ops.addEdge(n, ops.addNode(n.x, n.z + 3, y));
    assert.ok(landmarkClash(w, p));
    assert.equal(fitLandmark(w, type, p.x, p.z, p.seed, {}, false, "ghost", 0, true).ok, false);
    w.nodes.clear(); w.edges.clear(); w.props.set(p.id, p);
    const away = ops.addNode(n.x, n.z + 3, y);
    const saved = w.save();
    assert.equal(ops.connectWalk(away.id, { kind: "new", x: n.x, z: n.z, y, pad: n.pad }, "deck", 1.1).ok, false);
    assert.equal(ops.reviseProp(p.id, { x: -20, z: -20 }).ok, false);
    assert.deepEqual(w.save(), saved);
    w.load(saved);
    assert.equal(shopBase(w, w.props.get(p.id)!), y);
  });
}

for (const type of ["storehouse", "bathhouse", "netYard"] as const) {
  test(`${type}: place on high dry ground, turn freely and move into shallows`, () => {
    const w = new World(), ops = new WorldOps(w);
    w.heights.fill(16);
    for (let z = 30; z < 45; z++) for (let x = 10; x < 40; x++) w.setLevel(x, z, 2);
    const placed = ops.placeLandmark(type, 20, 18, .5, {}, false, Math.PI / 3);
    assert.ok(placed.ok);
    const p = placed.value;
    assert.deepEqual([p.x, p.z, p.rot], [20, 18, Math.PI / 3]);
    const turned = ops.reviseProp(p.id, { rot: Math.PI });
    assert.ok(turned.ok && turned.value.rot === Math.PI);
    const moved = ops.reviseProp(p.id, { x: 20, z: 36 });
    assert.ok(moved.ok);
    assert.equal(shopBase(w, moved.value), DECK_Y);
    assert.equal(landmarkClash(w, moved.value), null);
  });
}

test("harbour trades refuse unsuitable terrain without changing the cove", () => {
  const w = new World(), ops = new WorldOps(w);
  w.heights.fill(0);
  for (const type of ["netYard", "bathhouse", "storehouse"] as const) assert.equal(ops.placeLandmark(type, 24, 24, .5).ok, false);
  assert.equal(w.props.size, 0);
});

test("a market faces the exact bearing of an oblique dock and keeps its contact after reroll", () => {
  const w = new World(), ops = new WorldOps(w);
  w.heights.fill(2);
  const tip = ops.addNode(19, 25, DECK_Y);
  ops.addEdge(ops.addNode(14, 23, DECK_Y), tip);
  const preview = fitLandmark(w, "market", 21, 26, 0.36, {}, false);
  const result = ops.placeLandmark("market", 21, 26, 0.36, {}, false);
  assert.ok(result.ok && preview.ok);
  assert.equal(result.value.rot, preview.rot);
  assert.ok(Math.abs(Math.tan(preview.rot - Math.PI / 2) - 2 / 5) < 1e-8);
  const next = ops.reviseProp(result.value.id, { seed: 0.28 });
  assert.ok(next.ok);
  const door = shopEntrance(next.value);
  assert.ok(Math.hypot(door.x - tip.x, door.z - tip.z) < 1e-8);
});

test("raised ends lift the shop entrance without lowering a higher site or following a loose post", () => {
  for (const type of Object.keys(SHOP_DIMS) as ShopType[]) {
    const w = new World(), ops = new WorldOps(w); w.heights.fill(6);
    const p = ops.addProp(type, 24, 24, 0.35), entry = shopEntrance(p), ground = shopBase(w, p);
    const tip = ops.addNode(entry.x, entry.z, 2.35);
    assert.equal(shopBase(w, p), ground);
    const out = ops.addNode(entry.x + 3 * (entry.x - p.x), entry.z + 3 * (entry.z - p.z), tip.y);
    ops.addEdge(tip, out);
    assert.equal(shopBase(w, p), tip.y, type);
    assert.equal(villagerVisits(w)[0]?.node, tip.id);
    w.heights.fill(12);
    assert.ok(shopBase(w, p) > tip.y);
  }
});

test("a raised walkway end wins the bakery snap over a lower dry site", () => {
  const w = new World(), ops = new WorldOps(w); w.heights.fill(6);
  const tip = ops.addNode(24, 26.1, 2.35);
  ops.addEdge(tip, ops.addNode(24, 30, tip.y));
  const preview = fitLandmark(w, "bakery", 24.4, 24, 0.35, {}, false);
  const placed = ops.placeLandmark("bakery", 24.4, 24, 0.35);
  assert.ok(placed.ok && preview.ok);
  assert.equal(placed.value.x, preview.x);
  assert.deepEqual(shopEntrance(placed.value), { x: tip.x, z: tip.z });
  assert.equal(shopBase(w, placed.value), tip.y);
  assert.equal(villagerVisits(w)[0]?.node, tip.id);
});

test("a bakery faces a raised boardwalk across its frontage, not a nearby or obstructed span", () => {
  const w = new World(), ops = new WorldOps(w), edits = new Edits(w); w.heights.fill(6);
  const a = ops.addNode(19, 27, 2), b = ops.addNode(29, 27, 2);
  const walk = ops.addEdge(a, b, "deck", 1.1);
  const before = w.save(); edits.begin();
  const result = ops.placeLandmark("bakery", 24, 24, 0.35);
  assert.ok(result.ok); const p = result.value;
  assert.equal(shopBase(w, p), a.y);
  assert.ok(Math.abs(p.z + SHOP_DIMS.bakery.d / 2 + 0.76 - (a.z - walk.width / 2)) < 1e-6);
  assert.equal(landmarkClash(w, p), null);
  assert.ok(landmarkClash(w, { ...p, z: p.z + 0.55 }));
  assert.equal(shopBase(w, { ...p, rot: Math.PI }), 0.7);
  assert.equal(shopBase(w, { ...p, z: p.z - 1 }), 0.7);
  edits.commit(); edits.undo(); assert.deepEqual(w.save(), before);
  edits.redo(); assert.equal(shopBase(w, w.props.get(p.id)!), a.y);
  for (const patch of [{ rail: true }, { style: "rope" as const }]) {
    w.edges.set(walk.id, { ...walk, ...patch });
    assert.equal(shopBase(w, p), 0.7);
  }
  w.edges.set(walk.id, walk); w.nodes.set(b.id, { ...b, y: 3 });
  assert.equal(shopBase(w, p), 0.7);
  ops.removeEdge(walk.id); assert.equal(shopBase(w, p), 0.7);
});

test("building an oblique deck after the bakery also lifts its apron", () => {
  const w = new World(), ops = new WorldOps(w); w.heights.fill(6);
  const p = ops.addProp("bakery", 24, 24, 0.5), c = Math.cos(p.rot), s = Math.sin(p.rot);
  const offset = SHOP_DIMS.bakery.d / 2 + 0.76 + 1.1 / 2;
  const at = (x: number) => ({ x: p.x + x * c - offset * s, z: p.z + x * s + offset * c });
  const start = at(-5), from = ops.addNode(start.x, start.z, 2);
  assert.equal(shopBase(w, p), 0.7);
  assert.ok(ops.connectWalk(from.id, { kind: "new", ...at(5), y: 2, pad: 0 }, "deck", 1.1).ok);
  assert.equal(landmarkClash(w, p), null);
  assert.equal(shopBase(w, p), 2);
});
