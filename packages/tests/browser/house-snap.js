(async () => {
  const { N } = await import('/src/model/world.ts');
  const { app, tools, ui, world, camera, controls, renderer } = window.__grotto;
  const { houseLayout, villagerHomes } = await import('/src/model/house-model.ts');
  const { jointOf, deckAt } = await import('/src/model/walk-profile.ts');
  const canvas = renderer.domElement, results = [];
  const ok = (name, pass) => { if (!pass) throw new Error(name); results.push('PASS ' + name); };
  const aim = (x, z) => {
    const p = camera.position.clone().set(x, world.height(x, z), z).project(camera);
    const r = canvas.getBoundingClientRect();
    return { clientX: r.left + (1 + p.x) * r.width / 2, clientY: r.top + (1 - p.y) * r.height / 2 };
  };
  const pointer = (type, p, extra = {}) => canvas.dispatchEvent(new PointerEvent(type, { ...p, pointerType: 'mouse', pointerId: 1, button: 0, buttons: type === 'pointerup' ? 0 : 1, bubbles: true, ...extra }));
  const click = (p, extra) => { for (const type of ['pointermove', 'pointerdown', 'pointerup']) pointer(type, p, extra); };
  const mod = (meta, down) => window.dispatchEvent(new KeyboardEvent(down ? 'keydown' : 'keyup', { key: meta ? 'Meta' : 'Control', metaKey: meta && down, ctrlKey: !meta && down }));
  world.clear(); world.heights.fill(9);
  for (let x = 0; x < N; x++) for (let z = 0; z < 20; z++) world.setLevel(x, z, 14);
  const a = app.addNode(12, 20, 2.12), b = app.addNode(24, 20, 2.12);
  app.addEdge(a, b, 'path', 1.1, true);
  app.markAll(); app.update(0);
  camera.position.set(18, 29, 26); controls.target.set(18, 3, 19); controls.update(); camera.updateMatrixWorld();
  tools.setTool('house');
  const cursor = aim(18, 17.5), before = JSON.stringify(world.save()), hill = world.height(18, 18);
  pointer('pointermove', cursor);
  ok('house previews a real mid-path connection', tools.snapped && tools.ghost.visible);
  for (const meta of [true, false]) {
    mod(meta, true); ok('modifier releases the magnet at rest', !tools.snapped);
    mod(meta, false); ok('releasing modifier restores the magnet', tools.snapped);
  }
  pointer('pointerdown', cursor); pointer('pointercancel', cursor);
  ok('preview and cancellation leave cliff and path alone', JSON.stringify(world.save()) === before && world.height(18, 18) === hill);
  click(cursor, { metaKey: true }); app.update(0);
  ok('Cmd-click leaves the original span whole', world.houses.size === 1 && world.edges.size === 1 && !villagerHomes(world).length);
  ui.undo(); app.update(0);
  click(cursor); app.update(0);
  const h = [...world.houses.values()][0], home = villagerHomes(world)[0], door = world.nodes.get(home?.node);
  ok('a single click creates a connected home and junction', h && home?.house === h.id && world.edges.size === 2 && jointOf(world, door) === 'threshold');
  const layout = houseLayout(world, h);
  ok('one doorway is level with the path and its walkable apron', layout.bays.filter(b => b.kind === 'door').length === 1 && layout.base === door.y && Math.abs(deckAt(world, door.x, door.z - 0.57) - door.y) < 1e-5);
  ok('the floor sits on a local cut, not the clifftop', h.benchY === 2.12 && world.height(18, 18) < 2 && world.uncutHeight(18, 18) === hill && world.height(15, 18) === hill);
  ui.undo(); app.update(0);
  ok('undo removes the door junction and terrace in one step', before === JSON.stringify(world.save()) && world.height(18, 18) === hill);
  ui.redo(); app.update(0);
  ok('redo restores the home and its connection', villagerHomes(world)[0]?.node === door.id && world.height(18, 18) < 2);
  tools.setTool('walk');
  const wall = aim(h.volumes[0].x1 + 1, 17.9);
  pointer('pointermove', wall); ok('walkway finds the nearby wall', tools.snapped);
  mod(false, true); ok('Ctrl disables wall snapping without moving', !tools.snapped);
  mod(false, false); ok('releasing Ctrl restores the door target', tools.snapped);
  tools.setTool('select');

  const { World, newVolume, DECK_Y } = await import('/src/model/world.ts');
  const { WorldOps } = await import('/src/model/world-ops.ts');
  const { makeHouse } = await import('/src/model/house-model.ts');
  const { MeshBuilder } = await import('/src/geometry/mesh.ts');
  const { buildWalkPreview, buildWalks } = await import('/src/geometry/walks.ts');
  const { walkProfile } = await import('/src/model/walk-profile.ts');
  for (const rise of [0, 3]) {
    const w = new World(), ops = new WorldOps(w);
    const end = ops.addNode(12, 14.6, DECK_Y), start = ops.addNode(17, 14.6 + rise, DECK_Y + 1);
    const edge = ops.addEdge(start, end, 'deck', 1.1, true);
    const house = makeHouse('cottage', 0.3, [newVolume(10, 10, 14, 14)]);
    const preview = ops.previewHouse(house, true);
    if (!preview.ok || !preview.value.dock) throw new Error('failed to snap cottage onto pier');
    const next = preview.value.world, ghost = new MeshBuilder(), mesh = new MeshBuilder();
    buildWalkPreview(w, next, ghost);
    buildWalks(next, mesh, { lights: [], foam: [] });
    const points = new Set();
    mesh.triOwner.forEach((owner, i) => {
      if (mesh.owners[owner] === `w:n:${end.id}`) for (let j = 0; j < 3; j++) points.add(mesh.idx[3 * i + j]);
    });
    const apron = [...points].sort((a, b) => a - b).map(i => mesh.pos.slice(3 * i, 3 * i + 3));
    const label = rise ? 'diagonal' : 'parallel';
    ok(`${label} door preview matches the supported apron`, apron.length && apron.flat().every((v, i) => v === ghost.pos[i]) && ghost.pos.length === apron.length * 3);
    const len = Math.hypot(5, rise), { s0 } = walkProfile(next, edge, end, start);
    const boards = apron.filter(([, y]) => y > end.y - 0.04);
    ok(`${label} planks are level and stop at the approach`, boards.length && boards.every(([x, y, z]) =>
      Math.abs(y - (end.y - 0.012)) < 1e-6 && z >= 14 - 1e-6 && (x - end.x) * 5 + (z - end.z) * rise <= s0 * len + 1e-6));
    ok(`${label} sill has a pile below the outer corner`, apron.some(([x, y, z]) => x < 12 && y < end.y - 0.5 && z < 14.3));
  }
  world.clear(); world.heights.fill(4);
  const tip = app.addNode(20, 22, DECK_Y);
  app.addEdge(app.addNode(15, 20, DECK_Y), tip);
  app.markAll(); app.update(0);
  camera.position.set(16, 9, 35); controls.target.set(18.5, DECK_Y, 21); controls.update(); camera.updateMatrixWorld();
  tools.setTool('house');
  const spot = aim(22, 23), original = JSON.stringify(world.save());
  pointer('pointermove', spot);
  ok('an oblique pier arms the automatic bearing', tools.ghost.visible && tools.snapped);
  pointer('pointerdown', spot); pointer('pointercancel', spot);
  ok('cancel leaves the angled pier alone', JSON.stringify(world.save()) === original);
  click(spot); app.update(0);
  const angled = [...world.houses.values()][0];
  ok('the cottage follows the exact pier angle', Math.abs(angled?.frame?.rot - Math.atan2(2, 5)) < 1e-6 && villagerHomes(world)[0]?.node === tip.id);
  tools.setTool('select'); tools.select({kind:'house', id:angled.id, vi:0});
  tools.rotate(); app.update(0);
  const turned = world.houses.get(angled.id);
  ok('turning the cottage carries its doorway', Math.abs(turned.frame.rot - angled.frame.rot - Math.PI / 12) < 1e-6 && villagerHomes(world)[0]?.node === tip.id);
  ui.undo(); app.update(0);
  ok('undo restores the pier end', world.nodes.get(tip.id).x === 20 && world.houses.get(angled.id).frame.rot === angled.frame.rot);
  ui.redo(); app.update(0);
  ok('redo restores the new bearing', world.houses.get(angled.id).frame.rot === turned.frame.rot);
  return results.join('\n');
})()
