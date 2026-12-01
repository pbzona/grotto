(async () => {
  const g = window.__grotto, a = g.app, t = g.tools, w = g.world, R = [];
  const c = g.renderer.domElement;
  const scr = (x, y, z) => { g.camera.updateMatrixWorld(); const v = new (g.camera.position.constructor)(x, y, z).project(g.camera); const r = c.getBoundingClientRect(); return [r.left + (v.x + 1) / 2 * r.width, r.top + (1 - v.y) / 2 * r.height]; };
  const ev = (type, [x, y], o = {}) => c.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, button: 0, buttons: 1, pointerId: 3, bubbles: true, ...o }));
  const drag = (p, q) => { ev('pointermove', p); ev('pointerdown', p); for (let i = 1; i <= 8; i++) ev('pointermove', [p[0] + (q[0] - p[0]) * i / 8, p[1] + (q[1] - p[1]) * i / 8]); ev('pointerup', q); };
  const ok = (n, cond, x = '') => R.push((cond ? 'PASS ' : 'FAIL ') + n + ' ' + x);
  const hs = () => t.handles.children.filter(m => m.userData.handle);
  const handle = (pred) => hs().find(m => pred(m.userData.handle));
  g.camera.position.set(24, 22, 38); g.controls.target.set(24, 1, 22); g.controls.update(); a.update(0);
  // --- terminal node drag: west end of the pier cross-walk
  const ends = [...w.nodes.values()].filter(n => w.edgesOf(n.id).length === 1 && n.x < 21 && n.z > 23 && n.z < 30);
  const pe = ends[0]; const ox = pe.x, oz = pe.z;
  drag(scr(pe.x + 0.3, pe.y, pe.z), scr(pe.x + 0.8, pe.y, pe.z - 1.7)); a.update(0);
  const movedPe = w.nodes.get(pe.id);
  ok('drag pier end without preselect', Math.hypot(movedPe.x - ox, movedPe.z - oz) > 1, `${ox},${oz} -> ${movedPe.x},${movedPe.z}`);
  // --- extend arrow on a dead end
  g.camera.position.set(movedPe.x, 20, movedPe.z + 3); g.controls.target.set(movedPe.x, 0.5, movedPe.z - 1); g.controls.update(); a.update(0);
  t.select({ kind: 'node', id: pe.id }); const ext = handle(h => h.t === 'extend'); const ne = w.edges.size;
  drag(scr(ext.position.x, ext.position.y, ext.position.z), scr(movedPe.x - 0.5, movedPe.y, movedPe.z - 3)); a.update(0);
  ok('extend arrow adds a stretch', w.edges.size === ne + 1);
  g.camera.position.set(24, 22, 38); g.controls.target.set(24, 1, 22); g.controls.update(); a.update(0);
  // --- segment extrude on the stepped west house's hi part? use the east hip stilt house
  const h = [...w.houses.values()].find(h => h.volumes[0].x0 === 30.5);
  t.select({ kind: 'house', id: h.id, vi: 0 }); a.update(0);
  const rest = hs().map(m => m.userData.handle.t).sort().join(',');
  ok('house at rest shows six handles', rest === 'floors,move,side,side,side,side', rest);
  const far = handle(x => x.t === 'side' && x.side === 2); t.frame();
  ev('pointermove', scr(far.position.x, far.position.y, far.position.z), { buttons: 0 });
  ok('handle behind the house is not pickable', t.layer.hot !== far);
  t.revealFor(0);
  const segs = hs().filter(m => m.userData.handle.t === 'seg');
  ok('segment handles revealed on one wall', segs.length >= 2 && segs.every(m => m.userData.handle.side === 0), String(segs.length));
  const sg = segs[0]; // south wall, facing the camera
  const nv = h.volumes.length;
  drag(scr(sg.position.x, sg.position.y, sg.position.z), scr(sg.position.x, sg.position.y, sg.position.z + 1.6)); a.update(0);
  const edited = w.houses.get(h.id);
  ok('segment extruded into a wing', edited.volumes.length === nv + 1, JSON.stringify(edited.volumes.at(-1) && [edited.volumes.at(-1).x0, edited.volumes.at(-1).z0, edited.volumes.at(-1).x1, edited.volumes.at(-1).z1]));
  // --- lift part of the longhouse-like main volume
  const L = [...w.houses.values()].find(h => h.volumes[0].x0 === 19.5 && h.volumes[0].z0 === 11);
  t.select({ kind: 'house', id: L.id, vi: 0 }); a.update(0); t.revealFor('roof');
  const lifts = hs().filter(m => m.userData.handle.t === 'lift');
  ok('lift handles shown', lifts.length >= 2, String(lifts.length));
  const lf = lifts[0]; const before = L.volumes.length;
  const p0 = scr(lf.position.x, lf.position.y, lf.position.z);
  ev('pointermove', p0); ev('pointerdown', p0); for (let i = 1; i <= 6; i++) ev('pointermove', [p0[0], p0[1] - i * 10]); ev('pointerup', [p0[0], p0[1] - 60]); a.update(0);
  const lifted = w.houses.get(L.id), fl = lifted.volumes.map(v => v.floors + v.roof[0]).join(',');
  ok('lift split the volume', lifted.volumes.length > before && lifted.volumes.some(v => v.roof === 'flat'), fl);
  // terrace door exists?
  const hb = { mb: null }; 
  // --- placing: R turns the footprint, cliffs refuse
  t.setTool('house'); t.preset = 'cottage';
  const V = g.camera.position.constructor;
  const r0 = t.rectFrom(new V(24, 0, 20), new V(24, 0, 20), false); t.rotate();
  const r1 = t.rectFrom(new V(24, 0, 20), new V(24, 0, 20), false); t.rotate();
  ok('R turns the house being placed', (r0.x1 - r0.x0) === (r1.z1 - r1.z0) && (r0.z1 - r0.z0) === (r1.x1 - r1.x0), JSON.stringify([r0, r1]));
  let cliff = null;
  for (let x = 3; x < 45 && !cliff; x += 0.5) for (let z = 3; z < 45 && !cliff; z += 0.5) {
    const r = t.rectFrom(new V(x, 0, z), new V(x, 0, z), false);
    if (w.footprintFree(r.x0, r.z0, r.x1, r.z1) && t.steep(t.previewHouse(r))) cliff = new V(x, 0, z);
  }
  const nh = w.houses.size;
  if (cliff) t.commitHouse(cliff, cliff, false);
  ok('a house will not straddle a cliff', cliff && w.houses.size === nh, cliff ? `${cliff.x},${cliff.z}` : 'no cliff found');
  // --- walkways: posts clicked in a straight line fold away; deleting a mid-run post bridges the gap
  t.setTool('walk');
  let site = null;
  for (let z = 4; z < 44 && !site; z += 1) for (let x = 4; x < 36 && !site; x += 1) {
    let open = true;
    for (let k = 0; k <= 8 && open; k++) open = w.height(x + k, z) < -0.5 && !w.houseAt(x + k, z, 1);
    if (open && ![...w.nodes.values()].some(n => Math.hypot(n.x - x - 4, n.z - z) < 7)) site = [x, z];
  }
  const n0 = w.nodes.size, e0 = w.edges.size;
  if (site) {
    const [sx, sz] = site;
    t.startWalkAt(new V(sx, 0, sz));
    for (const k of [3, 6, 8]) t.walkTo(new V(sx + k, 0, sz));
    t.endChain();
  }
  ok('posts in a straight line fold into one stretch', site && w.nodes.size === n0 + 2 && w.edges.size === e0 + 1, site ? `${w.nodes.size - n0} posts ${w.edges.size - e0} stretches` : 'no open water');
  if (site) {
    const [sx, sz] = site;
    t.startWalkAt(new V(sx, 0, sz + 4));
    t.walkTo(new V(sx + 3, 0, sz + 4)); t.walkTo(new V(sx + 5, 0, sz + 6));
    t.endChain();
    const mid = [...w.nodes.values()].find(n => Math.hypot(n.x - sx - 3, n.z - sz - 4) < 0.2);
    const n1 = w.nodes.size, e1 = w.edges.size;
    t.select({ kind: 'node', id: mid.id }); t.deleteSelection();
    ok('removing a mid-run post bridges the walkway', w.nodes.size === n1 - 1 && w.edges.size === e1 - 1, `${n1 - w.nodes.size} ${e1 - w.edges.size}`);
  }
  // --- a post's own decking (landing, corner, door threshold) never shares a height with the boards that overlap it
  {
    a.rebuildAll();
    const geo = a.structures.geometry, P = geo.getAttribute('position').array, Nm = geo.getAttribute('normal').array, I = geo.index.array;
    const owners = a.structures.userData.owners, tri = a.structures.userData.triOwner;
    let flush = 0, seated = 0;
    for (let k = 0; k < tri.length; k++) {
      const key = owners[tri[k]]; if (!key || !key.startsWith('w:n:')) continue;
      const n = w.nodes.get(key.slice(4)); if (!n || Nm[I[k * 3] * 3 + 1] < 0.9) continue;   // walking surfaces only
      const ys = [0, 1, 2].map(j => P[I[k * 3 + j] * 3 + 1]);
      if (ys.every(y => Math.abs(y - n.y) < 1e-4)) flush++;
      else if (ys.every(y => n.y - y > 0.005 && n.y - y < 0.05)) seated++;
    }
    ok('junction decking sits just below the walkway boards', flush === 0 && seated > 0, `${flush} flush, ${seated} seated`);
  }
  t.setTool('select');
  // --- the move and floors handles float clear of every kind of roof, near and far
  {
    const V = g.camera.position.constructor, ray = new t.ray.constructor();
    const hh = [...w.houses.values()].find(h => h.volumes.length === 1 && h.volumes[0].x1 - h.volumes[0].x0 <= 3.5 && h.volumes[0].z1 - h.volumes[0].z0 <= 3 && (h.volumes[0].kind ?? 'room') === 'room');
    const v0 = hh.volumes[0], cx = (v0.x0 + v0.x1) / 2, cz = (v0.z0 + v0.z1) / 2;
    t.select({ kind: 'house', id: hh.id, vi: 0 });
    // how much of a handle's disc the buildings cover, from where the camera stands
    const covered = (m) => {
      const fwd = new V(0, 0, 1).applyQuaternion(g.camera.quaternion), r = m.scale.x; let n = 0;
      for (const [x, y] of [[0, 0], [0.7, 0], [-0.7, 0], [0, 0.7], [0, -0.7]]) {
        const p = new V(x * r, y * r, 0).applyQuaternion(g.camera.quaternion).add(m.position).addScaledVector(fwd, 0.6 * r);
        const dist = p.distanceTo(g.camera.position);
        ray.set(g.camera.position, p.clone().sub(g.camera.position).normalize());
        const hit = ray.intersectObject(a.structures, false)[0];
        if (hit && hit.distance < dist - 1e-3) n++;
      }
      return n;
    };
    const set = (roof, kind, awning) => {
      const cur = () => w.houses.get(hh.id);
      if (cur().volumes[0].roof !== roof) t.houseEdit('roof', roof);
      if ((cur().volumes[0].kind ?? 'room') !== kind) t.houseEdit('kind', kind);
      if (cur().awning !== awning) t.houseEdit('toggle', 'awning');
      const c = cur(); return c.volumes[0].roof === roof && (c.volumes[0].kind ?? 'room') === kind && c.awning === awning;
    };
    for (const [name, roof, kind, awning] of [['gable', 'gable', 'room', false], ['hip', 'hip', 'room', false], ['shed', 'shed', 'room', false], ['flat', 'flat', 'room', false], ['shaded flat', 'flat', 'room', true], ['tower', 'hip', 'tower', false], ['lookout', 'hip', 'lookout', false]]) {
      const applied = set(roof, kind, awning), bad = [];
      const y = hs().find(m => m.userData.handle.t === 'move').userData.at.y;
      for (const [dx, dy, dz] of [[5, 9, 10], [-2.5, 3, 2], [3, 3.5, -2.5]]) {
        g.camera.position.set(cx + dx, y + dy, cz + dz); g.controls.target.set(cx, y, cz); g.controls.update(); a.update(0); t.refreshHandles();
        for (const m of hs()) if (m.userData.handle.t === 'move' || m.userData.handle.t === 'floors') { const n = covered(m); if (n) bad.push(`${m.userData.handle.t}@${dx},${dy},${dz}:${n}/5`); }
      }
      ok(`handles clear a ${name} roof`, applied && !bad.length, applied ? bad.join(' ') : 'edit refused');
    }
  }
  // --- a prop lands where the pointer is: on the boards of a dock under it, not on the sea behind them
  {
    const { propBase } = await import('/src/props.ts');
    const { deckAt } = await import('/src/walks.ts');
    let spot = null;
    for (const e of w.edges.values()) {
      const p = w.nodes.get(e.a), q = w.nodes.get(e.b), L = Math.hypot(q.x - p.x, q.z - p.z);
      if (e.style !== 'deck' || L < 3 || Math.abs(p.y - q.y) > 1e-3) continue;
      const mx = (p.x + q.x) / 2, mz = (p.z + q.z) / 2, sx = -(q.z - p.z) / L, sz = (q.x - p.x) / L;
      // open water on both sides, and nothing else standing nearby
      if ([-2, -1, 0, 1, 2].some(k => w.height(mx + sx * k, mz + sz * k) > -0.5 || deckAt(w, mx + sx * k * 1.2, mz + sz * k * 1.2) > -1 && k)) continue;
      if ([...w.props.values()].some(o => Math.hypot(o.x - mx, o.z - mz) < 2) || w.houseAt(mx, mz, 2)) continue;
      spot = { e, mx, mz, sx, sz, y: p.y }; break;
    }
    ok('found a dock over open water', !!spot);
    if (spot) {
      const { e, mx, mz, sx, sz, y } = spot, off = e.width * 0.36;
      // look across the dock and point at its far edge: the sea under the pointer is well clear of the boards
      g.camera.position.set(mx + sx * 8, y + 5, mz + sz * 8); g.controls.target.set(mx, y, mz); g.controls.update(); a.update(0);
      const tx = mx - sx * off, tz = mz - sz * off;
      t.setTool('prop'); t.propType = 'crane'; t.propRot = 0;
      const at = scr(tx, y, tz), before = new Set(w.props.keys());
      ev('pointermove', at, { buttons: 0 });
      ok('prop ghost follows the pointer onto the dock', t.hover && Math.hypot(t.hover.x - tx, t.hover.z - tz) < 0.05 && Math.abs(t.hover.y - y) < 0.05, t.hover ? `${t.hover.x.toFixed(2)},${t.hover.y.toFixed(2)},${t.hover.z.toFixed(2)} for ${tx.toFixed(2)},${y},${tz.toFixed(2)}` : 'no hover');
      ev('pointerdown', at); ev('pointerup', at); a.update(0);
      const placed = [...w.props.values()].filter(p => !before.has(p.id));
      ok('prop placed on the dock under the pointer', placed.length === 1 && Math.hypot(placed[0].x - tx, placed[0].z - tz) < 0.08 && Math.abs(propBase(w, placed[0]) - y) < 0.02, placed.map(p => `${p.type} ${p.x},${p.z} base ${propBase(w, p).toFixed(2)}`).join(' ') || 'nothing placed');
      // on the water in front of the boards it is refused rather than stood on the seabed
      const wet = scr(mx + sx * (e.width / 2 + 0.6), 0.2, mz + sz * (e.width / 2 + 0.6)), n1 = w.props.size;
      ev('pointermove', wet, { buttons: 0 }); ev('pointerdown', wet); ev('pointerup', wet); a.update(0);
      ok('prop over open water is refused', w.props.size === n1);
      t.setTool('select');
    }
  }
  return R.join('\n');
})()
