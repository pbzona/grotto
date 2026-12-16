(async () => {
  const g = window.__grotto, t = g.tools, w = g.world, a = g.app, R = [];
  const ok = (n, c, x = '') => R.push((c ? 'PASS ' : 'FAIL ') + n + ' ' + x);
  const { greeneryHidden, groundBase } = await import('/src/model/prop-rules.ts');
  const drawn = id => g.app.structures.userData.owners.includes('p:' + id);
  // a palm on open ground west of the pier
  const p = a.addProp('palm', 12, 26, 0, 0.5); a.changed({ structures: true }); a.update(0);
  ok('palm drawn', drawn(p.id));
  // lay a walkway straight through it
  t.setTool('walk');
  const A = a.addNode(12, 24, w.height(12, 24) + 0.2);
  t.chain = A; t['walkTo'](new (g.camera.position.constructor)(12, w.height(12, 28.5), 28.5)); t.escape(); a.update(0);
  ok('walkway through the palm hides it', !drawn(p.id) && w.props.has(p.id), `hidden=${greeneryHidden(w, p)}`);
  // remove the walkway: palm comes back
  for (const e of [...w.edges.values()]) { const n1 = w.nodes.get(e.a), n2 = w.nodes.get(e.b); if (n1 && n2 && Math.abs(n1.x - 12) < 0.6 && Math.abs(n2.x - 12) < 0.6) w.edges.delete(e.id); }
  w.pruneNodes(); a.changed({ structures: true }); a.update(0);
  ok('removing the walkway brings it back', drawn(p.id));
  // can't plant on a deck; can plant on grass
  ok('no planting on a deck', !t.propCheck('palm', 25, 22).ok, t.propCheck('palm', 25, 22).why);
  ok('planting on grass ok', t.propCheck('palm', 11, 28).ok);
  // base sinks to the low side of a slope
  const b = groundBase(w, 9.3, 21, 0.16);
  ok('trunk base at or below the ground', b <= w.height(9.3, 21) - 0.05, `${b.toFixed(2)} vs ${w.height(9.3, 21).toFixed(2)}`);
  // editing: height and size change the geometry
  const before = g.app.structures.geometry.attributes.position.count;
  p.opts = { height: 1.5, lean: 1.2 }; p.scale = 1.4; p.rot = 1; a.changed({ structures: true }); a.update(0);
  ok('tree edits rebuild', g.app.structures.geometry.attributes.position.count > 0 && drawn(p.id));
  // Size presets stay armed for repeat placement; the inspector can resize a single rock.
  w.clear(); w.heights.fill(8); a.markAll(); a.update(0);
  t.setTool('prop'); document.querySelector('#panel [data-item="rock"]').click();
  const size = label => [...document.querySelectorAll('#panel .pr button')].find(b => b.textContent === label).click();
  const point = g.camera.position.clone().set(19, 1.5, 19);
  t.hover = point; t.propSeed = 0.18;
  const span = () => { const geo = t.ghost.geometry; geo.computeBoundingBox(); return geo.boundingBox.max.x - geo.boundingBox.min.x; };
  const variantsOnly = () => !document.querySelector('#panel input[type=range]') &&
    [...document.querySelectorAll('#panel .pr button')].map(b => b.textContent).join(',') === 'Small,Large';
  ok('rock shelf offers just two sizes', variantsOnly());
  size('Small'); const small = span();
  size('Large'); const large = span();
  ok('two distinct rock previews', large > small * 2);
  t.placeProp(); a.update(0);
  const [rock] = w.props.values();
  ok('boulder stays armed and pickable', rock.scale === 2.5 && t.propScales.get('rock') === rock.scale && drawn(rock.id));
  const { geometry, userData } = a.structures;
  const xs = [];
  userData.triOwner.forEach((owner, i) => {
    if (userData.owners[owner] !== 'p:' + rock.id) return;
    for (let j = 0; j < 3; j++) xs.push(geometry.attributes.position.getX(geometry.index.getX(i * 3 + j)));
  });
  ok('boulder matches preview width', Math.abs(Math.max(...xs) - Math.min(...xs) - large) < 1e-5);
  t.hover = point.clone(); t.hover.x += 1.2; t.placeProp(); a.update(0);
  ok('repeat placement allows close clusters', w.props.size === 2 && [...w.props.values()].every(p => p.scale === 2.5));
  t.setTool('select'); t.select({ kind: 'prop', id: rock.id }); size('Small'); a.update(0);
  ok('inspector resizes one stone', w.props.get(rock.id).scale === 1 && [...w.props.values()].at(-1).scale === 2.5);
  a.undo(); a.update(0); ok('undo restores boulder', w.props.get(rock.id).scale === 2.5);
  a.redo(); a.update(0); ok('redo restores small rock', w.props.get(rock.id).scale === 1);
  ok('rock inspector has two sizes and no sliders', variantsOnly());
  // A rejected enlargement beside a path leaves the small stone visible.
  const n1 = a.addNode(16, 20.2, 1.62), n2 = a.addNode(23, 20.2, 1.62);
  a.ops.addEdge(n1, n2, 'path', 1.1); w.rebuildCarving(); a.markAll(); a.update(0);
  t.select(null); t.select({ kind: 'prop', id: rock.id });
  size('Large'); a.update(0);
  ok('blocked size change keeps the small rock visible', w.props.get(rock.id).scale === 1 && drawn(rock.id));
  t.setTool('prop');
  for (const type of ['scrub', 'bougainvillea', 'crates', 'barrels', 'lantern', 'nets', 'laundry', 'crane', 'pennant', 'fruitGarland']) {
    t.propType = type; t.hover = point.clone().set(12, 1.5, 12); g.ui.refresh();
    size('Small'); const width = span(); size('Large');
    ok(type + ' has two distinct size previews', variantsOnly() && span() > width * 1.4);
  }
  t.placeProp(); a.update(0);
  const garland = [...w.props.values()].at(-1);
  ok('large decoration matches preview', garland.type === 'fruitGarland' && garland.scale === 1.5 && drawn(garland.id));
  t.setTool('select'); t.select({ kind: 'prop', id: garland.id }); size('Small'); a.update(0);
  ok('decoration inspector switches sizes without sliders', variantsOnly() && w.props.get(garland.id).scale === 1);
  // A grass-topped cliff above the flooded channel supports a visible, editable palm.
  w.clear(); w.heights.fill(18);
  a.addProp('grotto', 20, 20, 0, 0.2); w.rebuildCarving(); a.markAll(); a.update(0);
  t.setTool('prop'); t.propType = 'palm'; t.hover = point.clone().set(20, 6.5, 18); t.updateGhost();
  t.ghost.geometry.computeBoundingBox();
  ok('palm preview above the cave', t.propCheck('palm', 20, 18).ok && t.ghost.geometry.boundingBox.max.y > 7);
  t.placeProp(); a.update(0);
  const tree = [...w.props.values()].find(p => p.type === 'palm');
  ok('palm above cave is pickable', tree && drawn(tree.id));
  a.undo(); a.update(0); ok('undo leaves the grotto', w.props.size === 1 && w.height(20, 18) < 0);
  a.redo(); a.update(0); ok('redo restores the palm above the grotto', tree && drawn(tree.id));
  void before;
  return R.join('\n');
})()
