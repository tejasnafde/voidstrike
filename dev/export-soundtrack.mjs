// Writes the soundtrack as WAV files, rendered in Chrome by the game's own mixer and player.
// Usage: node dev/export-soundtrack.mjs <folder outside the repo>
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createServer } from 'vite';
const { chromium } = await import('/Users/tejas/Desktop/projects/switchboard/node_modules/playwright-core/index.mjs');

const exe = '/Users/tejas/Library/Caches/ms-playwright/chromium_headless_shell-1260/chrome-headless-shell-mac-arm64/chrome-headless-shell';
const FADE = 2.5;
const music = (what, seconds) => ({ call: 'music', args: [what, seconds, false, true] });
const FILES = [
  ['01-menu', 'Menu: slow pads, deep drone and a sparse theme.', music('menu', 60)],
  ['02-cruise', 'Cruise: quiet flight in a match, with a dark pulsing arpeggio.', music('cruise', 60)],
  ['03-combat-low', 'Combat low: heartbeat drums and the first bass pulse.', music('low', 60)],
  ['04-combat-medium', 'Combat medium: driving drums, brass-like swells and the theme.', music('medium', 60)],
  ['05-combat-high', 'Combat high: everything, at full weight.', music('high', 60)],
  ['06-dogfight-with-effects', 'A scripted dogfight with sound effects and engine; the music climbs from cruise to combat high, then settles to combat low.', { call: 'fight', args: [true, undefined, 84] }],
  // Long enough to hear each ending lead back into the menu, as it does in the game.
  ['07-victory', 'Victory: the ending after a win (about 9 s), then the menu music it leads into.', music([[0, 'victory', 0]], 22)],
  ['08-defeat', 'Defeat: the ending after a loss (about 12 s), then the menu music it leads into.', music([[0, 'defeat', 0]], 24)],
];

if (!process.argv[2]) throw new Error('Give the output folder.');
const out = resolve(process.argv[2]);
mkdirSync(out, { recursive: true });

/** Fades the end, so a file does not stop mid-note, and measures what is left. */
function finish(wav) {
  const rate = wav.readUInt32LE(24);
  const frames = (wav.length - 44) / 4;
  let peak = 0, sum = 0, clipped = 0;
  for (let i = 0; i < frames; i++) {
    const k = Math.min(1, (frames - 1 - i) / (FADE * rate));
    for (const at of [44 + i * 4, 46 + i * 4]) {
      const raw = wav.readInt16LE(at);
      if (Math.abs(raw) >= 32767) clipped++;
      const v = Math.round(raw * k);
      wav.writeInt16LE(v, at);
      peak = Math.max(peak, Math.abs(v) / 32768);
      sum += (v / 32768) ** 2;
    }
  }
  return { seconds: frames / rate, rate, peak: peak.toFixed(3), rmsDb: (10 * Math.log10(sum / frames / 2)).toFixed(1), clipped };
}

const server = await createServer({ logLevel: 'error', server: { port: 5398, strictPort: true, host: '127.0.0.1', hmr: false } });
let browser;
try {
  await server.listen();
  browser = await chromium.launch({ executablePath: exe, args: ['--mute-audio'] });
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.log('PAGE ERROR', e.message));
  await page.goto('http://127.0.0.1:5398/dev/audio.html');
  await page.waitForSelector('body[data-ready=yes]', { timeout: 600000 });
  for (const [name, , { call, args }] of FILES) {
    const r = await page.evaluate(async ([call, args]) => {
      const { wav, intensity } = await window.audioCheck[call](...args.map((a) => a ?? undefined));
      return { wav, intensity };
    }, [call, args]);
    const wav = Buffer.from(r.wav, 'base64');
    const m = finish(wav);
    writeFileSync(join(out, `${name}.wav`), wav);
    console.log(name, JSON.stringify(m), r.intensity ? `intensity every 2 s: ${r.intensity.join(' ')}` : '');
  }
} finally {
  await browser?.close();
  await server.close();
}
writeFileSync(join(out, 'README.txt'), `Voidstrike soundtrack

${FILES.map(([name, text]) => `${name}.wav - ${text}`).join('\n')}

Key: D minor (with a Dorian B natural). Tempo: 104 bpm in every file.
Everything is synthesized in code: no recordings, samples or loops from outside.
The files have the game's default volumes, so the menu is quieter than combat on purpose.
The last ${FADE} seconds of each file are faded out; the game itself does not stop there.
`);
