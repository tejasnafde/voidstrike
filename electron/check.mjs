// Runs the packaged app, plays 30 s against bots and fails if anything is off.
// Usage: node check.mjs <path to the app's executable> [folder for screenshots]
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { _electron } from 'playwright-core';

const [exe, shots = 'shots'] = process.argv.slice(2);
if (!exe) throw new Error('Give the path to the packaged executable');
mkdirSync(shots, { recursive: true });
const profile = mkdtempSync(path.join(tmpdir(), 'voidstrike-check-'));
const MODELS = ['helios', 'umbra'].flatMap((f) => ['interceptor', 'fighter', 'bomber', 'capital'].map((c) => `${f}-${c}`));

let failed = 0;
function report(name, ok, detail = '') {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail === '' ? '' : `: ${detail}`}`);
}

// Muted at the output only: the page still renders sound, and the shell can still tell.
const app = await _electron.launch({ executablePath: exe, args: ['--check', '--mute-audio', `--user-data-dir=${profile}`], timeout: 60_000 });
const child = app.process();
const exited = new Promise((resolve) => child.once('exit', (code, signal) => resolve({ code, signal })));
try {
  report('packaged app, not dev mode', await app.evaluate(({ app: a }) => a.isPackaged));
  const page = await app.firstWindow();
  const bad = [];
  const served = new Map();
  page.on('console', (m) => ['warning', 'error'].includes(m.type()) && bad.push(`${m.type()}: ${m.text()}`));
  page.on('pageerror', (e) => bad.push(`exception: ${e.message}`));
  page.on('requestfailed', (r) => bad.push(`failed: ${r.url()} ${r.failure()?.errorText}`));
  page.on('response', (r) => {
    served.set(r.url(), r.status());
    if (r.status() >= 400) bad.push(`HTTP ${r.status()} ${r.url()}`);
  });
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

  await page.waitForFunction(() => performance.getEntriesByName('match ready')[0], null, { timeout: 90_000 });
  const heading = () =>
    page.evaluate(() =>
      [...document.querySelectorAll('#ui h1, #ui [role=heading]')]
        .filter((e) => e.checkVisibility({ visibilityProperty: true }))
        .map((e) => (e.getAttribute('aria-label') ?? e.textContent).trim())
        .join('|'),
    );
  const press = (key) => page.keyboard.press(key, { delay: 90 });
  // Through Electron's own input path: Playwright's keys go past the shell's key hook.
  const pressReal = (keyCode, modifiers = []) =>
    app.evaluate(({ BrowserWindow }, key) => {
      const target = BrowserWindow.getAllWindows()[0].webContents;
      for (const type of ['keyDown', 'keyUp']) target.sendInputEvent({ type, ...key });
    }, { keyCode, modifiers });
  const wait = (ms) => page.waitForTimeout(ms);
  await wait(3000);
  report('menu renders', (await heading()).includes('Voidstrike'), await heading());
  await page.screenshot({ path: path.join(shots, 'menu.png') });

  const glb = MODELS.map((m) => [m, [...served].find(([url]) => url.endsWith(`/models/${m}.glb`))?.[1]]);
  report('all 8 model files served', glb.every(([, status]) => status === 200), glb.map(([m, s]) => `${m} ${s}`).join(', '));

  await press('Enter');
  await wait(900);
  report('solo screen opens', (await heading()).includes('Fly solo'), await heading());
  const launch = await page.evaluate(() => {
    const r = window.__vs.renderer;
    const draw = r.renderMatch;
    window.__seen = { frames: 0, worst: 0 };
    let last = 0;
    r.renderMatch = (frame, id, dt) => {
      const s = window.__seen;
      const now = performance.now();
      if (frame.state.phase === 'battle') s.first ??= { at: now, left: frame.state.timeLeft };
      if (last) s.worst = Math.max(s.worst, now - last);
      last = now;
      s.frames++;
      s.state = frame.state;
      s.now = now;
      return draw.call(r, frame, id, dt);
    };
    const item = [...document.querySelectorAll('#ui *')].filter((e) => e.children.length === 0 && e.textContent.trim() === 'Launch' && e.checkVisibility({ visibilityProperty: true }))[0];
    const b = item?.getBoundingClientRect();
    return b && { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  });
  await page.mouse.click(launch.x, launch.y);
  await wait(8000);
  await page.screenshot({ path: path.join(shots, 'match-early.png') });
  await wait(30_000);
  await page.screenshot({ path: path.join(shots, 'match.png') });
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
      simTime: Math.round(s.first.left - s.state.timeLeft),
      phase: s.state.phase,
      ships: s.state.ships.length,
      gpu: window.__vs.renderer.gl.getContext().getParameter(window.__vs.renderer.gl.getContext().getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL),
    };
  });
  const fps = match.frames / match.seconds;
  report('bots match ran 30 s', match.seconds >= 30 && match.ships === 10, `${match.seconds.toFixed(1)} s, ${match.ships} ships, phase ${match.phase}, match clock moved ${match.simTime} s, ${fps.toFixed(0)} fps, worst frame ${match.worst} ms, ${match.gpu}`);
  // The code-built stand-ins carry no such names: only the .glb builders set them.
  const real = Object.keys(match.names);
  report('real models in the scene', real.some((n) => /interceptor|fighter|bomber/.test(n)) && real.filter((n) => n.endsWith('capital')).length === 2, JSON.stringify(match.names));

  // Pointer lock and full screen need the real focus: taken only for these few seconds.
  await app.evaluate(({ app: a, BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0];
    a.setActivationPolicy?.('regular'); // macOS gives full screen to regular apps only.
    w.setFocusable(true);
    a.focus({ steal: true });
    w.focus();
  });
  await wait(500);
  await page.mouse.click(400, 300);
  await wait(500);
  const locked = await page.evaluate(() => document.pointerLockElement?.id ?? null);
  report('pointer lock on click', locked === 'game', String(locked));
  await pressReal('Escape');
  await wait(700);
  const paused = await page.evaluate(() => [...document.querySelectorAll('#ui *')].some((e) => e.children.length === 0 && e.textContent.trim() === 'Resume' && e.checkVisibility({ visibilityProperty: true })));
  report('Esc opens the pause menu', paused);
  await page.screenshot({ path: path.join(shots, 'pause.png') });

  await press('F3');
  await wait(1500);
  const readout = await page.evaluate(() => document.getElementById('shell-fps')?.textContent ?? '');
  report('F3 readout', readout.includes('fps'), readout.replaceAll('\n', ' | '));
  await press('F3');

  const full = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isFullScreen());
  await pressReal('F11');
  await wait(2500);
  const entered = await full();
  report('F11 enters full screen', entered);
  await pressReal('Enter', ['alt']);
  await wait(2500);
  report('Alt+Enter leaves full screen', entered && !(await full()));

  report('no console errors, warnings or failed requests', bad.length === 0, bad.slice(0, 8).join(' ; '));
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
  console.log(readFileSync(path.join(profile, 'voidstrike.log'), 'utf8').split('\n').slice(0, 5).join('\n'));

  await app.evaluate(({ app: a }) => setTimeout(() => a.quit(), 100));
  const end = await Promise.race([exited, new Promise((resolve) => setTimeout(() => resolve({ code: 'still running' }), 10_000))]);
  report('quits cleanly', end.code === 0, JSON.stringify(end));
} finally {
  if (child.exitCode === null) child.kill('SIGKILL');
  rmSync(profile, { recursive: true, force: true });
}
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
