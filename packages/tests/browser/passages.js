(async () => {
  const { app, tools, world: w, camera, controls, renderer } = window.__grotto;
  const { newVolume } = await import('/src/model/world.ts');
  const { makeHouse } = await import('/src/model/house-model.ts');
  const { deckAt } = await import('/src/model/walk-profile.ts');
  const { passages } = await import('/src/model/passages.ts');
  const results = [], canvas = renderer.domElement;
  const ok = (name, pass) => { if (!pass) throw new Error(name); results.push('PASS ' + name); };
  const save = () => JSON.stringify(w.save());
  const house = () => w.houses.get('court');
  const cut = () => passages(w, house()).get(1);
  const draw = () => app.update(0);
  const pointer = (type, x, y, z) => {
    const p = camera.position.clone().set(x, y, z).project(camera), r = canvas.getBoundingClientRect();
    canvas.dispatchEvent(new PointerEvent(type, {
      clientX: r.left + (1 + p.x) * r.width / 2, clientY: r.top + (1 - p.y) * r.height / 2,
      pointerId: 1, pointerType: 'mouse', button: 0, buttons: type === 'pointerup' || type === 'pointercancel' ? 0 : 1, bubbles: true,
    }));
  };
  function reset(floors, wing = true) {
    tools.setTool('select'); tools.select(null);
    w.clear(); w.heights.fill(8);
    const volumes = [newVolume(20, 16, 24, 19, floors, 'gable')];
    if (wing) volumes.push({ ...newVolume(21, 19, 23, 22, floors, 'gable'), wing: true });
    w.houses.set('court', makeHouse('court', 0.42, volumes));
    app.markAll(); draw();
    camera.position.set(22, 18, 31); controls.target.set(22, 1.5, 20); controls.update(); camera.updateMatrixWorld();
  }
  // Test the merged scene, including foundations owned by the parent volume. A wall can
  // span a whole opening without a single vertex inside it, so intersect full triangles.
  function intersects(owner, min, max) {
    const { geometry, userData: { owners, triOwner } } = app.structures;
    const box = geometry.boundingBox.clone(), pos = geometry.attributes.position;
    box.min.set(...min); box.max.set(...max);
    const tri = { a: camera.position.clone(), b: camera.position.clone(), c: camera.position.clone() };
    for (let i = 0; i < triOwner.length; i++) {
      if (!owners[triOwner[i]]?.startsWith(owner)) continue;
      tri.a.fromBufferAttribute(pos, geometry.index.getX(i * 3));
      tri.b.fromBufferAttribute(pos, geometry.index.getX(i * 3 + 1));
      tri.c.fromBufferAttribute(pos, geometry.index.getX(i * 3 + 2));
      if (box.intersectsTriangle(tri)) return true;
    }
    return false;
  }
  const closed = () => intersects('h:court:1', [20.8, 2, 20.35], [21.2, 2.5, 20.65]);
  function opening(label) {
    const wing = house().volumes[1];
    if (!wing) throw new Error(`${label}: expected a wing`);
    const x = (wing.x0 + wing.x1) / 2;
    const p = cut(), e = [...w.edges.values()][0], y = deckAt(w, x, 20.5);
    ok(`${label}: one uninterrupted walk with full headroom`, w.edges.size === 1 && w.nodes.size === 2 &&
      Number.isFinite(y) && p?.edge === e.id && p.alongX && p.lo <= 20.5 - e.width / 2 && p.hi >= 20.5 + e.width / 2 && p.ceiling >= y + 1.3 - 1e-5);
    ok(`${label}: no house triangle blocks the walk`, !intersects('h:court:',
      [wing.x0 - 0.25, y + 0.005, p.lo + 0.005], [wing.x1 + 0.25, p.ceiling - 0.005, p.hi - 0.005]));
    ok(`${label}: walk remains underfoot and pickable`, intersects(`w:e:${e.id}`, [x - 0.1, y - 0.04, 20.4], [x + 0.1, y + 0.04, 20.6]));
    ok(`${label}: wing still covers the walk`, intersects('h:court:1', [x - 0.1, p.ceiling - 0.01, 20.4], [x + 0.1, 6, 20.6]));
  }
  function dragWalk(style, valid = true) {
    tools.setTool('walk'); tools.walkStyle = style;
    const before = save();
    pointer('pointermove', 16, 1.5, 20.5); pointer('pointerdown', 16, 1.5, 20.5);
    pointer('pointermove', 27, 1.5, 20.5);
    ok(`${style}: ${valid ? 'valid' : 'rejected'} ghost leaves live world alone`,
      tools.ghost.visible === valid && tools.ghostBad.visible !== valid && save() === before);
    if (valid && house().volumes[1]) {
      const markers = tools.foot.geometry.attributes.position;
      const portal = x => {
        for (let i = 0; i < markers.count; i++) if (Math.abs(markers.getX(i) - x) < 0.04 && markers.getY(i) > 2.8) return true;
        return false;
      };
      ok(`${style}: ghost marks both openings`, tools.foot.visible && portal(21) && portal(23));
    }
    pointer('pointerup', 27, 1.5, 20.5); tools.setTool('select'); draw();
    ok(`${style}: release agrees with preview`, valid ? [...w.edges.values()][0]?.style === style : save() === before);
  }

  reset(2);
  const before = save();
  ok('uncut wing has a solid wall', closed());
  dragWalk('rope', false);
  dragWalk('deck');
  opening('deck through existing wing');
  ok('upper room remains over both openings', [21, 23].every(x =>
    intersects('h:court:1', [x - 0.15, 3.4, 20.3], [x + 0.15, 3.7, 20.7])));
  const initial = cut(), edge = initial.edge, narrowMesh = app.houseCache.get('court').part;
  app.begin(true);
  const wider = app.ops.editEdge(edge, { width: 1.6 });
  if (!wider.ok) throw new Error(wider.why);
  app.recordChange(wider.change); app.commit(); draw();
  ok('wider span with both ends far away refreshes the house mesh',
    app.houseCache.get('court').part !== narrowMesh && cut().lo < initial.lo && cut().hi > initial.hi);
  opening('widened deck');
  const wide = save();
  app.begin(true); app.recordChange(app.ops.removeEdge(edge)); app.commit(); draw();
  ok('removing a distant-ended span rebuilds the solid wing', !cut() && closed() && save() === before);
  app.undo(); draw();
  ok('undo restores the widened crossing', save() === wide);
  opening('undo');
  app.redo(); draw();
  ok('redo closes the wing', !cut() && closed());

  reset(1);
  dragWalk('path');
  opening('stone path through one-storey wing');
  ok('a covered path does not add another storey', house().volumes[1].floors === 1);

  reset(2, false);
  dragWalk('deck');
  const deckOnly = save();
  tools.select({ kind: 'house', id: 'court', vi: 0 });
  function pullWing(end) {
    tools.revealFor(0);
    const handle = tools.handles.children.find(m => m.userData.handle?.t === 'seg' && m.userData.handle.a === 21);
    if (!handle) throw new Error('No wing handle');
    const { x, y, z } = handle.position;
    pointer('pointermove', x, y, z);
    ok('wing handle highlights without a tooltip', tools.layer.hot === handle && tools.handleLabel.hidden);
    const toast = document.querySelector('#toast').textContent;
    pointer('pointerdown', x, y, z);
    for (const depth of [0.5, 1.5, 3]) pointer('pointermove', x, y, 19 + depth);
    ok('crossing the walk stays quiet', document.querySelector('#toast').textContent === toast);
    draw(); opening('wing drag preview');
    pointer(end, x, y, 22); draw();
  }
  pullWing('pointercancel');
  ok('cancel restores the existing deck and parent', save() === deckOnly);
  pullWing('pointerup');
  ok('dragging past partial overlap commits a real wing', house().volumes[1]?.wing && house().volumes[1].z1 === 22);
  opening('wing pulled over deck');
  app.undo(); draw();
  ok('one undo removes only the new wing', save() === deckOnly);
  app.redo(); draw();
  opening('redone wing');
  w.load(JSON.parse(save())); app.markAll(); draw();
  opening('reloaded wing');
  // A front-door snap splits the straight walk into two spans. Pull the
  // centre handle across the actual door, not a detached span beside the house.
  for (const style of ['path', 'deck']) {
    reset(2, false); w.houses.clear();
    const y = style === 'path' ? 1.62 : 1.7;
    app.ops.addEdge(app.addNode(16, 19.6, y), app.addNode(28, 19.6, y), style, 1.1);
    w.rebuildCarving();
    const placed = app.ops.placeHouse(makeHouse('front', .42, [newVolume(20.5, 16, 23.5, 19, 2)]), true);
    if (!placed.ok) throw new Error(placed.why);
    const id = placed.value.id;
    app.markAll(); draw();
    const snapped = save();
    const pull = end => {
      tools.select({ kind: 'house', id, vi: 0 }); tools.revealFor(0);
      const { x, y, z } = tools.handles.children.find(m => m.userData.handle?.t === 'seg' && m.userData.handle.a === 21.5).position;
      pointer('pointermove', x, y, z); pointer('pointerdown', x, y, z);
      for (const depth of [.5, 1, 1.5, 2]) pointer('pointermove', x, y, 19 + depth);
      draw();
      ok(`${style}: front wing previews both halves of the doorway`, !!passages(w, w.houses.get(id)).get(1)?.threshold);
      pointer(end, x, y, 21); draw();
    };
    pull('pointercancel'); ok(`${style}: cancelling preserves the snap`, save() === snapped);
    pull('pointerup');
    const checkGate = label => {
      const cut = passages(w, w.houses.get(id)).get(1);
      ok(`${style}: ${label} keeps the threshold and both spans`, cut?.threshold && w.edgesOf(cut.threshold).length === 2 && w.nodes.size === 3);
      ok(`${style}: ${label} leaves the lane clear`, !intersects(`h:${id}:`, [21.41, y + .01, 19.05], [22.59, y + 1.31, 20.15]));
      ok(`${style}: ${label} has a roof over the entrance`, intersects(`h:${id}:1`, [21.5, y + 1.32, 19.3], [22.5, y + 3, 20]));
    };
    checkGate('release'); app.undo(); draw(); ok(`${style}: undo restores snapped house`, save() === snapped);
    app.redo(); draw(); checkGate('redo');
    w.load(JSON.parse(save())); app.markAll(); draw(); checkGate('reload');
  }
  return results.join('\n');
})()
