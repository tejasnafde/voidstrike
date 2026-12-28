// Every slow frame, in the menu and in a solo match, with what was newly compiled or
// uploaded in it. Usage: node hitch.mjs <distRoot> [seconds]
// From 24 s on it forces what a short match may never reach: each kind of event, a
// skim over the moon, a carrier breaking up, and that carrier whole again.
import { preview } from 'vite';
const { chromium } = await import('/Users/tejas/Desktop/projects/switchboard/node_modules/playwright-core/index.mjs');
// Stretches without a pause, and what ran in them.
function busy(profile, least) {
  const nodes = new Map(profile.nodes.map((n) => [n.id, n])); const parent = new Map();
  for (const n of profile.nodes) for (const c of n.children ?? []) parent.set(c, n.id);
  const name = (id) => { const f = nodes.get(id).callFrame; return `${f.functionName || '(anon)'}:${f.lineNumber}`; };
  let run = []; let t = 0; let from = 0;
  const end = () => {
    const ms = run.reduce((a, r) => a + r[1], 0) / 1000;
    if (ms >= least) {
      const all = new Map(); const self = new Map();
      for (const [id, d] of run) { const seen = new Set(); self.set(name(id), (self.get(name(id)) ?? 0) + d); for (let p = id; p; p = parent.get(p)) if (!seen.has(name(p))) { seen.add(name(p)); all.set(name(p), (all.get(name(p)) ?? 0) + d); } }
      const top = (m, n) => [...m].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, d]) => `${k} ${Math.round(d / 1000)}`).join(', ');
      console.log(`busy ${Math.round(ms)} ms at +${(from / 1e6).toFixed(1)}s | self: ${top(self, 4)} | within: ${top(all, 9)}`);
    }
    run = [];
  };
  profile.samples.forEach((id, k) => { const d = profile.timeDeltas[k + 1] ?? 0; t += profile.timeDeltas[k]; const f = nodes.get(id).callFrame.functionName; if (f === '(idle)' || f === '(program)') end(); else { if (!run.length) from = t; run.push([id, d]); } });
  end();
}

