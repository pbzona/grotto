(async () => {
  const g = window.__grotto, { camera, controls, tools, villagers, renderer } = g;
  const results = [], canvas = renderer.domElement;
  const ok = (label, value) => { if (!value) throw new Error(label); results.push('PASS ' + label); };
  const key = key => window.dispatchEvent(new KeyboardEvent('keydown', { key }));
  const state = () => JSON.parse(window.render_game_to_text());
  const direction = () => camera.getWorldDirection(camera.position.clone());
  const profile = (await import('/src/model/villagers.ts')).villagerProfile;
  const saved = JSON.stringify(g.world.save());
  for (let i = 0; i < 24; i++) g.updateVillagers(0.25);
  const v = villagers.people.find(person => {
    const next = g.world.nodes.get(person.path[0]);
    return person.phase === 'walk' && next && person.d > 0.5 && Math.hypot(next.x - person.x, next.z - person.z) > 0.5;
  });
  controls.target.set(v.x, v.y + 0.6, v.z);
  camera.position.set(v.x, v.y + 4, v.z + 1);
  controls.update(0); camera.updateMatrixWorld();
  const point = camera.position.clone().set(v.x, v.y + 0.6, v.z).project(camera);
  const rect = canvas.getBoundingClientRect();
  const opts = { pointerId: 1, pointerType: 'mouse', bubbles: true, clientX: rect.left + (1 + point.x) * rect.width / 2, clientY: rect.top + (1 - point.y) * rect.height / 2 };
  for (const type of ['pointerdown', 'pointerup']) canvas.dispatchEvent(new PointerEvent(type, opts));
  ok('select a walker rather than the deck behind them', tools.resident === v && !tools.sel && !g.app.edits.active);
  const panel = document.querySelector('#panel .resident');
  ok('inspect name, age and trade', Object.values(profile(v.seed)).every(value => panel.textContent.includes(value)));
  const start = camera.position.clone(), target = controls.target.clone(), rotation = camera.quaternion.clone();
  const { fov, near } = camera;
  const restored = () => !state().streetView && controls.enabled && camera.position.equals(start) && controls.target.equals(target)
    && rotation.equals(camera.quaternion) && camera.fov === fov && camera.near === near;
  const follow = () => panel.querySelector('[aria-label="Street view"]').click();
  follow();
  ok('look along the route at eye level', state().streetView && !controls.enabled && camera.position.y - v.y > 0.8
    && camera.position.y - v.y < 1 && direction().dot(direction().set(Math.sin(v.heading), 0, Math.cos(v.heading))) > 0.99);
  const eye = camera.position.clone();
  key('7'); g.updateVillagers(0.1);
  ok('walk with the resident without switching editor tools', tools.tool === 'select' && eye.distanceTo(camera.position) > 0.01
    && camera.position.x === v.x && camera.position.z === v.z);
  const overlay = document.querySelector('#street-view'), forward = direction();
  overlay.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 1, clientX: 100 }));
  overlay.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, clientX: 350 }));
  g.updateVillagers(0);
  ok('drag to look away from the route', direction().dot(forward) < 0.5);
  overlay.dispatchEvent(new PointerEvent('lostpointercapture', { pointerId: 1 }));
  v.phase = 'idle'; v.wait = 10;
  for (let i = 0; i < 24; i++) g.updateVillagers(0.1);
  ok('recenter after release', direction().dot(forward) > 0.999);
  key('Escape');
  ok('Escape restores the original map framing', restored());
  follow(); overlay.querySelector('button').click();
  ok('touch exit restores the map too', restored());
  follow(); v.phase = 'enter'; v.vis = 0.1; g.updateVillagers(0.2);
  ok('going indoors ends street view and clears selection', restored() && !tools.resident && !panel.isConnected);
  // Free street view from a selected walkway edge: walk with W, restore on Esc, and exit if deleted.
  const edge = [...g.world.edges.values()].find(e => e.style === 'deck');
  tools.select({ kind: 'edge', id: edge.id });
  document.querySelector('#panel [aria-label="Street view"]').click();
  const walkStart = camera.position.clone();
  ok('free street view enters on a selected walkway', state().streetView && !controls.enabled);
  window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW', key: 'w' }));
  for (let i = 0; i < 6; i++) g.updateVillagers(0.1);
  window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyW', key: 'w' }));
  ok('holding W walks along the walkway', walkStart.distanceTo(camera.position) > 0.5);
  key('Escape');
  ok('Escape exits free street view cleanly', restored());
  ok('inspection never edits the saved world', saved === JSON.stringify(g.world.save()));
  return results.join('\n');
})()
