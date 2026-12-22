import { test } from "node:test";
import assert from "node:assert/strict";
import { World, DECK_Y } from "@grotto/game/model/world.ts";
import { WorldOps } from "@grotto/game/model/world-ops.ts";
import { walkGraph } from "@grotto/game/model/villagers.ts";
import { walkProfile } from "@grotto/game/model/walk-profile.ts";
import { startStroll, stepStroll } from "@grotto/game/model/stroll.ts";

test("stroll steps smoothly up stairs, turns onto branches by look angle, and exits if removed", () => {
  const w = new World(); w.heights.fill(4);
  const ops = new WorldOps(w);
  const a = ops.addNode(10, 10, DECK_Y);
  const b = ops.addNode(10, 16, DECK_Y + 2.4); // stair climb north->south (+z)
  const c = ops.addNode(16, 16, DECK_Y + 2.4); // east branch (+x)
  const ab = ops.addEdge(a, b);
  ops.addEdge(b, c);
  const paths = walkGraph(w, (e, u, v) => walkProfile(w, e, u, v));

  let s = startStroll(paths, { kind: "node", id: a.id })!;
  assert.ok(s);
  assert.equal(s.y, DECK_Y);

  // Walk forward (+z) up the stairs to node b.
  for (let i = 0; i < 16; i++) s = stepStroll(paths, s, 1, 0, 0.2)!;
  assert.ok(s.z > 15.5 && s.y > DECK_Y + 2.2, `climbed to z=${s.z}, y=${s.y}`);

  // Turn east (yaw = PI/2 -> dx = +1, dz = 0) and continue onto the branch b->c.
  s = { ...s, yaw: Math.PI / 2 };
  for (let i = 0; i < 10; i++) s = stepStroll(paths, s, 1, 0, 0.2)!;
  assert.ok(s.x > 13.5 && Math.abs(s.z - 16) < 0.05, `turned onto east branch: x=${s.x}, z=${s.z}`);

  // Deleting the current edge causes stepStroll to return null so StreetView exits cleanly.
  const current = startStroll(paths, { kind: "edge", id: ab.id })!;
  w.edges.delete(ab.id);
  assert.equal(stepStroll(w, current, 1, 0, 0.1), null);
});
