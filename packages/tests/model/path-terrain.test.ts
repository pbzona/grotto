import { test } from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three/webgpu";
import { World, N, levelY, pathTrim, PATH_SHOULDER, PATH_FEATHER, type WalkEdge } from "@grotto/game/model/world.ts";
import { Terrain, RES, GRID } from "@grotto/game/scene/terrain.ts";

function cliff() {
  const w = new World(); w.heights.fill(19);
  w.nodes.set("a", { id: "a", x: 10, z: 12, y: 1, pad: 0 });
  w.nodes.set("b", { id: "b", x: 20, z: 12, y: 5, pad: 0 });
  const edge: WalkEdge = { id: "ab", a: "a", b: "b", style: "path", width: 1.1, rail: true };
  w.edges.set(edge.id, edge);
  return { w, edge };
}
const near = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 1e-6, `${actual} != ${expected}`);

test("path grade, shoulders and feather lower the surface without touching base levels", () => {
  const { w, edge } = cliff();
  const before = w.heights.slice(); w.rebuildCarving();
  const r = edge.width / 2 + PATH_SHOULDER;
  for (const x of [12, 15, 18]) {
    const cap = 1 + (x - 10) * 0.4 - 0.14;
    near(w.height(x, 12), cap);
    near(w.height(x, 12 - r), cap);
    near(w.height(x, 12 + r + PATH_FEATHER / 2), (cap + levelY(19)) / 2);
    near(w.height(x, 12 + r + PATH_FEATHER), levelY(19));
    assert.equal(w.height(x, 12, true), levelY(19));
    assert.equal(w.uncutHeight(x, 12), levelY(19));
  }
  assert.deepEqual(w.heights, before);
  w.heights.fill(5); w.rebuildCarving();
  assert.equal(w.height(15, 12), levelY(5), "a path cannot raise lower ground");
});

test("v2 path saves round-trip and deleting a path reveals edits made beneath it", () => {
  const { w } = cliff(); w.rebuildCarving();
  w.setLevel(15, 12, 24); w.rebuildCarving();
  const saved = w.save(), original = w.height(15, 12, true);
  assert.equal(saved.v, 2); assert.equal(saved.edges[0].style, "path");
  assert.ok(!("pathTiles" in saved) && !("pathRevision" in saved));
  const loaded = new World(); loaded.load(JSON.parse(JSON.stringify(saved)));
  assert.deepEqual(loaded.save(), saved);
  near(loaded.height(15, 12), 3 - 0.14);
  assert.throws(() => loaded.load({ ...saved, edges: [{ ...saved.edges[0], style: "trench" }] }), /Invalid Grotto save/);
  near(loaded.height(15, 12), 3 - 0.14);
  loaded.edges.delete("ab"); loaded.rebuildCarving();
  assert.equal(loaded.height(15, 12), original);
  assert.deepEqual(loaded.heights, w.heights);
});

test("path revisions follow geometry, not rebuilds, rail toggles, direction or unrelated edits", () => {
  const { w, edge } = cliff(); w.rebuildCarving();
  const revision = w.pathRevision;
  w.edges.set(edge.id, { ...edge, a: edge.b, b: edge.a, rail: false });
  w.setLevel(1, 1, 2); w.rebuildCarving();
  assert.equal(w.pathRevision, revision);
  w.nodes.set("a", { ...w.nodes.get("a")!, pad: 1 }); w.rebuildCarving();
  assert.equal(w.pathRevision, revision + 1);
  near(w.height(11, 13), 1 - 0.14);
  const trim = pathTrim(w, w.nodes.get("a")!, edge.width, 10);
  near(trim, 0.92);
  near(w.height(15, 12), 1 + 4 * (5 - trim) / (10 - trim) - 0.14);
  w.edges.set(edge.id, { ...edge, width: 1.8 }); w.rebuildCarving();
  assert.equal(w.pathRevision, revision + 2);
  w.clear(); assert.equal(w.pathRevision, revision + 3);
  assert.equal(w.height(15, 12), levelY(19));
  w.rebuildCarving(); assert.equal(w.pathRevision, revision + 3);
});

test("a joining deck trims the path and its low landing stays level", () => {
  const { w, edge } = cliff();
  w.nodes.set("c", { id: "c", x: 10, z: 6, y: 1, pad: 0 });
  w.edges.set("ac", { ...edge, id: "ac", b: "c", style: "deck" }); w.rebuildCarving();
  near(w.height(10.8, 12), 1 - 0.14);
  const trim = pathTrim(w, w.nodes.get("a")!, edge.width, 10);
  near(trim, edge.width / 2 - 0.01);
  near(w.height(15, 12), 1 + 4 * (5 - trim) / (10 - trim) - 0.14);
  assert.equal(w.height(10, 8), levelY(19));
});

test("diagonal cuts cross tile boundaries and overlapping feathers are independent of edge order", () => {
  const { w, edge } = cliff();
  w.nodes.set("a", { id: "a", x: 4, z: 4, y: 1, pad: 0 });
  w.nodes.set("b", { id: "b", x: 14, z: 14, y: 5, pad: 0 });
  w.rebuildCarving();
  for (let x = 6; x <= 12; x += 0.25) {
    for (const offset of [-0.55, 0, 0.55]) near(w.height(x + offset, x - offset), 1 + (x - 4) * 0.4 - 0.14);
  }
  w.nodes.set("c", { id: "c", x: 5, z: 13, y: 2, pad: 0 });
  w.nodes.set("d", { id: "d", x: 13, z: 5, y: 2, pad: 0 });
  w.edges.set("cd", { ...edge, id: "cd", a: "c", b: "d" }); w.rebuildCarving();
  near(w.height(9, 9), 2 - 0.14);
  const feather = w.height(10.4, 9), revision = w.pathRevision;
  w.edges.delete(edge.id); w.edges.set(edge.id, edge); w.rebuildCarving();
  assert.equal(w.pathRevision, revision);
  const reversed = new World(); reversed.load(w.save()); near(reversed.height(10.4, 9), feather);
  w.edges.delete("cd"); w.rebuildCarving(); near(w.height(9, 9), 3 - 0.14);
});

test("uncutHeight preserves grotto carving, while true base queries ignore both modifiers", () => {
  const { w } = cliff();
  w.props.set("g", { id: "g", type: "grotto", x: 15, z: 14, rot: 0, seed: 0.3, opts: { size: 1 } });
  w.rebuildCarving();
  assert.ok(w.uncutHeight(15, 12) < w.height(15, 12, true));
  assert.equal(w.height(15, 12, true), levelY(19));
  const carved = w.uncutHeight(15, 12);
  w.edges.clear(); w.rebuildCarving();
  assert.equal(w.height(15, 12), carved);
  w.props.clear(); w.rebuildCarving();
  assert.equal(w.height(15, 12), levelY(19));
});

test("rocky terrain noise leaves cut vertices on the sampled path surface", () => {
  const { w } = cliff();
  for (let j = 12; j < N; j++) for (let i = 0; i < N; i++) w.setLevel(i, j, 9);
  w.rebuildCarving();
  const mat = new THREE.MeshBasicMaterial(), terrain = new Terrain(w, mat, mat);
  const pos = terrain.mesh.geometry.getAttribute("position");
  for (let i = 12 * RES; i <= 16 * RES; i++) {
    const k = 12 * RES * GRID + i, x = i / RES;
    assert.ok(w.uncutHeight(x, 12) > w.height(x, 12));
    near(pos.getX(k), x); near(pos.getZ(k), 12); near(pos.getY(k), w.height(x, 12));
  }
});
