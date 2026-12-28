import { test } from "node:test";
import assert from "node:assert/strict";
import { World, DECK_Y, newVolume, levelY } from "@grotto/game/model/world.ts";
import { WorldOps } from "@grotto/game/model/world-ops.ts";
import { makeHouse, houseFoundation, villagerHomes } from "@grotto/game/model/house-model.ts";
import { hullAccessFootprint } from "@grotto/game/model/shop-rules.ts";
import { quaySamples } from "@grotto/game/model/grotto.ts";
import { bridgeOver } from "@grotto/game/model/walk-settle.ts";
import { startStroll, stepStroll } from "@grotto/game/model/stroll.ts";
import { Villagers, walkGraph } from "@grotto/game/model/villagers.ts";
import { walkProfile } from "@grotto/game/model/walk-profile.ts";
import { planSloop, sloopAt } from "@grotto/game/model/voyages.ts";
import { planRun } from "@grotto/game/model/smuggling.ts";

function flatLand(level = 8) {
  const w = new World();
  w.heights.fill(level);
  return { w, ops: new WorldOps(w) };
}

test("houses cannot be placed over an existing stone path", () => {
  const { w, ops } = flatLand(8);
  const y = w.uncutHeight(20, 20) + 0.12;
  const a = ops.addNode(16, 20, y), b = ops.addNode(24, 20, y);
  ops.addEdge(a, b, "path", 1.1);
  w.rebuildCarving();
  const house = makeHouse("h1", 0.2, [newVolume(18.5, 18.5, 21.5, 21.5, 1)], 0);
  const placed = ops.placeHouse(house, false);
  assert.equal(placed.ok, false, "placing a house over an existing stone path must be rejected");
});

test("changing foundation on a benchY house carries its door to the exposed hillside floor", () => {
  const { w, ops } = flatLand(8);
  // Build a gentle slope rising north->south so cutting a bench lowers the terrain beneath the house.
  for (let j = 0; j < 54; j++) for (let i = 0; i < 54; i++) w.setLevel(i, j, j < 20 ? 8 : j < 24 ? 10 : 12);
  const y = w.uncutHeight(20, 19) + 0.12;
  const a = ops.addNode(15, 19, y), b = ops.addNode(25, 19, y);
  ops.addEdge(a, b, "path", 1.1);
  w.rebuildCarving();
  const proposal = makeHouse("h1", 0.3, [newVolume(18.5, 19.6, 21.5, 22.6, 1)], 0);
  const placed = ops.placeHouse(proposal, true);
  assert.equal(placed.ok, true, "snapped bench house should place");
  if (!placed.ok) return;
  const h = placed.value;
  assert.notEqual(h.benchY, undefined, "snapped path house has a benchY");
  const edited = ops.editHouse(h.id, 0, { kind: "foundation", value: "rock" });
  assert.equal(edited.ok, true, "foundation edit should succeed");
  if (!edited.ok) return;
  const next = w.houses.get(h.id)!;
  assert.equal(next.benchY, undefined);
  const newBase = houseFoundation(w, next).base;
  // The door post on the path should match the new foundation floor height.
  const doorNodes = [...w.nodes.values()].filter(n => Math.abs(n.x - 20) < 0.6 && Math.abs(n.z - 19) < 0.2);
  assert.ok(doorNodes.length > 0);
  assert.ok(Math.abs(doorNodes[0].y - newBase) < 0.05, `door post y=${doorNodes[0].y} should match new base=${newBase}`);
});

test("reshapeHouse does not ratchet extension.y downward across repeated drag frames", () => {
  const { w, ops } = flatLand(8);
  for (let j = 0; j < 54; j++) for (let i = 0; i < 54; i++) w.setLevel(i, j, 8 + Math.max(0, Math.min(4, j - 20)));
  const placed = ops.placeHouse(makeHouse("h1", 0.4, [newVolume(20, 20, 23, 22, 1)], 0), false);
  assert.equal(placed.ok, true);
  if (!placed.ok) return;
  const orig = structuredClone(placed.value);
  const stretched = [newVolume(20, 20, 23, 24, 1)];
  const r1 = ops.reshapeHouse(orig, stretched);
  assert.equal(r1.ok, true);
  if (!r1.ok) return;
  const y1 = r1.value.extension?.y;
  const r2 = ops.reshapeHouse(orig, [newVolume(20, 20, 23, 24.5, 1)]);
  assert.equal(r2.ok, true);
  if (!r2.ok) return;
  const y2 = r2.value.extension?.y;
  const r3 = ops.reshapeHouse(orig, stretched);
  assert.equal(r3.ok, true);
  if (!r3.ok) return;
  const y3 = r3.value.extension?.y;
  assert.equal(y2, y1, "extension.y must stay anchored across drag frames");
  assert.equal(y3, y1, "extension.y must not ratchet downward");
});

