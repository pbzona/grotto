(async () => {
  const { World } = await import('/src/model/world.ts');
  const { MeshBuilder, M } = await import('/src/geometry/mesh.ts');
  const { buildWalks } = await import('/src/geometry/walks.ts');
  const w = new World(); w.heights.fill(8);
  const ground = w.height(16, 20);
  const a = { id: 'a', x: 12, z: 20, y: ground + 0.2, pad: 0 };
  const b = { id: 'b', x: 20, z: 20, y: ground + 0.2, pad: 0 };
  w.nodes.set(a.id, a); w.nodes.set(b.id, b);
  w.edges.set('bridge', { id: 'bridge', a: a.id, b: b.id, width: 0.9, style: 'rope', rail: false });
  const vertices = () => {
    const mb = new MeshBuilder(); buildWalks(w, mb, { lights: [], foam: [] });
    const pts = [];
    for (let i = 0; i < mb.pos.length; i += 3) pts.push([mb.pos[i], mb.pos[i + 1], mb.pos[i + 2], mb.mat[i / 3], mb.col[i]]);
    return pts;
  };
  const slats = pts => pts.filter(([x, , z, mat, red]) => Math.abs(z - 20) > 0.3 && Math.abs(z - 20) < 0.43 && mat === M.plank && red > 0.2);
  const grounded = vertices();
  if (slats(grounded).length) throw new Error('rope slats sink into flat ground');
  if (!grounded.some(([x, y, z]) => x > 15 && x < 17 && Math.abs(z - 20) > 0.3 && Math.abs(z - 20) < 0.55 && y > ground + 0.6)) throw new Error('grounded rope run has no visible railing');
  a.y += 2.4; b.y += 2.4;
  const raised = vertices();
  if (!slats(raised).some(([x, y]) => x > 15 && x < 17 && y > ground + 1)) throw new Error('suspended rope span lost its slats');
  b.y = ground + 0.2;
  const mixed = vertices();
  if (!slats(mixed).some(([x, y]) => x > 13 && x < 15 && y > ground + 0.3)) throw new Error('mixed rope span lost its floating slats');
  if (slats(mixed).some(([x]) => x > 19.5 && x < 19.9)) throw new Error('mixed rope span buries slats at the ground end');
  a.y = b.y = ground + 0.2;
  for (let z = 18; z <= 21; z++) for (let x = 15; x <= 17; x++) w.setLevel(x, z, 12);
  const hill = vertices();
  if (slats(hill).some(([x]) => x > 15 && x < 17)) throw new Error('rope slats cut through a rise between posts');
  if (!hill.some(([x, y, z, mat]) => x > 15 && x < 17 && Math.abs(z - 20) > 0.3 && Math.abs(z - 20) < 0.5 && mat === M.cloth && y > w.height(x, z) + 0.7)) throw new Error('rope rail does not clear the rising ground');
  w.heights.fill(8);
  const mid = { id: 'mid', x: 16, z: 20, y: ground + 0.2, pad: 0 };
  w.nodes.set(mid.id, mid);
  w.edges.get('bridge').b = mid.id;
  w.edges.set('second', { id: 'second', a: mid.id, b: b.id, width: 0.9, style: 'rope', rail: false });
  const junction = vertices();
  if (junction.some(([x, , z, mat, red]) => Math.abs(x - 16) < 0.25 && Math.abs(z - 20) < 0.25 && mat === M.plank && red > 0.2)) throw new Error('ground-level rope junction still has a buried landing');
  // a long span at dock height over open water: nothing hung between the posts reaches the sea
  const { WATER_Y, DECK_Y } = await import('/src/model/world.ts');
  w.heights.fill(0); w.nodes.delete(mid.id); w.edges.delete('second'); w.edges.get('bridge').b = b.id;
  a.x = 6; b.x = 22; a.y = b.y = DECK_Y;
  const hung = pts => pts.filter(([x, , z, mat, red]) => x > 6.5 && x < 21.5 && (mat === M.cloth || mat === M.plank && red > 0.2));
  const low = pts => Math.min(...hung(pts).map(p => p[1]));
  const long = vertices();
  if (w.height(14, 20) > WATER_Y - 0.5) throw new Error('test seabed is not under water');
  if (!slats(long).some(([x]) => x > 13 && x < 15)) throw new Error('long rope span lost its slats over water');
  if (low(long) < WATER_Y + 0.15) throw new Error(`long rope span dips to ${low(long).toFixed(2)}, the sea is at ${WATER_Y}`);
  b.x = 11;
  if (low(vertices()) > DECK_Y - 0.3) throw new Error('short rope span no longer sags');
  a.x = 6; b.x = 22; b.y = DECK_Y + 5;
  if (low(vertices()) < WATER_Y + 0.15) throw new Error('rope span climbing from a dock dips into the sea');
  // A post set back from a cliff should not leave a missing strip of boards.
  const { buildWalkPreview } = await import('/src/geometry/walks.ts');
  const empty = new World();
  for (const [dz, width, right] of [[0, 0.9, 13], [6, 1.7, 10]]) {
    w.heights.fill(2);
    for (let i = 0; i < 54; i++) for (let j = 0; j < 54; j++) if (i < 16 || i >= 24) w.setLevel(i, j, i < 16 ? 13 : right);
    a.x = 14; a.y = 4.2; b.x = 26; b.z = 20 + dz; b.y = w.height(b.x, b.z) + 0.2;
    w.edges.get('bridge').width = width;
    const mesh = new MeshBuilder(), preview = new MeshBuilder();
    buildWalks(w, mesh, { lights: [], foam: [] }); buildWalkPreview(empty, w, preview);
    if (mesh.pos.length !== preview.pos.length || mesh.pos.some((p, i) => p !== preview.pos[i])) throw new Error('bridge preview differs from built span');
    const length = Math.hypot(12, dz), boards = [[length, length]];
    for (let i = 0; i < mesh.pos.length; i += 3) {
      const [x, y, z] = mesh.pos.slice(i, i + 3), mat = mesh.mat[i / 3];
      const board = mat === M.plank && mesh.col[i] > 0.2;
      if ((board || mat === M.cloth) && y <= w.height(x, z)) throw new Error(`buried rope or plank at ${x},${z}`);
    }
    // Project triangle intervals, not individual vertices: the bank boards are wider.
    for (let i = 0; i < mesh.idx.length; i += 3) {
      const k = mesh.idx[i];
      if (mesh.mat[k] !== M.plank || mesh.col[3 * k] <= 0.2) continue;
      const ds = mesh.idx.slice(i, i + 3).map(v => ((mesh.pos[v * 3] - a.x) * 12 + (mesh.pos[v * 3 + 2] - a.z) * dz) / length);
      boards.push([Math.min(...ds), Math.max(...ds)]);
    }
    let reach = 0;
    for (const [lo, hi] of boards.sort((u, v) => u[0] - v[0])) {
      if (lo - reach > 0.11) throw new Error(`missing boards between ${reach} and ${lo}`);
      reach = Math.max(reach, hi);
    }
  }
  w.heights.fill(0);
  // Sample only the landing mesh, not the rail ends already supplied by each span.
  const nodeVertices = id => {
    const mb = new MeshBuilder(); buildWalks(w, mb, { lights: [], foam: [] });
    const pts = [];
    mb.triOwner.forEach((owner, t) => {
      if (mb.owners[owner] !== `w:n:${id}`) return;
      for (const i of mb.idx.slice(3 * t, 3 * t + 3)) pts.push([mb.pos[3 * i], mb.pos[3 * i + 1], mb.pos[3 * i + 2], mb.mat[i]]);
    });
    return pts;
  };
  w.edges.clear(); w.nodes.clear();
  const corner = { id: 'corner', x: 16, z: 20, y: DECK_Y, pad: 0 };
  w.nodes.set(corner.id, corner);
  const leg = (id, dx, dz, rise = 0) => {
    w.nodes.set(id, { id, x: corner.x + dx, z: corner.z + dz, y: DECK_Y + rise, pad: 0 });
    const e = { id, a: id, b: corner.id, style: 'deck', rail: true, width: 1.1 };
    w.edges.set(id, e);
    return e;
  };
  const rails = () => nodeVertices(corner.id).filter(([, , , mat]) => mat === M.cloth);
  const near = (pts, dx, dz) => pts.some(([x, y, z]) => Math.hypot(x - corner.x - dx, z - corner.z - dz) < 0.1 && y > DECK_Y + 0.48);
  leg('east', 5, 0);
  const stairs = leg('stairs', 0, 5, 2.5);
  const outside = rails();
  if (!near(outside, -0.53, 0) || !near(outside, 0, -0.53) || !near(outside, -0.53, -0.53)) throw new Error('missing outside L between deck and stair rails');
  if (near(outside, 0.53, 0) || near(outside, 0, 0.53)) throw new Error('landing rails obstruct a span');
  stairs.rail = false;
  if (rails().length) throw new Error('landing rails extend onto an unrailed branch');
  stairs.rail = true;
  corner.pad = 1.5;
  if (!near(rails(), -1.46, -1.46)) throw new Error('rails cut across the enlarged pad');
  corner.pad = 0;
  w.nodes.get('stairs').x -= 4;
  if (!rails().length) throw new Error('mitred bend missing outer rails');
  w.nodes.get('stairs').x += 4;
  const west = leg('west', -5, 0);
  stairs.rail = false;
  const tee = rails();
  if (!near(tee, 0, -0.53) || near(tee, 0, 0.53)) throw new Error('T junction must rail only the exposed side');
  west.style = 'path';
  if (!near(rails(), 0, -0.53) || near(rails(), 0, 0.53)) throw new Error('mixed rails must leave the branch open');

  const { hullAccess } = await import('/src/model/hull-access.ts');
  const hull = { id: 'hull', type: 'hull', x: 24, z: 24, rot: 0, seed: 7 };
  w.props.set(hull.id, hull);
  w.edges.clear(); w.nodes.clear();
  Object.assign(corner, hullAccess(w, hull).landing);
  w.nodes.set(corner.id, corner);
  leg('approach', -5, 0);
  if (nodeVertices(corner.id).length) throw new Error('tavern landing still has pier-end fittings');
  corner.z += 0.2;
  if (!nodeVertices(corner.id).length) throw new Error('nearby independent pier lost its fittings');
  return 'PASS rope bridge planks and cables clear both banks in preview and placement\nPASS long rope span stays clear of the water\nPASS grounded rope span has railings without buried decking\nPASS suspended rope span keeps its deck\nPASS mixed span changes from decking to ground-level railing\nPASS rail follows ground rising between posts\nPASS ground-level rope junction has no landing\nPASS dock rails follow exposed corners, bends, pads and junctions\nPASS only exact tavern ties suppress pier fittings';
})()
