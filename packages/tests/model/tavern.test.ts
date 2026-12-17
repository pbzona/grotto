import { test } from 'node:test';
import assert from 'node:assert/strict';
import { World } from '@grotto/game/model/world.ts';
import { Edits } from '@grotto/game/model/edits.ts';
import { WorldOps } from '@grotto/game/model/world-ops.ts';
import { clearApproach, hullAccess, tavernAt } from '@grotto/game/model/hull-access.ts';
import { junctionProblem } from '@grotto/game/model/walk-profile.ts';
import { villagerVisits } from '@grotto/game/model/villagers.ts';
import { landmarkClash } from '@grotto/game/model/placement.ts';

function beach(style: 'deck' | 'path' = 'deck', end = 26) {
  const w = new World(); w.heights.fill(6);
  const ops = new WorldOps(w), y = style === 'path' ? .5 : 1;
  const edge = ops.addEdge(ops.addNode(14, 14, y), ops.addNode(14, end, y), style, 1.1, true);
  w.rebuildCarving();
  return { w, ops, edge };
}

for (const [style, end, flip, annex] of [['deck', 26, false, 'none'], ['path', 26, false, 'deck'], ['deck', 19, false, 'none'], ['deck', 26, true, 'shack']] as const) {
  test(`boarding from ${style} ending at ${end}, flipped=${flip}, annex=${annex}`, () => {
    const { w, ops } = beach(style, end), history = new Edits(w);
    const before = w.save(), opts = { size: 0, annex };
    const preview = ops.planTavern(20, 20, .34, opts, flip, false);
    assert.ok(preview.boarding);
    assert.deepEqual(w.save(), before);
    history.begin();
    const placed = ops.placeLandmark('hull', 20, 20, .34, opts, flip);
    assert.ok(placed.ok); const p = placed.value;
    assert.equal(p.rot, preview.rot);
    const coords = (world: World) => [...world.nodes.values()].map(({ x, y, z }) => [x, y, z]);
    assert.deepEqual(coords(w), coords(preview.boarding.graph));
    const access = hullAccess(w, p);
    assert.ok(coords(w).some(([x,y,z]) => Math.hypot(x-access.landing.x, y-access.landing.y, z-access.landing.z) < 1e-6));
    assert.equal(landmarkClash(w, p), null);
    assert.equal(junctionProblem(w, w.nodes.keys()), null);
    assert.equal([...w.edges.values()].filter(e => e.tavern === p.id).length, flip ? 2 : 1);
    assert.equal([...w.edges.values()].filter(e => e.rail).length, end === 19 ? 1 : 2);
    history.commit(); const saved = w.save();
    assert.ok(history.undo()); assert.deepEqual(w.save(), before);
    assert.ok(history.redo()); assert.deepEqual(w.save(), saved);
    w.load(saved); assert.deepEqual(w.save(), saved);
    const invalid = structuredClone(saved); invalid.edges.at(-1)!.tavern = 'missing';
    assert.throws(() => w.load(invalid)); assert.deepEqual(w.save(), saved);
    history.begin(); ops.removeProp(p.id); history.cancel(); assert.deepEqual(w.save(), saved);
    assert.equal(ops.reviseProp(p.id, { x: -50, z: -50 }).ok, false);
    assert.deepEqual(w.save(), saved);
    assert.ok(ops.reviseProp(p.id, { x: 34, z: 34 }).ok);
    assert.ok([...w.edges.values()].every(e => !e.tavern));
    w.load(saved); ops.removeProp(p.id);
    assert.ok([...w.edges.values()].every(e => e.rail && !e.tavern));
    for (const n of w.nodes.values()) assert.ok(w.edgesOf(n.id).length);
  });
}

test('bypass keeps the beach site independent; a later walk reaches its landing', () => {
  const { w, ops, edge } = beach('deck', 19);
  const result = ops.placeLandmark('hull', 20, 20, .34, { size: 0, annex: 'none' }, false, undefined, true);
  assert.ok(result.ok); assert.equal(w.edges.size, 1);
  const { landing } = hullAccess(w, result.value);
  assert.deepEqual(tavernAt(w, landing.x, landing.z), landing);
  assert.ok(ops.connectWalk(edge.b, { kind: 'new', ...landing, pad: 0 }, 'deck', .85).ok);
  ops.removeProp(result.value.id); assert.equal(w.edges.size, 2);
});

test('a blocked approach cannot leave a speculative split behind', () => {
  const { w, ops, edge } = beach();
  ops.addProp('crates', 15.5, 19, 0, .2);
  const before = w.save();
  assert.equal(clearApproach(w, [{ x: 17, y: 1, z: 19 }], { x: 14, y: 1, z: 19 }, { kind: 'edge', id: edge.id, t: 5/12 }), false);
  assert.equal(ops.placeLandmark('hull', -10, -10, .34).ok, false);
  assert.deepEqual(w.save(), before);
});

