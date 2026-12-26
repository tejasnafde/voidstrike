import { createAudio } from './audio';
import { createInput } from './input';
import { net } from './net';
import { createRenderer } from './render';
import type { GameSession } from './shared/types';
import { createUI } from './ui';

// Integration only: build each module, run the frame loop. No game logic here.
const canvas = document.getElementById('game') as HTMLCanvasElement;
const uiRoot = document.getElementById('ui') as HTMLElement;

const renderer = createRenderer(canvas);
const input = createInput(canvas);
const audio = createAudio();
let session: GameSession | null = null;

const ui = createUI(uiRoot, {
  net,
  input,
  audio,
  project: (p) => renderer.project(p),
  onSession(next) {
    session?.dispose();
    session = next;
  },
  onQuit() {
    session?.dispose();
    session = null;
  },
});

function resize(): void {
  renderer.resize(window.innerWidth, window.innerHeight, Math.min(window.devicePixelRatio, 2));
}
window.addEventListener('resize', resize);
resize();
window.addEventListener('pointerdown', () => audio.unlock(), { once: true });

let last = performance.now();
function frame(now: number): void {
  const dt = Math.min((now - last) / 1000, 0.1);
  last = now;
  if (session) {
    const result = session.update(dt, input.poll(dt));
    renderer.renderMatch(result, session.localShipId, dt);
    audio.update(result, session.localShipId, dt);
    ui.update(result, session, dt);
  } else {
    renderer.renderMenu(ui.showcase, dt);
    ui.update(null, null, dt);
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
