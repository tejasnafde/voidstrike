import { createInput, rumbleFor } from './input';
import { getSettings, onSettingsChange } from './shared/settings';
import type { FrameResult, GameAudio, GameRenderer, GameSession, MatchConfig, NetApi, SimEvent, Vec3 } from './shared/types';
import { createFramePacer, createUI } from './ui';

// Integration only: build each module, run the frame loop. No game logic here.
// The menu and input mount immediately so the title screen is interactive before
// three.js, the 3D renderer, WebAudio, or netcode/sim finish loading.
const canvas = document.getElementById('game') as HTMLCanvasElement;
const uiRoot = document.getElementById('ui') as HTMLElement;

// Profiling hooks: ?perf reaches the renderer from the console, ?fixed keeps the resolution governor off.
const params = new URLSearchParams(location.search);
const input = createInput(canvas);

// Lazy-loaded audio proxy: replays volume/unlock/clicks once src/audio arrives.
let realAudio: GameAudio | null = null;
let pendingVolume: number | null = null;
let wantUnlock = /electron/i.test(navigator.userAgent);
const audio: GameAudio = {
  unlock() {
    wantUnlock = true;
    realAudio?.unlock();
  },
  update(frame, localShipId, dtSec) {
    realAudio?.update(frame, localShipId, dtSec);
  },
  uiClick() {
    realAudio?.uiClick();
  },
  setVolume(master) {
    pendingVolume = master;
    realAudio?.setVolume(master);
  },
  dispose() {
    realAudio?.dispose();
  },
};

// Lazy-loaded net + sim proxy: prefetched after the menu paints, or loaded on demand.
let realNet: NetApi | null = null;
let netPromise: Promise<NetApi> | null = null;
const NET_LOAD_ERR = 'Could not load match code. Check your connection and try again.';

function loadNet(): Promise<NetApi> {
  if (realNet) return Promise.resolve(realNet);
  netPromise ??= import('./net').then(
    (m) => {
      realNet = m.net;
      return m.net;
    },
    (err) => {
      netPromise = null;
      throw err;
    },
  );
  return netPromise;
}

/** Retry once on a transient chunk load failure before giving up. */
function loadNetWithRetry(onRetry?: () => void): Promise<NetApi> {
  return loadNet().catch(() => {
    onRetry?.();
    return loadNet();
  });
}

const EMPTY_EVENTS: SimEvent[] = [];
const BOOT_STATE: FrameResult = {
  state: { tick: 0, phase: 'warmup', timeLeft: 5, score: [0, 0], winner: null, ships: [], projectiles: [], capitals: [] },
  events: EMPTY_EVENTS,
};

/** Synchronous offline session wrapper when Launch is clicked before src/net finished prefetching. */
function pendingOfflineSession(config: MatchConfig): GameSession {
  let inner: GameSession | null = null;
  let notice: { text: string; fatal: boolean } | null = null;
  let disposed = false;
  void loadNetWithRetry(() => {
    if (!disposed) notice = { text: 'Retrying match load...', fatal: false };
  }).then(
    (n) => {
      if (disposed) return;
      notice = null;
      inner = n.createOfflineSession(config);
    },
    () => {
      if (disposed) return;
      notice = { text: NET_LOAD_ERR, fatal: true };
    },
  );
  return {
    role: 'offline',
    match: config.killLimit === undefined ? { mode: config.mode ?? 'fleet' } : { mode: config.mode ?? 'fleet', killLimit: config.killLimit },
    get localShipId() {
      return inner ? inner.localShipId : null;
    },
    get pingMs() {
      return inner ? inner.pingMs : 0;
    },
    get notice() {
      return inner ? inner.notice ?? null : notice;
    },
    update(dtSec, cmd) {
      return inner ? inner.update(dtSec, cmd) : BOOT_STATE;
    },
    dispose() {
      disposed = true;
      inner?.dispose();
    },
  };
}

