// Performance probe of the production build. Usage: node perf.mjs <distRoot> [capped]
import { preview } from 'vite';
import { writeFileSync } from 'node:fs';
const { chromium } = await import('/Users/tejas/Desktop/projects/switchboard/node_modules/playwright-core/index.mjs');
const [root, mode] = process.argv.slice(2);
const capped = mode === 'capped';
const server = await preview({ build: { outDir: root }, logLevel: 'error', preview: { port: 5397, strictPort: true, host: '127.0.0.1' } });
const exe = process.env.CHROMIUM ?? '/Applications/Chromium.app/Contents/MacOS/Chromium';
const args = ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-precise-memory-info'];
if (!capped) args.push('--disable-gpu-vsync', '--disable-frame-rate-limit');
let browser;
try {
  browser = await chromium.launch({ executablePath: exe, args });
  const page = await browser.newPage({ deviceScaleFactor: 1, viewport: { width: 1440, height: 900 } });
  const t0 = Date.now();
  const net = [];
  page.on('response', async (r) => { const h = r.headers(); net.push({ u: r.url().split('/').pop().slice(0, 40), s: r.status(), len: +(h['content-length'] ?? 0) }); });
  page.on('pageerror', (e) => console.log('PAGE ERROR', e.message.slice(0, 300)));
  page.on('console', (m) => m.type() === 'error' && console.log('CONSOLE', m.text().slice(0, 300)));
  await page.addInitScript(() => {
    // Time spent inside each animation frame callback: the CPU cost of a frame.
    const raf = window.requestAnimationFrame.bind(window);
    window.__cpu = [];
    window.requestAnimationFrame = (cb) => raf((t) => { const a = performance.now(); cb(t); window.__cpu.push(performance.now() - a); });
  });
  if (process.env.QUALITY) await page.addInitScript((quality) => localStorage.setItem('voidstrike.settings', JSON.stringify({ quality })), process.env.QUALITY);
  await page.goto('http://127.0.0.1:5397/?perf');
  await page.waitForFunction(() => window.__vs, null, { timeout: 30000 });
  console.log('renderer ready ms', Date.now() - t0);
  const probe = (label, ms) => page.evaluate(({ ms }) => new Promise((done) => {
    const t = []; const s = performance.now(); window.__cpu.length = 0;
    const q = (a, p) => +a[Math.min(a.length - 1, Math.floor(a.length * p))].toFixed(2);
    const f = (n) => { t.push(n); n - s < ms ? requestAnimationFrame(f) : fin(); };
    const fin = () => {
      const d = t.slice(1).map((x, i) => x - t[i]).sort((a, b) => a - b);
      const c = window.__cpu.slice().sort((a, b) => a - b);
      const r = window.__vs.renderer; const i = r.gl.info;
      done({ fps: +(1000 * d.length / (t.at(-1) - t[0])).toFixed(1), frameMs: { p50: q(d, 0.5), p95: q(d, 0.95), p99: q(d, 0.99), max: q(d, 0.9999) },
        cpuMs: { p50: q(c, 0.5), p95: q(c, 0.95), max: q(c, 0.9999) }, calls: i.render.calls, tris: i.render.triangles,
        geoms: i.memory.geometries, textures: i.memory.textures, programs: i.programs?.length, scale: +r.scale.toFixed(2),
        heapMB: +(performance.memory.usedJSHeapSize / 1048576).toFixed(0) });
    };
    requestAnimationFrame(f);
  }), { ms }).then((v) => console.log(label, JSON.stringify(v)));
  const press = (k) => page.keyboard.press(k, { delay: 90 });
  await page.waitForTimeout(5000);
  await probe('title', 3000);
  const heading = () => page.evaluate(() => [...document.querySelectorAll('#ui h1')].filter((e) => e.checkVisibility({ visibilityProperty: true })).map((e) => e.textContent.trim().toLowerCase()).join('|'));
  for (let i = 0; i < 6 && !(await heading()).includes('fly solo'); i++) { await press('Enter'); await page.waitForTimeout(900); }
  for (let i = 0; i < 5; i++) { await press('ArrowDown'); await page.waitForTimeout(200); }
  await press('Enter');
  const m0 = Date.now();
  await page.waitForTimeout(2500);
  await probe('launch (in hangar)', 3000);
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(6000);
  await probe('cruise 12s', 4000);
  if (process.env.SHORT) { await probe('cruise 16s', 4000); throw 'short'; }
  const cdp = await page.context().newCDPSession(page);
  await page.waitForTimeout(Math.max(0, 40000 - (Date.now() - m0)));
  await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 500 }); await cdp.send('Profiler.start');
  await probe('combat 40s', 6000);
  const { profile } = await cdp.send('Profiler.stop');
  await page.screenshot({ path: '/tmp/vs-perf/combat.jpg', type: 'jpeg', quality: 80 });
  await probe('combat 50s', 6000);
  await page.waitForTimeout(Math.max(0, 80000 - (Date.now() - m0)));
  await probe('late 80s', 6000);
  await page.screenshot({ path: '/tmp/vs-perf/late.jpg', type: 'jpeg', quality: 80 });
  // Self time by function from the sampled profile.
  const self = new Map(); const dt = profile.timeDeltas; const byId = new Map(profile.nodes.map((n) => [n.id, n]));
  let total = 0;
  profile.samples.forEach((id, k) => { const n = byId.get(id); const key = `${n.callFrame.functionName || '(anon)'} ${n.callFrame.url.split('/').pop().slice(0, 24)}:${n.callFrame.lineNumber}`; self.set(key, (self.get(key) ?? 0) + dt[k]); total += dt[k]; });
  const top = [...self].sort((a, b) => b[1] - a[1]).slice(0, 16).map(([k, v]) => `${(100 * v / total).toFixed(1)}% ${k}`);
  console.log('PROFILE self time (combat, 6 s):\n' + top.join('\n'));
  writeFileSync('/tmp/vs-perf/profile.cpuprofile', JSON.stringify(profile));

  console.log("NET", net.length, "requests; failed:", JSON.stringify(net.filter((n) => n.s >= 400)));
} catch (e) { if (e !== 'short') throw e; } finally {
  await browser?.close();
  await new Promise((r) => server.httpServer.close(r));
}
process.exit(0);
