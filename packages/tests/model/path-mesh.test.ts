import { test } from "node:test";
import assert from "node:assert/strict";
import { DECK_Y, World, type WalkEdge, type WalkNode } from "@grotto/game/model/world.ts";
import { hullAccess } from "@grotto/game/model/hull-access.ts";
import { M, MeshBuilder } from "@grotto/game/geometry/mesh.ts";
import { buildWalks } from "@grotto/game/geometry/walks.ts";
import { jointOf, deckAt, deckHit, landingRadius, walkProfile } from "@grotto/game/model/walk-profile.ts";

/** A short flight between a right angle and a tight switchback, like a stair climbing a cliff. */
function switchback(style: "path" | "deck", rise: number, rail = false) {
  const world = new World();
  const node = (id: string, x: number, z: number, y: number) => {
    const n: WalkNode = { id, x, z, y, pad: 0 };
    world.nodes.set(id, n);
    return n;
  };
  const edge = (a: WalkNode, b: WalkNode) => {
    const e: WalkEdge = { id: a.id + b.id, a: a.id, b: b.id, width: 1.1, style, rail };
    world.edges.set(e.id, e);
    return e;
  };
  const a = node("a", 12, 12, 3), b = node("b", 14, 12, 3 + rise);
  edge(node("start", 12, 9, a.y), a);
  const flight = edge(a, b);
  edge(b, node("end", 12, 16, b.y));
  world.rebuildCarving();
  const mesh = new MeshBuilder();
  buildWalks(world, mesh, { lights: [], foam: [] });
  return { world, a, b, flight, mesh };
}

for (const style of ["path", "deck"] as const) {
  test(`${style} stairs meet both angled landings, even when descending`, () => {
    for (const rise of [-1.2, 1.2]) {
      const { world, a, b, flight, mesh } = switchback(style, rise);
      const { s0, s1, yAt, stairs, steps } = walkProfile(world, flight, a, b);
      assert.ok(stairs && steps >= 6 && s1 - s0 > 0.85);
      assert.ok(landingRadius(world, b) < 0.7);
      assert.equal(yAt(s0), a.y);
      assert.equal(yAt(s1), b.y);
      assert.equal(deckAt(world, 13, 12), -Infinity, "no standing props on stairs");
      // Check the actual edge mesh, not just the virtual profile or adjacent platform.
      const owner = mesh.owners.indexOf(`w:e:${flight.id}`);
      const verts = mesh.idx.filter((_, i) => mesh.triOwner[Math.floor(i / 3)] === owner);
      for (const [d, y] of [[s0, a.y], [s1, b.y]]) {
        const ys = verts.filter(i => Math.abs(mesh.pos[3 * i] - a.x - d) < 0.025).map(i => mesh.pos[3 * i + 1]);
        assert.ok(Math.min(...ys) <= y - 0.01 && Math.max(...ys) >= y - 0.001, "flight meets landing");
        assert.ok(Math.max(...ys) <= y + 0.21, "at most one riser at either end");
      }
      if (style === "path") assert.ok(mesh.mat.every(m => m === M.stone));
      assert.ok(!verts.some(i => mesh.mat[i] === M.cloth), "no automatic rail even high above ground");
    }
    const { mesh, flight } = switchback(style, 1.2, true);
    const owner = mesh.owners.indexOf(`w:e:${flight.id}`);
    assert.ok(mesh.idx.some((v, i) => mesh.triOwner[Math.floor(i / 3)] === owner && mesh.mat[v] === M.cloth));
  });

  test(`${style} ramp, standing height and picking agree after landing trim`, () => {
    const { world, a, b, flight } = switchback(style, style === "path" ? 0.15 : 0.3);
    const { s0, s1, yAt, stairs } = walkProfile(world, flight, a, b);
    assert.ok(!stairs && s0 > 0 && s1 < 2);
    for (const d of [s0 + 0.18, 1, s1 - 0.18]) {
      const x = a.x + d, z = a.z;
      const hit = deckHit(world, { x, y: 10, z }, { x: 0, y: -1, z: 0 });
      assert.ok(hit && Math.abs(hit.y - yAt(d)) < 1e-6);
      assert.ok(Math.abs(deckAt(world, x, z) - yAt(d)) < 1e-6);
    }
  });
}


