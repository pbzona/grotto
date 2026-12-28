(async () => {
  const { N } = await import('/src/model/world.ts');
  const g = window.__grotto, a = g.app, w = g.world, t = g.tools, c = g.renderer.domElement, results = [];
  const ok = (name, condition) => { if (!condition) throw new Error(name); results.push('PASS ' + name); };
  const state = () => JSON.stringify(w.save());
  const fresh = w.save();
  const reset = () => { t.cancelDrag(); t.endChain(); w.load(fresh); a.markAll(); a.update(0); t.setTool('select'); t.select(null); };
  const tourKey = k => window.dispatchEvent(new KeyboardEvent('keydown', { key: k }));
  const quality = [...document.querySelectorAll('#menu .btn')].find(b => b.textContent.startsWith('Graphics:'));
  const initial = a.settings.quality;
  const sizes = new Set();
  for (let i = 0; i < 3; i++) {
    quality.click(); await g.snap();
    sizes.add(g.scene.children.find(s => s.isDirectionalLight).shadow.mapSize.x);
    ok(`graphics ${a.settings.quality} uses the right sea`, a.d.water.material.colorNode === (a.settings.quality === 'Light' ? a.d.mats.plainSea : a.d.mats.reflectedSea));
  }
  ok('three graphics levels restore the original quality', sizes.size === 3 && a.settings.quality === initial);
  const home = g.camera.position.clone();
  tourKey('o'); for (let i = 0; i < 30; i++) g.controls.update(1 / 60);
  ok('slow orbit turns the camera', g.controls.autoRotate && g.camera.position.distanceTo(home) > 0.1);
  tourKey('u'); ok('hide UI during orbit', document.body.classList.contains('noui') && g.controls.autoRotate);
  tourKey('u'); tourKey('Escape'); ok('escape stops the orbit', !g.controls.autoRotate);
  g.camera.position.set(24, 30, 40); g.controls.target.set(24, 1, 22); g.controls.update();
  const scr = (x, y, z) => { g.camera.updateMatrixWorld(); const v = new (g.camera.position.constructor)(x, y, z).project(g.camera); const r = c.getBoundingClientRect(); return [r.left + (v.x + 1) / 2 * r.width, r.top + (1 - v.y) / 2 * r.height]; };
  const ev = (type, p) => c.dispatchEvent(new PointerEvent(type, { clientX: p[0], clientY: p[1], button: 0, buttons: 1, pointerId: 3, bubbles: true }));
  const click = p => { ev('pointermove', p); ev('pointerdown', p); ev('pointerup', p); };
  const escape = () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

  // Cancel an actual terrain drag through both browser cancellation paths.
  for (const method of ['pointercancel', 'Escape']) {
    reset(); t.setTool('terrain'); const before = state(), p = scr(12.5, 3, 17.5);
    ev('pointerdown', p); ev('pointermove', [p[0] + 3, p[1] + 3]);
    ok(method + ' starts a changed gesture', state() !== before && a.edits.active);
    if (method === 'Escape') escape(); else ev('pointercancel', p);
    ok(method + ' rolls back and ends interaction', state() === before && !a.edits.active && !a.interacting);
  }
  // Losing pointer capture mid-stroke (e.g. OrbitControls releasing capture) must never revert the held drag.
  {
    reset(); t.setTool('terrain'); const before = state(), p = scr(12.5, 3, 17.5);
    ev('pointerdown', p); ev('pointermove', [p[0] + 3, p[1] + 3]);
    const mid = state();
    ev('lostpointercapture', p);
    ok('lostpointercapture does not revert an active terrain drag', state() === mid && state() !== before && a.edits.active);
    window.dispatchEvent(new PointerEvent('pointerup', { clientX: p[0] + 3, clientY: p[1] + 3, button: 0, pointerId: 3, bubbles: true }));
    ok('window pointerup commits the terrain drag after capture loss', state() !== before && !a.edits.active && !a.interacting);
  }

  {
    reset();
    const item = [...w.props.values()].find(p => p.type === 'palm');
    t.select({ kind: 'prop', id: item.id });
    const range = () => [...document.querySelectorAll('.pr')].find(r => r.querySelector('.pl')?.textContent === 'Size').querySelector('input');
    const input = (slider, value) => { slider.value = String(value); slider.dispatchEvent(new Event('input', { bubbles: true })); };
    const before = state(), slider = range();
    const values = [0.8, 1.1, 1.4].filter(v => v !== +slider.value);
    input(slider, values[0]); await new Promise(resolve => setTimeout(resolve, 150));
    ok('prop slider keeps its live control', slider.isConnected && a.edits.active);
    input(slider, values[1]); slider.dispatchEvent(new Event('change', { bubbles: true }));
    ok('prop slider commits one undo step', !a.edits.active && state() !== before && a.undo() && state() === before);
    t.select({ kind: 'prop', id: item.id });
    const cancelled = range(); input(cancelled, values[0]);
    cancelled.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    ok('prop slider Escape restores the original value', !a.edits.active && state() === before);
  }

  // Starting a chain in the middle of an edge temporarily splits it. Escape must restore it.
  reset(); t.setTool('walk'); const e = [...w.edges.values()].find(e => {
    const x = w.nodes.get(e.a), y = w.nodes.get(e.b); return x.z > 26 && y.z > 26 && Math.hypot(x.x - y.x, x.z - y.z) > 3;
  });
  const x = w.nodes.get(e.a), y = w.nodes.get(e.b), p = scr((x.x + y.x) / 2, (x.y + y.y) / 2, (x.z + y.z) / 2), before = state();
  click(p); ok('starting on edge preserves graph integrity', [...w.edges.values()].every(e => w.nodes.has(e.a) && w.nodes.has(e.b)));
  ok('edge split is a pending edit', a.edits.active && !w.edges.has(e.id));
  escape(); ok('abandoned edge split rolls back', state() === before && !a.edits.active);
  click(p); ev('pointerdown', p); ev('pointercancel', p);
  ok('pointer cancellation clears provisional walkway chain', state() === before && !a.edits.active && t.chain === null);

  reset(); t.setTool('paint'); t.paintType = 'cobble'; const scatter = a.scatterCache.part;
  click(scr(14.5, 3.5, 20.5)); a.update(0);
  ok('painting invalidates natural scatter', a.scatterCache.part !== scatter);
  const boat = a.boats[0].mesh; a.changed({ structures: true }); a.update(0);
  ok('unrelated rebuild retains boat geometry', a.boats[0].mesh === boat);

  reset(); const green = (3 * N + 3) * 4 + 2;
  w.paint[green] = 0; a.changed({ paint: true }); a.update(0);
  const beforeGreen = a.scatterCache.part;
  w.paint[green] = 255; a.changed({ paint: true }); a.update(0);
  ok('greenery paint invalidates scatter even when its byte is not at a sampled index', a.scatterCache.part !== beforeGreen);

  reset(); const saved = state(), hour = a.hour;
  let failed = false; try { a.importFile({ world: { ...w.save(), paint: '%%%' }, hour: 3 }); } catch { failed = true; }
  ok('failed import leaves world and time intact', failed && state() === saved && a.hour === hour && !a.edits.active);
  const cove = { ...a.cove };
  a.importFile({ world: w.save(), hour: 3, cove: { kind: 'fjord', seed: 12 } });
  ok('import restores time and preset even for an unchanged world', a.hour === 3 && a.cove.kind === 'fjord' && a.cove.seed === 12);
  a.undo(); ok('undo restores imported time and preset', a.hour === hour && JSON.stringify(a.cove) === JSON.stringify(cove));
  a.redo(); ok('redo restores imported time and preset', a.hour === 3 && a.cove.kind === 'fjord');
  a.undo();
  a.begin(); w.setLevel(1, 1, w.baseLevel(1, 1) + 1); a.changed({ terrain: true });
  a.hour = 8; a.undo(); ok('ordinary world undo leaves the current hour alone', a.hour === 8);

  reset(); a.save(); const durable = localStorage.getItem('grotto.cove.v1');
  a.begin(true); w.setLevel(1, 1, w.baseLevel(1, 1) + 1); a.changed({ terrain: true });
  await new Promise(resolve => setTimeout(resolve, 750));
  ok('pending gestures never autosave', !a.save() && localStorage.getItem('grotto.cove.v1') === durable);
  a.commit(); await new Promise(resolve => setTimeout(resolve, 750));
  ok('committed edits autosave after debounce', JSON.stringify(JSON.parse(localStorage.getItem('grotto.cove.v1')).world) === state());

  // False flags from another change must never erase pending terrain invalidation.
  a.changed({ terrain: true }); a.changed({ structures: true, terrain: false });
  ok('invalidation accumulates until rebuild', a.dirty.terrain);

  const setItem = Storage.prototype.setItem; let message = '';
  const previous = a.onSaveError; a.onSaveError = text => message = text;
  Storage.prototype.setItem = () => { throw new DOMException('Full', 'QuotaExceededError'); };
  try { ok('storage errors are visible', !a.save() && message.includes('Export')); }
  finally { Storage.prototype.setItem = setItem; a.onSaveError = previous; }
  {
    const key = 'grotto.cove.v1', recovery = key + '.recovery';
    const original = localStorage.getItem(key), originalRecovery = localStorage.getItem(recovery);
    const setItem = Storage.prototype.setItem, corrupt = '{"broken":';
    let failRecovery = true, writes = [];
    Storage.prototype.setItem = function (k, v) {
      if (failRecovery && k === recovery) throw new DOMException('Full', 'QuotaExceededError');
      writes.push(k);
      return setItem.call(this, k, v);
    };
    try {
      localStorage.setItem(key, corrupt);
      localStorage.removeItem(recovery);
      writes = [];
      ok('corrupt stored save cannot be backed up while storage is full', !a.restore() && localStorage.getItem(key) === corrupt && localStorage.getItem(recovery) === null);
      ok('saving refuses to overwrite the corrupt original while backup fails', !a.save() && localStorage.getItem(key) === corrupt && localStorage.getItem(recovery) === null && (a.saveError ?? '').includes('Export'));
      failRecovery = false; writes = [];
      ok('a retried save backs up the exact corrupt payload before replacing it', a.save() && localStorage.getItem(recovery) === corrupt && writes[0] === recovery && writes[1] === key);
      const replacement = JSON.parse(localStorage.getItem(key) || '{}');
      ok('the replacement save holds the current world and hour', JSON.stringify(replacement.world) === JSON.stringify(w.save()) && replacement.hour === a.hour);
    } finally {
      Storage.prototype.setItem = setItem;
      failRecovery = false;
      if (original === null) localStorage.removeItem(key); else setItem.call(localStorage, key, original);
      if (originalRecovery === null) localStorage.removeItem(recovery); else setItem.call(localStorage, recovery, originalRecovery);
      a.recoverySave = null; a.saveError = null;
      reset(); a.hour = hour;
    }
  }

  const samples = [];
  for (let n = 0; n < 8; n++) { a.changed({ structures: true }); const start = performance.now(); a.update(0); samples.push(performance.now() - start); }
  samples.sort((a, b) => a - b);
  {
    // a walkway built under one post of a laundry line lifts it onto the deck, and follows the deck's height
    reset();
    for (let i = 8; i < 16; i++) for (let j = 29; j < 38; j++) w.setLevel(i, j, 8);
    const { propBase, greeneryHidden } = await import('/src/model/prop-rules.ts');
    const gy = w.height(11, 33), L = a.addProp('laundry', 11, 33, 0, 0.3);
    const D1 = a.addNode(11.9, 31.5, gy + 1), D2 = a.addNode(11.9, 34.5, gy + 1); a.addEdge(D1, D2);
    ok('laundry steps up onto a deck under one post', Math.abs(propBase(w, L) - (gy + 1)) < 0.05);
    D1.y += 0.5; D2.y += 0.5;
    ok('laundry follows the deck when it is raised', Math.abs(propBase(w, L) - (gy + 1.5)) < 0.05);
    const { buildOneProp } = await import('/src/geometry/props.ts'), { MeshBuilder } = await import('/src/geometry/mesh.ts');
    const lowest = p => { const mb = new MeshBuilder(); buildOneProp(w, mb, p, { lights: [], foam: [] }); const g = mb.toGeometry(); g.computeBoundingBox(); return g.boundingBox.min.y; };
    ok('the off-deck post slides onto the deck instead of a stilt', lowest(L) > gy + 1.5 - 0.1);
    // Preview and commit find a clear lean without moving the palm's roots.
    D1.y = D2.y = gy + 2.4;
    t.setTool('prop'); t.propType = 'palm'; t.propRot = Math.PI; t.propSeed = 0.5;
    const pc = t.propCheck('palm', 12.8, 33);
    t.hover = g.camera.position.clone().set(12.8, gy, 33); t.updateGhost();
    ok('palm preview turns away from a raised deck', pc.ok && pc.prop.rot !== Math.PI && t.ghost.visible);
    t.placeProp(); a.update(0);
    const palm = [...w.props.values()].at(-1);
    ok('planted palm matches preview and stays visible', palm.type === 'palm' && palm.x === 12.8 && palm.rot === pc.prop.rot && !greeneryHidden(w, palm));
    t.propRot = 0;
    t.setTool('select');
    // a palm leaning over the deck hides when its trunk would pass through the planks
    const P2 = a.addProp('palm', 12.9, 33, Math.PI, 0.5); P2.opts = { height: 1, lean: 1.4 };
    D1.y = D2.y = gy + 0.25;
    ok('palm beside a low deck still drawn', !greeneryHidden(w, P2));
    let pierced = false; for (let y = 0.5; y < 4 && !pierced; y += 0.1) { D1.y = D2.y = gy + y; pierced = greeneryHidden(w, P2); }
    ok('palm leaning through a raised deck is hidden', pierced);
    reset();
  }
  {
    // grotto: walkways tie on to the dock, and the cliff over the vault is drawn uncarved
    const { DECK_Y } = await import('/src/model/world.ts');
    const { grottoTies, grottoDims } = await import('/src/model/grotto.ts');
    const p = [...w.props.values()].find(p => p.type === 'grotto');
    const c = Math.cos(p.rot), s = Math.sin(p.rot), W = (lx, lz) => [p.x + lx * c - lz * s, p.z + lx * s + lz * c];
    const tie = grottoTies(p)[0], V = g.camera.position.constructor;
    const untie = () => { for (const n of [...w.nodes.values()]) if (Math.hypot(n.x - tie.x, n.z - tie.z) < 1e-6) w.removeNode(n.id); w.pruneNodes(); a.changed({ structures: true }); };
    untie();
    t.setTool('walk');
    const lx = (tie.x - p.x) * c + (tie.z - p.z) * s, [ox, oz] = W(lx, 4.5);
    const A = a.addNode(ox, oz, DECK_Y);
    t.chain = A; t.walkLift = 0; t['walkTo'](new V(tie.x + 0.4, 0.2, tie.z - 0.3)); t.escape(); a.update(0);
    ok('a walkway ties on to the grotto dock', [...w.nodes.values()].some(n => Math.hypot(n.x - tie.x, n.z - tie.z) < 1e-6 && Math.abs(n.y - DECK_Y) < 1e-6));
    {
      const { walkGraph, route } = await import('/src/model/villagers.ts');
      const tn = [...w.nodes.values()].find(n => Math.hypot(n.x - tie.x, n.z - tie.z) < 1e-6);
      const pg = walkGraph(w), dock = [...pg.nodes.keys()].filter(id => !w.nodes.has(id));
      const te = w.edgesOf(tn.id);
      ok('coming in dead ahead needs no extra post', te.length === 1 && (te[0].a === A.id || te[0].b === A.id));
      ok('people can walk on in along the dock', dock.length === 3 && !!route(pg, A.id, dock[2]));
      const far = pg.nodes.get(dock[2]), fl = (far.x - p.x) * c + (far.z - p.z) * s, fz = -(far.x - p.x) * s + (far.z - p.z) * c;
      ok('the dock walk goes in under the arch', fz < -1 && Math.abs(fl) < Math.abs(lx) + 0.5 && Math.sign(fl) === Math.sign(lx));
    }
    const { D } = grottoDims(p), terr = a.d.terrain;
    const [bx, bz] = W(0, -D - 0.6), back = terr.surface(bx, bz);
    ok('ground behind the vault keeps its height', Math.abs(back.y - w.height(bx, bz, true)) < 1e-6);
    const [mx, mz] = W(0, -D / 2);
    ok('ground over the vault is restored or opened for the shell', [1, 3].includes(terr.surface(mx, mz).kind));
    reset();
  }

  // Placed boats are plain props: they stay where they were put all day, and selecting one keeps it shown.
  {
    reset(); const hour = a.hour, at = h => { a.hour = h; a.update(0.4); a.update(0.4); return a.boats.map(b => ({ b, p: w.props.get(b.id) })); };
    const still = list => list.length > 0 && list.every(({ b, p }) => b.x === p.x && b.z === p.z && b.mesh.visible && b.mesh.scale.x === 1);
    ok('placed boats stay on their moorings at night', still(at(2)));
    ok('placed boats stay on their moorings at noon', still(at(12.5)));
    const id = a.boats[0].id;
    t.setTool('select'); t.select({ kind: 'prop', id: a.boats[0].id }); a.update(0.1); g.updateVillagers(0.1);
    ok('a selected boat stays visible', a.boats[0].mesh.visible && a.boats[0].mesh.scale.x === 1 && w.props.has(id));
    t.select(null);
    // the village sloop: alongside the pier head overnight, gone past the map edge by day
    a.hour = 2; g.updateVillagers(1);
    const sl = g.sloop;
    const { harbour } = g;
    harbour.update(1, 1, g.camera);
    ok('lighthouse casts a beam after dark', harbour.beams.mesh.count > 0);
    harbour.update(1, 0, g.camera);
    ok('daylight hides the beam but keeps occupied chimneys smoking', !harbour.beams.mesh.visible && harbour.smoke.mesh.count > 0);
    ok('the village sloop has a berth by the pier', !!sl.plan && w.isWater(sl.plan.berth.x, sl.plan.berth.z));
    ok('the village sloop is moored overnight', sl.pose && sl.pose.vis === 1 && !sl.pose.moving);
    a.hour = 12.5; g.updateVillagers(0);
    ok('the village sloop is off the map at noon', sl.pose.vis === 0);
    const water = a.d.terrain.waterTex;
    ok('water reflects structures without a wake while the sloop is away', water.reflectionData.some(v => v) && !water.wake.z && !water.wake.w);
    let worst = Infinity, edge = false, wake = false;
    for (let h = sl.plan.depart; h < sl.plan.depart + sl.plan.travel; h += 0.05) {
      a.hour = h; g.updateVillagers(0);
      const p = sl.pose;
      if (Math.hypot(water.wake.z, water.wake.w) > 0.5 && water.wake.x === p.x && water.wake.y === p.z) wake = true;
      if (p.vis > 0.05) worst = Math.min(worst, 0.2 - w.height(Math.min(N - 0.1, Math.max(0.1, p.x)), Math.min(N - 0.1, Math.max(0.1, p.z))));
      if (p.x < 0 || p.z < 0 || p.x > N || p.z > N) edge = true;
    }
    ok('the wake follows the moving sloop', wake);
    ok('the village sloop sails out past the map edge over deep water', edge && worst > 0.4, `depth ${worst.toFixed(2)}`);
    const sk = g.skiffs;
    ok('daytime fishing skiffs plan clear berths on the starter cove', sk.plans.length >= 1);
    if (sk.plans.length) {
      const p0 = sk.plans[0];
      a.hour = p0.depart + p0.travel * 0.4; g.updateVillagers(0);
      ok('a fishing skiff sails out with wakes in the morning', sk.moving >= 1 && sk.wakes.visible);
    }
    a.hour = hour; g.updateVillagers(0); reset();
  }
  {
    // WASD panning survives Cmd chords, lost focus and a focused slider
    const key = (type, code, extra = {}) => window.dispatchEvent(new KeyboardEvent(type, { code, key: extra.key ?? code, bubbles: true, ...extra }));
    const moved = () => { const z0 = g.controls.target.z; t.panCamera(0.1); return Math.abs(g.controls.target.z - z0) > 1e-4; };
    const home = g.controls.target.clone(), cam0 = g.camera.position.clone();
    key('keydown', 'KeyW', { key: 'w' });
    ok('W pans the camera', moved());
    key('keyup', 'KeyW', { key: 'w' });
    ok('releasing W stops it', !moved());
    key('keydown', 'MetaLeft', { key: 'Meta', metaKey: true });
    key('keydown', 'KeyW', { key: 'w', metaKey: true });
    key('keyup', 'MetaLeft', { key: 'Meta' });   // macOS: no keyup for W
    ok('a Cmd chord does not latch a pan key', !moved());
    key('keydown', 'MetaLeft', { key: 'Meta', metaKey: true });
    window.dispatchEvent(new Event('blur'));      // Cmd+Tab away and back
    key('keydown', 'KeyS', { key: 's' });
    ok('panning works after switching away with Cmd held', moved());
    key('keyup', 'KeyS', { key: 's' });
    key('keydown', 'KeyD', { key: 'd' });
    window.dispatchEvent(new Event('blur'));
    ok('losing focus forgets held keys', !moved());
    const slider = document.querySelector('input[type=range]') ?? Object.assign(document.body.appendChild(document.createElement('input')), { type: 'range' });
    slider.focus();
    key('keydown', 'KeyW', { key: 'w' });
    ok('W pans even with a slider focused', moved());
    key('keyup', 'KeyW', { key: 'w' });
    key('keydown', 'KeyW', { key: 'w' });
    ev('pointerdown', scr(24, 0, 22)); ev('pointerup', scr(24, 0, 22));
    ok('clicking the world takes focus off the slider', document.activeElement !== slider);
    key('keyup', 'KeyW', { key: 'w' });
    g.controls.target.copy(home); g.camera.position.copy(cam0); g.controls.update(); reset();
  }
  results.push(`PERF warmed unchanged structure rebuild median=${samples[4].toFixed(1)}ms max=${samples.at(-1).toFixed(1)}ms`);
  {
    // A click just clockwise of the bottom of the day dial wraps to the new day instead of saving hour 24.
    const dial = document.querySelector('#time .dial'), r = dial.getBoundingClientRect();
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2, radius = r.height / 2, a0 = Math.PI - 0.003;
    const x = cx + radius * Math.sin(a0), y = cy - radius * Math.cos(a0);
    const angle = Math.atan2(x - cx, -(y - cy)), { dialHour } = await import('/src/editor/ui/dial.ts');
    const priorHour = a.hour, capture = dial.setPointerCapture;
    dial.setPointerCapture = () => {};
    try {
      dial.dispatchEvent(new PointerEvent('pointerdown', { clientX: x, clientY: y, pointerId: 9, bubbles: true }));
      ok('dial click beside the bottom snaps inside [0, 24)', a.hour === dialHour(angle) && a.hour >= 0 && a.hour < 24);
      ok('dial click beside the bottom wraps to midnight', a.hour === 0);
      ok('dial-hour save succeeds', a.save());
      const raw = JSON.parse(localStorage.getItem('grotto.cove.v1'));
      ok('the saved dial hour stays inside [0, 24)', raw.hour >= 0 && raw.hour < 24 && raw.hour === a.hour);
      a.loadFile(raw);
      ok('the saved dial hour reloads', a.hour === 0);
    } finally { dial.setPointerCapture = capture; a.hour = priorHour; }
  }
  {
    // non-default cove metadata round-trips through JSON export/import, then browser.mjs checks reload
    a.newCove('fjord', 7); a.hour = 21.25; a.update(0);
    const snapshot = () => JSON.stringify({ world: w.save(), hour: a.hour, cove: a.cove });
    const original = snapshot();
    let blob = null;
    const create = URL.createObjectURL, click = HTMLAnchorElement.prototype.click;
    URL.createObjectURL = b => { blob = b; return create.call(URL, b); };
    HTMLAnchorElement.prototype.click = () => {};
    try { g.ui['exportFile'](); } finally { URL.createObjectURL = create; HTMLAnchorElement.prototype.click = click; }
    const exported = await blob.text();
    const payload = JSON.parse(exported);
    ok('JSON export carries non-default cove metadata, world and hour', payload.grotto === 1 && payload.cove?.kind === 'fjord' && payload.cove?.seed === 7 && payload.hour === 21.25 && JSON.stringify(payload.world) === JSON.stringify(w.save()));
    a.newCove('islets', 3); a.hour = 4; a.update(0);
    ok('switching cove changes metadata and world', snapshot() !== original && a.cove.kind === 'islets' && a.cove.seed === 3);
    a.importFile(payload); a.update(0);
    ok('JSON import restores cove metadata, world and hour', snapshot() === original);
  }
  {
    // Targeted structure caches: recoloring a house or placing one prop skips rebuilding walks and unrelated props.
    reset();
    const h = [...w.houses.values()][0];
    const s0 = { ...a.cacheStats };
    a.ops.editHouse(h.id, 0, { kind: 'palette', value: (h.palette + 1) % 8 });
    a.changed({ structures: true }); a.update(0);
    ok('house cosmetic edit rebuilds only that house, not walks or props',
      a.cacheStats.houses === s0.houses + 1 && a.cacheStats.walks === s0.walks && a.cacheStats.props === s0.props,
      JSON.stringify({ before: s0, after: a.cacheStats }));
    const s1 = { ...a.cacheStats };
    const placed = a.ops.placeProp('barrels', 12, 26, 0, 0.25);
    if (placed.ok) { a.recordChange(placed.change); a.update(0); }
    ok('placing a prop builds only that prop, not houses or walks',
      placed.ok && a.cacheStats.props === s1.props + 1 && a.cacheStats.houses === s1.houses && a.cacheStats.walks === s1.walks,
      JSON.stringify({ before: s1, after: a.cacheStats }));
    // Postcard photo mode hides editor chrome, applies lighting presets, captures PNG, and restores prior tool/selection.
    const priorHour = a.hour;
    t.setTool('select'); t.select({ kind: 'house', id: h.id, vi: 0 });
    g.postcard.enter();
    ok('postcard mode clears selection and hides UI', g.postcard.active && !t.sel && document.body.classList.contains('postcard'));
    [...document.querySelectorAll('#postcard button')].find(b => b.textContent === 'Golden hour').click();
    const png = g.postcard.capture();
    ok('postcard mode switches hour preset and captures clean PNG', Math.abs(a.hour - 17.2) < 0.05 && png.startsWith('data:image/png') && png.length > 1000);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    ok('Escape exits postcard mode and restores prior selection', !g.postcard.active && !document.body.classList.contains('postcard') && t.sel?.kind === 'house' && t.sel.id === h.id);
    a.hour = priorHour;
  }
  {
    const { UI } = await import('/src/editor/ui/ui.ts');
    const getItem = Storage.prototype.getItem, setItem = Storage.prototype.setItem;
    Storage.prototype.getItem = Storage.prototype.setItem = () => { throw new DOMException('Blocked', 'SecurityError'); };
    try {
      const ui = new UI(a, t, { orbit() {}, zoom() {}, reset() {} }, g.sound);
      ok('UI starts when browser storage is blocked', ui.help.isConnected);
    } finally { Storage.prototype.getItem = getItem; Storage.prototype.setItem = setItem; }
  }
  return results.join('\n');
})()
