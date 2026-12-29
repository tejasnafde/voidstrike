// Runs the packaged app, plays 30 s against bots and fails if anything is off.
// Usage: node check.mjs <path to the app's executable> [folder for screenshots and the log] [options]
//   --ci         for build machines: no GPU, no sound, no one at the screen. Waits longer, plays
//                a few seconds only, and what needs real hardware or focus is a NOTE, not a FAIL.
//   --menu-only  stops after the menu
//   --no-gl      for a machine that cannot do WebGL at all: only that the app starts, its page and
//                files are there, and it quits. Nothing drawn is checked.
//   --low        plays the match at low quality, after the menu was checked at the default one
//   --sandbox    Linux: keep Chromium's sandbox, which Playwright turns off
//   -- <flags>   passed on to the app
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { _electron } from 'playwright-core';

const argv = process.argv.slice(2);
const cut = argv.includes('--') ? argv.indexOf('--') : argv.length;
const flags = argv.slice(cut + 1);
const { values: opt, positionals: [exe, shots = 'shots'] } = parseArgs({
  args: argv.slice(0, cut),
  allowPositionals: true,
  options: { ci: { type: 'boolean' }, 'menu-only': { type: 'boolean' }, 'no-gl': { type: 'boolean' }, low: { type: 'boolean' }, sandbox: { type: 'boolean' } },
});
const { ci } = opt;
if (!exe) throw new Error('Give the path to the packaged executable');
mkdirSync(shots, { recursive: true });
const profile = mkdtempSync(path.join(tmpdir(), 'voidstrike-check-'));
const MODELS = ['helios', 'umbra'].flatMap((f) => ['interceptor', 'fighter', 'bomber', 'capital'].map((c) => `${f}-${c}`));

let failed = 0;
/** desktop: needs sound or the real focus, which a build machine may not have. */
function report(name, ok, detail = '', desktop = false) {
  const note = ci && desktop && !ok;
  if (!ok && !note) failed++;
  console.log(`${ok ? 'PASS' : note ? 'NOTE' : 'FAIL'}  ${name}${detail === '' ? '' : `: ${detail}`}`);
}

const readLog = () => {
  try {
    return readFileSync(path.join(profile, 'voidstrike.log'), 'utf8');
  } catch {
    return '';
  }
};
/** The first line of the app's log that matches; null when it does not come or the app is gone. */
async function waitLog(re, ms) {
  for (const until = Date.now() + ms; ; await sleep(500)) {
    const log = readLog();
    if (!opt['no-gl'] && /Failed to load 3D renderer/.test(log)) throw new Error('the game could not start its 3D renderer, see the log');
    const line = log.split('\n').find((l) => re.test(l));
    if (line || Date.now() > until || child.exitCode !== null) return line ?? null;
  }
}
// What drawing without a GPU brings with it: one frame a second, and no compiling in parallel.
const SLOW = /GPU stall due to ReadPixels|the bay is late|reason=hangar-still-building|KHR_parallel_shader_compile extension not supported/;
const WRONG = /page (warning|error):|process gone|missing file|context lost|(compile|link) error|menu first frame fail/;

let app = null;
let child = null;
function finish() {
  const log = readLog();
  writeFileSync(path.join(shots, 'voidstrike.log'), log);
  // A fault that comes back every frame fills the log: the file next to the screenshots has it all.
  const lines = log.trimEnd().split('\n');
  console.log(`--- voidstrike.log\n${lines.slice(0, 200).join('\n') || '(the app wrote no log)'}\n--- ${lines.length > 200 ? `${lines.length - 200} more lines in the file` : 'end of voidstrike.log'}`);
  if (child && child.exitCode === null) {
    // On Windows the child is the shell Playwright started, not the app.
    try {
      if (process.platform === 'win32') execFileSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore' });
      else child.kill('SIGKILL');
    } catch {
      // It ended by itself in the meantime.
    }
  }
  console.log(failed ? `${failed} failed` : 'all passed');
}
// Whatever hangs, the log still gets out.
setTimeout(() => {
  failed++;
  console.log('FAIL  finished in time');
  try {
    finish();
  } finally {
    process.exit(1);
  }
}, 11 * 60_000).unref();

