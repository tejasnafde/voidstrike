import { createAudio } from './audio';
import { createInput, rumbleFor } from './input';
import { net } from './net';
import { createRenderer } from './render';
import { preloadShipModels } from './render/ships';
import type { FrameResult, GameSession } from './shared/types';
import { createUI } from './ui';

// Integration only: build each module, run the frame loop. No game logic here.
const canvas = document.getElementById('game') as HTMLCanvasElement;
const uiRoot = document.getElementById('ui') as HTMLElement;

// Profiling hooks: ?perf reaches the renderer from the console, ?fixed keeps the resolution governor off.
const params = new URLSearchParams(location.search);
const renderer = createRenderer(canvas, { fixedResolution: params.has('fixed') });
if (params.has('perf')) (window as unknown as { __vs?: unknown }).__vs = { renderer };
// Not awaited: the title shows at once and ships change over when their files arrive.
void preloadShipModels(renderer.gl);
const input = createInput(canvas);
const audio = createAudio();
let session: GameSession | null = null;
// The last frame of the running match, redrawn while an offline match is paused.
let held: FrameResult | null = null;

const ui = createUI(uiRoot, {
  net,
  input,
  audio,
  project: (p) => renderer.project(p),
  onSession(next) {
    session?.dispose();
    session = next;
    held = null;
  },
  onQuit() {
    session?.dispose();
    session = null;
    held = null;
  },
});

function resize(): void {
  renderer.resize(window.innerWidth, window.innerHeight, Math.min(window.devicePixelRatio, 2));
}
window.addEventListener('resize', resize);
resize();
// Browsers start sound only after a gesture. The desktop shell lifts that rule,
// so a player with only a controller hears the menu too.
if (/electron/i.test(navigator.userAgent)) audio.unlock();
for (const type of ['pointerdown', 'keydown'] as const) window.addEventListener(type, () => audio.unlock(), { once: true });
window.addEventListener('gamepadconnected', () => audio.unlock());

let last = performance.now();
function frame(now: number): void {
  const dt = Math.min((now - last) / 1000, 0.1);
  last = now;
  if (session) {
    if (ui.paused && held) {
      // Paused offline: the world stands still, and its events do not play twice.
      const still: FrameResult = { state: held.state, events: [] };
      renderer.renderMatch(still, session.localShipId, 0);
      audio.update(still, session.localShipId, dt);
      ui.update(still, session, dt);
    } else {
      const result = session.update(dt, input.poll(dt));
      held = result;
      renderer.renderMatch(result, session.localShipId, dt);
      audio.update(result, session.localShipId, dt);
      const shake = rumbleFor(result, session.localShipId);
      if (shake) input.rumble(shake.weak, shake.strong, shake.ms);
      ui.update(result, session, dt);
    }
  } else {
    renderer.renderMenu(ui.showcase, dt);
    ui.update(null, null, dt);
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
