(async () => {
  const g = window.__grotto, t = g.tools, w = g.world, a = g.app, R = [], c = g.renderer.domElement;
  const ok = (name, yes, note = '') => R.push(`${yes ? 'PASS' : 'FAIL'} ${name} ${note}`);
  const { buildShop, marketVendor } = await import('/src/geometry/shops/shops.ts');
  const { MeshBuilder } = await import('/src/geometry/mesh.ts');
  const { shopBase, shopEntrance } = await import('/src/model/shop-rules.ts');
  const facesAt = (m, axis, plane, u, v) => {
    const side = [0, 1, 2].filter(k => k !== axis), total = [];
    for (let i = 0; i < m.idx.length; i += 3) {
      const pts = [0, 1, 2].map(j => side.map(k => m.pos[m.idx[i + j] * 3 + k]));
      if (![0, 1, 2].every(j => Math.abs(m.pos[m.idx[i + j] * 3 + axis] - plane) < 1e-5)) continue;
      const [a, b, c] = pts, det = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      if (Math.abs(det) < 1e-6) continue;
      const s = ((u - a[0]) * (c[1] - a[1]) - (v - a[1]) * (c[0] - a[0])) / det;
      const t = ((b[0] - a[0]) * (v - a[1]) - (b[1] - a[1]) * (u - a[0])) / det;
      if (s > 1e-4 && t > 1e-4 && s + t < 1 - 1e-4) total.push(i / 3);
    }
    return total;
  };
  // Drag from a market to a large landing already shared by two walks.
  {
    const { World, DECK_Y } = await import('/src/model/world.ts');
    const { WorldOps } = await import('/src/model/world-ops.ts');
    const { planWalkPoint } = await import('/src/editor/tools/walk-plan.ts');
    const { buildWalkPreview, buildWalks } = await import('/src/geometry/walks.ts');
    const town = new World(), ops = new WorldOps(town);
    town.heights.fill(2);
    const market = { id: 'market', type: 'market', x: 24, z: 18, rot: 0, seed: 0.3 };
    town.props.set(market.id, market);
    const hub = ops.addNode(24, 25, DECK_Y, 1.5);
    for (const x of [19, 29]) ops.addEdge(hub, ops.addNode(x, 25, DECK_Y), 'deck', 1.1, false);
    const opts = { bypassSnap: false, chain: null, chainTemp: null, walkStyle: 'deck', walkLift: 0 };
    const start = planWalkPoint(town, shopEntrance(market), null, opts);
    const end = planWalkPoint(town, hub, start, opts);
    const preview = ops.previewWalk(start, end, 'deck', 1.1, false);
    if (!preview.ok) throw new Error(preview.why);
    const ghost = new MeshBuilder(), mesh = new MeshBuilder();
    buildWalkPreview(town, preview.graph, ghost);
    const first = ops.startWalk(start).value;
    const result = ops.connectWalk(first.node.id, end, 'deck', 1.1, first.pending);
    ok('market joins the existing hub', result.ok && town.nodes.size === 4 && town.edgesOf(hub.id).length === 3);
    buildWalks(town, mesh, { lights: [], foam: [] });
    const surfaces = m => facesAt(m, 1, hub.y - 0.012, hub.x + 0.73, hub.z + 0.31).length;
    ok('market drag leaves existing landing boards out of the ghost', ghost.idx.length && surfaces(ghost) === 0, `faces=${surfaces(ghost)}`);
    ok('shared landing has one deck after release', surfaces(mesh) === 1, `faces=${surfaces(mesh)}`);
  }
  g.camera.position.set(24, 32, 38); g.controls.target.set(24, 2, 18); g.controls.update(); g.camera.updateMatrixWorld();
  const scr = (x, z) => {
    const v = new (g.camera.position.constructor)(x, w.height(x, z), z).project(g.camera), b = c.getBoundingClientRect();
    return [b.left + (v.x + 1) * b.width / 2, b.top + (1 - v.y) * b.height / 2];
  };
  const click = ([clientX, clientY]) => {
    for (const type of ['pointermove', 'pointerdown', 'pointerup']) c.dispatchEvent(new PointerEvent(type, { clientX, clientY, button: 0, buttons: 1, pointerId: 29, bubbles: true }));
  };
  t.setTool('house');
  const browse = name => document.querySelector(`#panel button[data-group="${name}"]`).click();
  const offers = (...keys) => keys.every(key => document.querySelector(`#panel button[data-item="${key}"]`));
  ok('Homes offers cottages', offers('cottage'));
  browse('Shops'); ok('Shops offers the market, boatyard and bakery', offers('market', 'boatyard', 'bakery'));
  ok('Shops illustrates all three harbour trades', ['netYard', 'bathhouse', 'storehouse'].every(type =>
    document.querySelector(`#panel button[data-item="${type}"] svg g path`)));
  for (const [type, x, z] of [['netYard', 14, 31], ['bathhouse', 8, 36], ['storehouse', 13, 26]]) {
    document.querySelector(`#panel button[data-item="${type}"]`).click();
    t.propSeed = .34; t.hover = { x, z }; t.updateGhost();
    const fit = t.fitAt(type, x, z), before = w.props.size;
    ok(`${type} has a valid ghost`, fit.ok && t.ghost.visible && t.ghost.geometry.attributes.position.count > 100);
    t.placeProp(); a.update(0);
    const p = [...w.props.values()].at(-1);
    ok(`${type} matches preview and has a picking owner`, w.props.size === before + 1 && p.type === type &&
      p.x === fit.x && p.z === fit.z && p.rot === fit.rot && a.structures.userData.owners.includes(`p:${p.id}`));
    const mesh = new MeshBuilder(), lights = [];
    buildShop(mesh, w, p, lights);
    ok(`${type} has finite geometry and warm lights`, mesh.pos.every(Number.isFinite) && mesh.nrm.every(Number.isFinite) && lights.length > 0);
    const variant = new MeshBuilder(); buildShop(variant, w, { ...p, seed: .71 }, []);
    ok(`${type} reroll changes the drawing`, mesh.pos.length !== variant.pos.length || mesh.pos.some((v, i) => v !== variant.pos[i]) || mesh.col.some((v, i) => v !== variant.col[i]));
    if (type === 'bathhouse') {
      g.updateVillagers(0.4);
      ok('both baths give off steam', g.harbour.vents.filter(v => v.steam).length === 2);
    }
    a.undo(); a.update(0); g.updateVillagers(0.4);
    ok(`${type} undo removes owner and steam`, !w.props.has(p.id) && !g.harbour.vents.some(v => v.steam));
    a.redo(); a.update(0); ok(`${type} redo restores variant`, w.props.get(p.id)?.seed === .34);
    t.setTool('select'); t.select({ kind: 'prop', id: p.id });
    ok(`${type} has an illustrated inspector`, document.querySelector('#panel.inspector .ph svg g path'));
    a.undo(); a.update(0); t.setTool('house'); browse('Shops');
  }
  browse('Landmarks'); ok('Buildings offers both landmarks', offers('hull', 'lighthouse'));
  t.buildingChoice = 'market'; t.shopHeading = null; t.hover = { x: 10, z: 9 };
  const first = t.fitAt('market', 10, 9); t.rotate(); const turned = t.fitAt('market', 10, 9);
  ok('R turns a market entrance', first.ok && turned.ok && Math.abs(Math.cos(turned.rot - first.rot) - Math.cos(Math.PI / 12)) < 1e-6);
  t.shopHeading = null;
  ok('market can sit on a slope near the village', t.fitAt('market', 16, 18).ok);
  ok('bakery can sit near the village', t.fitAt('bakery', 16, 18).ok);
  let placedMarketId;
  for (const [type, x, z] of [['market', 15, 8], ['boatyard', 14, 20], ['bakery', 31, 8.5]]) {
    t.buildingChoice = type; t.propSeed = 0.36; t.ghostOpts = type === 'market' ? { vendor: 'flower' } : {}; t.propRot = 0; t.shopHeading = null;
    const fit = t.fitAt(type, x, z), before = w.props.size;
    click(scr(x, z)); a.update(0);
    const placed = [...w.props.values()].at(-1);
    ok(`${type} placed with Buildings tool`, fit.ok && w.props.size === before + 1 && placed.type === type, fit.ok ? `${placed?.x},${placed?.z}` : fit.why);
    if (fit.ok && placed?.type === type) {
      if (type === 'market') {
        placedMarketId = placed.id;
        ok('explicit vendor stays armed for repeat placement', placed.opts?.vendor === 'flower' && t.ghostOpts.vendor === 'flower');
      }
      ok(`${type} is pickable`, a.structures.userData.owners.includes(`p:${placed.id}`));
      if (type === 'market') {
        const mesh = new MeshBuilder(); buildShop(mesh, w, placed, []);
        ok('market floor has no coplanar underside', facesAt(mesh, 1, 0, 0.19, 0.13).length === 1, `faces=${facesAt(mesh, 1, 0, 0.19, 0.13).length}`);
      }
      if (type === 'boatyard') {
        const mesh = new MeshBuilder(); buildShop(mesh, w, placed, []);
        ok('boatyard back corner has one wall face', facesAt(mesh, 2, -1.9, -2.52, 1).length === 1, `faces=${facesAt(mesh, 2, -1.9, -2.52, 1).length}`);
        ok('boatyard gable does not overlap the back wall', facesAt(mesh, 2, -1.9, 0.13, 2.2).length === 1, `faces=${facesAt(mesh, 2, -1.9, 0.13, 2.2).length}`);
        ok('boatyard side corner has one wall face', facesAt(mesh, 0, -2.6, 1, -1.83).length === 1, `faces=${facesAt(mesh, 0, -2.6, 1, -1.83).length}`);
        ok('boatyard deck has no coplanar underside', facesAt(mesh, 1, 0, 0.17, 0.13).length === 1, `faces=${facesAt(mesh, 1, 0, 0.17, 0.13).length}`);
        ok('boatyard slip does not overlap the deck', facesAt(mesh, 1, 0, 0.17, 1.86).length === 1, `faces=${facesAt(mesh, 1, 0, 0.17, 1.86).length}`);
        const cs = Math.cos(placed.rot), sn = Math.sin(placed.rot), heights = [];
        for (const lx of [-2.236, 0, 2.236]) for (const lz of [-1.634, 0, 1.634]) heights.push(w.height(placed.x + lx * cs - lz * sn, placed.z + lx * sn + lz * cs));
        const base = Math.round((Math.max(...heights) + 0.18) * 20) / 20;
        const Vec = g.camera.position.constructor, ray = t.ray;
        ray.set(new Vec(placed.x + sn * 2.2, base + 2.7, placed.z - cs * 2.2), new Vec(-sn, 0, cs));
        const hits = ray.intersectObject(a.structures).filter(hit => a.structures.userData.owners[a.structures.userData.triOwner[hit.faceIndex]] === `p:${placed.id}`);
        ok('boatyard back gable is closed', hits.some(hit => hit.distance < 0.6), `hits=${hits.length}`);
      }
      if (type === 'bakery') {
        const cs = Math.cos(placed.rot), sn = Math.sin(placed.rot), heights = [];
        for (const lx of [-1.33, 0, 1.33, 2.25]) for (const lz of [-1.29, 0, 1.29]) heights.push(w.height(placed.x + lx * cs - lz * sn, placed.z + lx * sn + lz * cs));
        const base = Math.round((Math.max(...heights) + 0.18) * 20) / 20;
        const Vec = g.camera.position.constructor, ray = t.ray;
        ray.set(new Vec(placed.x - sn * 1.8, base + 2.5, placed.z + cs * 1.8), new Vec(sn, 0, -cs));
        const hits = ray.intersectObject(a.structures).filter(hit => a.structures.userData.owners[a.structures.userData.triOwner[hit.faceIndex]] === `p:${placed.id}`);
        ok('bakery gable closes the gap below the roof', hits.some(hit => hit.distance < 0.6), `hits=${hits.length}`);
        const mesh = new MeshBuilder(); buildShop(mesh, w, placed, []);
        ok('bakery base has no coplanar underside', facesAt(mesh, 1, 0.14, 0.11, 0.17).length === 1, `faces=${facesAt(mesh, 1, 0.14, 0.11, 0.17).length}`);
        ok('bakery oven does not share a wall face', facesAt(mesh, 0, 1.45, 0.8, -0.9).length === 1, `faces=${facesAt(mesh, 0, 1.45, 0.8, -0.9).length}`);
        const exposedFire = mesh.idx.some(i => mesh.mat[i] === 7 && mesh.pos[i * 3] > 2.3 && mesh.pos[i * 3 + 1] < 1.1);
        ok('bakery oven has no exterior firebox opening', !exposedFire);
        for (const lx of [-1.41, 1.41]) {
          const lz = 2.18, foot = [];
          for (let i = 0; i < mesh.pos.length; i += 3) if (Math.abs(mesh.pos[i] - lx) < 0.09 && Math.abs(mesh.pos[i + 2] - lz) < 0.09 && mesh.pos[i + 1] < 0.4) foot.push(mesh.pos[i + 1]);
          const ground = w.height(placed.x + lx * cs - lz * sn, placed.z + lx * sn + lz * cs) - shopBase(w, placed);
          ok('bakery awning post reaches the ground', foot.length > 0 && Math.min(...foot) <= ground - 0.05, `post=${Math.min(...foot).toFixed(2)} ground=${ground.toFixed(2)}`);
        }
        for (const lx of [1.55 - 0.3, 1.55 + 0.12]) {
          const lz = 1.5 + 0.48, legs = [];
          for (let i = 0; i < mesh.pos.length; i += 3) if (Math.abs(mesh.pos[i] - lx) < 0.09 && Math.abs(mesh.pos[i + 2] - lz) < 0.09 && mesh.pos[i + 1] < 0.6) legs.push(mesh.pos[i + 1]);
          const ground = w.height(placed.x + lx * cs - lz * sn, placed.z + lx * sn + lz * cs) - shopBase(w, placed);
          ok('bakery bread display is supported', legs.length > 0 && Math.min(...legs) <= ground - 0.05);
        }
      }
    }
  }
  const { fitLandmark } = await import('/src/model/placement.ts');
  const { buildOneProp } = await import('/src/geometry/props.ts');
  const bank = new w.constructor(); bank.heights.fill(6);
  bank.nodes.set('west', { id: 'west', x: 19, z: 27, y: 2, pad: 0 });
  bank.nodes.set('east', { id: 'east', x: 29, z: 27, y: 2, pad: 0 });
  bank.edges.set('walk', { id: 'walk', a: 'west', b: 'east', width: 1.1, style: 'deck', rail: false });
  const front = fitLandmark(bank, 'bakery', 24, 24, 0.3, {}, false);
  const raised = new MeshBuilder();
  buildOneProp(bank, raised, { ...front, id: 'ghost', type: 'bakery', seed: 0.3 }, { lights: [], foam: [] });
  ok('raised bakery apron meets the boardwalk edge at deck height', front.ok &&
    facesAt(raised, 1, 2.02, 24.1, 26.4).length > 0 && Math.abs(front.z + 2.26 - (27 - 0.55)) < 1e-6);
  const stalls = new w.constructor(); stalls.heights.fill(8);
  const layouts = Array.from({ length: 15 }, (_, i) => (i + 1) / 16).map(seed => { const mesh = new MeshBuilder(); buildShop(mesh, stalls, { id: 'market', type: 'market', x: 24, z: 24, rot: 0, seed }, []); return mesh.idx.length; });
  ok('market seeds produce distinct stall arrangements', new Set(layouts).size >= 3, JSON.stringify(layouts));
  ok('a market vendor can be chosen explicitly', marketVendor(0.125, 'flower') === 2 && marketVendor(0.125, 'fruit') === 1 && marketVendor(0.125, 'fish') === 0);
  const before = w.props.size;
  t.buildingChoice = 'market'; t.shopHeading = null;
  const v = new (g.camera.position.constructor)(17, 0.2, 33).project(g.camera), rect = c.getBoundingClientRect();
  click([rect.left + (v.x + 1) * rect.width / 2, rect.top + (1 - v.y) * rect.height / 2]); a.update(0);
  const waterMarket = [...w.props.values()].at(-1);
  ok('market can be placed over the cove water', w.props.size === before + 1 && waterMarket.type === 'market' && w.isWater(waterMarket.x, waterMarket.z));
  a.undo(); a.update(0);
  ok('undo removes latest shop', w.props.size === before);
  a.redo(); a.update(0);
  ok('redo restores latest shop', w.props.size === before + 1);
  t.setTool('prop');
  browse('Places'); ok('Places contains only the sea grotto', offers('grotto') && document.querySelectorAll('#panel [data-item]').length === 1);
  browse('Market'); ok('Props offers both market decorations', offers('fruitGarland', 'pennant'));
  for (const [type, x, z] of [['fruitGarland', 10, 8], ['pennant', 11, 9]]) {
    const beforeProps = w.props.size;
    t.propType = type; t.propSeed = 0.25; click(scr(x, z)); a.update(0);
    const placed = [...w.props.values()].at(-1);
    ok(`${type} places and renders`, w.props.size === beforeProps + 1 && placed.type === type && a.structures.userData.owners.includes(`p:${placed.id}`));
  }
  const market = w.props.get(placedMarketId);
  // Dragging a selected shop moves both the mesh and its shader highlight.
  const { U } = await import('/src/scene/materials.ts');
  t.setTool('select'); t.select({ kind: 'prop', id: market.id });
  const old = U.highlight.value.clone(), start = { x: market.x, z: market.z };
  t.shopHeading = market.rot;
  const target =  [[10, 9], [11, 8], [12, 9], [20, 9]].map(([x, z]) => t.fitAt('market', x, z, market.id, market.seed, market.opts)).find(f => f.ok && Math.hypot(f.x - market.x, f.z - market.z) > 1);
  if (target) {
    const Vec = g.camera.position.constructor, rect = c.getBoundingClientRect();
    const projected = new Vec(target.x, 0, target.z).project(g.camera);
    a.begin(true); t.drag = { t: 'propMove', id: market.id, start: new Vec(market.x, 0, market.z), ox: market.x, oz: market.z, changed: false };
    t.move(new PointerEvent('pointermove', { clientX: rect.left + (projected.x + 1) * rect.width / 2, clientY: rect.top + (1 - projected.y) * rect.height / 2, pointerId: 90 }));
    const now = w.props.get(market.id);
    ok('moving a selected shop moves its highlight', Math.hypot(now.x - start.x, now.z - start.z) > 0.5 && Math.abs(U.highlight.value.x - (now.x - (old.z - old.x) / 2)) < 0.1, `old=${start.x.toFixed(1)},${old.x.toFixed(1)} new=${now.x.toFixed(1)},${U.highlight.value.x.toFixed(1)} target=${target.x.toFixed(1)}`);
    t.cancelDrag();
  } else ok('moving a selected shop moves its highlight', false, 'no alternate site');
  t.setTool('house'); w.clear(); w.heights.fill(16); a.markAll(); a.update(0);
  for (const type of ['storehouse', 'bathhouse', 'netYard']) {
    t.buildingChoice = type; t.shopHeading = Math.PI / 3; t.hover = { x: 24, z: 24 }; t.updateGhost();
    ok(`${type} previews on high inland ground`, t.ghost.visible && !t.ghostBad.visible);
    t.placeProp(); a.update(0);
    const [p] = w.props.values();
    ok(`${type} keeps the chosen inland site and heading`, p?.type === type && p.x === 24 && p.z === 24 && p.rot === t.shopHeading && a.structures.userData.owners.includes(`p:${p.id}`));
    a.undo(); a.update(0);
    ok(`${type} undoes cleanly inland`, !w.props.size);
  }
  // Connected bakery chimney smokes in the morning and goes quiet at night; unconnected stays quiet.
  w.clear(); w.heights.fill(8);
  const { makeHouse, houseLayout } = await import('/src/model/house-model.ts');
  const home = makeHouse('h_day', 0.2, [{ x0: 14, z0: 20, x1: 17, z1: 23, floors: 1, roof: 'gable', ridgeX: null, pitch: 1, curve: 0.3, overhang: 0.22 }]);
  w.houses.set(home.id, home);
  const bak = a.addProp('bakery', 24, 20, 0, 0.3);
  a.markAll(); a.update(0); g.updateVillagers(0.4);
  g.harbour.update(1, 0, g.camera, 8);
  const unconnectedVents = g.harbour.vents.filter(v => v.venue?.id === bak.id).length;
  const door = a.addNode(17.5, 21.5, houseLayout(w, home).base);
  const entry = shopEntrance(bak);
  const sill = a.addNode(entry.x, entry.z, shopBase(w, bak));
  a.addEdge(door, sill);
  a.markAll(); a.update(0); g.updateVillagers(0.4);
  g.harbour.update(1, 0, g.camera, 8);
  const morningSmoke = g.harbour.smoke.mesh.count;
  g.harbour.update(1, 1, g.camera, 21);
  const nightSmoke = g.harbour.smoke.mesh.count;
  ok('connected bakery smokes in morning and quiets at night', unconnectedVents === 0 && morningSmoke > nightSmoke, `unconnected=${unconnectedVents} morning=${morningSmoke} night=${nightSmoke}`);
  return R.join('\n');
})()