try {
  // Muted at the output only: the page still renders sound, and the shell can still tell.
  app = await _electron.launch({ executablePath: exe, chromiumSandbox: opt.sandbox, args: ['--check', '--mute-audio', `--user-data-dir=${profile}`, ...flags], timeout: ci ? 180_000 : 60_000 });
  child = app.process();
  const exited = new Promise((resolve) => child.once('exit', (code, signal) => resolve({ code, signal })));
  report('packaged app, not dev mode', await app.evaluate(({ app: a }) => a.isPackaged));
  const page = await app.firstWindow();
  const bad = [];
  const served = new Map();
  page.on('console', (m) => ['warning', 'error'].includes(m.type()) && !(ci && SLOW.test(m.text())) && bad.push(`${m.type()}: ${m.text()}`));
  page.on('pageerror', (e) => bad.push(`exception: ${e.message}`));
  page.on('requestfailed', (r) => bad.push(`failed: ${r.url()} ${r.failure()?.errorText}`));
  page.on('response', (r) => {
    served.set(r.url(), r.status());
    if (r.status() >= 400) bad.push(`HTTP ${r.status()} ${r.url()}`);
  });
  // Fewer pixels for a machine that draws them on its processor.
  if (ci) await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(960, 540));
  const patience = ci ? 180_000 : 60_000;
  if (opt['no-gl']) {
    const ready = await waitLog(/\[vs\] menu-ready/, patience);
    report('menu page is up', !!ready, ready ?? 'never');
    // Long enough for the renderer to try and fail.
    await sleep(8000);
    await page.screenshot({ path: path.join(shots, 'menu.png'), timeout: 60_000 }).catch((e) => report('picture menu.png', false, e.message.split('\n')[0], true));
    const got = await page.evaluate((models) => Promise.all(models.map((m) => fetch(`app://game/models/${m}.glb`).then((r) => r.arrayBuffer()).then((b) => b.byteLength, () => 0))), MODELS);
    report('all 8 model files are in the package', got.every((n) => n > 1000), MODELS.map((m, i) => `${m} ${got[i]}`).join(', '));
    const other = readLog().split('\n').filter((l) => WRONG.test(l) && !/WebGL/.test(l));
    report('nothing wrong in the app log but the missing WebGL', other.length === 0, other.slice(0, 8).join(' ; '));
    console.log('NOTE  this machine cannot do WebGL: that the menu draws is NOT checked');
    await app.evaluate(({ app: a }) => setTimeout(() => a.quit(), 100));
    const end = await Promise.race([exited, sleep(10_000, { code: 'still running' })]);
    report('quits cleanly', end.code === 0, JSON.stringify(end));
    finish();
    process.exit(failed ? 1 : 0);
  }
  const first = await waitLog(/menu first frame (ok|fail glError)/, patience);
  report('first menu frame drawn', !!first?.includes('frame ok'), first ?? 'never');
  const models = await waitLog(/\[vs\] models gltf=/, patience);
  report('all 6 fighter models loaded', !!models?.includes('gltf=6/6'), models ?? 'never');
  if (!ci) {
    // Playwright's evaluate counts as a user gesture, so the page itself notes the
    // state of its sound before the first evaluate after this reload.
    await page.addInitScript(() => {
      // Listens in on whatever the game sends to the speakers.
      const connect = AudioNode.prototype.connect;
      AudioNode.prototype.connect = function (target, ...rest) {
        // The game also renders its samples offline; those never reach a speaker.
        if (target instanceof AudioDestinationNode && target.context instanceof AudioContext && !window.__tap) {
          window.__tap = new AnalyserNode(target.context, { fftSize: 32768 });
          connect.call(this, window.__tap);
        }
        return connect.call(this, target, ...rest);
      };
      let peak = 0;
      setInterval(() => {
        if (!window.__tap) return;
        const wave = new Float32Array(window.__tap.fftSize);
        window.__tap.getFloatTimeDomainData(wave);
        peak = wave.reduce((m, v) => Math.max(m, Math.abs(v)), peak);
      }, 500);
      setTimeout(() => {
        window.__sound = { state: window.__tap?.context.state ?? 'none', gesture: navigator.userActivation.hasBeenActive, peak: Number(peak.toFixed(3)) };
      }, 12000);
    });
    // Let the first load finish, or the reload would cut its requests off.
    await new Promise((resolve) => setTimeout(resolve, 12_000));
    await page.reload();
    await new Promise((resolve) => setTimeout(resolve, 13_000));
    const sound = await page.evaluate(() => window.__sound);
    report('audio running without a gesture', sound?.state === 'running' && !sound.gesture, JSON.stringify(sound));
    report('menu music reaches the output', sound?.peak > 0.01, `peak ${sound?.peak}`);
  }

  // The game reads its own picture back and names the first stage that is black or broken.
  // It builds the match behind the menu, a step a frame: at one frame a second that takes
  // too long, so --ci looks at the first of the two reports. Launch then builds the rest at once.
  const looked = await waitLog(ci ? /menu check, / : /menu check, with the ship: /, patience);
  report('menu picture is sound', !!looked?.includes('every stage is fine'), looked ?? 'never looked at');
  if (!ci) await page.waitForFunction(() => performance.getEntriesByName('match ready')[0], null, { timeout: 90_000 });
  const heading = () =>
    page.evaluate(() =>
      [...document.querySelectorAll('#ui h1, #ui [role=heading]')]
        .filter((e) => e.checkVisibility({ visibilityProperty: true }))
        .map((e) => (e.getAttribute('aria-label') ?? e.textContent).trim())
        .join('|'),
    );
  const press = (key) => page.keyboard.press(key, { delay: 90 });
  const takeFocus = () =>
    app.evaluate(({ app: a, BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows()[0];
      a.setActivationPolicy?.('regular'); // macOS gives full screen to regular apps only.
      w.setFocusable(true);
      a.focus({ steal: true });
      w.focus();
    });
  /** The middle of a menu item, by its text. */
  const itemAt = (text) =>
    page.evaluate((t) => {
      const item = [...document.querySelectorAll('#ui *')].find((e) => e.children.length === 0 && e.textContent.trim() === t && e.checkVisibility({ visibilityProperty: true }));
      const b = item?.getBoundingClientRect();
      if (!b) throw new Error(`no menu item "${t}"`);
      return [b.x + b.width / 2, b.y + b.height / 2];
    }, text);
  // Through Electron's own input path: Playwright's keys go past the shell's key hook.
  const pressReal = (keyCode, modifiers = []) =>
    app.evaluate(({ BrowserWindow }, key) => {
      const target = BrowserWindow.getAllWindows()[0].webContents;
      for (const type of ['keyDown', 'keyUp']) target.sendInputEvent({ type, ...key });
    }, { keyCode, modifiers });
  const wait = (ms) => page.waitForTimeout(ms);
  const picture = (name) =>
    page.screenshot({ path: path.join(shots, name), timeout: 60_000 }).catch((e) => report(`picture ${name}`, false, e.message.split('\n')[0], true));
  await wait(3000);
  report('menu renders', (await heading()).includes('Voidstrike'), await heading());
  await picture('menu.png');

  const glb = MODELS.map((m) => [m, [...served].find(([url]) => url.endsWith(`/models/${m}.glb`))?.[1]]);
  report('all 8 model files served', glb.every(([, status]) => status === 200), glb.map(([m, s]) => `${m} ${s}`).join(', '));

  if (!opt['menu-only']) {
    if (opt.low) {
      // The way the player's own choice is kept: src/shared/settings.ts.
      await page.evaluate(() => {
        const key = 'voidstrike.settings';
        localStorage.setItem(key, JSON.stringify({ ...JSON.parse(localStorage.getItem(key) ?? '{}'), quality: 'low' }));
      });
      const loads = () => readLog().split('[vs] models gltf=').length;
      const before = loads();
      await page.reload();
      for (const until = Date.now() + patience; loads() === before && Date.now() < until; ) await sleep(500);
      report('models loaded again at low quality', loads() > before);
    }
    await press('Enter');
    await wait(ci ? 4000 : 900);
    // The menu drops a key when a frame takes over half a second, as it can without a GPU.
    if (ci) {
      const byKey = (await heading()).includes('Fly solo');
      report('Enter key works in the menu', byKey, '', true);
      if (!byKey) {
        await page.mouse.click(...(await itemAt('Fly solo')));
        await wait(4000);
      }
    }
    report('solo screen opens', (await heading()).includes('Fly solo'), await heading());
    await page.evaluate((fromWarmup) => {
      const r = window.__vs.renderer;
      const draw = r.renderMatch;
      window.__seen = { frames: 0, worst: 0 };
      let last = 0;
      r.renderMatch = (frame, id, dt) => {
        const s = window.__seen;
        const now = performance.now();
        if (fromWarmup || frame.state.phase === 'battle') s.first ??= { at: now, left: frame.state.timeLeft, tick: frame.state.tick };
        if (last) s.worst = Math.max(s.worst, now - last);
        last = now;
        s.frames++;
        s.state = frame.state;
        s.now = now;
        return draw.call(r, frame, id, dt);
      };
    }, ci);
    await page.mouse.click(...(await itemAt('Launch')));
    if (ci) await page.waitForFunction(() => window.__seen.state?.tick - window.__seen.first?.tick >= 180, null, { timeout: 300_000 });
    else {
      await wait(8000);
      await picture('match-early.png');
      await wait(30_000);
    }
    await picture('match.png');
    const match = await page.evaluate(() => {
      const s = window.__seen;
      const names = {};
      window.__vs.renderer.scene.traverse((o) => {
        if (/^(helios|umbra)-/.test(o.name)) names[o.name] = (names[o.name] ?? 0) + 1;
      });
      return {
        names,
        frames: s.frames,
        worst: Math.round(s.worst),
        seconds: (s.now - s.first.at) / 1000,
        keys: Object.keys(s.state),
        ticks: s.state.tick - s.first.tick,
        simTime: Math.round(s.first.left - s.state.timeLeft),
        phase: s.state.phase,
        ships: s.state.ships.length,
        gpu: window.__vs.renderer.gl.getContext().getParameter(window.__vs.renderer.gl.getContext().getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL),
      };
    });
    const fps = match.frames / match.seconds;
    const ran = `${match.seconds.toFixed(1)} s, ${match.ticks} sim ticks, ${match.ships} ships, phase ${match.phase}, ${ci ? '' : `match clock moved ${match.simTime} s, `}${fps.toFixed(1)} fps, worst frame ${match.worst} ms, ${match.gpu}`;
    // Without a GPU the game time that passed counts, 60 ticks a second, not the time on the wall.
    if (ci) report('bots match ran 3 s of game time', match.ticks >= 180 && match.ships === 10, ran);
    else report('bots match ran 30 s', match.seconds >= 30 && match.ships === 10, ran);
    // The code-built stand-ins carry no such names: only the .glb builders set them.
    const real = Object.keys(match.names);
    report('real models in the scene', real.some((n) => /interceptor|fighter|bomber/.test(n)) && real.filter((n) => n.endsWith('capital')).length === 2, JSON.stringify(match.names));

    // Pointer lock and full screen need the real focus: taken only for these few seconds.
    await takeFocus();
    await wait(500);
    await page.mouse.click(400, 300);
    await wait(500);
    const locked = await page.evaluate(() => document.pointerLockElement?.id ?? null);
    report('pointer lock on click', locked === 'game', String(locked), true);
    await pressReal('Escape');
    await wait(700);
    const paused = await page.evaluate(() => [...document.querySelectorAll('#ui *')].some((e) => e.children.length === 0 && e.textContent.trim() === 'Resume' && e.checkVisibility({ visibilityProperty: true })));
    report('Esc opens the pause menu', paused, '', true);
    await picture('pause.png');

    await press('F3');
    await wait(1500);
    const readout = await page.evaluate(() => document.getElementById('shell-fps')?.textContent ?? '');
    report('F3 readout', readout.includes('fps'), readout.replaceAll('\n', ' | '), true);
    await press('F3');

    const full = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isFullScreen());
    await pressReal('F11');
    await wait(2500);
    const entered = await full();
    report('F11 enters full screen', entered, '', true);
    await pressReal('Enter', ['alt']);
    await wait(2500);
    report('Alt+Enter leaves full screen', entered && !(await full()), '', true);
  }

  report('no console errors, warnings or failed requests', bad.length === 0, bad.slice(0, 8).join(' ; '));
  const wrong = readLog().split('\n').filter((l) => WRONG.test(l) && !(ci && SLOW.test(l)));
  report('nothing wrong in the app log', wrong.length === 0, wrong.slice(0, 8).join(' ; '));
  const outside = [...served.keys()].filter((u) => !/^(app|blob|data):/.test(u));
  report('nothing from the network', outside.length === 0, outside.join(', '));

  // Last, because each refusal writes to the console.
  const closed = await page.evaluate(async () => {
    const out = {
      node: typeof window.require === 'undefined' && typeof window.process === 'undefined',
      popup: window.open('https://example.com') === null,
      fetch: await fetch('https://example.com').then(() => false, () => true),
    };
    location.href = 'https://example.com';
    return out;
  });
  await wait(1000);
  report('page is closed in', closed.node && closed.popup && closed.fetch && page.url().startsWith('app://game/'), `${JSON.stringify(closed)} ${page.url()}`);

  await app.evaluate(({ app: a }) => setTimeout(() => a.quit(), 100));
  const ended = await Promise.race([exited, new Promise((resolve) => setTimeout(() => resolve({ code: 'still running' }), 10_000))]);
  report('quits cleanly', ended.code === 0, JSON.stringify(ended));
} catch (e) {
  report('ran to the end', false, e instanceof Error ? e.message : String(e));
} finally {
  finish();
  try {
    rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
  } catch {
    // Windows can hold on to files of a process that just ended.
  }
}
process.exit(failed ? 1 : 0);
