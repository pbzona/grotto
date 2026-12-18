(async () => {
  const g = window.__grotto, a = g.app, w = g.world, results = [];
  const { villagerHomes } = await import('/src/model/house-model.ts');
  const { MAX_STAIR, slopeOf } = await import('/src/model/walkway-rules.ts');
  const ok = (name, condition) => { if (!condition) throw new Error(name); results.push('PASS ' + name); };
  const btn = label => [...document.querySelectorAll('#menu .btn')].find(b => b.textContent.startsWith(label));
  const heights = () => Array.from(w.heights).join(',');
  const square = () => [...w.edges.values()].every(e => {
    const p = w.nodes.get(e.a), q = w.nodes.get(e.b);
    return Math.abs(p.x - q.x) < 1e-6 || Math.abs(p.z - q.z) < 1e-6;
  });
  const gentle = () => [...w.edges.values()].every(e => slopeOf(w.nodes.get(e.a), w.nodes.get(e.b)) <= MAX_STAIR + 1e-6 && Math.hypot(w.nodes.get(e.a).x - w.nodes.get(e.b).x, w.nodes.get(e.a).z - w.nodes.get(e.b).z) >= 0.3);
  const start = JSON.stringify(w.save());
  {
    const { jointOf } = await import('/src/model/walk-profile.ts');
    const joints = [...w.nodes.values()].filter(n => n.pad <= 0).map(n => jointOf(w, n));
    ok('starter walkways join without octagon landings', joints.includes('square') && !joints.includes('landing'));
  }
  for (const [label, kind] of [['Fjord', 'fjord'], ['Islets', 'islets'], ['Estuary', 'estuary']]) {
    const before = heights();
    btn(label).click(); a.update(0);
    ok(`${label} replaces the land`, a.cove.kind === kind && a.cove.seed > 0 && heights() !== before && !a.edits.active);
    ok(`${label} opens with a small connected village`, w.houses.size >= 2 && w.houses.size <= 3 && villagerHomes(w).length === w.houses.size && w.props.size >= 4);
    ok(`${label} walkways run at right angles`, square());
    ok(`${label} stairs are climbable, with no stubby steps`, gentle());
    const seed = a.cove.seed, land = heights();
    btn('Randomize this land').click(); a.update(0);
    ok(`${label} reroll keeps the preset with a new seed`, a.cove.kind === kind && a.cove.seed !== seed && heights() !== land);
    a.undo(); a.update(0);
    ok(`${label} reroll undoes in one step`, heights() === land && a.cove.kind === kind && a.cove.seed === seed);
    a.redo(); a.update(0);
    ok(`${label} reroll redoes its preset and seed`, a.cove.kind === kind && a.cove.seed !== seed);
    a.undo(); a.update(0);
    const image = await g.snap();
    ok(`${label} renders`, image.startsWith('data:image/png') && image.length > 1000);
  }
  ok('cove survives save', a.save() && JSON.parse(localStorage.getItem('grotto.cove.v1') ?? '{}').cove?.kind === a.cove.kind);
  const tick = () => new Promise(r => setTimeout(r, 0));
  const greenery = () => [...w.props.values()].filter(p => ['palm', 'bougainvillea', 'scrub'].includes(p.type)).length;
  const houses = w.houses.size, green = greenery(), land = heights();
  btn('Clear all buildings').click(); await tick();
  ok('clearing asks first', !!document.querySelector('#ask.on'));
  document.querySelector('#ask .no').click(); await tick();
  ok('declining keeps the buildings', !document.querySelector('#ask.on') && w.houses.size === houses);
  btn('Clear all buildings').click(); await tick();
  document.querySelector('#ask .yes').click(); await tick(); a.update(0);
  ok('confirming clears buildings and keeps land and greenery', w.houses.size === 0 && w.edges.size === 0 && w.nodes.size === 0 && greenery() === green && heights() === land);
  a.undo(); a.update(0);
  ok('clearing undoes in one step', w.houses.size === houses);
  a.starter(); a.update(0); g.updateVillagers(1);
  for (let i = 0; i < 4; i++) g.updateVillagers(1); // let everyone step out onto the walkways
  a.begin(); for (const id of [...w.edges.keys()]) w.edges.delete(id); w.version++; a.commit(); g.updateVillagers(0.01);
  ok('people leave a deleted walkway on the same frame', g.villagers.people.length > 0 && g.villagers.people.every(p => p.phase === 'out' || p.gone));
  a.undo(); a.update(0); g.updateVillagers(1);
  // little discoveries: dark empty houses, washing lines, climbing flowers, seagrass and fish
  {
    const H = await import('/src/geometry/houses.ts'), HM = await import('/src/model/house-model.ts'), P = await import('/src/geometry/props.ts'), S = await import('/src/geometry/scatter.ts');
    const homes = new Set(villagerHomes(w).map(h => h.house));
    const lived = [...w.houses.values()].map(h => [homes.has(h.id), HM.houseLayout(w, h).lived]);
    ok('houses with no walkway stay dark', lived.some(([c]) => !c) && lived.every(([c, l]) => c === l));
    const faces = H.buildHouses(w).faces ?? [];
    ok('washing hangs between close neighbours', S.linePairs(w, faces).length >= 1);
    const climber = [...w.props.values()].find(p => p.type === 'bougainvillea' && P.climbWall(w, p));
    ok('bougainvillea climbs a wall it grows beside', !!climber);
    {
      const cw = P.climbWall(w, climber), ux = -cw.n[1], uz = cw.n[0];
      const at = (dn, dt) => P.climbWall(w, { ...climber, x: climber.x + cw.n[0] * dn + ux * dt, z: climber.z + cw.n[1] * dn + uz * dt });
      const off = at(P.CLIMB_REACH - cw.d + 0.2, 0);
      const past = at(0, cw.len - cw.t + 0.3), close = at(0.05, 0);
      ok('bougainvillea a step back from the wall does not reach for it', !off || off.d < cw.d);
      ok('bougainvillea past the end of a wall does not climb it', !past || past.n[0] !== cw.n[0] || past.n[1] !== cw.n[1] || past.len !== cw.len);
      ok('climbing stems rise straight in front of the shrub', Math.abs(close.t - cw.t) < 1e-6);
    }
    a.update(0); g.updateVillagers(1); g.fish.update(1, 0);
    ok('seagrass grows in the shallows and fish circle it', S.seagrassCells(w).length > 10 && g.fish.state.schools > 0 && g.fish.state.fish > 0);
  }
  a.hour = 16.4;
  btn('Cove').click(); a.update(0);
  ok('cove restores the starter village', a.cove.kind === 'classic' && a.cove.seed === 0 && w.houses.size > 5 && JSON.stringify(w.save()).length > 1000);
  while (a.undo()) {}
  ok('undo walks back to the opening cove', JSON.stringify(w.save()) === start && a.cove.kind === 'classic' && a.cove.seed === 0);
  return results.join('\n');
})()