test("previewExtension restores from.y when swinging back from a turn to straight", () => {
  const { w, ops } = flatLand(6);
  const hi = ops.addNode(20, 20, levelY(6) + 2.8);
  const lo = ops.addNode(20, 24, levelY(6) + 0.3);
  ops.addEdge(hi, lo, "deck", 1.1);
  const origY = lo.y;
  // Turn 90 degrees off the bottom of the stair (seatTurn lifts lo.y).
  const turned = ops.previewExtension(lo.id, 24, 24);
  assert.equal(turned.ok, true);
  if (!turned.ok) return;
  const endId = turned.value.id;
  // Swing back straight ahead (+z): lo.y must return to origY, not stay ratcheted up.
  const straight = ops.previewExtension(lo.id, 20, 28, endId);
  assert.equal(straight.ok, true);
  assert.equal(w.nodes.get(lo.id)!.y, origY, "from.y should return to its original height when swinging straight");
});

test("bridgeOver refuses to merge across tavern spur boundaries", () => {
  const { w, ops } = flatLand(8);
  const a = ops.addNode(16, 20, DECK_Y), b = ops.addNode(20, 20, DECK_Y), c = ops.addNode(24, 20, DECK_Y);
  ops.addEdge(a, b, "deck", 1.1);
  const spur = ops.addEdge(b, c, "deck", 1.1);
  w.edges.set(spur.id, { ...spur, tavern: "p_hull" });
  assert.equal(bridgeOver(w, b.id), null, "player deck must not bridge into a tavern spur");
});

test("footprintFree blocks houses over a grotto quay or hull boarding landing", () => {
  const { w, ops } = flatLand(8);
  const grotto = ops.addProp("grotto", 26, 26, 0, 0.2);
  grotto.opts = { size: 1, dock: "left" };
  const [qx, qz] = quaySamples(grotto)[0];
  assert.equal(w.footprintFree(qx - 1, qz - 1, qx + 1, qz + 1), false, "house must not overlap grotto quay");

  const hull = ops.addProp("hull", 14, 14, 0, 0.3);
  const { landing } = hullAccessFootprint(hull);
  assert.equal(w.footprintFree(landing.x - 1, landing.z - 1, landing.x + 1, landing.z + 1), false, "house must not overlap hull boarding landing");
});

test("stroll walks smoothly across intermediate nodes without a 0.35m teleport jump", () => {
  const { w, ops } = flatLand(6);
  const a = ops.addNode(10, 10, DECK_Y);
  const b = ops.addNode(12, 10, DECK_Y);
  const c = ops.addNode(14, 10, DECK_Y);
  ops.addEdge(a, b);
  ops.addEdge(b, c);
  const paths = walkGraph(w, (e, u, v) => walkProfile(w, e, u, v));
  let s = startStroll(paths, { kind: "node", id: a.id }, Math.PI / 2)!;
  const dt = 1 / 60;
  let maxStep = 0;
  for (let i = 0; i < 120; i++) {
    const prevX = s.x;
    s = stepStroll(paths, s, 1, 0, dt)!;
    assert.ok(s);
    maxStep = Math.max(maxStep, Math.abs(s.x - prevX));
  }
  assert.ok(s.x > 13.5, `stroll reached x=${s.x}`);
  assert.ok(maxStep < 0.06, `max single-frame step was ${maxStep.toFixed(4)} (expected ~0.04)`);
});

