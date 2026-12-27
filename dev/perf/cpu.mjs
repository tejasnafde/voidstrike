// CPU, heap, GC, frame-split, and startup probe for Voidstrike.
// Usage: node dev/perf/cpu.mjs <distRoot> [matchSeconds=180]
// Env:
//   SHOTS=<dir>   save menu.png and match.png screenshots
//   UNCAPPED=1    disable vsync and frame-rate limit
//   QUALITY=<tier> set voidstrike.settings quality
//   FPS_CAP=<n>   set voidstrike.settings fpsCap (0, 60, 120, 144, 240)
//   SIM_HZ=<n>    drive requestAnimationFrame at simulated N Hz via MessageChannel
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { preview } from 'vite';

const { chromium } = await import('/Users/tejas/Desktop/projects/switchboard/node_modules/playwright-core/index.mjs');

const [root, secArg] = process.argv.slice(2);
if (!root) throw new Error('Usage: node dev/perf/cpu.mjs <distRoot> [matchSeconds]');
const matchSec = Number(secArg ?? 180);
const uncapped = process.env.UNCAPPED === '1';
const simHz = Number(process.env.SIM_HZ ?? 0);
const shotsDir = process.env.SHOTS ?? '';
if (shotsDir) mkdirSync(shotsDir, { recursive: true });

// Minimal VLQ sourcemap line -> source file mapper so every CPU sample maps to its exact src/<module>.
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64_VAL = new Int8Array(128).fill(-1);
for (let i = 0; i < B64.length; i++) B64_VAL[B64.charCodeAt(i)] = i;

