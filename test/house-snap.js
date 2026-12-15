(async () => {
  const { N } = await import('/src/world.ts');
  const { app, tools, ui, world, camera, controls, renderer } = window.__grotto;
  const { houseLayout, villagerHomes } = await import('/src/house-model.ts');
  const { jointOf, deckAt } = await import('/src/walks.ts');
  const canvas = renderer.domElement, results = [];
  const ok = (name, pass) => { if (!pass) throw new Error(name); results.push('PASS ' + name); };
  const aim = (x, z) => {
    const p = camera.position.clone().set(x, world.height(x, z), z).project(camera);
    const r = canvas.getBoundingClientRect();
    return { clientX: r.left + (1 + p.x) * r.width / 2, clientY: r.top + (1 - p.y) * r.height / 2 };
  };
  const pointer = (type, p, extra = {}) => canvas.dispatchEvent(new PointerEvent(type, { ...p, pointerId: 2, button: 0, buttons: type === 'pointerup' ? 0 : 1, bubbles: true, ...extra }));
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
  return results.join('\n');
})()
