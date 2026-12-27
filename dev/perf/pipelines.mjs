// What the driver needs to finish each shader at its first draw, slowest first, while the menu
// loads. Usage: node pipelines.mjs <distRoot>   (WARM=1 keeps the shader cache, QUALITY=low|medium|high)
// It waits for the GPU after every first draw, so the total is right but the frames are not.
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
  await page.addInitScript((tag) => {
    const P = WebGL2RenderingContext.prototype; const bind = P.bindFramebuffer; const text = new WeakMap(); const frag = new WeakMap(); const seen = new Set(); let program = null; let target = 0; const ids = new Map();
    const id = (o) => { if (!o) return 0; if (!ids.has(o)) ids.set(o, ids.size + 1); return ids.get(o); };
    window.__p = [];
    const wrap = (name, f) => { const old = P[name]; P[name] = function (...a) { return f.call(this, old, a); }; };
    wrap('shaderSource', function (old, [s, t]) { const x = tag ? t.replace(/\b(vUv|vViewPosition|vWorldPosition|vNormal|vDir|vCol|outColor|pc_fragColor)\b/g, `$1${tag}`) : t; text.set(s, x); return old.call(this, s, x); });
    wrap('attachShader', function (old, [p, s]) { if (this.getShaderParameter(s, this.SHADER_TYPE) === this.FRAGMENT_SHADER) frag.set(p, s); return old.call(this, p, s); });
    wrap('useProgram', function (old, a) { program = a[0]; return old.apply(this, a); });
    wrap('bindFramebuffer', function (old, a) { target = id(a[1]); return old.apply(this, a); });
    for (const d of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced']) wrap(d, function (old, a) {
      const key = `${id(program)} ${this.isEnabled(this.BLEND)} ${this.isEnabled(this.DEPTH_TEST)}`;
      if (seen.has(key)) return old.apply(this, a);
      seen.add(key);
      // finish() does not wait here, reading a pixel back does.
      const wait = () => {
        const was = this.getParameter(this.READ_FRAMEBUFFER_BINDING);
        if (!window.__fb) { window.__fb = this.createFramebuffer(); const r = this.createRenderbuffer(); const had = this.getParameter(this.RENDERBUFFER_BINDING); this.bindRenderbuffer(this.RENDERBUFFER, r); this.renderbufferStorage(this.RENDERBUFFER, this.RGBA8, 1, 1); bind.call(this, this.READ_FRAMEBUFFER, window.__fb); this.framebufferRenderbuffer(this.READ_FRAMEBUFFER, this.COLOR_ATTACHMENT0, this.RENDERBUFFER, r); this.bindRenderbuffer(this.RENDERBUFFER, had); }
        bind.call(this, this.READ_FRAMEBUFFER, window.__fb); this.readPixels(0, 0, 1, 1, this.RGBA, this.UNSIGNED_BYTE, new Uint8Array(4)); bind.call(this, this.READ_FRAMEBUFFER, was);
      };
      wait(); const t = performance.now(); old.apply(this, a); wait(); const ms = performance.now() - t;
      const src = text.get(frag.get(program)) ?? ''; const has = (w) => src.includes(w);
      const what = src.match(/#define SHADER_NAME (\S+)/)?.[1] ?? src.match(/uniform \w+ (u\w+(, u\w+)*)/)?.[1] ?? '?';
      window.__p.push([Math.round(ms), `${what}${has('vHull') ? (has('uRole') ? ' capital' : ' ship') : ''}${has('fineUv') ? ' fine' : ''}${/#define USE_EMISSIVEMAP/.test(src) ? ' emissive' : ''}${/#define DOUBLE_SIDED/.test(src) ? ' double' : ''}${/#define NUM_CLIPPING_PLANES [1-9]|#if 1 > 0\s+varying vec3 vClip/.test(src) ? ' clipped' : ''} fb${target} ${(src.length / 1000).toFixed(0)}k`, Math.round(t)]);
    });
  }, process.env.WARM ? '' : 'x' + Date.now().toString(36));
  await page.goto('http://127.0.0.1:5397/?perf');
  await page.waitForFunction(() => performance.getEntriesByName('match ready')[0], null, { timeout: 90000 });
  const list = await page.evaluate(() => window.__p);
  console.log(`${list.length} first draws, ${list.reduce((a, x) => a + x[0], 0)} ms in all; over 10 ms:`);
  for (const [ms, what, t] of list.filter((x) => x[0] > 10).sort((a, b) => b[0] - a[0])) console.log(String(ms).padStart(5), 'ms', what, `@${(t / 1000).toFixed(1)}s`);
} finally { await browser?.close(); await new Promise((r) => server.httpServer.close(r)); }
process.exit(0);
