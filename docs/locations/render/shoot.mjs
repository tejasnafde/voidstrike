// Draws the location pictures: node docs/locations/render/shoot.mjs <outdir> <width> <name ...>
// Names are <location>-<wow|play|plan>. Run it where a software GPU may be slow for a minute, not on a laptop in use.
// PLAYWRIGHT: path to playwright's index.mjs, which is not a dependency of this repo.
import { mkdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { createServer } from 'vite';

const [out, size, ...names] = process.argv.slice(2);
const width = Number(size);
const height = Math.round((width * 9) / 16);
mkdirSync(out, { recursive: true });
const server = await createServer({ logLevel: 'error', server: { port: 5264, hmr: false, watch: null, fs: { allow: ['.', realpathSync('node_modules')] } } });
await server.listen();
const { chromium } = await import(process.env.PLAYWRIGHT ?? 'playwright');
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--disable-gpu-watchdog'] });
let failed = 0;
for (const name of names) {
  const started = Date.now();
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
  page.setDefaultTimeout(900_000);
  let bad = false;
  page.on('pageerror', (e) => { bad = true; console.log('  error:', e.message); });
  page.on('console', (m) => {
    const t = m.text();
    if (t.startsWith('STATS')) console.log(' ', t);
    else if (m.type() === 'error' || m.type() === 'warning') { bad ||= m.type() === 'error'; console.log(`  ${m.type()}:`, t.slice(0, 1800)); }
  });
  try {
    await page.goto(new URL(`docs/locations/render/index.html?shot=${name}`, server.resolvedUrls.local[0]).href);
    await Promise.race([page.waitForSelector('body[data-done]', { state: 'attached' }), page.waitForEvent('pageerror').then((e) => { throw e; })]);
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    await page.screenshot({ path: join(out, `${name}.png`) });
  } catch (e) {
    bad = true;
    console.log('  no picture:', e.message.split('\n')[0]);
  }
  await page.close();
  if (bad) failed++;
  console.log(bad ? 'FAIL' : 'ok  ', name, `${((Date.now() - started) / 1000).toFixed(1)} s`);
}
await browser.close();
await server.close();
process.exit(failed ? 1 : 0);
