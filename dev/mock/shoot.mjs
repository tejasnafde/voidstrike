// Screenshots of every mock page and state. Usage: nice -n 19 node dev/mock/shoot.mjs <outdir> [name filter]
// PLAYWRIGHT: path to playwright's index.mjs. CHROMIUM: a browser binary. Opens the files directly, no server.
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';

execFileSync(new URL('../../assets/blender/guard.sh', import.meta.url).pathname, [process.env.LOAD ?? '6'], { stdio: 'inherit' });
const { chromium } = await import(process.env.PLAYWRIGHT ?? 'playwright');
const [out, only = ''] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const NAMES = { 1: 'hull-plate', 2: 'hangar-lights', 3: 'derelict-ring' };
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  page.on('console', (m) => m.type() === 'error' && console.log('PAGE', m.text().slice(0, 300)));
  page.on('pageerror', (e) => console.log('PAGE ERROR', e.message));
  for (const n of [1, 2, 3]) {
    for (const [file, states] of [[`a${n}-opening`, ['early', 'late']], [`b${n}-match`, ['solo', 'multi']]]) {
      for (const s of states) {
        const name = `${n}-${NAMES[n]}-${file.slice(3)}-${s}`;
        if (!name.includes(only)) continue;
        await page.goto(new URL(`./${file}.html?s=${s}`, import.meta.url).href);
        await page.evaluate(() => document.fonts.ready);
        await page.waitForTimeout(1200);
        await page.screenshot({ path: `${out}/${name}.png` });
        console.log(name);
      }
    }
  }
} finally {
  await browser.close();
}
