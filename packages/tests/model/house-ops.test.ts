import { test } from "node:test";
import assert from "node:assert/strict";
import { World, N, PLINTH, MAX_FLOORS, newVolume, type House } from "@grotto/game/model/world.ts";
import { WorldOps } from "@grotto/game/model/world-ops.ts";
import { doorEnds, editHouse, extrudeWing, liftVolumes, resizeVolume, translateHouse } from "@grotto/game/model/house-ops.ts";
import { Edits } from "@grotto/game/model/edits.ts";
import { doorOf, houseLayout, makeHouse, villagerHomes } from "@grotto/game/model/house-model.ts";

function blank() { const world = new World(); world.heights.fill(8); return { world, ops: new WorldOps(world) }; }
const withinCap = (h: House) => h.volumes.every(v => Number.isInteger(v.floors) && v.floors >= 1 && v.floors <= MAX_FLOORS);

test("a 4-storey house cannot gain a fifth storey through wings or roof lifts", () => {
  const { world, ops } = blank();
  const h = makeHouse("home", 0.2, [newVolume(20, 20, 23, 23, MAX_FLOORS)]);
  world.houses.set(h.id, h);

  for (const kind of ["tower", "lookout", "room", "shed"] as const) {
    const edit = editHouse(world, world.houses.get(h.id)!, 0, { kind: "wing", value: kind });
    assert.ok(edit, `${kind} wing should fit`);
    assert.ok(withinCap(edit.house), `${kind} wing stays within ${MAX_FLOORS} floors`);
  }

  const lifted = liftVolumes(h, 0, true, 20.5, 22.5, 10);
  assert.ok(lifted);
  assert.equal(lifted.df, 0, "a 4-storey roof cannot be lifted further");
  assert.ok(withinCap({ ...h, volumes: lifted.volumes }));

  const two = makeHouse("two", 0.2, [newVolume(20, 20, 23, 23, 2)]);
  const up = liftVolumes(two, 0, true, 21, 22, 10);
  assert.ok(up);
  assert.equal(up.df, 2);
  assert.ok(withinCap({ ...two, volumes: up.volumes }));
  assert.equal(up.volumes.reduce((m, v) => Math.max(m, v.floors), 0), MAX_FLOORS);
  assert.equal(liftVolumes(two, 0, true, 21, 22, 0)!.df, 0);
  assert.equal(liftVolumes(makeHouse("one", 0.2, [newVolume(20, 20, 23, 23, 1)]), 0, true, 20, 23, -5)!.df, 0);
  assert.ok(withinCap({ ...two, volumes: liftVolumes(two, 0, true, 20, 23, -9)!.volumes }));
});

test("replaceHouse rejects out-of-range volumes before mutating, and accepted edits round-trip", () => {
  const { world, ops } = blank();
  const h = makeHouse("home", 0.2, [newVolume(20, 20, 23, 23, 1)]);
  world.houses.set(h.id, h);
  const before = world.save();

  for (const floors of [0, 5, 7, 2.5, NaN, Infinity]) {
    const result = ops.replaceHouse(h.id, { ...h, volumes: h.volumes.map(v => ({ ...v, floors })) });
    assert.equal(result.ok, false, `floors=${String(floors)} should be rejected`);
    assert.deepEqual(world.save(), before);
  }
  for (const bad of [{ x0: 23, x1: 20 }, { pitch: 2 }, { curve: NaN }, { overhang: 0 }, { roof: "dome" as never }, { x0: -1 }]) {
    const result = ops.replaceHouse(h.id, { ...h, volumes: h.volumes.map(v => ({ ...v, ...bad })) });
    assert.equal(result.ok, false);
    assert.deepEqual(world.save(), before);
  }

  // Grow to four floors, add a wing, then lift a roof section: everything stays valid through undo/redo.
  const edits = new Edits(world);
  edits.begin();
  assert.equal(ops.replaceHouse(h.id, { ...h, volumes: h.volumes.map(v => ({ ...v, floors: MAX_FLOORS })) }).ok, true);
  const wing = ops.editHouse(h.id, 0, { kind: "wing", value: "tower" });
  assert.equal(wing.ok, true);
  const grown = world.houses.get(h.id)!;
  assert.ok(withinCap(grown));
  const lifted = liftVolumes(grown, 0, true, 21, 22, 4);
  assert.ok(lifted);
  assert.equal(ops.replaceHouse(h.id, { ...grown, volumes: lifted.volumes }).ok, true);
  assert.equal(edits.commit(), true);

  const saved = world.save();
  const loaded = new World(); loaded.load(JSON.parse(JSON.stringify(saved)));
  assert.ok(withinCap(loaded.houses.get(h.id)!));
  assert.equal(edits.undo(), true);
  assert.ok(withinCap(world.houses.get(h.id)!));
  assert.equal(edits.redo(), true);
  assert.equal(world.houses.get(h.id)!.volumes.reduce((m, v) => Math.max(m, v.floors), 0), MAX_FLOORS);
  assert.deepEqual(world.save(), saved);
});