const server = await preview({ build: { outDir: process.argv[2] }, logLevel: 'error', preview: { port: 5397, strictPort: true, host: '127.0.0.1' } });
const exe = process.env.CHROMIUM ?? '/Applications/Chromium.app/Contents/MacOS/Chromium';
let browser;
try {
  browser = await chromium.launch({ executablePath: exe, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage({ deviceScaleFactor: 1, viewport: { width: 1280, height: 720 } });
  page.on('response', (r) => r.status() >= 400 && console.log('HTTP', r.status(), r.url()));
  await page.addInitScript(() => {
    const raf = window.requestAnimationFrame.bind(window); window.__h = []; let last = 0; let prev = null;
    window.requestAnimationFrame = (cb) => raf((t) => {
      const a = performance.now(); cb(t); const cpu = performance.now() - a; const gap = last ? t - last : 0; last = t;
      const r = window.__vs?.renderer; if (!r) return; const i = r.gl.info;
      const now = { p: i.programs.length, x: i.memory.textures, g: i.memory.geometries };
      if (!window.__first && i.render.calls > 0) window.__first = Math.round(performance.now());
      if (prev && (gap > 34 || cpu > 20)) window.__h.push({ t: Math.round(t), gap: Math.round(gap), cpu: Math.round(cpu), dp: now.p - prev.p, dx: now.x - prev.x, dg: now.g - prev.g, calls: i.render.calls, tris: i.render.triangles });
      prev = now;
    });
  });
  // COLD=1: new variable names each run, so the driver's shader cache cannot help, as on a first launch.
  if (process.env.COLD) await page.addInitScript((tag) => {
    const gl = WebGL2RenderingContext.prototype; const source = gl.shaderSource;
    gl.shaderSource = function (shader, text) { source.call(this, shader, text.replace(/\b(vUv|vViewPosition|vWorldPosition|vNormal|vDir|vCol|outColor|pc_fragColor)\b/g, `$1${tag}`)); };
  }, 'x' + Date.now().toString(36));
  // NOAUDIO=1: the audio module prepares its sounds on this thread too; without it the rest is ours.
  if (process.env.NOAUDIO) await page.addInitScript(() => { delete window.OfflineAudioContext; });
  if (process.env.QUALITY) await page.addInitScript((quality) => localStorage.setItem('voidstrike.settings', JSON.stringify({ quality })), process.env.QUALITY);
  const cdp = await page.context().newCDPSession(page);
  const profile = async () => { await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 1000 }); await cdp.send('Profiler.start'); };
  if (process.env.PROFILE === 'menu') await profile();
  await page.goto('http://127.0.0.1:5397/?perf');
  await page.waitForFunction(() => window.__vs, null, { timeout: 30000 });
  const press = (k) => page.keyboard.press(k, { delay: 90 });
  // EARLY=1: a pilot who launches as soon as the menu answers, long before all is ready.
  if (process.env.EARLY) await page.waitForTimeout(1200);
  else await page.waitForFunction(() => performance.getEntriesByName('match ready')[0] || performance.now() > (window.__vs.renderer.scene && !performance.getEntriesByType('measure').length ? 9000 : 40000), null, { timeout: 45000 });
  const title = await page.evaluate(() => ({ parts: performance.getEntriesByType('measure').map((m) => `${m.name.replace('build ', '')} ${Math.round(m.duration)}${m.name.startsWith('warm') ? '@' + (m.startTime / 1000).toFixed(1) : ''}`).join(', '), ready: Math.round(performance.getEntriesByName('match ready')[0]?.startTime ?? 0), paint: Math.round(performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? 0), first: window.__first, h: window.__h.slice() }));
  const show = (list, from) => { for (const x of list.slice(0, 40)) console.log(`+${((x.t - from) / 1000).toFixed(1)}s gap ${x.gap} cpu ${x.cpu} programs +${x.dp} textures +${x.dx} geoms +${x.dg} calls ${x.calls} tris ${x.tris}`); };
  console.log('first drawn menu frame at', title.first, 'ms after navigation; slow frames in the menu:', title.h.length);
  console.log('first paint', title.paint, 'ms; ready for a match', title.ready, 'ms; build ms:', title.parts);
  show(title.h, 0);
  const over = title.h.filter((x) => x.gap > 50 || x.cpu > 50);
  const steps = await page.evaluate(() => window.__vs.renderer.diagnostics?.().steps ?? []);
  console.log('steps, ms:', steps.map((x) => `${x.name} ${x.ms}`).join(', '));
  console.log(`menu frames over 50 ms: ${over.length}, worst ${Math.max(0, ...title.h.map((x) => Math.max(x.gap, x.cpu)))} ms`);
  if (process.env.PROFILE === 'menu') busy((await cdp.send('Profiler.stop')).profile, 15);
  const heading = () => page.evaluate(() => [...document.querySelectorAll('#ui h1')].filter((e) => e.checkVisibility({ visibilityProperty: true })).map((e) => e.textContent.trim().toLowerCase()).join('|'));
  for (let i = 0; i < 6 && !(await heading()).includes('fly solo'); i++) { await press('Enter'); await page.waitForTimeout(process.env.EARLY ? 250 : 900); }
  for (let i = 0; i < 5; i++) { await press('ArrowDown'); await page.waitForTimeout(process.env.EARLY ? 40 : 200); }
  const start = await page.evaluate(() => { window.__h.length = 0; return Math.round(performance.now()); });
  await press('Enter');
  await page.keyboard.down('KeyW');
  // PROFILE=0 leaves the profiler off: switching it on at launch costs time of its own.
  // PROFILE=menu profiles the loading instead of the match.
  const profiling = !process.env.PROFILE || process.env.PROFILE === '1';
  if (profiling) await profile();
  await page.evaluate(() => {
    const r = window.__vs.renderer; const draw = r.renderMatch; const t0 = performance.now(); const done = new Set();
    r.renderMatch = (f, id, dt) => {
      const t = (performance.now() - t0) / 1000; const once = (at) => t > at && !done.has(at) && done.add(at);
      const me = f.state.ships.find((s) => s.id === id); const foe = f.state.ships.find((s) => s.team !== me.team);
      const events = [...f.events]; let state = f.state; const pos = me.pos.map((v, i) => v + me.vel[i] * 0.6);
      if (once(24)) events.push({ type: 'explode', what: 'ship', id: foe.id, team: foe.team, pos }, { type: 'explode', what: 'missile', id: 9999, team: 1, pos }, { type: 'flakburst', pos }, { type: 'scrape', shipId: id, pos, speed: 60 });
      if (once(26)) events.push({ type: 'hit', targetId: id, onShield: true, damage: 30, pos: me.pos }, { type: 'hit', targetId: foe.id, onShield: false, damage: 30, pos: foe.pos }, { type: 'evade', shipId: foe.id, dir: 1 }, { type: 'impact', pos, kind: 'missile' });
      if (t > 28 && t < 32) { const k = 20060 / Math.hypot(3500, 22300); state = { ...state, ships: state.ships.map((s) => (s === me ? { ...s, pos: [3500 - 3500 * k, -22300 + 22300 * k, (t - 28) * 150] } : s)) }; }
      if (once(34)) events.push({ type: 'explode', what: 'hardpoint', id: 101, team: 0, pos: [0, 80, -2100] }, { type: 'explode', what: 'capital', id: 100, team: 0, pos: [0, 0, -2100] });
      if (t > 34 && t < 48) state = { ...state, capitals: state.capitals.map((c) => (c.id === 100 ? { ...c, alive: false, hull: 0 } : c)) };
      draw({ state, events }, id, dt);
    };
  });
  await page.waitForTimeout(+(process.argv[3] ?? 60) * 1000);
  const h = await page.evaluate(() => window.__h);
  console.log('match start at', start, 'ms; slow frames:', h.length);
  show(h, start);
  if (profiling) busy((await cdp.send('Profiler.stop')).profile, 40);
  console.log('governor:', await page.evaluate(() => performance.getEntriesByType('mark').filter((m) => /governor|ready|built/.test(m.name)).map((m) => `${m.name} @${(m.startTime / 1000).toFixed(1)}s`).join(', ')));
} finally { await browser?.close(); await new Promise((r) => server.httpServer.close(r)); }
process.exit(0);
