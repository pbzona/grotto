import { test } from "node:test";
import assert from "node:assert/strict";
import { World, PLINTH, WATER_Y, PATH_CUT_DEPTH, levelY, newVolume, type House } from "@grotto/game/model/world.ts";

function cliff() {
  const w = new World(); w.heights.fill(19);
  const house: House = {
    id: "cottage", seed: 0.5, palette: 0, style: "plaster", foundation: "auto",
    shutters: true, boxes: false, awning: false,
    volumes: [newVolume(10, 10, 14, 13), newVolume(14, 10, 16, 12)],
  };
  return { w, house };
}
const near = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 1e-7, `${actual} != ${expected}`);

test("snapping a house beside a path cuts each volume, never the enclosing rectangle or base", () => {
  const { w, house } = cliff();
  const original = w.heights.slice(), floor = 3, cap = floor - PLINTH;
  w.nodes.set("a", { id: "a", x: 8, z: 14, y: floor, pad: 0 });
  w.nodes.set("b", { id: "b", x: 18, z: 14, y: floor, pad: 0 });
  w.edges.set("ab", { id: "ab", a: "a", b: "b", width: 1.1, style: "path", rail: false });
  w.rebuildCarving();
  const pathOnly = w.height(12, 13.45), revision = w.pathRevision;
  w.houses.set(house.id, { ...house, benchY: floor }); w.rebuildCarving();
  assert.equal(w.pathRevision, revision + 1);
  for (const [x, z] of [[11, 11], [15, 11], [9.78, 9.78], [16.22, 12.22], [12, 13.2]]) {
    near(w.height(x, z), cap);
    assert.equal(w.uncutHeight(x, z), levelY(19));
    assert.equal(w.height(x, z, true), levelY(19));
  }
  near(w.height(12, 9.55), (levelY(19) + cap) / 2);
  near(w.height(12, 9.32), levelY(19));
  assert.equal(w.height(15, 12.72), levelY(19), "the notch outside both wings remains intact");
  near(w.height(12, 13.45), Math.min(pathOnly, (levelY(19) + cap) / 2));
  near(w.height(12, 14), floor - PATH_CUT_DEPTH);
  assert.deepEqual(w.heights, original);
  w.houses.delete(house.id); w.rebuildCarving();
  near(w.height(12, 13.45), pathOnly);
  assert.equal(w.height(12, 11), levelY(19));
  assert.equal(w.pathRevision, revision + 2);
});

test("a bench survives reload and follows a moved house, revealing terrain edits on removal", () => {
  const { w, house } = cliff(), benchY = 2.5;
  w.houses.set(house.id, { ...house, benchY }); w.rebuildCarving();
  w.setLevel(11, 11, 24); w.rebuildCarving();
  const saved = w.save(), edited = w.uncutHeight(11.5, 11.5);
  assert.ok(edited > levelY(19));
  assert.equal(saved.v, 2); assert.equal(saved.houses[0].benchY, benchY);
  const loaded = new World(); loaded.load(JSON.parse(JSON.stringify(saved)));
  assert.deepEqual(loaded.save(), saved);
  near(loaded.height(11.5, 11.5), benchY - PLINTH);
  const h = loaded.houses.get(house.id)!, revision = loaded.pathRevision;
  loaded.houses.set(h.id, { ...h, palette: 1 }); loaded.rebuildCarving();
  assert.equal(loaded.pathRevision, revision, "cosmetic edits don't change the terrain");
  const moved = { ...h, volumes: h.volumes.map(v => ({ ...v, x0: v.x0 + 10, x1: v.x1 + 10 })) };
  loaded.houses.set(h.id, moved); loaded.rebuildCarving();
  assert.equal(loaded.pathRevision, revision + 1);
  assert.equal(loaded.height(11.5, 11.5), edited);
  near(loaded.height(21.5, 11.5), benchY - PLINTH);
  loaded.houses.set(h.id, { ...moved, benchY: 4 }); loaded.rebuildCarving();
  near(loaded.height(21.5, 11.5), 4 - PLINTH);
  assert.equal(loaded.pathRevision, revision + 2);
  loaded.houses.delete(h.id); loaded.rebuildCarving();
  assert.equal(loaded.height(21.5, 11.5), levelY(19));
  assert.equal(loaded.pathRevision, revision + 3);
  assert.deepEqual(loaded.heights, w.heights);
});

test("bench elevation is optional, bounded, finite and validated before replacing the world", () => {
  const { w, house } = cliff(); w.houses.set(house.id, house);
  const legacy = w.save(), min = WATER_Y + 0.05;
  const payload = (benchY: unknown) => ({ ...legacy, houses: [{ ...house, benchY }] });
  w.load(payload(12));
  assert.equal(w.height(11, 11), levelY(19), "a bench must never fill lower ground");
  w.load(payload(min));
  const saved = w.save(), revision = w.pathRevision;
  for (const bad of [NaN, Infinity, -Infinity, min - 0.001, 12.001, "3", null, false]) {
    assert.throws(() => w.load(payload(bad)), /Invalid Grotto save/);
    assert.deepEqual(w.save(), saved);
    assert.equal(w.pathRevision, revision);
    near(w.height(11, 11), min - PLINTH);
  }
  w.load(legacy);
  assert.deepEqual(w.save(), legacy);
  assert.equal(w.height(11, 11), levelY(19));
  assert.equal(w.pathRevision, revision + 1);
});
