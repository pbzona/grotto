(() => {
  const { app, tools, world, renderer, camera, controls } = window.__grotto;
  const canvas = renderer.domElement, log = [];
  function assert(name, pass) {
    if (!pass) throw new Error(name);
    log.push(`PASS ${name}`);
  }
  const toolbar = document.querySelector('#toolbar');
  const tool = name => toolbar.querySelector(`button[aria-label="${name}"]`).click();
  const shelf = () => document.querySelector('#panel.shelf');
  const item = key => shelf()?.querySelector(`button.catalog-item[data-item="${key}"]`);
  const shown = el => !!el?.checkVisibility({ visibilityProperty: true });
  function browse(group, key) {
    const tab = shelf()?.querySelector(`button[data-group="${group}"]`);
    if (tab) {
      tab.focus(); tab.click();
      const current = shelf().querySelector(`button[data-group="${group}"]`);
      assert(`${group} category is focused and pressed`, document.activeElement === current && current.getAttribute('aria-pressed') === 'true');
    }
    assert(`${group} offers ${key}`, shown(item(key)));
  }
  function pressed(key) {
    const buttons = [...shelf().querySelectorAll('button.catalog-item')].filter(shown);
    return buttons.includes(item(key)) && buttons.every(b => b.getAttribute('aria-pressed') === String(b === item(key)));
  }
  function choose(key) {
    // A keyboard activation starts with focus on the button. A panel rebuild
    // must not lose it to <body>, even if the button itself is replaced.
    item(key).focus(); item(key).click();
    assert(`choosing ${key} retains focus and updates pressed state`, document.activeElement === item(key) && pressed(key));
  }
  const screen = point => {
    const p = point.clone().project(camera), r = canvas.getBoundingClientRect();
    return [r.left + (p.x + 1) * r.width / 2, r.top + (1 - p.y) * r.height / 2];
  };
  const pointer = (type, [clientX, clientY]) => canvas.dispatchEvent(new PointerEvent(type, {
    clientX, clientY, pointerType: 'mouse', pointerId: 1, button: 0, buttons: type === 'pointerdown' ? 1 : 0, bubbles: true,
  }));

  const dice = () => document.querySelector('#panel button[aria-label="Randomize"]');
  const compact = () => shown(dice()) && dice().querySelector('svg') && !dice().textContent &&
    ![...document.querySelectorAll('#panel button')].some(b => /^(Turn|Flip|Remove|Remove part|Reroll)$/.test(b.textContent.trim()));
  tool('Buildings');
  assert('Buildings opens its catalog shelf', shown(shelf()));
  browse('Shops', 'bakery'); choose('bakery');
  assert('shop choice arms bakery placement', tools.placingType === 'bakery');
  const seed = tools.propSeed;
  dice().click();
  assert('shop dice changes only the preview', tools.propSeed !== seed && !app.edits.active && compact());
  const bearing = () => document.querySelector('#panel input[type=range][aria-label="Rotation"]');
  const automatic = () => shelf().querySelector('.bearing button');
  const setAngle = degrees => { const i = bearing(); i.value = degrees; i.dispatchEvent(new Event('input')); };
  assert('shop rotation starts on Auto', automatic().getAttribute('aria-pressed') === 'true');
  assert('automatic placement hides the manual slider', !shown(bearing()));
  shelf().querySelector('[data-focus=manual]').click();
  assert('manual rotation opens on request', shown(bearing()));
  setAngle(-37);
  assert('shop drag rotates the ghost without a world edit', Math.abs(tools.shopHeading + 37 * Math.PI / 180) < 1e-7 && !app.edits.active && (tools.ghost.visible || tools.ghostBad.visible));
  automatic().click();
  assert('Auto restores shop siting', tools.shopHeading === null);
  browse('Homes', 'townhouse'); choose('townhouse');
  assert('home choice arms the townhouse preset', tools.preset === 'townhouse' && !tools.placingSpecial);

  const sr = shelf().getBoundingClientRect(), tr = toolbar.getBoundingClientRect();
  const fits = r => r.width > 0 && r.height > 0 && r.left >= -1 && r.top >= -1 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1;
  assert('shelf and toolbar fit the narrow viewport without overlapping', innerWidth === 390 && fits(sr) && fits(tr) &&
    (sr.bottom <= tr.top + 1 || tr.bottom <= sr.top + 1 || sr.right <= tr.left + 1 || tr.right <= sr.left + 1));

  // Aim at open water in the fresh starter cove, clear of the pier.
  const target = camera.position.clone().set(24, world.height(24, 36), 36);
  controls.target.copy(target); camera.position.copy(target).add({ x: 0, y: 22, z: 12 });
  controls.update(); camera.updateMatrixWorld();
  const before = new Set(world.houses.keys()), p = screen(target);
  pointer('pointermove', p); pointer('pointerleave', p);
  shelf().querySelector('[data-focus=manual]').click();
  setAngle(28);
  assert('home rotation stays visible from the shelf', tools.ghost.visible && !app.edits.active && automatic().getAttribute('aria-pressed') === 'false');
  bearing().dispatchEvent(new Event('pointercancel'));
  assert('cancel restores automatic rotation', tools.houseHeading === null && automatic().getAttribute('aria-pressed') === 'true');
  assert('shelf leaves the placement target accessible', document.elementFromPoint(...p) === canvas);
  for (const type of ['pointermove', 'pointerdown', 'pointerup']) pointer(type, p);
  app.update(0);
  const added = [...world.houses.values()].filter(h => !before.has(h.id));
  assert('canvas click places one two-storey townhouse', added.length === 1 && added[0].volumes[0].floors === 2);
  const ripples = () => app.d.scene.children.filter(m => m.isInstancedMesh && m.geometry.type === 'RingGeometry');
  const motion = !matchMedia('(prefers-reduced-motion: reduce)').matches;
  assert('water placement emits one short ripple unless motion is reduced', ripples().length === Number(motion));
  assert('successful placement keeps Buildings open with townhouse armed', tools.tool === 'house' && shown(shelf()) && pressed('townhouse'));

  for (const type of ['pointermove', 'pointerdown', 'pointerup']) pointer(type, p);
  assert('occupied site leaves the same home armed without adding a house', world.houses.size === before.size + 1 && shown(shelf()) && pressed('townhouse'));
  assert('occupied site emits no extra ripple', ripples().length === Number(motion));
  window.__grotto.ui.undo();
  assert('undo removes just the placed home and keeps the shelf open', world.houses.size === before.size && pressed('townhouse'));
  assert('undo clears transient effects', !ripples().length);
  window.__grotto.ui.redo();
  assert('redo does not replay effects', !ripples().length);
  assert('redo restores that home without leaving Buildings', world.houses.has(added[0].id) && pressed('townhouse'));

  tool('Props & boats'); browse('Boats', 'rowboat'); choose('rowboat');
  assert('Props replaces the building catalog and arms rowboat placement', !shown(item('townhouse')) && tools.tool === 'prop' && tools.propType === 'rowboat');
  tool('Buildings');
  assert('returning to Buildings restores its chosen home', shown(item('townhouse')) && pressed('townhouse'));

  tool('Select & edit'); tools.select({ kind: 'house', id: added[0].id, vi: 0 });
  tools.frame();
  const floors = tools.layer.handles.find(m => m.userData.handle.t === 'floors');
  assert('selected townhouse exposes a floors handle', !!floors);
  const resting = screen(floors.position), restingScale = floors.scale.x;
  pointer('pointermove', resting); tools.frame();
  assert('floors handle is picked and grows on hover', tools.layer.hot === floors && floors.scale.x > restingScale);
  const hot = screen(floors.position);
  assert('hover does not shift the visible floors handle centre', Math.hypot(hot[0] - resting[0], hot[1] - resting[1]) < 0.5);
  // Force a deterministic rejection after a real accepted preview; the model
  // collision tests cover the site-specific reasons separately.
  const range = name => document.querySelector(`#panel input[aria-label="${name}"]`);
  function gesture(name, op, read, valid, rejected) {
    const initial = read(), original = app.ops[op];
    const input = value => { slider.value = value; slider.dispatchEvent(new Event('input')); };
    let slider = range(name);
    input(valid);
    assert(`${name} previews`, read() === valid && valid !== initial);
    app.ops[op] = () => ({ ok: false, why: 'Too close to the market' });
    try { input(rejected); } finally { app.ops[op] = original; }
    assert(`${name} retains last preview and live control`, read() === valid && app.edits.active && slider.isConnected && document.querySelector('#toast').textContent.includes('Too close'));
    slider.dispatchEvent(new Event('change'));
    assert(`${name} commits once`, !app.edits.active && +range(name).value === valid && app.undo() && read() === initial);
    assert(`${name} redo`, app.redo() && read() === valid);
    for (const cancel of [new KeyboardEvent('keydown', { key: 'Escape' }), new Event('pointercancel')]) {
      slider = range(name); input(initial); slider.dispatchEvent(cancel);
      assert(`${name} ${cancel.type} restores preview`, !app.edits.active && read() === valid);
    }
  }
  const homeAngle = () => Math.round((world.houses.get(added[0].id).frame?.rot ?? 0) * 180 / Math.PI);
  gesture('Rotation', 'replaceHouse', homeAngle, 17, 33);
  app.undo(); app.update(0);
  const card = document.querySelector('#panel.inspector');
  assert('inspector clears toolbar', card.getBoundingClientRect().bottom <= toolbar.getBoundingClientRect().top);
  assert('named swatches and roof drawings', card.querySelectorAll('.sw[aria-pressed]').length === 8 && card.querySelector('[title="Gable"] svg'));
  card.querySelector('summary').click();
  card.scrollTop = 60;
  const scroll = card.scrollTop;
  range('Eaves').focus({ preventScroll: true });
  window.__grotto.ui.refresh();
  assert('inspector keeps focus, scroll and disclosure', document.activeElement === range('Eaves') && card.scrollTop === scroll && card.querySelector('details').open);
  gesture('Eaves', 'editHouse', () => world.houses.get(added[0].id).volumes[0].overhang, .15, .45);
  card.querySelector('[title="Flat terrace"]').click();
  assert('flat roof omits advanced slopes', !card.querySelector('[data-focus=fine]') && !range('Pitch'));
  assert('foundation options are tucked away', !shown(card.querySelector('.foundation')));
  card.querySelector('[data-focus=foundation]').click();
  window.__grotto.ui.refresh();
  assert('foundation choices stay accessible', shown(card.querySelector('.foundation')));
  const multi = [...world.houses.values()].find(h => h.volumes.length > 1);
  tools.select({ kind: 'house', id: multi.id, vi: 1 });
  assert('scope of edits is visible', card.textContent.includes('Part 2 of') && card.textContent.includes('Whole house'));
  app.addProp('barrels', 24.6, 28.55, 0, 0.4);
  for (const type of ['market', 'palm', 'barrels']) {
    const prop = [...world.props.values()].find(p => p.type === type);
    tools.select({ kind: 'prop', id: prop.id });
    if (type === 'market') {
      assert('placed shops have a rotation slider', shown(bearing()));
      const original = prop.rot;
      setAngle(92); setAngle(94); setAngle(88); bearing().dispatchEvent(new Event('change'));
      assert('a shop drag is one undo step', Math.abs(world.props.get(prop.id).rot - 94 * Math.PI / 180) < 1e-6 && app.undo() && world.props.get(prop.id).rot === original);
    }
    assert(`${type} illustrated and tailored`, card.querySelector('.ph svg') && (type === 'market' ? card.textContent.includes('Vendor') : type === 'palm' ? range('Lean') && range('Size') : !card.querySelector('input[type=range]') && card.textContent.includes('Small') && card.textContent.includes('Large')));
  }
  tools.select({ kind: 'house', id: added[0].id, vi: 0 });
  const originalSeed = world.houses.get(added[0].id).seed;
  assert('house header has one icon action and no footer', compact() && !card.querySelector('.pa'));
  dice().click();
  assert('house randomize is undoable', world.houses.get(added[0].id).seed !== originalSeed && app.undo() && world.houses.get(added[0].id).seed === originalSeed);
  const flower = app.addProp('bougainvillea', 12, 26, 0, 0.36);
  tools.select({ kind: 'prop', id: flower.id });
  assert('compact prop header has labeled dice and no footer', compact() && !card.querySelector('.pa') && card.lastElementChild.classList.contains('pr'));
  dice().click();
  assert('prop randomize is undoable', world.props.get(flower.id).seed !== flower.seed && app.undo() && world.props.get(flower.id).seed === flower.seed);
  const key = key => window.dispatchEvent(new KeyboardEvent('keydown', { key }));
  key('r');
  assert('R turns the selected prop', world.props.get(flower.id).rot !== flower.rot);
  key('Delete');
  assert('Delete removes the selected prop and undo restores it', !world.props.has(flower.id) && app.undo() && world.props.has(flower.id));
  const edge = [...world.edges.values()].find(e => e.style === 'deck' && e.width > .8);
  tools.select({ kind: 'edge', id: edge.id });
  gesture('Width', 'editEdge', () => world.edges.get(edge.id).width, .8, 2);
  // Eyedropper copies house, walkway, and prop styles without creating an undo step.
  const srcHouse = added[0];
  app.begin();
  app.ops.editHouse(srcHouse.id, 0, { kind: 'palette', value: 5 });
  app.ops.editHouse(srcHouse.id, 0, { kind: 'style', value: 'stone' });
  app.ops.editHouse(srcHouse.id, 0, { kind: 'roof', value: 'shed' });
  app.ops.editHouse(srcHouse.id, 0, { kind: 'pitch', value: 1.35 });
  app.recordChange({ structures: true }); app.commit(); app.update(0);
  const styled = world.houses.get(srcHouse.id), beforeSample = JSON.stringify(world.save());
  tools.select({ kind: 'house', id: styled.id, vi: 0 });
  card.querySelector('button[aria-label="Copy style"]').click();
  const samplePreview = tools.previewHouse({ x0: 14, z0: 26, x1: 16.5, z1: 29 });
  assert('eyedropper copies house style into preview without editing world',
    tools.tool === 'house' && !app.edits.active && JSON.stringify(world.save()) === beforeSample &&
    samplePreview.palette === 5 && samplePreview.style === 'stone' && samplePreview.volumes[0].roof === 'shed' && samplePreview.volumes[0].pitch === 1.35);
  tools.commitHouse(new (camera.position.constructor)(30, 0, 38), new (camera.position.constructor)(30, 0, 38), false);
  const copied = [...world.houses.values()].find(h => h.id !== styled.id && h.palette === 5 && h.style === 'stone' && h.volumes[0].roof === 'shed');
  assert('placed house copy retains sampled style and undoes cleanly', !!copied && app.undo() && !world.houses.has(copied.id));
  const styledEdge = world.edges.get(edge.id);
  tools.select({ kind: 'edge', id: styledEdge.id });
  assert('eyedropper copies walkway width and style', tools.sample({ kind: 'edge', id: styledEdge.id }) && tools.tool === 'walk' && tools.walkStyle === styledEdge.style && tools.walkWidthOverride === styledEdge.width);
  const bigBarrel = app.addProp('barrels', 15, 26, 0.5, 0.2, 1.5);
  assert('eyedropper copies prop type and scale', tools.sample({ kind: 'prop', id: bigBarrel.id }) && tools.tool === 'prop' && tools.propType === 'barrels' && tools.propScales.get('barrels') === 1.5);
  return log.join('\n');
})()
