// Frame cost from fixed viewpoints, frame cap off, so two builds draw the same scene.
// Usage: node views.mjs <distRoot>   (QUALITY=low|medium|high, SHOTS=<prefix> for pictures,
// GOVERN=1 to leave the resolution governor on, SIZE=720x450 for another window size)
import { preview } from 'vite';
import { ASTEROIDS, MOON } from '../../src/shared/map.ts';
const { chromium } = await import('/Users/tejas/Desktop/projects/switchboard/node_modules/playwright-core/index.mjs');
const exe = process.env.CHROMIUM ?? '/Applications/Chromium.app/Contents/MacOS/Chromium';
const [width, height] = (process.env.SIZE ?? '1440x900').split('x').map(Number);
const mid = [0, 1, 2].map((i) => ASTEROIDS.reduce((a, r) => a + r.pos[i], 0) / ASTEROIDS.length);
const k = 1 - (MOON.radius + 70) / Math.hypot(...MOON.center);
const VIEWS = {
  carrier: { pos: [620, 90, -2350], dir: [-0.93, -0.05, 0.36] },
  arena: { pos: [0, 320, -1250], dir: [0, -0.08, 1] },
  rocks: { pos: [mid[0] + 500, mid[1] + 40, mid[2]], dir: [-1, 0, 0.05] },
  moon: { pos: MOON.center.map((c) => c * k), dir: [0, -0.04, 1] },
};
const server = await preview({ build: { outDir: process.argv[2] }, logLevel: 'error', preview: { port: 5397, strictPort: true, host: '127.0.0.1' } });
let browser;
try {
  browser = await chromium.launch({ executablePath: exe, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-precise-memory-info', '--disable-gpu-vsync', '--disable-frame-rate-limit'] });
  const page = await browser.newPage({ deviceScaleFactor: 1, viewport: { width, height } });
  page.on('response', (r) => r.status() >= 400 && console.log('HTTP', r.status(), r.url()));
  page.on('pageerror', (e) => console.log('PAGE ERROR', e.message.slice(0, 300)));
  if (process.env.QUALITY) await page.addInitScript((quality) => localStorage.setItem('voidstrike.settings', JSON.stringify({ quality })), process.env.QUALITY);
  await page.addInitScript(() => {
    const raf = window.requestAnimationFrame.bind(window); window.__f = [];
    let last = 0; window.requestAnimationFrame = (cb) => raf((t) => { const a = performance.now(); cb(t); window.__f.push([t - last, performance.now() - a]); last = t; });
  });
  await page.goto('http://127.0.0.1:5397/?perf' + (process.env.GOVERN ? '' : '&fixed'));
  await page.waitForFunction(() => window.__vs, null, { timeout: 30000 });
  await page.waitForTimeout(7000);
  const press = (key) => page.keyboard.press(key, { delay: 90 });
  const heading = () => page.evaluate(() => [...document.querySelectorAll('#ui h1')].filter((e) => e.checkVisibility({ visibilityProperty: true })).map((e) => e.textContent.trim().toLowerCase()).join('|'));
  for (let i = 0; i < 6 && !(await heading()).includes('fly solo'); i++) { await press('Enter'); await page.waitForTimeout(900); }
  for (let i = 0; i < 5; i++) { await press('ArrowDown'); await page.waitForTimeout(200); }
  await page.evaluate(() => {
    const r = window.__vs.renderer; const draw = r.renderMatch;
    r.renderMatch = (f, id, dt) => {
      const v = window.__view; if (!v) return draw(f, id, dt);
      const n = Math.hypot(...v.dir); const [x, y, z] = v.dir.map((c) => c / n);
      // Shortest turn from the model's nose, -Z, to the wanted direction.
      const q = [y, -x, 0, 1 - z]; const l = Math.hypot(...q); const rot = l < 1e-4 ? [0, 1, 0, 0] : q.map((c) => c / l);
      const ships = f.state.ships.map((s) => (s.id === id ? { ...s, pos: v.pos, rot, vel: [0, 0, 0], alive: true, boosting: false, throttle: 0.5, hull: s.hullMax } : s));
      draw({ state: { ...f.state, ships }, events: [] }, id, dt);
    };
  });
  await press('Enter');
  for (const [name, view] of Object.entries(VIEWS)) {
    await page.evaluate((v) => { window.__view = v; }, view);
    await page.waitForTimeout(2000);
    await page.evaluate(() => { window.__f.length = 0; });
    await page.waitForTimeout(4000);
    const out = await page.evaluate(() => {
      const q = (i, p) => { const a = window.__f.map((x) => x[i]).sort((m, n) => m - n); return +a[Math.floor(a.length * p)].toFixed(1); };
      const r = window.__vs.renderer; const i = r.gl.info;
      return `frame p50 ${q(0, 0.5)} p95 ${q(0, 0.95)} | cpu p50 ${q(1, 0.5)} p95 ${q(1, 0.95)} | calls ${i.render.calls} tris ${i.render.triangles} scale ${r.scale.toFixed(2)} heap ${Math.round(performance.memory.usedJSHeapSize / 1048576)} MB`;
    });
    console.log(name.padEnd(8), out);
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}-${name}.jpg`, type: 'jpeg', quality: 80 });
  }
  console.log('governor:', await page.evaluate(() => performance.getEntriesByType('mark').filter((m) => /governor|ready/.test(m.name)).map((m) => `${m.name} @${(m.startTime / 1000).toFixed(1)}s`).join(', ')));
} finally { await browser?.close(); await new Promise((r) => server.httpServer.close(r)); }
process.exit(0);
