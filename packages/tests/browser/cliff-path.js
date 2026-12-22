(async () => {
  const { N } = await import('/src/model/world.ts');
  const { app, tools, ui, world, camera, controls, renderer } = window.__grotto;
  const { RES, GRID } = await import('/src/scene/terrain.ts');
  const canvas = renderer.domElement, results = [];
  const ok = (name, pass) => { if (!pass) throw new Error(name); results.push('PASS ' + name); };
  const press = label => [...ui.panel.querySelectorAll('button')].find(b => b.textContent.trim() === label).click();
  const aim = (x, z) => {
    const p = camera.position.clone().set(x, Math.max(0.2, world.height(x, z)), z).project(camera);
    const r = canvas.getBoundingClientRect();
    return { clientX: r.left + (1 + p.x) * r.width / 2, clientY: r.top + (1 - p.y) * r.height / 2 };
  };
  const pointer = (type, p) => canvas.dispatchEvent(new PointerEvent(type, { ...p, pointerId: 1, button: 0, buttons: type === 'pointerup' ? 0 : 1, bubbles: true }));
  const click = p => { for (const type of ['pointermove', 'pointerdown', 'pointerup']) pointer(type, p); };
  // A raised shoulder along the north bank. Drag from low ground onto the lip, then climb away from it.
  world.clear(); world.heights.fill(9);
  for (let z = 0; z < N; z++) for (let x = 0; x < N; x++) {
    if (z >= 27) world.setLevel(x, z, 0);
    else if (z < 19 || (x >= 18 && z < 21)) world.setLevel(x, z, 14);
  }
  app.markAll(); app.update(0);
  camera.position.set(20, 24, 26); controls.target.set(20, 2, 22); controls.update(); camera.updateMatrixWorld();
  document.querySelector('#toolbar [aria-label=Walkways]').click();
  ok('Walkways opens the shared tool', tools.tool === 'walk' && ui.panel.querySelector('h2').textContent === 'Walkways');
  press('Cliff path');
  ok('grade, height and landings are automatic', !/Grade|Height|Landing/.test(ui.panel.textContent));
  press('Rope rail');
  ok('cliff path and rails are armed together', tools.walkRail && tools.walkStyle === 'path');
  const start = aim(15, 20.5), end = aim(23, 20.5), hill = world.height(22, 20.5);
  const drag = () => { pointer('pointermove', start); pointer('pointerdown', start); pointer('pointermove', end); };
  drag();
  ok('a valid drag previews the whole shelf before committing', tools.ghost.visible && tools.ghost.geometry.getAttribute('position').count > 100 && !world.edges.size);
  pointer('pointercancel', end);
  ok('cancel leaves the cliff untouched', !world.edges.size && !tools.chain && world.height(22, 20.5) === hill);
  drag(); pointer('pointerup', end); app.update(0);
  const edge = [...world.edges.values()][0];
  ok('drag lays one railed stone path at the starting height', world.edges.size === 1 && edge.style === 'path' && edge.rail && world.nodes.get(edge.a).y === world.nodes.get(edge.b).y);
  const cut = world.height(22, 20.5);
  ok('carving reaches the terrain mesh', hill - cut > 1 && Math.abs(app.d.terrain.mesh.geometry.getAttribute('position').getY(20.5 * RES * GRID + 22 * RES) - cut) < 0.02);
  ok('stone belongs to the selectable edge', app.structures.userData.owners.includes(`w:e:${edge.id}`));
  tools.endChain(); ui.undo(); app.update(0);
  ok('undo restores rock as well as the walkway graph', !world.edges.size && world.height(22, 20.5) === hill);
  ui.redo(); app.update(0);
  ok('redo recuts the shelf', world.edges.get(edge.id)?.rail && world.height(22, 20.5) === cut);
  click(aim(15, 24));
  const water = aim(15, 28);
  pointer('pointermove', water);
  ok('open water previews as invalid', tools.ghostBad.visible && !tools.ghost.visible);
  click(water); app.update(0);
  ok('rejected span leaves no posts or cuts', world.nodes.size === 2 && world.edges.size === 1 && world.height(22, 20.5) === cut);
  ok('water rejection recommends a dock', document.querySelector('#toast').textContent.includes('dock'));
  ok('rejection keeps the starting point for a retry', tools.chain && Math.abs(tools.chain.x - 15) < 0.1);
  tools.endChain(); click(water);
  ok('a stone path cannot start on water', !tools.chain && !app.edits.active);
  press('Deck');
  click(aim(15, 28)); click(aim(21, 28)); tools.endChain(); app.update(0);
  ok('deck placement also honors rail choice', [...world.edges.values()].some(e => e.style === 'deck' && e.rail));
  press('Cliff path');
  click(aim(23, 20.5));
  const top = aim(27, 19);
  pointer('pointermove', top);
  ok('turning inland automatically previews a climb', tools.ghost.visible && !tools.ghostBad.visible);
  click(top); tools.endChain(); app.update(0);
  const climb = [...world.edges.values()].find(e => e.style === 'path' && Math.abs(world.nodes.get(e.a).y - world.nodes.get(e.b).y) > 2);
  ok('clicking the shelf end builds a connected stair', climb && [climb.a, climb.b].includes(edge.b));
  tools.setTool('select'); tools.select({kind: 'edge', id: climb.id});
  const revision = world.pathRevision;
  press('None'); app.update(0);
  ok('the path inspector removes rails without recutting the hillside', !world.edges.get(climb.id).rail && world.pathRevision === revision);
  ui.undo(); app.update(0);
  ok('undo restores the stair rails', world.edges.get(climb.id).rail);
  ui.redo(); app.update(0);
  ok('redo removes only the stair rails', !world.edges.get(climb.id).rail && world.edges.get(edge.id).rail);
  // Recreate the timber flight by the starter lighthouse, including its old inline post.
  tools.setTool('select'); app.starter(); app.update(0);
  const a = app.ops.addNode(3, 44.5, 6.7), mid = app.ops.addNode(3, 45.5, 6.2), b = app.ops.addNode(3, 48, 4.4);
  const upper = app.ops.addEdge(a, mid, 'deck', 1.1, true), lower = app.ops.addEdge(mid, b, 'deck', 1.1, true);
  app.markAll(); app.update(0);
  const { platformOutline } = await import('/src/model/walk-profile.ts');
  for (const e of [lower, upper]) {
    tools.select({ kind: 'edge', id: e.id }); press('Cliff path'); app.update(0);
    ok('converting the ' + (e === lower ? 'lower' : 'upper') + ' flight keeps rails and skips the inline platform',
      world.edges.get(e.id)?.style === 'path' && world.edges.get(e.id)?.rail && !platformOutline(world, mid));
  }
  ui.undo(); app.update(0);
  ok('undo affects only the last flight', world.edges.get(upper.id)?.style === 'deck' && world.edges.get(lower.id)?.style === 'path');
  ui.redo(); app.update(0);
  ok('redo restores the through stair', world.edges.get(upper.id)?.style === 'path' && !platformOutline(world, mid));
  ui.undo(); ui.undo(); app.update(0);
  ok('both flights are timber before extending the lower turn', world.edges.get(lower.id)?.style === 'deck' && world.edges.get(upper.id)?.style === 'deck');
  tools.select({ kind: 'edge', id: lower.id });
  press('Apply to run (2)'); press('None'); app.update(0);
  ok('Apply to run updates rails across both connected flights in one edit', !world.edges.get(lower.id)?.rail && !world.edges.get(upper.id)?.rail);
  ui.undo(); app.update(0);
  ok('one undo restores rails across the whole run', world.edges.get(lower.id)?.rail && world.edges.get(upper.id)?.rail);
  tools.setTool('walk'); tools.walkStyle = 'deck'; tools.walkLift = 0;
  camera.position.set(7, 21, 55); controls.target.set(4, 2, 49); controls.update(); camera.updateMatrixWorld();
  const count = world.edges.size;
  click(aim(5, 51)); click(aim(3, 48)); tools.endChain(); app.update(0);
  ok('connect uphill into the lighthouse turn without a manual height adjustment', world.edges.size > count && world.nodes.get(b.id).y > b.y);
  ui.undo(); ok('undo restores the prior incline', world.edges.size === count && world.nodes.get(b.id).y === b.y);
  return results.join('\n');
})()