test("changing a foundation carries walkway doors and villagers to the new base", () => {
  const { world, ops } = blank();
  const h = makeHouse("home", 0.2, [newVolume(20, 20, 23, 23)]);
  world.houses.set(h.id, h);
  const base = houseLayout(world, h).base;
  assert.equal(base, 1.7);
  const door = ops.addNode(21.5, 23.6, base), far = ops.addNode(21.5, 26, base);
  ops.addEdge(door, far, "deck", 1.1);
  assert.ok(doorOf(world, door));
  assert.equal(villagerHomes(world)[0]?.node, door.id);

  const edited = ops.editHouse(h.id, 0, { kind: "foundation", value: "stilts" });
  assert.equal(edited.ok, true);
  const raised = world.houses.get(h.id)!;
  assert.equal(houseLayout(world, raised).base, 2.3);
  const moved = world.nodes.get(door.id)!;
  assert.deepEqual([moved.x, moved.z], [door.x, door.z]);
  assert.equal(moved.y, 2.3);
  assert.ok(doorOf(world, moved), "the door stays on the wall at its new sill");
  assert.equal(villagerHomes(world)[0]?.node, door.id, "the house keeps its villagers");
  assert.equal(world.nodes.get(far.id)!.y, base, "other posts stay put");

  const back = ops.editHouse(h.id, 0, { kind: "foundation", value: "auto" });
  assert.equal(back.ok, true);
  assert.equal(world.nodes.get(door.id)!.y, base);
  assert.ok(doorOf(world, world.nodes.get(door.id)!));
  assert.equal(villagerHomes(world)[0]?.node, door.id);
});

test("a foundation change that would break its walkway connection is rejected whole", () => {
  const { world, ops } = blank();
  const h = makeHouse("home", 0.2, [newVolume(20, 20, 23, 23)]);
  world.houses.set(h.id, h);
  const base = houseLayout(world, h).base;
  const door = ops.addNode(21.5, 23.6, base), near = ops.addNode(21.5, 24.2, base);
  ops.addEdge(door, near, "deck", 1.1);
  const before = world.save();
  assert.equal(ops.editHouse(h.id, 0, { kind: "foundation", value: "stilts" }).ok, false);
  assert.deepEqual(world.save(), before);
});


test("extension cuts are local, derived from the saved site and validated before loading", () => {
  const { world } = blank();
  const h = makeHouse("home", 0.2, [newVolume(20, 20, 26, 23)]);
  h.extension = { y: 1, site: [{ x0: 20, z0: 20, x1: 23, z1: 23 }] };
  world.houses.set(h.id, h);
  const saved = world.save();
  const loaded = new World(); loaded.load(JSON.parse(JSON.stringify(saved)));
  assert.deepEqual(loaded.save(), saved);
  assert.equal(loaded.height(21, 21), 1.5, "original room stays bedded in the slope");
  assert.equal(loaded.height(25, 21), 1 - PLINTH);
  assert.equal(loaded.height(26.1, 21), 1 - PLINTH, "clearance outside the new wall");
  assert.equal(loaded.height(27, 21), 1.5);
  assert.equal(loaded.uncutHeight(25, 21), 1.5);
  for (const invalid of [{ y: NaN }, { y: 13 }, { site: [] }, { site: [{ x0: 0, x1: N + 1, z0: 1, z1: 2 }] }]) {
    const bad = structuredClone(saved);
    Object.assign(bad.houses[0].extension!, invalid);
    assert.throws(() => loaded.load(bad));
    assert.deepEqual(loaded.save(), saved);
  }
});

