// Compares every sound effect and instrument of two source trees, sample by sample.
// Usage: node sounds.mjs <old tree> <new tree>   (both with node_modules)
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'vite';
const { chromium } = await import('/Users/tejas/Desktop/projects/switchboard/node_modules/playwright-core/index.mjs');
const exe = process.env.CHROMIUM ?? '/Applications/Chromium.app/Contents/MacOS/Chromium';
const cacheDir = mkdtempSync(join(tmpdir(), 'vs-sounds-'));
const browser = await chromium.launch({ executablePath: exe, args: ['--mute-audio'] });

/** One line per rendered buffer: name, length, loudest sample and a hash of its bits. */
async function render(root) {
  const server = await createServer({ root: resolve(root), configFile: false, cacheDir, logLevel: 'error', server: { port: 5396, strictPort: true, host: '127.0.0.1', hmr: false, fs: { strict: false } } });
  await server.listen();
  const page = await browser.newPage();
  try {
    page.on('pageerror', (e) => console.log('PAGE ERROR', e.message));
    await page.route('**/blank', (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
    await page.goto('http://127.0.0.1:5396/blank');
    return await page.evaluate(async () => {
      const [{ renderSfx }, { SFX_IDS }, { RENDER_ORDER, renderInstrument }, { noiseBuffer, impulse }] = await Promise.all(['bank', 'sfx', 'instruments', 'synth'].map((m) => import(`/src/audio/${m}.ts`)));
      const out = {};
      const note = async (name, b) => {
        const all = new Float32Array(b.length * 2);
        all.set(b.getChannelData(0)); all.set(b.getChannelData(1), b.length);
        const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', all))].slice(0, 8).map((x) => x.toString(16).padStart(2, '0')).join('');
        out[name] = `${b.length} ${all.reduce((m, x) => Math.max(m, Math.abs(x)), 0).toFixed(4)} ${hash}`;
      };
      for (const id of SFX_IDS) for (const [i, b] of (await renderSfx(id)).entries()) await note(`${id} ${i}`, b);
      for (const id of RENDER_ORDER) for (const s of await renderInstrument(id)) await note(`${id} ${s.root}`, s.buffer);
      for (const c of ['white', 'pink', 'brown']) await note(`${c} noise`, noiseBuffer(c, 48000));
      await note('hall', impulse(48000, 5.5, 0.32)); await note('room', impulse(48000, 3.2, 0.25));
      return out;
    });
  } finally { await page.close(); await server.close(); }
}

try {
  const [a, again, b] = [await render(process.argv[2]), await render(process.argv[2]), await render(process.argv[3])];
  const names = Object.keys(a);
  const noisy = names.filter((n) => a[n] !== again[n]);
  const differ = names.filter((n) => a[n] !== b[n]);
  console.log(`${names.length} buffers; ${differ.length} differ between the trees; ${noisy.length} differ between two renders of the old one`);
  for (const n of differ) console.log(n, '|', a[n], '|', b[n]);
  process.exitCode = differ.length > noisy.length || Object.keys(b).length !== names.length ? 1 : 0;
} finally { await browser.close(); rmSync(cacheDir, { recursive: true, force: true }); }