test("stone starts stepping above a 20% clear grade; timber keeps its ramp", () => {
  const world = new World();
  const a = { id: "a", x: 10, z: 10, y: 1, pad: 0 }, b = { ...a, id: "b", x: 15, y: 2 };
  const path: WalkEdge = { id: "path", a: a.id, b: b.id, style: "path", rail: false, width: 1.1 };
  world.nodes.set(a.id, a); world.nodes.set(b.id, b); world.edges.set(path.id, path);
  assert.equal(walkProfile(world, path, a, b).steps, 0);
  b.y += 0.05;
  assert.ok(walkProfile(world, path, a, b).steps > 1);
  assert.equal(walkProfile(world, { ...path, style: "deck" }, a, b).steps, 0);
  assert.equal(walkProfile(world, { ...path, style: "rope" }, a, b).steps, 0);
});

for (const pathFirst of [true, false]) for (const skew of [0, 2]) {
  test(`dock junction keeps timber with a stone branch (path first: ${pathFirst}, skew: ${skew})`, () => {
    const world = new World();
    world.heights.fill(8);
    const n = { id: "hub", x: 20, z: 20, y: 1.7, pad: 0 };
    world.nodes.set(n.id, n);
    const branch = { id: "branch", x: 20 + skew, z: 14, y: 2.85, pad: 0 };
    const path: WalkEdge = { id: "path", a: n.id, b: branch.id, width: 1.1, style: "path", rail: true };
    world.nodes.set(branch.id, branch);
    if (pathFirst) world.edges.set(path.id, path);
    for (const dx of [-4, 4]) {
      const id = `dock${dx}`;
      world.nodes.set(id, { ...n, id, x: n.x + dx });
      world.edges.set(id, { ...path, id, b: id, style: "deck" });
    }
    if (!pathFirst) world.edges.set(path.id, path);
    world.rebuildCarving();
    const mesh = new MeshBuilder(); buildWalks(world, mesh, { lights: [], foam: [] });
    const owner = mesh.owners.indexOf(`w:n:${n.id}`);
    const verts = mesh.idx.filter((_, i) => mesh.triOwner[Math.floor(i / 3)] === owner);
    assert.equal(jointOf(world, n), skew ? "landing" : "square");
    assert.ok(verts.some(i => mesh.mat[i] === M.plank));
    assert.ok(!verts.some(i => mesh.mat[i] === M.stone));
    assert.ok(verts.some(i => mesh.mat[i] === M.cloth), "rail follows outside of landing");
    assert.equal(deckAt(world, n.x, n.z), n.y);
    if (!skew) {
      const profile = walkProfile(world, path, n, branch);
      assert.ok(profile.stairs, "subtract the dock landing before measuring grade");
      assert.ok(Math.abs(profile.s0 - 0.54) < 1e-6);
      assert.ok(!verts.some(i => mesh.mat[i] === M.cloth && mesh.pos[i * 3 + 2] < n.z && Math.abs(mesh.pos[i * 3] - n.x) < 0.35));
    }
  });
}

