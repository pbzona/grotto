import { spawn, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import net from 'node:net';
import { createServer } from 'node:http';
import { once } from 'node:events';

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}
const port = await freePort(), origin = `http://127.0.0.1:${port}`, session = `grotto-check-${process.pid}`;
const game = new URL('.', import.meta.resolve('@grotto/game/package.json'));
const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], { cwd: game, stdio: 'inherit' });
function browser(args, input) {
  const result = spawnSync('agent-browser', ['--session', session, ...args], { input, encoding: 'utf8', timeout: 120000, maxBuffer: 8 * 1024 * 1024 });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(result.stderr || result.stdout || 'Browser command failed');
  return result.stdout;
}
function evaluate(code) {
  const response = JSON.parse(browser(['eval', '--stdin', '--json'], code));
  if (!response.success) throw new Error(JSON.stringify(response.error));
  return response.data.result;
}
// Software rendering can keep Chrome busy longer than one CDP evaluation.
// Wait for a loopback notification instead of polling the busy page over CDP.
async function runSuite(file, source) {
  const done = createServer((req, res) => {
    res.writeHead(204).end();
    if (req.method === 'POST' && req.headers.origin === origin) done.emit('complete');
  });
  done.listen(0, '127.0.0.1');
  await once(done, 'listening');
  try {
    const url = `http://127.0.0.1:${done.address().port}/`;
    const completed = once(done, 'complete', { signal: AbortSignal.timeout(240000) });
    evaluate(`setTimeout(async () => {
      try { window.__suite = { result: await (${source.trim()}) }; }
      catch (error) { window.__suite = { error: String(error.stack || error) }; }
      finally { await fetch('${url}', { method: 'POST', mode: 'no-cors' }); }
    }, 0); true`);
    await completed;
    const suite = evaluate('window.__suite');
    if (suite.error) throw new Error(`${file}: ${suite.error}`);
    return suite.result;
  } finally {
    done.close();
  }
}
try {
  let ready = false;
  for (let n = 0; n < 100; n++) {
    if (server.exitCode !== null) throw new Error('Vite exited before startup');
    try { if ((await fetch(origin)).ok) { ready = true; break; } } catch {}
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  if (!ready) throw new Error('Vite startup timed out');
  const selected = process.env.GROTTO_BROWSER_MODE;
  for (const mode of selected ? [selected] : ['webgl', 'auto']) {
    if (mode !== 'webgl' && mode !== 'auto') throw new Error(`Unknown browser mode: ${mode}`);
    for (const file of process.argv[2] ? [process.argv[2]] : ['sweep.js', 'analytics.js', 'features.js', 'landmarks.js', 'shops.js', 'drag-plane.js', 'regressions.js', 'preferences.js', 'coves.js', 'street-view.js', 'trees.js', 'rope-ground.js', 'cliff-path.js', 'acute.js', 'house-snap.js', 'passages.js', 'editor-shelf.js']) {
      browser(['open', `${origin}/?test&fresh${mode === 'webgl' ? '&webgl' : ''}`]);
      browser(['wait', '--fn', '!!window.__grotto']);
      const backend = evaluate('window.__grotto.renderer.backend.constructor.name');
      const viewport = file === 'editor-shelf.js' ? evaluate('[innerWidth, innerHeight]') : null;
      if (viewport) {
        browser(['set', 'viewport', '390', '844']);
        browser(['wait', '--fn', 'innerWidth === 390 && innerHeight === 844']);
      }
      const source = readFileSync(new URL(file, import.meta.url), 'utf8');
      if (file === 'preferences.js') {
        const prior = JSON.parse(evaluate(`JSON.stringify({ quality: localStorage.getItem('grotto.quality'), shading: localStorage.getItem('grotto.shading'), sound: localStorage.getItem('grotto.sound'), crowd: localStorage.getItem('grotto.crowd') })`));
        try {
          const first = evaluate(source);
          console.log(`${mode} (${backend}) ${file}\n${first}`);
          if (typeof first !== 'string' || /(^|\n)FAIL\b/.test(first) || !first.includes('PASS ')) throw new Error(`${file} failed`);
          browser(['open', `${origin}/?test${mode === 'webgl' ? '&webgl' : ''}`]);
          browser(['wait', '--fn', '!!window.__grotto']);
          const second = evaluate(readFileSync(new URL('preferences-check.js', import.meta.url), 'utf8'));
          console.log(`${mode} (${backend}) preferences-check.js\n${second}`);
          if (typeof second !== 'string' || /(^|\n)FAIL\b/.test(second) || !second.includes('PASS ')) throw new Error('preferences-check.js failed');
          console.log('PASS preferences survive reload and cove import');
        } finally {
          try {
            evaluate(`(() => { const prior = ${JSON.stringify(prior)}; const keys = [['grotto.quality', 'quality'], ['grotto.shading', 'shading'], ['grotto.sound', 'sound'], ['grotto.crowd', 'crowd']]; for (const [key, name] of keys) { if (prior[name] === null) localStorage.removeItem(key); else localStorage.setItem(key, prior[name]); } return true; })()`);
          } catch { /* the page may be gone after a failure */ }
        }
        continue;
      }
      const result = await runSuite(file, source);
      if (viewport) browser(['set', 'viewport', ...viewport.map(String)]);
      console.log(`${mode} (${backend}) ${file}\n${result}`);
      if (typeof result !== 'string' || /(^|\n)FAIL\b/.test(result) || !result.includes('PASS ')) throw new Error(`${file} failed`);
      const rendered = await runSuite(`${file} render`, '(async () => { const image = await window.__grotto.snap(); return image.startsWith("data:image/png") && image.length > 1000; })()');
      if (!rendered) throw new Error('Render smoke check failed');
      if (file === 'regressions.js') {
        const snapshot = 'JSON.stringify({ world: window.__grotto.world.save(), hour: window.__grotto.app.hour, cove: window.__grotto.app.cove })';
        const saved = evaluate(`(() => { if (!window.__grotto.app.save()) throw new Error("Save failed"); return ${snapshot}; })()`);
        browser(['open', `${origin}/?test${mode === 'webgl' ? '&webgl' : ''}`]);
        browser(['wait', '--fn', '!!window.__grotto']);
        const restored = evaluate(snapshot);
        if (restored !== saved) throw new Error('Save did not survive page reload');
        const meta = JSON.parse(restored);
        if (meta.cove?.kind !== 'fjord' || meta.cove?.seed !== 7 || meta.hour !== 21.25) throw new Error('Reload lost non-default cove metadata or hour');
        console.log('PASS saved world, hour and cove metadata survive page reload');
      }
    }
  }
} finally {
  server.kill();
  spawnSync('agent-browser', ['--session', session, 'close'], { encoding: 'utf8', timeout: 10000 });
}
