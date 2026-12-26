// Screenshots of dev/models.html through the game's own renderer.
// Usage: node assets/blender/shoot.mjs <outdir> name="query" ...   ("hero@1920x1080=ship=...")
// PLAYWRIGHT: path to playwright's index.mjs. CHROMIUM: a browser binary.
// Runs its own vite server with a private cache, shoots, and stops it.
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'vite';

const { chromium } = await import(process.env.PLAYWRIGHT ?? 'playwright');
const [out, ...shots] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const server = await createServer({
  cacheDir: join(tmpdir(), 'voidstrike-shoot-vite'),
  logLevel: 'error',
  server: { port: 5263, strictPort: false, hmr: false, watch: null, forwardConsole: false },
  optimizeDeps: { entries: ['dev/models.html'] },
});
let browser;
try {
  await server.listen();
  const base = server.resolvedUrls.local[0];
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage();
  page.on('console', (m) => ['error', 'warning'].includes(m.type()) && !/404|did not load/.test(m.text()) && console.log('PAGE', m.text().slice(0, 900)));
  page.on('pageerror', (e) => console.log('PAGE ERROR', e.message));
  for (const s of shots) {
    const i = s.indexOf('=');
    const [name, dim = '1600x900'] = s.slice(0, i).split('@');
    const [w, h] = dim.split('x').map(Number);
    await page.setViewportSize({ width: w, height: h });
    await page.goto(`${base}dev/models.html?shot=1&${s.slice(i + 1)}`);
    await page.waitForFunction('window.__ready', null, { timeout: 60000 });
    await page.screenshot({ path: `${out}/${name}.png` });
    console.log(name, JSON.stringify(await page.evaluate('window.__stats')));
  }
} finally {
  await browser?.close();
  await server.close();
}
process.exit(0);