function hillside() {
  const { world, ops } = blank();
  world.heights.fill(4);
  for (let z = 24; z < N; z++) for (let x = 0; x < N; x++) world.setLevel(x, z, z >= 29 ? 20 : 11);
  const h = makeHouse("home", 0.2, [newVolume(20, 20, 23, 23)]);
  world.houses.set(h.id, h);
  const base = houseLayout(world, h).base;
  const door = ops.addNode(21.5, 19.5, base);
  ops.addEdge(door, ops.addNode(21.5, 16, base));
  const house = () => world.houses.get(h.id)!;
  return { world, ops, h, base, door, house };
}

test("an uphill wing preserves stilt doors, villagers and the bank through history and deletion", () => {
  const { world, ops, h, base, door, house } = hillside();
  const edits = new Edits(world), before = world.save();
  const wing = { ...newVolume(20, 23, 22, 26), wing: true };
  const grow = () => ops.reshapeHouse(h, [...h.volumes, wing]);
  assert.ok(houseLayout(world, { ...h, volumes: [...h.volumes, wing] }).base > base, "new placement still follows the ridge");
  edits.begin(); assert.ok(grow().ok); edits.cancel();
  assert.deepEqual(world.save(), before);
  edits.begin(); assert.ok(grow().ok); assert.ok(edits.commit());
  const check = () => {
    assert.equal(houseLayout(world, house()).base, base);
    assert.ok(houseLayout(world, house()).stilts);
    assert.equal(world.height(21, 25), base - PLINTH);
    assert.deepEqual(world.save().nodes, before.nodes);
    assert.equal(villagerHomes(world)[0]?.node, door.id);
  };
  check(); edits.undo(); assert.deepEqual(world.save(), before);
  assert.equal(world.height(21, 25), 3);
  edits.redo(); check();
  const saved = world.save();
  assert.equal(ops.reshapeHouse(house(), [h.volumes[0], { ...wing, z1: 31 }]).ok, false);
  assert.deepEqual(world.save(), saved);
  ops.removeHouse(h.id, 1);
  assert.equal(world.height(21, 25), 3);
  assert.deepEqual(world.save(), before);
  assert.ok(ops.editHouse(h.id, 0, { kind: "wing", value: "room" }).ok);
  check();
});

test("stretching and retracting a wall updates its cut; moving re-sites the whole house", () => {
  const { world, ops, h, base, door, house } = hillside();
  const stretch = (z1: number) => ops.reshapeHouse(house(), [{ ...h.volumes[0], z1 }], doorEnds(world, house()));
  assert.ok(stretch(27).ok);
  assert.equal(houseLayout(world, house()).base, base);
  assert.deepEqual(world.nodes.get(door.id), door);
  assert.equal(world.height(21, 26), base - PLINTH);
  assert.ok(stretch(25).ok);
  assert.equal(world.height(21, 26), 3);
  assert.ok(stretch(23).ok);
  assert.deepEqual(house(), h);
  assert.ok(stretch(26).ok);
  const origin = house();
  const moved = { ...origin, volumes: [newVolume(30, 31, 33, 37)] };
  assert.ok(ops.replaceHouse(h.id, moved, { origin, doors: [] }).ok);
  assert.equal(house().extension, undefined);
  assert.equal(world.height(21, 25), 3);
  assert.ok(houseLayout(world, house()).base > base);
});

test("extruding, resizing and translating volumes keep wings and frames aligned", () => {
  const base = { ...makeHouse("home", 0.2, [newVolume(20, 20, 23, 23, 2)]), frame: { x: 21.5, z: 21.5, rot: 0.4 } };
  const extruded = extrudeWing(base, 0, 0, 21, 22, 2, false);
  assert.equal(extruded.ok, true);
  if (!extruded.ok) return;
  assert.equal(extruded.volumes.length, 2);
  assert.equal(extruded.volumes[1].wing, true);
  assert.deepEqual([extruded.volumes[1].z0, extruded.volumes[1].z1], [23, 25]);
  const withWing = { ...base, volumes: extruded.volumes };
  assert.equal(extrudeWing(withWing, 0, 0, 21, 22, 1.5, false).ok, false, "rejects duplicate wing on same stretch");
  const stretched = resizeVolume(withWing, 0, 0, 24);
  assert.ok(stretched);
  assert.deepEqual([stretched[0].z1, stretched[1].z0, stretched[1].z1], [24, 24, 26], "attached wing rides with stretched wall");
  const moved = translateHouse(withWing, withWing, 1.5, -1);
  assert.ok(moved?.frame);
  assert.deepEqual([moved.frame.x, moved.frame.z, moved.volumes[0].x0, moved.volumes[0].z0], [23, 20.5, 21.5, 19]);
});
