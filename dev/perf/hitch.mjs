import { preview } from 'vite';
const { chromium } = await import('/Users/tejas/Desktop/projects/switchboard/node_modules/playwright-core/index.mjs');
const server = await preview({ build: { outDir: process.argv[2] }, logLevel: 'error', preview: { port: 5397, strictPort: true, host: '127.0.0.1' } });
const exe = '/Users/tejas/Library/Caches/ms-playwright/chromium-1260/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing';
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
      if (prev && (gap > 34 || cpu > 20)) window.__h.push({ t: Math.round(t), gap: Math.round(gap), cpu: Math.round(cpu), dp: now.p - prev.p, dx: now.x - prev.x, dg: now.g - prev.g, calls: i.render.calls, tris: i.render.triangles });
      prev = now;
    });
  });
  await page.goto('http://127.0.0.1:5397/?perf');
  await page.waitForFunction(() => window.__vs, null, { timeout: 30000 });
  const press = (k) => page.keyboard.press(k, { delay: 90 });
  await page.waitForTimeout(6000);
  const heading = () => page.evaluate(() => [...document.querySelectorAll('#ui h1')].filter((e) => e.checkVisibility({ visibilityProperty: true })).map((e) => e.textContent.trim().toLowerCase()).join('|'));
  for (let i = 0; i < 6 && !(await heading()).includes('fly solo'); i++) { await press('Enter'); await page.waitForTimeout(900); }
  for (let i = 0; i < 5; i++) { await press('ArrowDown'); await page.waitForTimeout(200); }
  const start = await page.evaluate(() => { window.__h.length = 0; return Math.round(performance.now()); });
  await press('Enter');
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(+(process.argv[3] ?? 75) * 1000);
  const h = await page.evaluate(() => window.__h);
  console.log('match start at', start, 'ms; slow frames:', h.length);
  for (const x of h.slice(0, 40)) console.log(`+${((x.t - start) / 1000).toFixed(1)}s gap ${x.gap} cpu ${x.cpu} programs +${x.dp} textures +${x.dx} geoms +${x.dg} calls ${x.calls} tris ${x.tris}`);
} finally { await browser?.close(); await new Promise((r) => server.httpServer.close(r)); }
process.exit(0);
