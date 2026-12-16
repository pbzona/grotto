import { test } from "node:test";
import assert from "node:assert/strict";
import { World, newVolume, DECK_Y, FLOOR_H, type House } from "@grotto/game/model/world.ts";
import { WorldOps } from "@grotto/game/model/world-ops.ts";
import { Edits } from "@grotto/game/model/edits.ts";
import { houseLayout, makeHouse, nodeWall, villagerHomes } from "@grotto/game/model/house-model.ts";
import { planHouseSnap, nearestWallDock } from "@grotto/game/model/house-snap.ts";
import { Villagers, route, walkGraph } from "@grotto/game/model/villagers.ts";

function dock(end = false) {
  const world = new World(); world.heights.fill(2);
  const ops = new WorldOps(world);
  const a = end ? ops.addNode(18, 27, DECK_Y) : ops.addNode(12, 20, DECK_Y);
  const b = ops.addNode(end ? 18 : 24, 20, DECK_Y);
  const edge = ops.addEdge(a, b, "deck", 1.1, true);
  const proposal = makeHouse("ghost", 0.3, [newVolume(16.5, 16, 19.5, 19)]);
  return { world, ops, proposal, a, b, edge };
}

function connectedDoor(world: World, house: House) {
  const homes = villagerHomes(world);
  const home = homes.find(h => h.house === house.id);
  assert.ok(home, "the house must have a real villager home, not just a decorative door");
  const door = world.nodes.get(home.node)!;
  const layout = houseLayout(world, house);
  assert.ok(layout.lived && nodeWall(house, door, layout.base));
  const villagers = new Villagers();
  villagers.sync(walkGraph(world), homes);
  assert.ok(villagers.people.some(p => p.x === door.x && p.z === door.z));
  return door;
}

test("house snap: planning is read-only; placing on a midspan splits it and opens a connected door in one edit", () => {
  const { world, ops, proposal, a, b, edge } = dock();
  const before = world.save(), version = world.version, original = structuredClone(proposal);
  const plan = planHouseSnap(world, proposal);
  assert.ok(plan && plan.target.kind === "edge");
  assert.equal(plan.target.id, edge.id);
  assert.ok(plan.target.t > 0 && plan.target.t < 1);
  assert.equal(plan.x, a.x + (b.x - a.x) * plan.target.t);
  assert.equal(plan.z, a.z);
  assert.equal(plan.y, DECK_Y);
  assert.deepEqual(planHouseSnap(world, proposal), plan);
  const preview = ops.previewHouse(proposal, true);
  if (!preview.ok) assert.fail(preview.why);
  const ghost = preview.value;
  assert.notEqual(ghost.world, world);
  assert.equal(ghost.world.edges.size, 2);
  assert.equal(connectedDoor(ghost.world, ghost.house).id, ghost.dock?.id);
  assert.deepEqual(proposal, original);
  assert.deepEqual(world.save(), before);
  assert.equal(world.version, version);

  const edits = new Edits(world);
  edits.begin();
  const placed = ops.placeHouse(proposal, true);
  if (!placed.ok) assert.fail(placed.why);
  assert.deepEqual(placed.value.volumes, plan.house.volumes);
  assert.deepEqual(proposal, original);
  assert.equal(world.nodes.size, 3);
  assert.equal(world.edges.size, 2);
  assert.ok([...world.edges.values()].every(e => e.style === edge.style && e.width === edge.width && e.rail));
  const door = connectedDoor(world, placed.value);
  assert.deepEqual([door.x, door.y, door.z], [plan.x, plan.y, plan.z]);
  assert.deepEqual(route(world, a.id, b.id), [door.id, b.id]);
  assert.equal(edits.commit(), true);
  const after = world.save();
  assert.equal(edits.undo(), true);
  assert.deepEqual(world.save(), before);
  assert.equal(edits.redo(), true);
  assert.deepEqual(world.save(), after);
  assert.equal(connectedDoor(world, world.houses.get(placed.value.id)!).id, door.id);
});

test("house snap: a pier end becomes the door without another post or a short split", () => {
  const { world, ops, proposal, b } = dock(true);
  const before = world.save();
  const plan = planHouseSnap(world, proposal);
  assert.deepEqual(plan?.target, { kind: "node", id: b.id });
  const placed = ops.placeHouse(proposal, true);
  if (!placed.ok) assert.fail(placed.why);
  assert.equal(connectedDoor(world, placed.value).id, b.id);
  assert.deepEqual(world.save().nodes, before.nodes);
  assert.deepEqual(world.save().edges, before.edges);
});

