(async () => {
  const { createAnalytics } = await import('/src/analytics.ts');
  const { tools, world, app, camera } = window.__grotto;
  const events = [], checks = [];
  const check = (name, pass) => { if (!pass) throw new Error(`${name}: ${JSON.stringify(events)}`); checks.push(`PASS ${name}`); };
  const prior = window.va, original = tools.onPlacement;
  // Intercept the SDK locally, never send test traffic to Vercel.
  window.va = (kind, event) => { if (kind === 'event') events.push(event); };
  try {
    const point = (x, z) => camera.position.clone().set(x, world.height(x, z), z);
    const place = (type, x, z) => {
      tools.setTool('prop'); tools.propType = type; tools.hover = point(x, z); tools.updateGhost(); tools.placeProp();
    };
    world.clear(); world.heights.fill(8); app.markAll();
    place('rock', 8, 8);
    check('test sessions suppress custom events', world.props.size === 1 && events.length === 0);
    tools.onPlacement = createAnalytics((name, data) => { events.push({ name, data }); }).placement;
    tools.setTool('house'); tools.buildingChoice = tools.preset = 'townhouse';
    const site = point(16, 16);
    tools.commitHouse(site, site, false);
    tools.commitHouse(site, site, false); // overlap rejected
    tools.buildingChoice = 'market'; tools.hover = point(30, 30); tools.placeProp();
    place('lighthouse', 42, 42);
    place('palm', 10, 10); place('palm', 11, 10);
    place('rowboat', 9, 9); // dry land rejected
    world.heights.fill(2); app.markAll(); place('rowboat', 40, 10);
    check('one event per successful placement, including repeats', events.every(e => e.name === 'Object Placed') &&
      events.map(e => `${e.data.category}:${e.data.type}`).join(',') === 'home:townhouse,shop:market,landmark:lighthouse,prop:palm,prop:palm,boat:rowboat');
    app.undo(); app.redo(); app.starter(); app.update(0);
    check('history and starter generation are silent', events.length === 6);
    tools.onPlacement = createAnalytics().placement;
    tools.onPlacement('home', 'tower');
    check('global switch suppresses events', events.length === 6);
  } finally {
    window.va = prior; tools.onPlacement = original;
  }
  return checks.join('\n');
})()