test("grounded rope spans drop buried slats and follow rising ground with railings", () => {
  const w = new World(); w.heights.fill(8);
  const ground = w.height(16, 20);
  const a: WalkNode = { id: "a", x: 12, z: 20, y: ground + 0.2, pad: 0 };
  const b: WalkNode = { id: "b", x: 20, z: 20, y: ground + 0.2, pad: 0 };
  w.nodes.set(a.id, a); w.nodes.set(b.id, b);
  w.edges.set("bridge", { id: "bridge", a: a.id, b: b.id, width: 0.9, style: "rope", rail: false });
  const vertices = () => {
    const mb = new MeshBuilder(); buildWalks(w, mb, { lights: [], foam: [] });
    const pts: [number, number, number, number, number][] = [];
    for (let i = 0; i < mb.pos.length; i += 3) pts.push([mb.pos[i], mb.pos[i + 1], mb.pos[i + 2], mb.mat[i / 3], mb.col[i]]);
    return pts;
  };
  const slats = (pts: [number, number, number, number, number][]) =>
    pts.filter(([, , z, mat, red]) => Math.abs(z - 20) > 0.3 && Math.abs(z - 20) < 0.43 && mat === M.plank && red > 0.2);
  const grounded = vertices();
  assert.equal(slats(grounded).length, 0);
  assert.ok(grounded.some(([x, y, z]) => x > 15 && x < 17 && Math.abs(z - 20) > 0.3 && Math.abs(z - 20) < 0.55 && y > ground + 0.6));
  a.y += 2.4; b.y += 2.4;
  assert.ok(slats(vertices()).some(([x, y]) => x > 15 && x < 17 && y > ground + 1));
  b.y = ground + 0.2;
  const mixed = vertices();
  assert.ok(slats(mixed).some(([x, y]) => x > 13 && x < 15 && y > ground + 0.3));
  assert.equal(slats(mixed).some(([x]) => x > 19.5 && x < 19.9), false);
  a.y = b.y = ground + 0.2;
  for (let z = 18; z <= 21; z++) for (let x = 15; x <= 17; x++) w.setLevel(x, z, 12);
  const hill = vertices();
  assert.equal(slats(hill).some(([x]) => x > 15 && x < 17), false);
  assert.ok(hill.some(([x, y, z, mat]) => x > 15 && x < 17 && Math.abs(z - 20) > 0.3 && Math.abs(z - 20) < 0.5 && mat === M.cloth && y > w.height(x, z) + 0.7));
  w.heights.fill(8);
  const mid: WalkNode = { id: "mid", x: 16, z: 20, y: ground + 0.2, pad: 0 };
  w.nodes.set(mid.id, mid);
  w.edges.get("bridge")!.b = mid.id;
  w.edges.set("second", { id: "second", a: mid.id, b: b.id, width: 0.9, style: "rope", rail: false });
  assert.equal(vertices().some(([x, , z, mat, red]) => Math.abs(x - 16) < 0.25 && Math.abs(z - 20) < 0.25 && mat === M.plank && red > 0.2), false);
});

test("dock corner rails guard exposed edges and only exact tavern ties omit pier fittings", () => {
  const w = new World(); w.heights.fill(0);
  const nodeVertices = (id: string) => {
    const mb = new MeshBuilder(); buildWalks(w, mb, { lights: [], foam: [] });
    const pts: [number, number, number, number][] = [];
    mb.triOwner.forEach((owner, t) => {
      if (mb.owners[owner] !== `w:n:${id}`) return;
      for (const i of mb.idx.slice(3 * t, 3 * t + 3)) pts.push([mb.pos[3 * i], mb.pos[3 * i + 1], mb.pos[3 * i + 2], mb.mat[i]]);
    });
    return pts;
  };
  const corner: WalkNode = { id: "corner", x: 16, z: 20, y: DECK_Y, pad: 0 };
  w.nodes.set(corner.id, corner);
  const leg = (id: string, dx: number, dz: number, rise = 0) => {
    w.nodes.set(id, { id, x: corner.x + dx, z: corner.z + dz, y: DECK_Y + rise, pad: 0 });
    const e: WalkEdge = { id, a: id, b: corner.id, style: "deck", rail: true, width: 1.1 };
    w.edges.set(id, e);
    return e;
  };
  const rails = () => nodeVertices(corner.id).filter(([, , , mat]) => mat === M.cloth);
  const near = (pts: [number, number, number, number][], dx: number, dz: number) =>
    pts.some(([x, y, z]) => Math.hypot(x - corner.x - dx, z - corner.z - dz) < 0.1 && y > DECK_Y + 0.48);
  leg("east", 5, 0);
  const stairs = leg("stairs", 0, 5, 2.5);
  const outside = rails();
  assert.ok(near(outside, -0.53, 0) && near(outside, 0, -0.53) && near(outside, -0.53, -0.53));
  assert.ok(!near(outside, 0.53, 0) && !near(outside, 0, 0.53));
  stairs.rail = false;
  assert.equal(rails().length, 0);
  stairs.rail = true;
  corner.pad = 1.5;
  assert.ok(near(rails(), -1.46, -1.46));
  corner.pad = 0;
  w.nodes.get("stairs")!.x -= 4;
  assert.ok(rails().length > 0);
  const hull = { id: "hull", type: "hull" as const, x: 24, z: 24, rot: 0, seed: 7 };
  w.props.set(hull.id, hull);
  w.edges.clear(); w.nodes.clear();
  Object.assign(corner, hullAccess(w, hull).landing);
  w.nodes.set(corner.id, corner);
  leg("approach", -5, 0);
  assert.equal(nodeVertices(corner.id).length, 0);
  corner.z += 0.2;
  assert.ok(nodeVertices(corner.id).length > 0);
});
