(async () => {
  const g = window.__grotto, t = g.tools, w = g.world, a = g.app, R = [];
  const c = g.renderer.domElement;
  const ok = (n, cond, x = '') => R.push((cond ? 'PASS ' : 'FAIL ') + n + ' ' + x);
  g.camera.position.set(24, 30, 40); g.controls.target.set(24, 1, 22); g.controls.update(); g.camera.updateMatrixWorld();
  const scr = (x, y, z) => { const v = new (g.camera.position.constructor)(x, y, z).project(g.camera); const r = c.getBoundingClientRect(); return [r.left + (v.x + 1) / 2 * r.width, r.top + (1 - v.y) / 2 * r.height]; };
  const click = p => { for (const ty of ['pointermove', 'pointerdown', 'pointerup']) c.dispatchEvent(new PointerEvent(ty, { clientX: p[0], clientY: p[1], button: 0, buttons: 1, pointerId: 9, bubbles: true })); };
  // hull on the west beach: the solver should find a spot even from a rough click
  t.setTool('prop'); t.propType = 'hull'; t.propSeed = 0.42; t.ghostOpts = { size: 0 };
  let n = w.props.size; click(scr(16, 0, 20.5)); a.update(0);
  const hull = [...w.props.values()].at(-1);
  ok('hull placed on the beach', w.props.size === n + 1 && hull.type === 'hull', hull && `${hull.x},${hull.z}`);
  // grotto into a cliff wall: aim at the western cliff face over water
  t.propType = 'grotto'; t.propSeed = 0.3; t.ghostOpts = { size: 1 }; n = w.props.size;   // pinned: a random size may not fit this cliff
  const f = t.fitAt('grotto', 9.5, 38);
  t.hover = g.camera.position.clone().set(9.5, 0.2, 38); t.updateGhost();
  ok('automatic preview resolves a dock without pinning it', ['left', 'right'].includes(f.opts?.dock) && !t.ghostOpts.dock);
  t.rotate();
  ok('manual dock cycles from the preview', t.ghostOpts.dock === (f.opts.dock === 'left' ? 'right' : 'both'));
  t.ghostOpts = { size: 1 };
  click(scr(9.5, 0.2, 38)); a.update(0);
  const gr = [...w.props.values()].at(-1);
  ok('grotto sited', f.ok && w.props.size === n + 1 && gr.type === 'grotto' && gr.carved?.length > 0, f.ok ? `${gr.x},${gr.z} carved ${gr.carved?.length}` : 'no site: ' + f.why);
  // Inspect rock vertices in local space: relief above the mouth, no shelf across the dock.
  const { MeshBuilder, M } = await import('/src/geometry/mesh.ts');
  const { buildGrotto } = await import('/src/geometry/landmarks.ts');
  const { ARM_Z0, GROTTO_DECK } = await import('/src/model/grotto.ts');
  for (const [size, arch, seed] of [[0, 'wide', .17], [1, 'round', .34], [2, 'tall', .85]]) {
    const mesh = new MeshBuilder(); mesh.xf = q => q;
    buildGrotto(mesh, w, { ...gr, seed, opts: { size, arch, dock: 'both' } }, []);
    let brow = 0, clear = true;
    mesh.mat.forEach((mat, i) => {
      if (mat !== M.rock) return;
      const y = mesh.pos[3*i+1], z = mesh.pos[3*i+2];
      brow = Math.max(brow, z);
      if (z >= ARM_Z0 && y > GROTTO_DECK - .1 && y < GROTTO_DECK + 1.45) clear = false;
    });
    ok(`${arch} grotto has a projecting brow clear of the quay`, brow > ARM_Z0 && clear, `depth=${brow}, clear=${clear}`);
  }
  // refuse a grotto in open water
  const bad = t.fitAt('grotto', 24, 30);
  ok('grotto refused in open water', !bad.ok, bad.why);
  {
    // A deep dredged quay used to leave the piles hanging at a fixed depth.
    const { MeshBuilder } = await import('/src/geometry/mesh.ts');
    const { buildGrotto } = await import('/src/geometry/landmarks.ts');
    const { World, BASE_Y, WATER_Y } = await import('/src/model/world.ts');
    const deep = new World(); deep.heights.fill(0); deep.load(deep.save());
    const piles = [], planks = [], mesh = new MeshBuilder(); mesh.xf = q => q;
    mesh.cyl = (x, z, y, top, radius) => { if (radius === .07 && y < 0) piles.push({ x, z, y, top }); };
    mesh.box = (lo, hi) => planks.push([lo, hi]);
    buildGrotto(mesh, deep, { ...gr, opts: { size: 2, arch: 'wide', dock: 'both' } }, []);
    ok('quay piles reach dredged seabed', piles.some(p => p.z > 0) && piles.every(p => p.z < 0 || p.y < BASE_Y - WATER_Y));
    ok('inner piles meet actual tapered planks', piles.some(p => p.z < 0) && piles.every(p => p.z >= 0 || planks.some(([lo, hi]) =>
      lo[0] <= p.x && hi[0] >= p.x && lo[2] <= p.z && hi[2] >= p.z && lo[1] <= p.top && hi[1] >= p.top)));
  }
  // delete restores the cliff
  const land = [...w.props.values()].find(p => p.type === 'grotto' && p.carved?.length);
  const [ci, cj, cl] = land.carved[0];
  t.setTool('select'); t.select({ kind: 'prop', id: land.id }); t.deleteSelection(); a.update(0);
  ok('removing a grotto restores the cliff', w.level(ci, cj) === cl, `${w.level(ci, cj)} vs ${cl}`);
  a.undo(); a.update(0);
  const back = [...w.props.values()].find(p => p.id === land.id);
  ok('undo brings it back carved', !!back && w.level(ci, cj) < cl);
  const initial = w.save();
  // A flat sandbank with a parallel railed walk gives a repeatable branch.
  w.clear(); w.heights.fill(6);
  a.ops.addEdge(a.ops.addNode(14, 14, 1), a.ops.addNode(14, 26, 1), 'deck', 1.1, true);
  a.markAll(); a.update(0);
  t.setTool('house'); t.buildingChoice = 'hull'; t.propSeed = .34;
  t.ghostOpts = { size: 0, annex: 'shack' }; t.landFlip = true;
  t.hover = { x: 20, z: 20 }; t.updateGhost();
  const plan = t.fitAt('hull', 20, 20), count = t.ghost.geometry.attributes.position.count;
  ok('boarding ghost plans the far-side branch without splitting', plan.boarding && w.edges.size === 1 && t.ghost.visible);
  t.setBypassSnap(true); t.updateGhost();
  ok('modifier leaves the walk alone and drops approach geometry', !t.fitAt('hull',20,20).boarding && t.ghost.geometry.attributes.position.count < count);
  t.setBypassSnap(false); t.placeProp(); a.update(0);
  const tavern = [...w.props.values()].find(p => p.type === 'hull');
  ok('single tavern edit matches the boarding preview', tavern.rot === plan.rot && w.edges.size === plan.boarding.graph.edges.size && [...w.edges.values()].some(e => e.tavern === tavern.id));
  a.undo(); ok('undo restores unsplit walk', w.edges.size === 1 && !w.props.has(tavern.id));
  a.redo(); ok('redo restores the whole approach', w.edges.size === 4 && w.props.has(tavern.id));
  // A pier just short of the landing used to capture the click meant for the stairs.
  t.setTool('select'); w.clear(); w.heights.fill(3);
  const inn = a.ops.addProp('hull', 20.25, 20.15, 0, .34);
  inn.opts = { size: 1, cabin: 'low', annex: 'shack' };
  const tip = a.ops.addNode(16, 19, .95);
  a.ops.addEdge(a.ops.addNode(12, 19, .95), tip, 'deck', 1.1, true);
  a.markAll(); a.update(0);
  g.camera.position.set(11, 5.2, 15); g.controls.target.set(17, 1, 19); g.controls.update(); g.camera.updateMatrixWorld();
  t.setTool('walk'); click(scr(16, .95, 19)); click(scr(17, .95, 19)); t.endChain(); a.update(0);
  ok('low camera click snaps pier to the raised landing, not water behind it', w.edges.size === 1 && Math.abs(w.nodes.get(tip.id).x - 17) < .001);
  a.undo(); ok('undo restores short pier', w.nodes.get(tip.id).x === 16);
  a.redo(); ok('redo restores tavern tie', Math.abs(w.nodes.get(tip.id).x - 17) < .001);
  t.setTool('select'); w.load(initial); a.markAll(); a.update(0);
  // houses can't be dropped into a landmark
  ok('house blocked by hull', !w.footprintFree(hull.x - 0.5, hull.z - 0.5, hull.x + 0.5, hull.z + 0.5));
  {
    // The hull's baked water reflection must elongate along its bow-to-stern (length) axis.
    const { N } = await import('/src/model/world.ts');
    const { hullDims } = await import('/src/model/shop-rules.ts');
    const { len, wid } = hullDims(hull), px = a.d.terrain.waterTex.reflectionData;
    const size = Math.sqrt(px.length / 4), res = size / N, c = Math.cos(hull.rot), s = Math.sin(hull.rot);
    let maxX = 0, maxZ = 0, count = 0;
    const reach = len / 2 + 1;
    for (let j = Math.max(0, Math.floor((hull.z - reach) * res)); j < Math.min(size, Math.ceil((hull.z + reach) * res)); j++) {
      for (let i = Math.max(0, Math.floor((hull.x - reach) * res)); i < Math.min(size, Math.ceil((hull.x + reach) * res)); i++) {
        if (px[(j * size + i) * 4 + 3] !== 235) continue;
        const dx = (i + 0.5) / res - hull.x, dz = (j + 0.5) / res - hull.z;
        maxX = Math.max(maxX, Math.abs(dx * c + dz * s));
        maxZ = Math.max(maxZ, Math.abs(dz * c - dx * s));
        count++;
      }
    }
    ok('hull reflection elongates bow to stern', count > 20 && Math.abs(maxZ - len / 2) < 0.6 && Math.abs(maxX - wid / 2) < 0.6,
      `long=${maxZ.toFixed(2)} beam=${maxX.toFixed(2)} expected=${(len / 2).toFixed(2)}/${(wid / 2).toFixed(2)}`);
  }
  return R.join('\n');
})()
