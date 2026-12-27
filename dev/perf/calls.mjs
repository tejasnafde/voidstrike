// WebGL calls per frame, in the menu and in a match, and what each draw is for. On Windows
// every call is translated in the GPU process, so their number is processor time there.
// Usage: node calls.mjs <distRoot>   (QUALITY=low|medium|high, LIST=1 for the draws by name)
import { preview } from 'vite';
const { chromium } = await import(process.env.PLAYWRIGHT ?? '/Users/tejas/Desktop/projects/switchboard/node_modules/playwright-core/index.mjs');
const VIEWS = { carrier: { pos: [620, 90, -2350], dir: [-0.93, -0.05, 0.36] }, arena: { pos: [0, 320, -1250], dir: [0, -0.08, 1] } };
const server = await preview({ build: { outDir: process.argv[2] }, logLevel: 'error', preview: { port: 5396, strictPort: true, host: '127.0.0.1' } });
let browser;
try {
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM ?? '/Applications/Chromium.app/Contents/MacOS/Chromium', args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio'] });
  const page = await browser.newPage({ deviceScaleFactor: 1, viewport: { width: 1440, height: 900 } });
  page.on('pageerror', (e) => console.log('PAGE ERROR', e.message.slice(0, 300)));
  await page.addInitScript((quality) => {
    if (quality) localStorage.setItem('voidstrike.settings', JSON.stringify({ quality }));
    const p = WebGL2RenderingContext.prototype; const n = (window.__n = {});
    for (const k of Object.getOwnPropertyNames(p)) {
      const d = Object.getOwnPropertyDescriptor(p, k);
      if (typeof d.value !== 'function') continue;
      const group = /^draw(Arrays|Elements)/.test(k) ? 'draws' : /^uniform/.test(k) ? 'uniforms' : k;
      p[k] = function (...a) { n[group] = (n[group] ?? 0) + 1; return d.value.apply(this, a); };
    }
  }, process.env.QUALITY);
  await page.goto('http://127.0.0.1:5396/?perf&fixed');
  await page.waitForFunction(() => performance.getEntriesByName('match ready')[0], null, { timeout: 120000 });
  await page.waitForTimeout(4000);
  const count = async (name) => {
    const { frames, n, list } = await page.evaluate(async () => {
      const gl = window.__vs.renderer.gl; const direct = gl.renderBufferDirect; const list = {};
      gl.renderBufferDirect = function (cam, scene, g, m, o, group) {
        const path = []; for (let q = o; q && path.length < 3; q = q.parent) if (q.name) path.unshift(q.name);
        const key = `${cam.isOrthographicCamera ? (m.type === 'MeshDepthMaterial' ? 'shadow' : 'pass') : 'scene'} ${m.type} ${path.join('/') || '-'} ${g.index?.count ?? g.attributes.position?.count ?? ''}`;
        list[key] = (list[key] ?? 0) + 1; return direct.call(this, cam, scene, g, m, o, group);
      };
      const frame = () => new Promise(requestAnimationFrame);
      await frame();
      for (const k in window.__n) window.__n[k] = 0;
      for (let i = 0; i < 60; i++) await frame();
      gl.renderBufferDirect = direct;
      return { frames: 60, n: { ...window.__n }, list };
    });
    const per = Object.entries(n).map(([k, v]) => [k, v / frames]).sort((a, b) => b[1] - a[1]).filter((x) => x[1] >= 0.5);
    console.log(`${name} | all calls ${Math.round(per.reduce((a, x) => a + x[1], 0))} | ${per.slice(0, 12).map(([k, v]) => `${k} ${v.toFixed(v < 10 ? 1 : 0)}`).join(', ')} | programs ${await page.evaluate(() => window.__vs.renderer.gl.info.programs.length)}`);
    if (process.env.LIST) for (const [k, v] of Object.entries(list).sort((a, b) => b[1] - a[1])) console.log(`    ${(v / frames).toFixed(1)} ${k}`);
  };
  await count('menu');
  const press = (key) => page.keyboard.press(key, { delay: 90 });
  const heading = () => page.evaluate(() => [...document.querySelectorAll('#ui h1')].filter((e) => e.checkVisibility({ visibilityProperty: true })).map((e) => e.textContent.trim().toLowerCase()).join('|'));
  for (let i = 0; i < 6 && !(await heading()).includes('fly solo'); i++) { await press('Enter'); await page.waitForTimeout(900); }
  for (let i = 0; i < 5; i++) { await press('ArrowDown'); await page.waitForTimeout(200); }
  await page.evaluate(() => {
    const r = window.__vs.renderer; const draw = r.renderMatch;
    r.renderMatch = (f, id, dt) => {
      const v = window.__view; if (!v) return draw(f, id, dt);
      const n = Math.hypot(...v.dir); const [x, y, z] = v.dir.map((c) => c / n);
      const q = [y, -x, 0, 1 - z]; const l = Math.hypot(...q); const rot = l < 1e-4 ? [0, 1, 0, 0] : q.map((c) => c / l);
      const ships = f.state.ships.map((s) => (s.id === id ? { ...s, pos: v.pos, rot, vel: [0, 0, 0], alive: true, boosting: false, throttle: 0.5, hull: s.hullMax } : s));
      draw({ ...f, state: { ...f.state, ships } }, id, dt);
    };
  });
  await press('Enter');
  for (const [name, view] of Object.entries(VIEWS)) {
    await page.evaluate((v) => { window.__view = v; }, view);
    await page.waitForTimeout(4000);
    await count(name);
  }
} finally {
  await browser?.close();
  await new Promise((done) => server.httpServer.close(done));
}
process.exit(0);
