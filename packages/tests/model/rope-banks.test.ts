import { test } from "node:test";
import assert from "node:assert/strict";
import { Edits } from "@grotto/game/model/edits.ts";
import { walkGraph, walkingHeight } from "@grotto/game/model/villagers.ts";
import { walkProfile } from "@grotto/game/model/walk-profile.ts";
import { defaultDeckY } from "@grotto/game/model/walkway-rules.ts";
import { World, N } from "@grotto/game/model/world.ts";
import { carveCove } from "@grotto/game/model/coves.ts";
import { WorldOps } from "@grotto/game/model/world-ops.ts";

function ravine(right: number) {
  const w = new World();
  w.heights.fill(2);
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    if (i < 16 || i >= 24) w.setLevel(i, j, i < 16 ? 13 : right);
  }
  return w;
}

for (const [right, dz, width] of [[13, 0, 0.9], [13, 6, 1.7], [10, 3, 1.1]]) {
  test(`rope bridge clears both banks across its width (level ${right}, offset ${dz})`, () => {
    const w = ravine(right), ops = new WorldOps(w);
    const a = ops.addNode(14, 20, 4.2), b = ops.addNode(26, 20 + dz, w.height(26, 20 + dz) + 0.2);
    const e = ops.addEdge(a, b, "rope", width), L = Math.hypot(12, dz);
    const profile = walkProfile(w, e, a, b), reverse = walkProfile(w, e, b, a);
    const paths = walkGraph(w, (edge, from, to) => walkProfile(w, edge, from, to));
    assert.ok(profile.crossing && profile.crossing.start > 0.5 && profile.crossing.end < L - 0.5);
    assert.ok(profile.yAt(L / 2) < (a.y + b.y) / 2 - 0.35, "keep a hanging centre");
    for (let i = 0; i <= 240; i++) {
      const d = L * i / 240, x = a.x + 12 * d / L, z = a.z + dz * d / L, y = profile.yAt(d);
      assert.ok(Math.abs(reverse.yAt(L - d) - y) < 1e-6);
      assert.ok(Math.abs(walkingHeight(paths, e, b, a, L - d, x, z) - y) < 1e-6);
      for (const off of [-0.425, 0, 0.425]) {
        const g = w.height(x - dz / L * width * off, z + 12 / L * width * off);
        assert.ok(y > g + 0.1, `underside buried at ${d}, ${off}`);
      }
    }
  });
}

test("bridge approaches are derived, follow bank edits and never modify the heightfield", () => {
  const w = ravine(13), ops = new WorldOps(w), edits = new Edits(w), before = w.save();
  const start = { kind: "new", x: 14, z: 20, y: 4.2, pad: 0 } as const, end = { ...start, x: 26 };
  const preview = ops.previewWalk(start, end, "rope", 0.9, false);
  assert.ok(preview.ok);
  assert.deepEqual(w.save(), before);
  const profile = (world: World) => {
    const [e] = world.edges.values();
    return walkProfile(world, e, world.nodes.get(e.a)!, world.nodes.get(e.b)!);
  };
  edits.begin();
  const first = ops.startWalk(start);
  assert.ok(first.ok && ops.connectWalk(first.value.node.id, end, "rope", 0.9, first.value.pending).ok);
  edits.commit();
  const y = profile(w).yAt(1);
  assert.equal(y, profile(preview.graph).yAt(1));
  assert.equal(w.save().heights, before.heights);
  assert.ok(edits.undo()); assert.deepEqual(w.save(), before);
  assert.ok(edits.redo()); assert.equal(profile(w).yAt(1), y);
  edits.begin();
  for (let j = 0; j < N; j++) w.setLevel(16, j, 13);
  assert.ok(profile(w).yAt(2) > profile(preview.graph).yAt(2));
  edits.cancel();
  assert.equal(profile(w).yAt(2), profile(preview.graph).yAt(2));
  ops.removeEdge([...w.edges.keys()][0]);
  assert.deepEqual(w.save(), before);
});

test("a low post behind a raised rim still gets boards across the lip", () => {
  for (const [seed, x, z] of [[2, 19, 47], [10, 37, 7]]) {
    const w = new World(); carveCove(w, "islets", seed);
    const target = (x: number) => ({ kind: "new" as const, x, z, y: defaultDeckY(w, x, z), pad: 0 });
    const preview = new WorldOps(w).previewWalk(target(x), target(x + 12), "rope", 0.9, false);
    assert.ok(preview.ok);
    const { graph, start, end } = preview;
    const span = walkProfile(graph, [...graph.edges.values()][0], start, end);
    assert.ok(span.crossing, `islets ${seed}`);
    for (let i = 0; i <= 240; i++) for (const off of [-0.38, 0, 0.38]) {
      const d = i / 20;
      assert.ok(span.yAt(d) > w.height(x + d, z + off) + 0.08, `islets ${seed}, distance ${d}`);
    }
  }
});
