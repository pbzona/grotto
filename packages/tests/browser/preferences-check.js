(async () => {
  const g = window.__grotto, a = g.app, w = g.world, results = [];
  const ok = (name, condition) => { if (!condition) throw new Error(name); results.push('PASS ' + name); };
  const btn = label => [...document.querySelectorAll('#menu .btn')].find(b => b.textContent.startsWith(label));
  const prefs = () => JSON.stringify({
    quality: a.settings.quality, shading: a.settings.shading, sound: g.sound.enabled, crowd: a.settings.crowd,
    stored: [localStorage.getItem('grotto.quality'), localStorage.getItem('grotto.shading'), localStorage.getItem('grotto.sound'), localStorage.getItem('grotto.crowd')],
  });
  const active = () => JSON.stringify({ world: w.save(), hour: a.hour, cove: a.cove });

  ok('graphics quality is High after reload', a.settings.quality === 'High' && btn('Graphics:').textContent === 'Graphics: High' && localStorage.getItem('grotto.quality') === 'High');
  ok('soft shading is off after reload', a.settings.shading === false && btn('Soft shading:').textContent === 'Soft shading: off' && localStorage.getItem('grotto.shading') === 'off');
  ok('sound is off after reload', g.sound.enabled === false && btn('Sound').textContent === 'Sound: off' && localStorage.getItem('grotto.sound') === 'off');
  ok('crowd is Quiet after reload', a.settings.crowd === 0 && btn('Townsfolk:').textContent === 'Townsfolk: Quiet' && localStorage.getItem('grotto.crowd') === '0');

  const before = prefs();
  const { World } = await import('/src/model/world.ts');
  const { carveCove } = await import('/src/model/coves.ts');
  const { seedCove } = await import('/src/model/seed.ts');
  const { WorldOps } = await import('/src/model/world-ops.ts');
  const other = new World(); carveCove(other, 'fjord', 7); seedCove(new WorldOps(other), 7);
  const payload = { grotto: 1, world: other.save(), hour: 9, cove: { kind: 'fjord', seed: 7 } };
  a.importFile(payload); a.update(0);
  ok('a different valid cove imports cleanly', JSON.stringify(a.cove) === JSON.stringify(payload.cove) && a.cove.kind === 'fjord' && a.hour === 9 && JSON.stringify(w.save()) === JSON.stringify(payload.world));
  ok('importing a cove leaves preferences unchanged', prefs() === before);
  ok('preference controls still show the active settings after import', btn('Graphics:').textContent === 'Graphics: High' && btn('Soft shading:').textContent === 'Soft shading: off' && btn('Sound').textContent === 'Sound: off' && btn('Townsfolk:').textContent === 'Townsfolk: Quiet');
  return results.join('\n');
})()
