// Screenshots of the real game: assets/blender/shoot-game.mjs <outdir> [flight]
// With `flight` it flies straight on from the launch, through the enemy hangar, a frame every 1.5 s
// Same rules as shoot.mjs: checks the machine, one page, stops everything after.
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'vite';

execFileSync(new URL('./guard.sh', import.meta.url).pathname, { stdio: 'inherit' });
const { chromium } = await import(process.env.PLAYWRIGHT ?? 'playwright');
const [out, plan] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const server = await createServer({
  cacheDir: join(tmpdir(), 'voidstrike-shoot-vite'),
  logLevel: 'error',
  server: { port: 5263, strictPort: false, hmr: false, watch: null, forwardConsole: false },
  optimizeDeps: { entries: ['index.html', 'dev/models.html'] },
});
let browser;
try {
  await server.listen();
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage({ deviceScaleFactor: 1, viewport: { width: 1280, height: 720 } });
  const t0 = Date.now();
  page.on('console', (m) => ['error', 'warning'].includes(m.type()) && console.log('PAGE', m.text().slice(0, 600)));
  page.on('pageerror', (e) => console.log('PAGE ERROR', e.message, (e.stack ?? '').slice(0, 400)));
  page.on('response', (r) => /\.glb/.test(r.url()) && console.log('MODEL', r.status(), r.url().split('/').pop(), Date.now() - t0, 'ms'));
  const shot = async (n) => { await page.screenshot({ path: `${out}/${n}.png` }); console.log('shot', n, Date.now() - t0, 'ms'); };
  const press = (k) => page.keyboard.press(k, { delay: 90 });
  const fps = (ms) => page.evaluate((ms) => new Promise((done) => {
    const t = []; const s = performance.now();
    const f = (n) => { t.push(n); n - s < ms ? requestAnimationFrame(f) : fin(); };
    const fin = () => { const d = t.slice(1).map((x, i) => x - t[i]).sort((a, b) => a - b); done({ frames: d.length, fps: +(1000 * d.length / (t.at(-1) - t[0])).toFixed(1), median: +d[d.length >> 1].toFixed(1), p95: +d[Math.floor(d.length * 0.95)].toFixed(1) }); };
    requestAnimationFrame(f);
  }), ms);
  await page.goto(server.resolvedUrls.local[0]);
  await page.waitForTimeout(4000);
  await shot('ingame-title');
  // A press can be lost while the first frames compile, so look before going on.
  const heading = () => page.evaluate(() => [...document.querySelectorAll('#ui h1')].filter((e) => e.checkVisibility({ visibilityProperty: true })).map((e) => e.textContent.trim().toLowerCase()).join());
  for (let i = 0; i < 6 && !(await heading()).includes('fly solo'); i++) { await press('Enter'); await page.waitForTimeout(900); }
  if (!(await heading()).includes('fly solo')) throw new Error(`Fly solo did not open: ${await heading()}`);
  for (let i = 0; i < 5; i++) { await press('ArrowDown'); await page.waitForTimeout(200); }
  await shot('menu-solo');
  await press('Enter');
  if (plan === 'flight') {
    const start = Date.now();
    for (let i = 0; i < 28; i++) {
      await page.waitForTimeout(Math.max(0, start + 700 + i * 1500 - Date.now()));
      await page.screenshot({ path: `${out}/flight-${String(i).padStart(2, '0')}.jpg`, type: 'jpeg', quality: 86 });
      if (i === 12) console.log('FPS', JSON.stringify(await fps(1200)));
    }
    throw 'done';
  }
  await page.waitForTimeout(9000);
  await shot('ingame-chase');
  console.log('FPS cruise', JSON.stringify(await fps(3000)));
  await page.keyboard.down('Shift');
  await page.waitForTimeout(2000);
  console.log('FPS boost', JSON.stringify(await fps(3000)));
  await shot('ingame-boost');
  await page.keyboard.up('Shift');
} catch (e) {
  if (e !== 'done') throw e;
} finally {
  await browser?.close();
  await server.close();
}
process.exit(0);
