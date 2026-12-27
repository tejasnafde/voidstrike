// What each part of a match costs: hides one at a time, on and off in turns within one session,
// so this machine's drift cancels out. Usage: node costs.mjs <distRoot>   (QUALITY, SIZE as in views.mjs)
import { preview } from 'vite';
import { ASTEROIDS, MOON } from '../../src/shared/map.ts';
const { chromium } = await import('/Users/tejas/Desktop/projects/switchboard/node_modules/playwright-core/index.mjs');
const exe = process.env.CHROMIUM ?? '/Applications/Chromium.app/Contents/MacOS/Chromium';
const [width, height] = (process.env.SIZE ?? '1440x900').split('x').map(Number);
const mid = [0, 1, 2].map((i) => ASTEROIDS.reduce((a, r) => a + r.pos[i], 0) / ASTEROIDS.length);
const k = 1 - (MOON.radius + 70) / Math.hypot(...MOON.center);
const VIEWS = {
  carrier: { pos: [620, 90, -2350], dir: [-0.93, -0.05, 0.36] },
  rocks: { pos: [mid[0] + 500, mid[1] + 40, mid[2]], dir: [-1, 0, 0.05] },
  moon: { pos: MOON.center.map((c) => c * k), dir: [0, -0.04, 1] },
};
const server = await preview({ build: { outDir: process.argv[2] }, logLevel: 'error', preview: { port: 5397, strictPort: true, host: '127.0.0.1' } });
let browser;
try {
  browser = await chromium.launch({ executablePath: exe, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--disable-gpu-vsync', '--disable-frame-rate-limit'] });
  const page = await browser.newPage({ deviceScaleFactor: 1, viewport: { width, height } });
  page.on('pageerror', (e) => console.log('PAGE ERROR', e.message.slice(0, 300)));
  if (process.env.QUALITY) await page.addInitScript((quality) => localStorage.setItem('voidstrike.settings', JSON.stringify({ quality })), process.env.QUALITY);
  await page.goto('http://127.0.0.1:5397/?perf&fixed');
  await page.waitForFunction(() => performance.getEntriesByName('match ready')[0], null, { timeout: 90000 });
  const heading = () => page.evaluate(() => [...document.querySelectorAll('#ui h1')].filter((e) => e.checkVisibility({ visibilityProperty: true })).map((e) => e.textContent.trim().toLowerCase()).join('|'));
  const press = (key) => page.keyboard.press(key, { delay: 90 });
  for (let i = 0; i < 6 && !(await heading()).includes('fly solo'); i++) { await press('Enter'); await page.waitForTimeout(900); }
  for (let i = 0; i < 5; i++) { await press('ArrowDown'); await page.waitForTimeout(200); }
  await page.evaluate(() => {
    const r = window.__vs.renderer; const draw = r.renderMatch;
    r.renderMatch = (f, id, dt) => {
      const v = window.__view; if (!v) return draw(f, id, dt);
      const n = Math.hypot(...v.dir); const [x, y, z] = v.dir.map((c) => c / n);
      const q = [y, -x, 0, 1 - z]; const l = Math.hypot(...q); const rot = l < 1e-4 ? [0, 1, 0, 0] : q.map((c) => c / l);
      const ships = f.state.ships.map((s) => (s.id === id ? { ...s, pos: v.pos, rot, vel: [0, 0, 0], alive: true, boosting: false, throttle: 0.5, hull: s.hullMax } : s));
      draw({ state: { ...f.state, ships }, events: [] }, id, dt);
    };
  });
  await press('Enter');
  for (const [name, view] of Object.entries(VIEWS)) {
    await page.evaluate((v) => { window.__view = v; }, view);
    await page.waitForTimeout(2500);
    const rows = await page.evaluate(async () => {
      const r = window.__vs.renderer; const { gl, scene } = r;
      // A mesh on another layer is neither drawn nor casts a shadow; its lights stay, so no shader changes.
      const hide = (o) => { const was = []; o.traverse((c) => { if (c.isMesh || c.isPoints) { was.push([c, c.layers.mask]); c.layers.mask = 0; } }); return () => { for (const [c, m] of was) c.layers.mask = m; }; };
      const at = ['backdrop', 'moon', 'station', 'asteroids', 'dust', 'flotsam', , , , 'fleet', 'effects'];
      const parts = { 'shadow pass': () => { gl.shadowMap.autoUpdate = false; return () => { gl.shadowMap.autoUpdate = true; }; } };
      at.forEach((n, i) => { parts[n] = () => hide(scene.children[i]); });
      parts['whole scene'] = () => hide(scene);
      const frames = (ms) => new Promise((done) => { let n = 0; const t0 = performance.now(); const f = () => { const t = performance.now() - t0; if (t > ms) done(t / n); else { n++; requestAnimationFrame(f); } }; requestAnimationFrame(f); });
      const out = [];
      for (const [part, off] of Object.entries(parts)) {
        const saved = []; let base = 0;
        for (let i = 0; i < 4; i++) {
          await frames(80); const a = await frames(450);
          const back = off(); await frames(80); const b = await frames(450); back();
          saved.push(a - b); base += a / 4;
        }
        saved.sort((a, b) => a - b);
        out.push(`${part} ${((saved[1] + saved[2]) / 2).toFixed(2)} (of ${base.toFixed(1)})`);
      }
      return out;
    });
    console.log(name.padEnd(8), 'ms saved without:', rows.join(' | '));
  }
} finally { await browser?.close(); await new Promise((r) => server.httpServer.close(r)); }
process.exit(0);
