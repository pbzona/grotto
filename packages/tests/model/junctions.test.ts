import { test } from 'node:test';
import assert from 'node:assert/strict';
import { World, DECK_Y } from '@grotto/game/model/world.ts';
import { seedStarter } from '@grotto/game/model/seed.ts';
import { WorldOps } from '@grotto/game/model/world-ops.ts';
import { Edits } from '@grotto/game/model/edits.ts';
import { junctionProblem } from '@grotto/game/model/walk-profile.ts';

function approach(rise = 0) {
  const w = new World(), ops = new WorldOps(w);
  const a = ops.addNode(10, 12, DECK_Y), b = ops.addNode(16, 12, DECK_Y + rise);
  ops.addEdge(a, b);
  const at = (degrees: number, distance = 5) => ({ kind: 'new' as const, pad: 0, y: b.y,
    x: b.x - distance * Math.cos(degrees * Math.PI / 180), z: b.z + distance * Math.sin(degrees * Math.PI / 180) });
  return { w, ops, a, b, at };
}

for (const [rise, limit] of [[0, 60], [3, 80]]) {
  test(`junction: preview and click agree at the ${limit} degree limit`, () => {
    const { w, ops, b, at } = approach(rise);
    const before = w.save(), start = { kind: 'node' as const, id: b.id };
    const preview = ops.previewWalk(start, at(limit - 1), 'deck', 1.1, false);
    const click = ops.connectWalk(b.id, at(limit - 1), 'deck', 1.1);
    assert.ok(!preview.ok && !click.ok && preview.why === click.why && click.why.includes(`${limit}°`));
    assert.deepEqual(w.save(), before);
    assert.ok(ops.connectWalk(b.id, at(limit), 'deck', 1.1).ok);
  });
}

test('junction: post moves and extensions cannot fold a flight back over its neighbour', () => {
  const { w, ops, b, at } = approach(3);
  const bad = at(25);
  const before = w.save();
  assert.equal(ops.previewExtension(b.id, bad.x, bad.z, undefined, b.y).ok, false);
  assert.deepEqual(w.save(), before);
  const valid = ops.connectWalk(b.id, at(90), 'deck', 1.1);
  assert.ok(valid.ok);
  const after = w.save();
  assert.equal(ops.moveNode(valid.value.id, bad.x, bad.z).ok, false);
  assert.deepEqual(w.save(), after);
  assert.equal(junctionProblem(w, [b.id]), null);
});

test('junction: adding a landing cannot turn an existing climb into a ladder', () => {
  const { w, ops, b, at } = approach(4.4);
  const before = w.save();
  const turn = ops.connectWalk(b.id, at(90), 'deck', 1.1);
  assert.ok(!turn.ok && turn.why.includes('landings'));
  assert.equal(ops.editNode(b.id, { pad: 1.5 }).ok, false);
  assert.deepEqual(w.save(), before);
  assert.equal(ops.connectWalk(b.id, at(180), 'deck', 1.1).ok, true);
});


test('junction: an old steep flight can be eased in small edits but never steepened', () => {
  const { w, ops, b } = approach(4.4);
  const c = ops.addNode(16, 16, b.y);
  ops.addEdge(b, c);
  assert.match(junctionProblem(w, [b.id]) ?? '', /landings/);
  assert.ok(ops.moveNode(b.id, b.x, b.z, b.y - 0.1).ok);
  assert.equal(ops.moveNode(b.id, b.x, b.z, b.y).ok, false);
});


test('starter stairs fit between the landings on the way to both terrace houses', () => {
  const w = new World();
  seedStarter(new WorldOps(w));
  assert.equal(junctionProblem(w, w.nodes.keys()), null);
});

for (const uphill of [false, true]) test(`lighthouse turn: fit the new ${uphill ? 'uphill' : 'downhill'} flight between landings`, () => {
  const w = new World(), ops = new WorldOps(w), edits = new Edits(w);
  seedStarter(ops);
  const top = ops.addNode(3, 44.5, 6.7), mid = ops.addNode(3, 45.5, 6.2), low = ops.addNode(3, 48, 4.4);
  ops.addEdge(top, mid); ops.addEdge(mid, low);
  const tip = { kind: 'new' as const, x: 5, z: 51, y: DECK_Y, pad: 0 };
  const corner = { kind: 'node' as const, id: low.id };
  const [start, end] = uphill ? [tip, corner] : [corner, tip];
  const before = w.save(), preview = ops.previewWalk(start, end, 'deck', 1.1, true);
  assert.ok(preview.ok); assert.deepEqual(w.save(), before);
  edits.begin(); const first = ops.startWalk(start); assert.ok(first.ok);
  const result = ops.connectWalk(first.value.node.id, end, 'deck', 1.1, first.value.pending, true);
  assert.ok(result.ok); edits.commit();
  assert.equal(w.nodes.get(low.id)?.y, 4.45);
  assert.equal(w.nodes.get(first.value.node.id)?.y, preview.start.y);
  assert.equal(result.value.y, preview.end.y);
  assert.equal(junctionProblem(w, w.nodes.keys()), null);
  assert.ok(edits.undo()); assert.deepEqual(w.save(), before);
  assert.ok(edits.redo()); assert.equal(junctionProblem(w, w.nodes.keys()), null);
});