test("planSloop aligns berth to deck edge via landingAngle and sloopAt wraps hours", () => {
  const w = new World();
  w.heights.fill(1); // deep water everywhere
  // Build dry land in the north so the path edge starts on land.
  for (let j = 0; j < 20; j++) for (let i = 0; i < 54; i++) w.setLevel(i, j, 8);
  const ops = new WorldOps(w);
  const land = ops.addNode(27, 19, levelY(8) + 0.12);
  const pad = ops.addNode(27, 25, DECK_Y, 1.5);
  const wing = ops.addNode(31, 29, DECK_Y); // 45-degree deck edge added second
  ops.addEdge(land, pad, "path", 1.1);
  ops.addEdge(pad, wing, "deck", 1.1);
  const plan = planSloop(w);
  assert.ok(plan, "sloop should find a berth");
  const mod90 = ((plan.berth.rot % (Math.PI / 2)) + Math.PI / 2) % (Math.PI / 2);
  assert.ok(Math.abs(mod90 - Math.PI / 4) < 0.05, `expected 45° berth alignment, got rot=${plan.berth.rot}`);
  // Out-of-range hours wrap into [0, 24).
  assert.deepEqual(sloopAt(plan, 24), sloopAt(plan, 0));
  assert.deepEqual(sloopAt(plan, -2), sloopAt(plan, 22));
});

test("smuggling pierBerth avoids landmarks and long-walk carriers finish before UNLOAD_BY", () => {
  const w = new World();
  w.heights.fill(1); // deep water
  // Dry bank along the north for a house and long boardwalk.
  for (let j = 0; j < 14; j++) for (let i = 0; i < 54; i++) w.setLevel(i, j, 8);
  const ops = new WorldOps(w);
  // House with a lookout on the far west bank, connected by a long (~45u) walk to a pier head on the east.
  const h = makeHouse("h1", 0.2, [newVolume(4, 6, 7, 9, 2), { ...newVolume(4, 9, 6, 11, 2, "hip"), kind: "lookout" }], 0);
  w.houses.set(h.id, h);
  const base = houseFoundation(w, h).base;
  const n0 = ops.addNode(7.6, 7.5, base);
  const n1 = ops.addNode(20, 7.5, base);
  const n2 = ops.addNode(34, 7.5, base);
  const n3 = ops.addNode(44, 7.5, base);
  const pad = ops.addNode(44, 22, DECK_Y, 1.5);
  ops.addEdge(n0, n1); ops.addEdge(n1, n2); ops.addEdge(n2, n3); ops.addEdge(n3, pad);
  // Place a market right beside the south side of the pier head to ensure pierBerth picks another clear side.
  ops.addProp("market", 44, 26.5, 0, 0.5);
  const plan = planRun(w, [{ house: h.id, x: 5, y: base + 4, z: 10 }], villagerHomes(w));
  assert.equal(plan.signal, "run", "smugglers should find an open side around the landmark");
  assert.ok(plan.carriers.length > 0 && plan.carriers[0].length > 0);
  for (const trips of plan.carriers) for (const tr of trips) {
    assert.ok(tr.end <= 27.5 + 1e-6, `carrier trip ended at ${tr.end}, past UNLOAD_BY (27.5)`);
  }
  assert.ok(plan.leave <= 27.8 + 1e-6, `boat leave=${plan.leave} past LEAVE_BY (27.8)`);
});

test("villagers do not duplicate IDs when a deleted house is restored during fade-out", () => {
  const { w, ops } = flatLand(8);
  const h = makeHouse("h1", 0.5, [newVolume(20, 20, 23, 23, 1)], 0);
  w.houses.set(h.id, h);
  const base = houseFoundation(w, h).base;
  const a = ops.addNode(23.6, 21.5, base), b = ops.addNode(28, 21.5, base);
  ops.addEdge(a, b);
  const v = new Villagers();
  const homes = villagerHomes(w);
  v.sync(w, homes, []);
  for (let i = 0; i < 40 && !v.people.some(p => p.vis > 0.5); i++) v.update(w, 0.2, 12);
  assert.ok(v.people.some(p => p.vis > 0.5), "villager emerged before delete");
  // Delete house -> villager enters fade-out (`gone: true`)
  v.sync(w, [], []);
  v.update(w, 0.1, 12); // still fading, not yet removed
  assert.ok(v.people.some(p => p.gone));
  // Undo delete before fade finishes -> must revive, not duplicate ID
  v.sync(w, homes, []);
  const ids = v.people.map(p => p.id);
  assert.equal(new Set(ids).size, ids.length, `duplicate villager IDs: ${ids.join(", ")}`);
  assert.ok(v.people.every(p => !p.gone));
});