function loadSourceMap(distRoot, urlPath) {
  try {
    const rel = urlPath.replace(/^https?:\/\/[^/]+\//, '').split('?')[0];
    const mapPath = path.join(distRoot, rel + '.map');
    const raw = JSON.parse(readFileSync(mapPath, 'utf8'));
    const sources = raw.sources ?? [];
    const lines = raw.mappings.split(';');
    const lineToSrc = new Array(lines.length);
    let srcIdx = 0;
    for (let l = 0; l < lines.length; l++) {
      const line = lines[l];
      if (!line) continue;
      let i = 0;
      let firstSrc = -1;
      while (i < line.length) {
        if (line[i] === ',') {
          i++;
          continue;
        }
        // Decode up to 5 VLQ fields per segment: genCol, srcIdx, srcLine, srcCol, nameIdx
        let field = 0;
        while (i < line.length && line[i] !== ',') {
          let shift = 0;
          let result = 0;
          let cont = true;
          while (cont && i < line.length) {
            const digit = B64_VAL[line.charCodeAt(i++)];
            cont = (digit & 32) !== 0;
            result += (digit & 31) << shift;
            shift += 5;
          }
          const val = (result & 1) ? -(result >> 1) : (result >> 1);
          if (field === 1) {
            srcIdx += val;
            if (firstSrc < 0) firstSrc = srcIdx;
          }
          field++;
        }
      }
      if (firstSrc >= 0) lineToSrc[l] = sources[firstSrc];
    }
    return lineToSrc;
  } catch {
    return null;
  }
}

const mapCache = new Map();
function moduleOf(distRoot, cf) {
  if (cf.functionName === '(idle)' || cf.functionName === '(program)') return 'idle';
  if (cf.functionName === '(garbage collector)') return 'gc';
  if (!cf.url) return 'other';
  let lineMap = mapCache.get(cf.url);
  if (lineMap === undefined) {
    lineMap = loadSourceMap(distRoot, cf.url);
    mapCache.set(cf.url, lineMap);
  }
  const src = lineMap?.[cf.lineNumber] ?? '';
  if (src.includes('/src/sim/')) return 'sim';
  if (src.includes('/src/net/')) return 'net';
  if (src.includes('/src/input/')) return 'input';
  if (src.includes('/src/ui/')) return 'ui';
  if (src.includes('/src/audio/')) return 'audio';
  if (src.includes('/src/render/') || src.includes('/node_modules/three/')) return 'render';
  if (src.includes('/src/main.ts')) return 'main';
  if (src.includes('/src/shared/')) return 'shared';
  if (cf.url.includes('assets/')) return 'other-app';
  return 'browser';
}

function summarizeProfile(profile, distRoot, framesInWindow) {
  const byId = new Map(profile.nodes.map((n) => [n.id, n]));
  const parent = new Map();
  for (const n of profile.nodes) for (const c of n.children ?? []) parent.set(c, n.id);

  // Attribute each sample: if self is shared/main/browser, walk up to find owning module (sim/net/input/ui/audio/render)
  const buckets = { sim: 0, net: 0, input: 0, ui: 0, audio: 0, render: 0, gc: 0, idle: 0, other: 0 };
  const selfFns = new Map();
  let totalUs = 0;

  for (let k = 0; k < profile.samples.length; k++) {
    const id = profile.samples[k];
    // V8 CPUProfile timeDeltas[k] is the interval BEFORE samples[k], so samples[k] owns timeDeltas[k + 1].
    const dt = profile.timeDeltas[k + 1] ?? 0;
    totalUs += dt;
    const node = byId.get(id);
    const cf = node.callFrame;
    let mod = moduleOf(distRoot, cf);
    if (mod !== 'idle' && mod !== 'gc') {
      // Walk up if inside shared/browser/main/other-app to credit the calling subsystem
      let cur = id;
      let owner = mod;
      while (cur && !['sim', 'net', 'input', 'ui', 'audio', 'render'].includes(owner)) {
        cur = parent.get(cur);
        if (cur) owner = moduleOf(distRoot, byId.get(cur).callFrame);
      }
      if (['sim', 'net', 'input', 'ui', 'audio', 'render'].includes(owner)) mod = owner;
      else mod = 'other';
      // Special case: sim called from net (HostCore.tick -> sim.step) should stay sim
    }
    buckets[mod] = (buckets[mod] ?? 0) + dt;
    if (mod !== 'idle') {
      const key = `[${mod}] ${cf.functionName || '(anon)'}:${cf.lineNumber}`;
      selfFns.set(key, (selfFns.get(key) ?? 0) + dt);
    }
  }

  const totalMs = totalUs / 1000;
  const activeMs = (totalUs - buckets.idle) / 1000;
  const perFrame = {};
  const pct = {};
  for (const [k, us] of Object.entries(buckets)) {
    perFrame[k] = +(us / 1000 / Math.max(1, framesInWindow)).toFixed(3);
    pct[k] = +((100 * us) / Math.max(1, totalUs)).toFixed(2);
  }
  const top = [...selfFns]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 20)
    .map(([k, us]) => `${(us / 1000).toFixed(1)}ms (${((100 * us) / Math.max(1, totalUs - buckets.idle)).toFixed(1)}% active) ${k}`);

  return { totalMs: +totalMs.toFixed(1), activeMs: +activeMs.toFixed(1), framesInWindow, perFrameMs: perFrame, pctOfWall: pct, topActiveSelf: top };
}

const server = await preview({ build: { outDir: root }, logLevel: 'error', preview: { port: 5398, strictPort: true, host: '127.0.0.1' } });
const exe = process.env.CHROMIUM ?? '/Applications/Chromium.app/Contents/MacOS/Chromium';
const args = ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-precise-memory-info'];
if (uncapped) args.push('--disable-gpu-vsync', '--disable-frame-rate-limit');

