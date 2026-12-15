(async () => {
  const g = window.__grotto, a = g.app, results = [];
  const ok = (name, condition) => { if (!condition) throw new Error(name); results.push('PASS ' + name); };
  const btn = label => [...document.querySelectorAll('#menu .btn')].find(b => b.textContent.startsWith(label));
  const clickUntil = (prefix, want) => {
    const b = btn(prefix); if (!b) throw new Error(`Missing ${prefix} control`);
    for (let i = 0; i < 8 && b.textContent !== want; i++) b.click();
    return b.textContent;
  };

  const quality = clickUntil('Graphics:', 'Graphics: High');
  ok('graphics quality set to High', quality === 'Graphics: High' && a.settings.quality === 'High' && localStorage.getItem('grotto.quality') === 'High');
  const shading = clickUntil('Soft shading:', 'Soft shading: off');
  ok('soft shading set to off', shading === 'Soft shading: off' && a.settings.shading === false && localStorage.getItem('grotto.shading') === 'off');
  if (g.sound.enabled) btn('Sound').click();
  ok('sound set to off', g.sound.enabled === false && btn('Sound').textContent === 'Sound: off' && localStorage.getItem('grotto.sound') === 'off');
  const crowd = clickUntil('Townsfolk:', 'Townsfolk: Quiet');
  ok('crowd set to Quiet', crowd === 'Townsfolk: Quiet' && a.settings.crowd === 0 && localStorage.getItem('grotto.crowd') === '0');

  a.update(0);
  ok('cove saves with non-default preferences', a.save());
  const raw = localStorage.getItem('grotto.cove.v1') || '', saved = JSON.parse(raw);
  ok('preferences are not added to the world save', Object.keys(saved).sort().join(',') === 'cove,hour,world' && !/grotto\.(quality|shading|sound|crowd)/.test(raw));
  return results.join('\n');
})()