for (const size of [0, 1, 2]) test(`size ${size}: aim roughly near a pier and reuse its tip under the stairs`, () => {
  const w = new World(), ops = new WorldOps(w);
  w.heights.fill(3);
  for (let x = 18; x < 30; x++) for (let z = 12; z < 28; z++) w.setLevel(x, z, 6);
  const tip = ops.addNode(17, 19, 1.05), end = ops.addNode(12, 19, 1.05);
  ops.addEdge(end, tip, 'deck', 1.4, true);
  const opts = { size, annex: 'shack', cabin: 'low' }, before = w.save();
  const plan = ops.planTavern(20.3, 20.7, .34, opts, false, false);
  assert.deepEqual(plan.boarding?.join, tip);
  assert.equal(ops.planTavern(20.3, 20.7, .34, opts, false, true).boarding, undefined);
  assert.deepEqual(w.save(), before);
  const placed = ops.placeLandmark('hull', 20.3, 20.7, .34, opts);
  assert.ok(placed.ok);
  const { landing } = hullAccess(w, placed.value);
  assert.ok(Math.hypot(landing.x - tip.x, landing.z - tip.z, landing.y - tip.y) < 1e-6);
  assert.equal(w.edges.size, 1);
  const revised = ops.reviseProp(placed.value.id, { opts: { ...opts, roof: 'hip' } });
  assert.ok(revised.ok);
  assert.deepEqual(hullAccess(w, revised.value).landing, landing);
  w.load(w.save());
  assert.ok(villagerVisits(w).some(v => v.id === placed.value.id && v.node === tip.id));
  ops.removeProp(placed.value.id);
  assert.deepEqual(w.save(), before);
});

test('close the last metre to an existing tavern without a stub or duplicate post', () => {
  const w = new World(), ops = new WorldOps(w), edits = new Edits(w);
  w.heights.fill(4);
  const hull = ops.addProp('hull', 20.25, 20.15, 0, .34);
  hull.opts = { size: 1, cabin: 'low', annex: 'shack' };
  const { landing } = hullAccess(w, hull);
  const tip = ops.addNode(16, 19, .95);
  ops.addEdge(ops.addNode(12, 19, .95), tip);
  const before = w.save(), target = { kind: 'new' as const, ...landing, pad: 0 };
  const ghost = ops.previewWalk({ kind: 'node', id: tip.id }, target, 'deck', 1.1, false);
  assert.ok(ghost.ok && ghost.end.id === tip.id && ghost.graph.edges.size === 1);
  assert.deepEqual(w.save(), before);
  edits.begin(); assert.ok(ops.connectWalk(tip.id, target, 'deck', 1.1).ok); edits.commit();
  assert.deepEqual(w.save(), ghost.graph.save());
  assert.ok(edits.undo()); assert.deepEqual(w.save(), before);
  assert.ok(edits.redo()); assert.equal(w.nodes.size, 2);
});

test('revising a tavern variant or rotation keeps its boarding walk attached', () => {
  const { w, ops } = beach();
  const opts = { size: 0, annex: 'none' };
  const placed = ops.placeLandmark('hull', 20, 20, .34, opts);
  assert.ok(placed.ok);
  const id = placed.value.id;
  const spur = () => [...w.edges.values()].filter(e => e.tavern === id);
  assert.ok(spur().length > 0, 'placement builds an automatic boarding spur');
  const check = (p: typeof placed.value) => {
    const landing = hullAccess(w, p).landing;
    assert.ok(spur().length > 0, 'a boarding spur remains');
    assert.ok(spur().some(e => {
      const a = w.nodes.get(e.a)!, b = w.nodes.get(e.b)!;
      return Math.hypot(a.x - landing.x, a.y - landing.y, a.z - landing.z) < 1e-6 ||
        Math.hypot(b.x - landing.x, b.y - landing.y, b.z - landing.z) < 1e-6;
    }), 'the spur meets the new landing');
    assert.ok(villagerVisits(w).some(v => v.id === id), 'villagers still visit the tavern');
    assert.equal(landmarkClash(w, p), null);
  };
  let p = placed.value;
  check(p);
  for (const patch of [
    { opts: { ...opts, size: 1 } },
    { opts: { ...opts, size: 1, cabin: 'tall' } },
    { opts: { ...opts, size: 1, cabin: 'tall', annex: 'deck' } },
    { rot: p.rot + Math.PI },
  ]) {
    const revised = ops.reviseProp(id, patch);
    assert.ok(revised.ok, JSON.stringify(patch));
    p = revised.value;
    check(p);
  }
});

test('a tavern revision that cannot reconnect its spur is rejected without detaching it', () => {
  const { w, ops } = beach();
  const opts = { size: 0, annex: 'none' };
  const placed = ops.placeLandmark('hull', 20, 20, .34, opts);
  assert.ok(placed.ok);
  const id = placed.value.id;
  // Leave only the tavern's own spur: no player walk remains to board from.
  for (const e of [...w.edges.values()]) if (!e.tavern) w.edges.delete(e.id);
  for (const n of [...w.nodes.values()]) if (!w.edgesOf(n.id).length && !n.pad) w.nodes.delete(n.id);
  assert.ok([...w.edges.values()].some(e => e.tavern === id));
  const saved = w.save();
  const revised = ops.reviseProp(id, { opts: { ...opts, size: 1 } });
  assert.equal(revised.ok, false);
  assert.deepEqual(w.save(), saved, 'the old spur and hull stay untouched');
});
