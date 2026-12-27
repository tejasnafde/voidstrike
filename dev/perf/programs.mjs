// Counts the shader programs of the menu and a match, and names those that were not compiled
// in the background first. Usage: node programs.mjs <distRoot>   (QUALITY=low|medium|high)
import { preview } from 'vite';
const { chromium } = await import('/Users/tejas/Desktop/projects/switchboard/node_modules/playwright-core/index.mjs');
const server = await preview({ build: { outDir: process.argv[2] }, logLevel: 'error', preview: { port: 5397, strictPort: true, host: '127.0.0.1' } });
const exe = process.env.CHROMIUM ?? '/Applications/Chromium.app/Contents/MacOS/Chromium';
let browser;
try {
  browser = await chromium.launch({ executablePath: exe, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage({ deviceScaleFactor: 1, viewport: { width: 1280, height: 720 } });
  page.on('pageerror', (e) => console.log('PAGE ERROR', e.message.slice(0, 300)));
  if (process.env.QUALITY) await page.addInitScript((quality) => localStorage.setItem('voidstrike.settings', JSON.stringify({ quality })), process.env.QUALITY);
  await page.addInitScript(() => {
    Error.stackTraceLimit = 60;
    const P = WebGL2RenderingContext.prototype; const link = P.linkProgram; window.__links = [];
    P.linkProgram = function (p) { const s = new Error().stack; const l = { t: Math.round(performance.now()), background: /compileAsync/.test(s) }; p.__link = l; window.__links.push(l); queueMicrotask(() => { l.key = window.__vs?.renderer.gl.info.programs.find((x) => x.program === p)?.cacheKey; }); return link.call(this, p); };
  });
  await page.goto('http://127.0.0.1:5397/?perf');
  await page.waitForFunction(() => performance.getEntriesByName('match ready')[0], null, { timeout: 90000 });
  const { links, programs } = await page.evaluate(() => {
    const alive = window.__vs.renderer.gl.info.programs;
    const fields = (key) => key.split(',').map((x) => (x.length > 60 ? `${x.length} letters` : x.replace(/\s+/g, ' ')));
    const kind = (key) => key.match(/^(physical|basic|depth|points)/)?.[1] ?? 'shader';
    return {
      links: window.__links,
      programs: [
        ...alive.map((p) => ({ id: p.id, type: p.type, name: p.name, used: p.usedTimes, link: p.program.__link, key: fields(p.cacheKey), kind: kind(p.cacheKey) })),
        // Made and thrown away again.
        ...window.__links.filter((l) => l.key && !alive.some((p) => p.program.__link === l)).map((l, i) => ({ id: `gone${i}`, type: 'gone', name: '', used: 0, link: l, key: fields(l.key), kind: kind(l.key) })),
      ],
    };
  });
  const late = links.filter((l) => !l.background);
  const lit = programs.filter((p) => /Standard|Physical/.test(p.type));
  console.log(`${links.length} programs linked by "match ready", ${late.length} of them in the middle of a draw; ${programs.filter((p) => p.used).length} alive, ${lit.length} lit`);
  for (const p of programs.filter((x) => !x.link.background)) {
    // The nearest one that was made in the background: what differs is what the warm-up got wrong.
    const apart = (o) => (o.key.length === p.key.length ? p.key.flatMap((k, i) => (k === o.key[i] ? [] : [`field ${i} ${o.key[i]} -> ${k}`])) : null);
    const near = programs.filter((o) => o !== p && o.link.background && o.kind === p.kind).map((o) => ({ o, d: apart(o) })).filter((x) => x.d).sort((m, n) => m.d.length - n.d.length)[0];
    console.log(`late @${(p.link.t / 1000).toFixed(1)}s ${p.id} ${p.type} ${p.name} x${p.used}`, near ? `| like ${near.o.id}, but ${near.d.join('; ')}` : '| nothing like it');
  }
  if (process.env.KEYS) for (const p of programs) console.log(p.id, p.type, p.name, 'x' + p.used, p.key.slice(-75).join(',').replace(/(false|,|0,)+/g, (m) => (m.length > 12 ? '~' : m)));
} finally { await browser?.close(); await new Promise((r) => server.httpServer.close(r)); }
process.exit(0);