let browser;
try {
  browser = await chromium.launch({ executablePath: exe, args });
  const page = await browser.newPage({ deviceScaleFactor: 1, viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(`PAGEERROR: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && errors.push(`CONSOLE: ${m.text()}`));

  await page.addInitScript((hz) => {
    const raf = window.requestAnimationFrame.bind(window);
    window.__frames = [];
    window.__slow = [];
    window.__menuInteractiveAt = 0;
    window.__firstMenuDrawAt = 0;
    window.__recStart = 0;
    window.__recEnd = 0;
    let last = 0;
    let recording = false;
    window.__startMatchRec = () => {
      window.__frames.length = 0;
      window.__slow.length = 0;
      recording = true;
      last = performance.now();
      window.__recStart = last;
    };
    window.__stopMatchRec = () => {
      recording = false;
      window.__recEnd = performance.now();
    };
    const schedule = (fn) => {
      if (!(hz > 0)) return raf(fn);
      // Simulated high-refresh rAF pump at exact hz cadence using MessageChannel + setTimeout.
      const step = 1000 / hz;
      const mc = (window.__simMc ??= (() => {
        const ch = new MessageChannel();
        const queue = [];
        let nextAt = 0;
        let armed = false;
        const pump = () => {
          armed = false;
          if (!queue.length) return;
          const now = performance.now();
          if (nextAt === 0 || now - nextAt > step * 4) nextAt = now;
          const wait = nextAt - now;
          if (wait > 1.5) {
            armed = true;
            setTimeout(() => ch.port2.postMessage(null), Math.max(0, wait - 1));
            return;
          }
          if (wait > 0.15) {
            armed = true;
            ch.port2.postMessage(null);
            return;
          }
          nextAt += step;
          const batch = queue.splice(0, queue.length);
          const ts = performance.now();
          for (let i = 0; i < batch.length; i++) batch[i](ts);
        };
        ch.port1.onmessage = pump;
        return {
          push(cb) {
            queue.push(cb);
            if (!armed) {
              armed = true;
              ch.port2.postMessage(null);
            }
          },
        };
      })());
      mc.push(fn);
      return 0;
    };
    window.requestAnimationFrame = (cb) =>
      schedule((t) => {
        const a = performance.now();
        cb(t);
        const cpu = performance.now() - a;
        if (!window.__menuInteractiveAt && document.querySelector('#ui .screen.show button.act')) {
          window.__menuInteractiveAt = Math.round(performance.now());
        }
        const r = window.__vs?.renderer;
        if (!window.__firstMenuDrawAt && r?.gl?.info?.render?.calls > 0) {
          window.__firstMenuDrawAt = Math.round(performance.now());
        }
        if (recording) {
          const gap = last ? a - last : 0;
          last = a;
          window.__frames.push([gap, cpu]);
          if (gap > 25 || cpu > 16) {
            window.__slow.push({ t: Math.round(a), gap: +gap.toFixed(1), cpu: +cpu.toFixed(1), heapMB: +(performance.memory.usedJSHeapSize / 1048576).toFixed(1) });
          }
        }
      });
  }, simHz);

  if (process.env.QUALITY || process.env.FPS_CAP !== undefined) {
    const patch = {};
    if (process.env.QUALITY) patch.quality = process.env.QUALITY;
    if (process.env.FPS_CAP !== undefined) patch.fpsCap = Number(process.env.FPS_CAP);
    await page.addInitScript((p) => localStorage.setItem('voidstrike.settings', JSON.stringify(p)), patch);
  }

  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Performance.enable');

  const tNav = Date.now();
  await page.goto('http://127.0.0.1:5398/?perf');
  await page.waitForSelector('#ui .screen.show button.act', { timeout: 30000 });
  const tMenuVisible = Date.now() - tNav;
  await page.waitForFunction(() => window.__vs, null, { timeout: 30000 });
  const tRendererReady = Date.now() - tNav;
  await page.waitForFunction(() => performance.getEntriesByName('match ready')[0] || performance.now() > 45000, null, { timeout: 50000 });

  const startup = await page.evaluate(() => ({
    fcp: Math.round(performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? 0),
    menuInteractive: window.__menuInteractiveAt,
    firstMenuDraw: window.__firstMenuDrawAt,
    matchReady: Math.round(performance.getEntriesByName('match ready')[0]?.startTime ?? 0),
    dcl: Math.round(performance.getEntriesByType('navigation')[0]?.domContentLoadedEventEnd ?? 0),
    load: Math.round(performance.getEntriesByType('navigation')[0]?.loadEventEnd ?? 0),
    heapMB: +(performance.memory.usedJSHeapSize / 1048576).toFixed(1),
  }));
  startup.wallMenuVisibleMs = tMenuVisible;
  startup.wallRendererReadyMs = tRendererReady;
  console.log('STARTUP', JSON.stringify(startup));

  if (shotsDir) {
    await page.waitForTimeout(800);
    await page.screenshot({ path: path.join(shotsDir, 'menu.png') });
  }

  if (matchSec <= 0) {
    console.log('STARTUP_ONLY_DONE');
    throw 'startup-only';
  }

  // Enter Fly Solo -> click Launch directly (immune to item-count wrapping).
  const press = (k) => page.keyboard.press(k, { delay: 80 });
  const heading = () =>
    page.evaluate(() =>
      [...document.querySelectorAll('#ui h1')]
        .filter((e) => e.checkVisibility({ visibilityProperty: true }))
        .map((e) => e.textContent.trim().toLowerCase())
        .join('|'),
    );
  for (let i = 0; i < 6 && !(await heading()).includes('fly solo'); i++) {
    await press('Enter');
    await page.waitForTimeout(500);
  }
  const launchBtn = await page.evaluate(() => {
    const el = [...document.querySelectorAll('#ui .screen.show button.act')].find((e) => e.textContent.trim().toLowerCase() === 'launch');
    if (!el) return null;
    const b = el.getBoundingClientRect();
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  });
  if (!launchBtn) throw new Error('Launch button not found on Fly Solo screen');

  // Start GC tracing before match launch (only v8.gc category so memory stays tiny).
  // Filter to top-level main-thread GC pauses (avoiding nested sub-phases and background worker threads).
  const TOP_GC = new Set([
    'V8.GC_SCAVENGER',
    'V8.GC_MARK_COMPACTOR',
    'V8.GC_MC_INCREMENTAL',
    'V8.GC_MC_INCREMENTAL_START',
    'V8.GC_MC_INCREMENTAL_FINALIZE',
    'V8.GC_MC_INCREMENTAL_EXTERNAL_PROLOGUE',
    'V8.GC_MC_INCREMENTAL_EXTERNAL_EPILOGUE',
    'MajorGC',
    'MinorGC',
  ]);
  const gcEvents = [];
  cdp.on('Tracing.dataCollected', ({ value }) => {
    for (const ev of value) {
      if (ev.ph === 'X' && ev.dur > 0 && TOP_GC.has(ev.name)) {
        gcEvents.push({ name: ev.name, durMs: +(ev.dur / 1000).toFixed(3), ts: ev.ts });
      }
    }
  });
  await cdp.send('Tracing.start', {
    categories: 'v8.gc,disabled-by-default-v8.gc',
    transferMode: 'ReportEvents',
  });

  const tLaunchClick = Date.now();
  await page.evaluate(() => window.__startMatchRec());
  await page.mouse.click(launchBtn.x, launchBtn.y);
  // Wait for menu to close (match active)
  await page.waitForFunction(() => document.getElementById('vs')?.classList.contains('closed'), null, { timeout: 15000 });
  const tMatchStart = Date.now() - tLaunchClick;
  console.log('MATCH_START_MS', tMatchStart);

  // Hold W to fly into battle
  await page.keyboard.down('KeyW');

  const heapSamples = [];
  const sampleHeap = async (sec) => {
    const m = await cdp.send('Performance.getMetrics');
    const get = (n) => m.metrics.find((x) => x.name === n)?.value ?? 0;
    heapSamples.push({
      sec,
      usedMB: +(get('JSHeapUsedSize') / 1048576).toFixed(2),
      totalMB: +(get('JSHeapTotalSize') / 1048576).toFixed(2),
      nodes: get('Nodes'),
      layouts: get('LayoutCount'),
      recalcStyles: get('RecalcStyleCount'),
    });
  };

  await sampleHeap(0);

  // Profile a busy 20s combat window (or shorter if matchSec < 50)
  const profStartSec = Math.min(30, Math.max(10, Math.floor(matchSec * 0.25)));
  const profDurSec = Math.min(20, Math.max(10, Math.floor(matchSec * 0.2)));
  const shotSec = Math.min(profStartSec + 10, matchSec - 2);
  let profile = null;
  let framesBeforeProf = 0;
  let framesAfterProf = 0;

  for (let s = 1; s <= matchSec; s++) {
    await page.waitForTimeout(1000);
    if (s % 15 === 0 || s === matchSec) await sampleHeap(s);
    if (s === profStartSec) {
      framesBeforeProf = await page.evaluate(() => window.__frames.length);
      await cdp.send('Profiler.enable');
      await cdp.send('Profiler.setSamplingInterval', { interval: 250 });
      await cdp.send('Profiler.start');
    }
    if (shotsDir && s === shotSec) {
      await page.screenshot({ path: path.join(shotsDir, 'match.png') });
    }
    if (s === profStartSec + profDurSec) {
      profile = (await cdp.send('Profiler.stop')).profile;
      framesAfterProf = await page.evaluate(() => window.__frames.length);
    }
  }

  await page.keyboard.up('KeyW');
  await page.evaluate(() => window.__stopMatchRec());

  const traceDone = new Promise((resolve) => cdp.once('Tracing.tracingComplete', resolve));
  await cdp.send('Tracing.end');
  await traceDone;

  const frameSummary = await page.evaluate(() => {
    const gaps = window.__frames.map((x) => x[0]).sort((a, b) => a - b);
    const cpus = window.__frames.map((x) => x[1]).sort((a, b) => a - b);
    const totalCpuMs = window.__frames.reduce((s, x) => s + x[1], 0);
    const wallSec = Math.max(0.001, ((window.__recEnd || performance.now()) - window.__recStart) / 1000);
    const q = (a, p) => (a.length ? +a[Math.min(a.length - 1, Math.floor(a.length * p))].toFixed(2) : 0);
    const mean = (a) => (a.length ? +(a.reduce((s, v) => s + v, 0) / a.length).toFixed(2) : 0);
    const worst = window.__slow.slice().sort((a, b) => Math.max(b.gap, b.cpu) - Math.max(a.gap, a.cpu)).slice(0, 15);
    return {
      totalFrames: window.__frames.length,
      wallSec: +wallSec.toFixed(2),
      achievedFps: +(window.__frames.length / wallSec).toFixed(1),
      jsMsPerSec: +(totalCpuMs / wallSec).toFixed(1),
      gapMs: { p50: q(gaps, 0.5), p95: q(gaps, 0.95), p99: q(gaps, 0.99), max: q(gaps, 1), mean: mean(gaps) },
      cpuMs: { p50: q(cpus, 0.5), p95: q(cpus, 0.95), p99: q(cpus, 0.99), max: q(cpus, 1), mean: mean(cpus) },
      slowCount: window.__slow.length,
      over34ms: window.__frames.filter((x) => x[0] > 34 || x[1] > 20).length,
      over50ms: window.__frames.filter((x) => x[0] > 50 || x[1] > 50).length,
      worst,
    };
  });

  const gcSorted = gcEvents.slice().sort((a, b) => b.durMs - a.durMs);
  const gcOver4 = gcEvents.filter((g) => g.durMs > 4);
  const gcTotalMs = +gcEvents.reduce((s, g) => s + g.durMs, 0).toFixed(2);
  const gcByName = {};
  for (const g of gcEvents) {
    const e = (gcByName[g.name] ??= { count: 0, totalMs: 0, maxMs: 0 });
    e.count++;
    e.totalMs = +(e.totalMs + g.durMs).toFixed(2);
    e.maxMs = Math.max(e.maxMs, g.durMs);
  }

  const profSummary = profile ? summarizeProfile(profile, root, framesAfterProf - framesBeforeProf) : null;

  const firstHeap = heapSamples[0];
  const lastHeap = heapSamples.at(-1);
  const domDelta = firstHeap && lastHeap ? {
    nodes: lastHeap.nodes - firstHeap.nodes,
    layouts: lastHeap.layouts - firstHeap.layouts,
    recalcStyles: lastHeap.recalcStyles - firstHeap.recalcStyles,
    heapGrowthMB: +(lastHeap.usedMB - firstHeap.usedMB).toFixed(2),
  } : null;

  const out = {
    matchSec,
    uncapped,
    startup,
    matchStartMs: tMatchStart,
    frames: frameSummary,
    cpuSplit: profSummary,
    gc: { count: gcEvents.length, totalMs: gcTotalMs, over4ms: gcOver4.length, maxMs: gcSorted[0]?.durMs ?? 0, top10: gcSorted.slice(0, 10), byName: gcByName },
    heapSamples,
    domDelta,
    errors,
  };

  console.log('SUMMARY\n' + JSON.stringify(out, null, 2));
  if (shotsDir) writeFileSync(path.join(shotsDir, 'report.json'), JSON.stringify(out, null, 2));
} catch (e) {
  if (e !== 'startup-only') throw e;
} finally {
  await browser?.close();
  await new Promise((r) => server.httpServer.close(r));
}
process.exit(0);