test("house snap: default placement and explicit opt-out leave both the footprint and dock alone", () => {
  for (const explicit of [false, true]) {
    const { world, ops, proposal } = dock();
    const before = world.save();
    assert.ok(planHouseSnap(world, proposal));
    const placed = explicit ? ops.placeHouse(proposal, false) : ops.placeHouse(proposal);
    if (!placed.ok) assert.fail(placed.why);
    assert.deepEqual(placed.value.volumes, proposal.volumes);
    assert.deepEqual(world.save().nodes, before.nodes);
    assert.deepEqual(world.save().edges, before.edges);
    assert.deepEqual(villagerHomes(world), []);
  }
});

/** A low, level stone path cut into sandstone. The house goes on its uphill side. */
function cliff() {
  const world = new World(); world.heights.fill(12);
  const ops = new WorldOps(world), y = 1.62;
  const a = ops.addNode(12, 20, y), b = ops.addNode(24, 20, y);
  ops.addEdge(a, b, "path", 1.1);
  world.rebuildCarving();
  const proposal = makeHouse("ghost", 0.3, [newVolume(16.5, 16, 19.5, 19)]);
  return { world, ops, proposal, y };
}

test("house snap: a cliff path fixes the floor and cuts a reversible bench only on placement", () => {
  const { world, ops, proposal, y } = cliff();
  const before = world.save(), high = world.height(18, 18), revision = world.pathRevision;
  assert.ok(high > y + 1);
  const plan = planHouseSnap(world, proposal);
  assert.equal(plan?.house.benchY, y);
  assert.equal(proposal.benchY, undefined);
  assert.equal(world.height(18, 18), high);
  assert.equal(world.pathRevision, revision);
  assert.deepEqual(world.save(), before);

  const edits = new Edits(world);
  edits.begin();
  assert.equal(ops.placeHouse(proposal, true).ok, true);
  world.rebuildCarving();
  assert.ok(world.height(18, 18) < y);
  assert.equal(edits.cancel(), true);
  assert.deepEqual(world.save(), before);
  assert.equal(world.height(18, 18), high);

  edits.begin();
  const placed = ops.placeHouse(proposal, true);
  if (!placed.ok) assert.fail(placed.why);
  assert.ok(placed.change.terrain && placed.change.structures);
  world.rebuildCarving();
  assert.equal(placed.value.benchY, y);
  assert.equal(houseLayout(world, placed.value).base, y);
  assert.equal(connectedDoor(world, placed.value).y, y);
  const low = world.height(18, 18);
  assert.ok(low < y);
  assert.equal(world.uncutHeight(18, 18), high);
  assert.equal(world.save().heights, before.heights);
  assert.equal(edits.commit(), true);
  assert.equal(edits.undo(), true);
  assert.deepEqual(world.save(), before);
  assert.equal(world.height(18, 18), high);
  assert.equal(edits.redo(), true);
  assert.equal(world.houses.get(placed.value.id)?.benchY, y);
  assert.equal(world.height(18, 18), low);
});

test("house snap: a lower bench must not undermine a taller neighbouring house", () => {
  const { world, ops, proposal, y } = cliff();
  const plan = planHouseSnap(world, proposal);
  assert.ok(plan);
  const v = plan.house.volumes[0];
  // Both footprints fit: only the feather of the proposed cut reaches the high foundation.
  const neighbour = makeHouse("uphill", 0.4, [newVolume(v.x0, v.z0 - 3.55, v.x1, v.z0 - 0.55, 3)]);
  world.houses.set(neighbour.id, neighbour);
  assert.ok(world.footprintFree(v.x0, v.z0, v.x1, v.z1));
  assert.ok(houseLayout(world, neighbour).base > y + 1);
  const before = world.save();
  assert.equal(planHouseSnap(world, proposal), null);
  assert.equal(ops.placeHouse(plan.house).ok, false, "a stale bench proposal must also be revalidated");
  assert.deepEqual(world.save(), before);
});

test("reverse snap: the nearest exposed wall wins regardless of insertion order, within reach only", () => {
  const world = new World(); world.heights.fill(2);
  const far = makeHouse("far", 0.2, [newVolume(14, 12, 17, 15, 2)]);
  const near = makeHouse("near", 0.3, [newVolume(18.75, 12, 21.75, 15, 2)]);
  world.houses.set(far.id, far); world.houses.set(near.id, near);
  const upstairs = (base: number) => base + FLOOR_H;
  const hit = nearestWallDock(world, { x: 18, z: 13.5 }, upstairs);
  assert.ok(hit && hit.house.id === near.id);
  assert.equal(hit.y, houseLayout(world, near).base + FLOOR_H);
  const wall = nodeWall(near, { ...hit, id: "preview", pad: 0 }, houseLayout(world, near).base);
  assert.ok(wall && wall.side === 3 && wall.floor === 1);
  assert.equal(nearestWallDock(world, { x: 22.8, z: 13.5 }, upstairs)?.house.id, near.id);
  assert.equal(nearestWallDock(world, { x: 23.1, z: 13.5 }, upstairs), null);
});
