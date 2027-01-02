// Takes the pictures listed in dev/shots.json: node dev/shots.mjs <outdir> [list.json]
// Meant for GitHub Actions (.github/workflows/shots.yml), where a software GPU draws the 3D.
//
// Each entry: { name, path, width, height, wait?, keys?, run? }
//   path  a page of the dev server, for example "dev/ui.html?view=lobby&bare=1"
//   wait  before the keys: milliseconds, or a selector that must be on the page, or a list of both
//   run   a line of JavaScript for the page, after the keys: for a moment that no key can hold
//   keys  pressed in turn, as Playwright names them ("ArrowDown"); a number in the list waits that many ms
//
// PLAYWRIGHT: path to playwright's index.mjs, which is not a dependency of this repo.
import { mkdirSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { createServer } from 'vite';

const [out = 'shots', file = 'dev/shots.json'] = process.argv.slice(2);
const list = JSON.parse(readFileSync(file, 'utf8'));
for (const { name } of list) if (!/^[\w-]+$/.test(name)) throw new Error(`Not a file name: ${name}`);
if (new Set(list.map((s) => s.name)).size !== list.length) throw new Error('Two pictures have the same name');
mkdirSync(out, { recursive: true });

const server = await createServer({
  logLevel: 'error',
  server: { port: 5263, hmr: false, watch: null, fs: { allow: ['.', realpathSync('node_modules')] } },
});
await server.listen();
const { chromium } = await import(process.env.PLAYWRIGHT ?? 'playwright');
const browser = await chromium.launch({
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--disable-gpu-watchdog'],
});

let failed = 0;
for (const { name, path, width, height, wait = [], keys = [], run } of list) {
  const started = Date.now();
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
  page.setDefaultTimeout(300_000);
  const wrong = [];
  page.on('pageerror', (e) => wrong.push(`error: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && wrong.push(`console: ${m.text().slice(0, 300)}`));
  page.on('response', (r) => r.status() >= 400 && wrong.push(`HTTP ${r.status()}: ${new URL(r.url()).pathname}`));
  try {
    await page.goto(new URL(path, server.resolvedUrls.local[0]).href);
    for (const w of [wait].flat()) await (typeof w === 'number' ? page.waitForTimeout(w) : page.waitForSelector(w, { state: 'attached' }));
    // Held for a moment: the game reads its keys once a frame, and frames are slow here.
    for (const k of keys) await (typeof k === 'number' ? page.waitForTimeout(k) : page.keyboard.press(k, { delay: 60 }));
    if (run) await page.evaluate(run);
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    await page.screenshot({ path: join(out, `${name}.png`) });
  } catch (e) {
    wrong.push(`no picture: ${e.message.split('\n')[0]}`);
  }
  await page.close();
  if (wrong.length) failed++;
  console.log(wrong.length ? 'FAIL' : 'ok  ', name, `${((Date.now() - started) / 1000).toFixed(1)} s`, ...wrong.map((w) => `\n     ${w}`));
}
await browser.close();
await server.close();
// Also ends what Vite may have left open.
process.exit(failed ? 1 : 0);