const net: NetApi = {
  createOfflineSession(config) {
    return realNet ? realNet.createOfflineSession(config) : pendingOfflineSession(config);
  },
  async hostLobby(playerName) {
    const api = await loadNetWithRetry().catch(() => {
      throw new Error(NET_LOAD_ERR);
    });
    return api.hostLobby(playerName);
  },
  async joinLobby(code, playerName) {
    const api = await loadNetWithRetry().catch(() => {
      throw new Error(NET_LOAD_ERR);
    });
    return api.joinLobby(code, playerName);
  },
};

// Lazy-loaded 3D renderer: starts immediately after menu mount so the hangar appears promptly.
let renderer: GameRenderer | null = null;
const BEHIND_PROJ = { x: 0, y: 0, behind: true };

let session: GameSession | null = null;
// The last frame of the running match, redrawn while an offline match is paused.
let held: FrameResult | null = null;
const pausedFrame: FrameResult = { state: BOOT_STATE.state, events: EMPTY_EVENTS };

const ui = createUI(uiRoot, {
  net,
  input,
  audio,
  project: (p: Vec3) => (renderer ? renderer.project(p) : BEHIND_PROJ),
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
  renderer?.resize(window.innerWidth, window.innerHeight, Math.min(window.devicePixelRatio, 2));
}
window.addEventListener('resize', resize);

// Browsers start sound only after a gesture. The desktop shell lifts that rule,
// so a player with only a controller hears the menu too.
for (const type of ['pointerdown', 'keydown'] as const) window.addEventListener(type, () => audio.unlock(), { once: true });
window.addEventListener('gamepadconnected', () => audio.unlock());

// Kick off heavy subsystems right after the title UI is mounted so first paint and
// menu interaction do not wait on three.js, WebAudio recipes, or sim/netcode.
void Promise.all([import('./render'), import('./render/ships')])
  .then(([{ createRenderer }, { preloadShipModels }]) => {
    const r = createRenderer(canvas, { fixedResolution: params.has('fixed') });
    renderer = r;
    if (params.has('perf')) (window as unknown as { __vs?: unknown }).__vs = { renderer: r };
    resize();
    // Not awaited: the title shows at once and ships change over when their files arrive.
    void preloadShipModels(r.gl);
  })
  .catch((err) => {
    console.error('Failed to load 3D renderer:', err);
  });

void import('./audio')
  .then(({ createAudio }) => {
    const a = createAudio();
    realAudio = a;
    if (pendingVolume !== null) a.setVolume(pendingVolume);
    if (wantUnlock) a.unlock();
  })
  .catch((err) => {
    console.error('Failed to load audio:', err);
  });

// Prefetch net + sim once the initial frame has painted so clicking Launch is instant.
const prefetchNet = (): void => {
  void loadNet().catch(() => {
    // Cleared inside loadNet(); Launch, Host or Join will retry when clicked.
  });
};
if (typeof requestIdleCallback === 'function') requestIdleCallback(prefetchNet, { timeout: 1500 });
else setTimeout(prefetchNet, 400);

const pacer = createFramePacer(getSettings().fpsCap);
onSettingsChange((s) => pacer.setCap(s.fpsCap));

let last = performance.now();
function frame(now: number): void {
  requestAnimationFrame(frame);
  if (!pacer.shouldRun(now)) return;
  const dt = Math.min(Math.max(0, (now - last) / 1000), 0.1);
  last = now;
  const hidden = document.hidden;
  if (session) {
    if (ui.paused && held) {
      // Paused offline: the world stands still, and its events do not play twice.
      pausedFrame.state = held.state;
      if (!hidden) renderer?.renderMatch(pausedFrame, session.localShipId, 0);
      audio.update(pausedFrame, session.localShipId, dt);
      if (!hidden) ui.update(pausedFrame, session, dt);
    } else {
      const result = session.update(dt, input.poll(dt));
      held = result;
      if (!hidden) renderer?.renderMatch(result, session.localShipId, dt);
      audio.update(result, session.localShipId, dt);
      const shake = rumbleFor(result, session.localShipId);
      if (shake) input.rumble(shake.weak, shake.strong, shake.ms);
      if (!hidden) ui.update(result, session, dt);
    }
  } else if (!hidden) {
    renderer?.renderMenu(ui.showcase, dt);
    ui.update(null, null, dt);
  }
}
requestAnimationFrame(frame);
