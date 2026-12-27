// Compares every sound effect and instrument of two source trees, sample by sample. The old
// tree is also rendered twice: the browser itself does not repeat a render bit for bit.
// Usage: node sounds.mjs <old tree> <new tree>   (both with node_modules)
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'vite';
const { chromium } = await import('/Users/tejas/Desktop/projects/switchboard/node_modules/playwright-core/index.mjs');
const exe = process.env.CHROMIUM ?? '/Applications/Chromium.app/Contents/MacOS/Chromium';
const cacheDir = mkdtempSync(join(tmpdir(), 'vs-sounds-'));
const serve = async (root, port) => {
  const s = await createServer({ root: resolve(root), configFile: false, cacheDir: join(cacheDir, String(port)), logLevel: 'error', server: { port, strictPort: true, host: '127.0.0.1', hmr: false, cors: true, fs: { strict: false } } });
  await s.listen();
  return s;
};
const servers = [];
let browser;
try {
  servers.push(await serve(process.argv[2], 5395), await serve(process.argv[3], 5396));
  browser = await chromium.launch({ executablePath: exe, args: ['--mute-audio'] });
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.log('PAGE ERROR', e.message));
  // A page really served from this machine: the browser keeps made-up ones away from local ports.
  await page.goto('http://127.0.0.1:5396/src/audio/bank.ts');
  const rows = await page.evaluate(async () => {
    const load = (port) => Promise.all(['bank', 'sfx', 'instruments', 'synth'].map((m) => import(`http://127.0.0.1:${port}/src/audio/${m}.ts`)));
    const [old, now] = [await load(5395), await load(5396)];
    const apart = (a, b) => {
      if (a.length !== b.length || a.sampleRate !== b.sampleRate) return Infinity;
      let most = 0;
      for (const c of [0, 1]) { const x = a.getChannelData(c); const y = b.getChannelData(c); for (let i = 0; i < x.length; i++) most = Math.max(most, Math.abs(x[i] - y[i])); }
      return most;
    };
    const out = [];
    const compare = async (name, make) => {
      const [a, again, b] = [await make(old), await make(old), await make(now)];
      a.forEach((x, i) => out.push({ name: `${name} ${i}`, control: apart(x, again[i]), change: b.length === a.length ? apart(x, b[i]) : Infinity }));
    };
    for (const id of now[1].SFX_IDS) await compare(id, ([m]) => m.renderSfx(id));
    for (const id of now[2].RENDER_ORDER) await compare(id, async ([, , m]) => (await m.renderInstrument(id)).map((s) => s.buffer));
    for (const c of ['white', 'pink', 'brown']) await compare(`${c} noise`, ([, , , m]) => [m.noiseBuffer(c, 48000)]);
    await compare('rooms', ([, , , m]) => [m.impulse(48000, 5.5, 0.32), m.impulse(48000, 3.2, 0.25)]);
    return out;
  });
  const db = (x) => (x ? `${(20 * Math.log10(x)).toFixed(0)} dB` : 'none');
  const most = (k) => rows.reduce((m, r) => (r[k] > m[k] ? r : m));
  for (const [k, what] of [['control', 'old against old'], ['change', 'old against new']]) console.log(`${what}: ${rows.filter((r) => r[k] === 0).length} of ${rows.length} identical, largest difference ${db(most(k)[k])} below full scale (${most(k).name})`);
  for (const r of rows.filter((x) => x.change > Math.max(1e-5, x.control * 4))) console.log(r.name, 'control', db(r.control), 'change', db(r.change));
} finally { await browser?.close(); for (const s of servers) await s.close(); rmSync(cacheDir, { recursive: true, force: true }); }
process.exit(0);
