import { test } from "node:test";
import assert from "node:assert/strict";
import { platformOutline } from "@grotto/game/model/walk-profile.ts";
import { Edits } from "@grotto/game/model/edits.ts";
import { deckRunY, defaultDeckY } from "@grotto/game/model/walkway-rules.ts";
import { DECK_Y, World } from "@grotto/game/model/world.ts";
import { WorldOps, type EditResult } from "@grotto/game/model/world-ops.ts";

function accepted<T>(result: EditResult<T>) {
  if (!result.ok) assert.fail(result.why);
  return result.value;
}

function pier(a: number, b: number) {
  const world = new World(); world.heights.fill(2);
  const ops = new WorldOps(world);
  const from = ops.addNode(16, 12, b);
  ops.addEdge(from, ops.addNode(12, 12, a), "deck", 1.1);
  return { world, ops, from };
}

test("deck: level small differences, follow a raised pier but descend on long spans and turns", () => {
  const { world, from } = pier(1.8, 1.8);
  assert.equal(deckRunY(world, 20, 12, from), from.y);
  assert.equal(deckRunY(world, 26, 12, from), DECK_Y);
  assert.equal(deckRunY(world, 16, 16, from), DECK_Y);
  assert.equal(deckRunY(world, 16, 16, { ...from, y: 1.4 }), 1.4);
  world.heights.fill(9);
  assert.equal(deckRunY(world, 20, 12, from), defaultDeckY(world, 20, 12), "climb rather than burying the end");
});

test("deck: carry a compatible grade straight ahead, not around corners or below ground", () => {
  const { world, from } = pier(2.75, 2);
  assert.equal(deckRunY(world, 20, 12, from), 1.25);
  assert.equal(deckRunY(world, 16, 16, from), DECK_Y);
  world.heights.fill(8);
  assert.equal(deckRunY(world, 20, 12, from), from.y);
});

test("deck: extension uses the original run across previews, respects doors and remains one edit", () => {
  const { world, ops, from } = pier(1.8, 1.8);
  const edits = new Edits(world), before = world.save();
  edits.begin();
  const end = accepted(ops.previewExtension(from.id, 20, 12));
  assert.equal(end.y, from.y);
  assert.equal(accepted(ops.previewExtension(from.id, 20, 12, end.id, 1.6)).y, 1.6);
  assert.equal(accepted(ops.previewExtension(from.id, 20, 12, end.id)).y, from.y);
  assert.equal(ops.previewExtension(from.id, 40, 12, end.id).ok, false);
  assert.equal(accepted(ops.finishExtension(from.id, end.id)).y, from.y);
  edits.commit(); const after = world.save();
  edits.undo(); assert.deepEqual(world.save(), before);
  edits.begin(); accepted(ops.previewExtension(from.id, 20, 12));
  edits.cancel(); assert.deepEqual(world.save(), before);
  edits.redo(); assert.deepEqual(world.save(), after);
});

test("deck: a free pier gets a landing only until the next span is built", () => {
  const { world, ops, from } = pier(DECK_Y, DECK_Y);
  assert.equal(platformOutline(world, from)?.length, 4);
  assert.equal(from.pad, 0);
  const end = ops.addNode(20, 12, DECK_Y);
  ops.addEdge(from, end, "deck", 1.1);
  assert.equal(platformOutline(world, from), null);
  assert.equal(platformOutline(world, end)?.length, 4);
  world.heights.fill(8);
  assert.equal(platformOutline(world, end), null);
});
