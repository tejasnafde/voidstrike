// What the menu shows when the graphics driver lets it down. Each case fakes one failure in
// WebGL itself, then takes a picture and prints what the game reported.
// node dev/perf/broken.mjs <dist> <folder for pictures>
import { mkdirSync } from 'node:fs';
import { preview } from 'vite';
const { chromium } = await import(process.env.PLAYWRIGHT ?? '/Users/tejas/Desktop/projects/switchboard/node_modules/playwright-core/index.mjs');

const [dist, out] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const GL = 'WebGL2RenderingContext.prototype';
const CASES = {
  fine: '',
  // Only the first two programs, which belong to the stand-in, ever finish.
  slow: `const first = []; const f = ${GL}.getProgramParameter;
    ${GL}.getProgramParameter = function (p, n) { if (n !== 0x91b1) return f.call(this, p, n); if (!first.includes(p) && first.length < 2) first.push(p); return first.includes(p) && f.call(this, p, n); };`,
  refused: `const f = ${GL}.getProgramParameter; let n = 0;
    ${GL}.getProgramParameter = function (p, k) { return k === this.LINK_STATUS && ++n === 5 ? false : f.call(this, p, k); };`,
  black: `const f = ${GL}.uniform1f, g = ${GL}.getUniformLocation; const names = new WeakMap();
    ${GL}.getUniformLocation = function (p, n) { const l = g.call(this, p, n); if (l) names.set(l, n); return l; };
    ${GL}.uniform1f = function (l, x) { f.call(this, l, l && names.get(l) === 'uExposure' ? 0 : x); };`,
  target: `const f = ${GL}.checkFramebufferStatus; let n = 0; ${GL}.checkFramebufferStatus = function (t) { return n++ ? f.call(this, t) : 0x8cd6; };`,
  lost: `addEventListener('load', () => setTimeout(() => { if (sessionStorage.seen) return; sessionStorage.seen = 1;
    const x = document.getElementById('game').getContext('webgl2').getExtension('WEBGL_lose_context'); x.loseContext(); setTimeout(() => x.restoreContext(), 500); }, 9000));`,
};
const only = process.env.CASE?.split(',');
const server = await preview({ build: { outDir: dist }, logLevel: 'error', preview: { port: 5398, strictPort: true, host: '127.0.0.1' } });
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM ?? '/Applications/Chromium.app/Contents/MacOS/Chromium', args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio'] });
try {
  for (const [name, script] of Object.entries(CASES)) {
    if (only && !only.includes(name)) continue;
    const page = await browser.newPage({ deviceScaleFactor: 1, viewport: { width: 1280, height: 720 } });
    const said = [];
    page.on('pageerror', (e) => said.push(`PAGE ERROR ${e.message}`));
    page.on('console', (m) => m.type() === 'error' && said.push(m.text()));
    if (script) await page.addInitScript(script);
    await page.goto('http://127.0.0.1:5398/?fixed');
    await page.waitForTimeout(name === 'lost' ? 22000 : 13000);
    await page.screenshot({ path: `${out}/${name}.jpg`, type: 'jpeg', quality: 80 });
    console.log(name, '|', said.length ? said.map((s) => s.slice(0, 200)).join(' | ') : 'nothing reported');
    await page.close();
  }
} finally {
  await browser.close();
  await new Promise((done) => server.httpServer.close(done));
}
process.exit(0);
