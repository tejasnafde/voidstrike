import { createInput, rumbleFor } from './input';
import { getSettings, onSettingsChange } from './shared/settings';
import { Watcher } from './shared/watch';
import type { FrameResult, GameAudio, GameRenderer, GameSession, MatchConfig, NetApi, SimEvent, Vec3 } from './shared/types';
import { createFramePacer, createUI, inspectShaderErrors } from './ui';

// Integration only: build each module, run the frame loop. No game logic here.
// The menu and input mount immediately so the title screen is interactive before
// three.js, the 3D renderer, WebAudio, or netcode/sim finish loading.
const canvas = document.getElementById('game') as HTMLCanvasElement;
const uiRoot = document.getElementById('ui') as HTMLElement;

// Profiling hooks: ?perf reaches the renderer from the console, ?fixed keeps the resolution governor off.
const params = new URLSearchParams(location.search);
const isDesktop = /electron/i.test(navigator.userAgent);
const input = createInput(canvas);

// Lazy-loaded audio proxy: replays volume/unlock/clicks once src/audio arrives.
let realAudio: GameAudio | null = null;
let pendingVolume: number | null = null;
let wantUnlock = isDesktop;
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
  const mode = config.mode ?? 'fleet';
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
    match: config.killLimit === undefined ? { mode } : { mode, killLimit: config.killLimit },
    get localShipId() {
      return inner ? inner.localShipId : null;
    },
    get pingMs() {
      return inner ? inner.pingMs : 0;
    },
    get notice() {
      return inner ? inner.notice ?? null : notice;
    },
    get loading() {
      if (inner) return inner.loading ?? null;
      return notice?.fatal ? null : { rejoin: false, mode, left: null, crew: [] };
    },
    markReady() {
      inner?.markReady?.();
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

interface RendererStats {
  readonly scale?: number;
  readonly gl?: {
    readonly info?: {
      readonly render?: { readonly calls: number; readonly triangles: number };
      readonly programs?: readonly unknown[] | null;
    };
  };
}

// Desktop telemetry and diagnostics hook (guarded so browser builds stay untouched).
interface DesktopLog {
  onMenuMounted(): void;
  onSessionStart(): void;
  onModelsSettled(loaded: number, totalFighters: number, textures: number): void;
  onFrame(nowMs: number, gapMs: number, cpuMs: number, inMatch: boolean, r: RendererStats | null): void;
}

const GL_ERR_NAMES: Readonly<Record<number, string>> = {
  0: 'NO_ERROR',
  0x0500: 'INVALID_ENUM',
  0x0501: 'INVALID_VALUE',
  0x0502: 'INVALID_OPERATION',
  0x0505: 'OUT_OF_MEMORY',
  0x0506: 'INVALID_FRAMEBUFFER_OPERATION',
  0x9242: 'CONTEXT_LOST_WEBGL',
};

const COMPRESSED_EXTS = [
  'WEBGL_compressed_texture_s3tc',
  'WEBGL_compressed_texture_s3tc_srgb',
  'EXT_texture_compression_bptc',
  'EXT_texture_compression_rgtc',
  'WEBGL_compressed_texture_etc',
  'WEBGL_compressed_texture_etc1',
  'WEBGL_compressed_texture_astc',
] as const;

function formatConsoleArg(v: unknown): string {
  if (typeof v === 'string') return v;
  if (v instanceof Error) return v.stack || v.message;
  try {
    return JSON.stringify(v);
  } catch {
    return String(v);
  }
}

function createDesktopLog(targetCanvas: HTMLCanvasElement): DesktopLog | null {
  if (!isDesktop) return null;

  // Ring buffer of the last 200 console lines of every level plus uncaught errors.
  const MAX_CONSOLE = 200;
  const consoleRing: { t: string; level: string; text: string }[] = [];
  const pushConsole = (level: string, text: string): void => {
    const clean = text.length > 1000 ? `${text.slice(0, 1000)}...` : text;
    consoleRing.push({ t: new Date().toISOString(), level, text: clean });
    if (consoleRing.length > MAX_CONSOLE) consoleRing.shift();
  };
  for (const level of ['debug', 'log', 'info', 'warn', 'error'] as const) {
    const orig = console[level].bind(console);
    console[level] = (...args: unknown[]): void => {
      pushConsole(level, args.map(formatConsoleArg).join(' '));
      orig(...args);
    };
  }
  window.addEventListener('error', (e) => {
    const msg = e.error instanceof Error ? e.error.stack || e.error.message : e.message;
    console.error(`[vs] window error: ${msg}`);
  });
  window.addEventListener('unhandledrejection', (e) => {
    console.error(`[vs] unhandled rejection: ${formatConsoleArg(e.reason)}`);
  });

  let glRef: WebGL2RenderingContext | null = null;
  let lastRenderer: RendererStats | null = null;
  let lastScreen: 'menu' | 'match' = 'menu';
  let shaderLinks = 0;
  let shaderMs = 0;
  let firstShaderAt = 0;
  let lastLoggedShaderLinks = 0;
  let matchReadyLogged = false;
  let menuFrameLogged = false;
  let menuFirstFrameOk = false;
  let menuFirstFrameDetail = 'pending';
  let matchLaunchAt = 0;
  let matchFrameLogged = true;
  let lastGlError = 0;
  let contextLostCount = 0;
  let contextRestoredCount = 0;
  let modelsStatus = 'loading';
  const pendingShaders: WebGLShader[] = [];
  const pendingPrograms: WebGLProgram[] = [];
  const shaderErrors: string[] = [];

  const glErrName = (code: number): string => GL_ERR_NAMES[code] ?? `0x${code.toString(16)}`;

  const checkShaderErrors = (force: boolean): void => {
    inspectShaderErrors(glRef, pendingShaders, pendingPrograms, shaderErrors, force, (line) => console.info(line));
  };

  // Instrument WebGL2 compileShader/linkProgram once on the game canvas to log compile counts, CPU ms, and errors.
  const origGetContext = targetCanvas.getContext.bind(targetCanvas);
  let hookedGl = false;
  targetCanvas.getContext = ((type: string, attrs?: unknown) => {
    const ctx = origGetContext(type as 'webgl2', attrs as WebGLContextAttributes);
    if (!hookedGl && ctx && (type === 'webgl2' || type === 'webgl')) {
      hookedGl = true;
      const gl = ctx as WebGL2RenderingContext;
      glRef = gl;
      const origCompile = gl.compileShader.bind(gl);
      const origLink = gl.linkProgram.bind(gl);
      gl.compileShader = (shader: WebGLShader): void => {
        const t0 = performance.now();
        if (!firstShaderAt) firstShaderAt = t0;
        origCompile(shader);
        shaderMs += performance.now() - t0;
        pendingShaders.push(shader);
      };
      gl.linkProgram = (program: WebGLProgram): void => {
        const t0 = performance.now();
        if (!firstShaderAt) firstShaderAt = t0;
        shaderLinks++;
        origLink(program);
        shaderMs += performance.now() - t0;
        pendingPrograms.push(program);
      };
    }
    return ctx;
  }) as typeof targetCanvas.getContext;

  targetCanvas.addEventListener('webglcontextlost', () => {
    contextLostCount++;
    console.info('[vs] webgl context lost');
  });
  targetCanvas.addEventListener('webglcontextrestored', () => {
    contextRestoredCount++;
    console.info('[vs] webgl context restored');
  });

  const seenPads = new Set<string>();
  const logPad = (pad: Gamepad): void => {
    const key = `${pad.index}:${pad.id}`;
    if (seenPads.has(key)) return;
    seenPads.add(key);
    console.info(`[vs] gamepad connected index=${pad.index} mapping=${pad.mapping || 'none'} id=${JSON.stringify(pad.id)}`);
  };
  window.addEventListener('gamepadconnected', (e) => logPad(e.gamepad));
  window.addEventListener('gamepaddisconnected', (e) => seenPads.delete(`${e.gamepad.index}:${e.gamepad.id}`));
  for (const pad of navigator.getGamepads?.() ?? []) if (pad) logPad(pad);

  // 10-second stat window + 60-second rolling summary buckets.
  const MAX_SAMPLES = 2500;
  const gapBuf = new Float32Array(MAX_SAMPLES);
  const cpuBuf = new Float32Array(MAX_SAMPLES);
  let samples = 0;
  let worstGap = 0;
  let worstCpu = 0;
  let statStart = performance.now();

  interface StatBucket {
    screen: 'menu' | 'match';
    samples: number;
    elapsedMs: number;
    fps: number;
    p50Gap: number;
    p95Gap: number;
    worstGap: number;
    p50Cpu: number;
    p95Cpu: number;
    worstCpu: number;
    heapMB: number | null;
  }
  const buckets60s: StatBucket[] = [];

  const summarizeWindow = (nowMs: number, screen: 'menu' | 'match'): StatBucket => {
    const elapsedMs = Math.max(1, nowMs - statStart);
    const n = Math.min(samples, MAX_SAMPLES);
    const fps = (samples * 1000) / elapsedMs;
    let p50Gap = 0;
    let p95Gap = 0;
    let p50Cpu = 0;
    let p95Cpu = 0;
    if (n > 0) {
      const gSlice = gapBuf.subarray(0, n).sort();
      const cSlice = cpuBuf.subarray(0, n).sort();
      p50Gap = gSlice[n >> 1]!;
      p95Gap = gSlice[Math.min(n - 1, Math.floor(n * 0.95))]!;
      p50Cpu = cSlice[n >> 1]!;
      p95Cpu = cSlice[Math.min(n - 1, Math.floor(n * 0.95))]!;
    }
    const mem = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory;
    const heapMB = mem ? Number((mem.usedJSHeapSize / 1048576).toFixed(1)) : null;
    return { screen, samples, elapsedMs, fps, p50Gap, p95Gap, worstGap, p50Cpu, p95Cpu, worstCpu, heapMB };
  };

  const logShaders = (stage: string, r: RendererStats | null, nowMs: number): void => {
    lastLoggedShaderLinks = shaderLinks;
    const programs = r?.gl?.info?.programs?.length ?? shaderLinks;
    const wall = firstShaderAt ? Math.round(nowMs - firstShaderAt) : 0;
    console.info(`[vs] shaders stage=${stage} programs=${programs} linked=${shaderLinks} cpu=${shaderMs.toFixed(1)}ms wall=${wall}ms errors=${shaderErrors.length}`);
  };

  // Start-up self-check watchdog: if menu still has not rendered after 15 s, log why.
  setTimeout(() => {
    if (menuFrameLogged) return;
    checkShaderErrors(true);
    const gl = glRef;
    if (gl && !gl.isContextLost()) lastGlError = gl.getError();
    const reason = !lastRenderer
      ? 'renderer-not-ready'
      : !gl
        ? 'no-webgl2-context'
        : gl.isContextLost()
          ? 'webgl-context-lost'
          : shaderErrors.length > 0
            ? 'shader-error'
            : 'hangar-still-building';
    menuFirstFrameDetail = `fail:${reason}`;
    console.info(`[vs] menu first frame fail reason=${reason} glError=${glErrName(lastGlError)} linked=${shaderLinks} shaderErrors=${shaderErrors.length} models=${modelsStatus}`);
  }, 15_000);

  // Diagnostics snapshot hook called by electron/main.mjs when saving a report zip.
  (window as unknown as { __vsDiag?: { collect(): unknown } }).__vsDiag = {
    collect() {
      const nowMs = performance.now();
      checkShaderErrors(true);
      const gl = glRef;
      let webgl: Record<string, unknown> | null = null;
      if (gl) {
        const lost = gl.isContextLost();
        if (!lost) lastGlError = gl.getError();
        const dbg = !lost ? gl.getExtension('WEBGL_debug_renderer_info') : null;
        const exts = !lost ? (gl.getSupportedExtensions() ?? []) : [];
        const extSet = new Set(exts);
        webgl = {
          contextLost: lost,
          contextLostCount,
          contextRestoredCount,
          renderer: !lost ? gl.getParameter(gl.RENDERER) : null,
          vendor: !lost ? gl.getParameter(gl.VENDOR) : null,
          unmaskedRenderer: dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : null,
          unmaskedVendor: dbg ? gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL) : null,
          version: !lost ? gl.getParameter(gl.VERSION) : null,
          shadingLanguageVersion: !lost ? gl.getParameter(gl.SHADING_LANGUAGE_VERSION) : null,
          maxTextureSize: !lost ? gl.getParameter(gl.MAX_TEXTURE_SIZE) : null,
          lastErrorCode: lastGlError,
          lastError: glErrName(lastGlError),
          features: {
            EXT_color_buffer_float: extSet.has('EXT_color_buffer_float'),
            EXT_color_buffer_half_float: extSet.has('EXT_color_buffer_half_float'),
            OES_texture_float_linear: extSet.has('OES_texture_float_linear'),
            KHR_parallel_shader_compile: extSet.has('KHR_parallel_shader_compile'),
            compressedFormats: COMPRESSED_EXTS.filter((e) => extSet.has(e)),
          },
          extensions: exts,
          shaderErrors: [...shaderErrors],
        };
      }

      const { playerName: _omit, ...safeSettings } = getSettings();
      const allBuckets = samples > 0 ? [...buckets60s, summarizeWindow(nowMs, lastScreen)] : [...buckets60s];
      const totalSamples = allBuckets.reduce((n, b) => n + b.samples, 0);
      const totalElapsed = allBuckets.reduce((n, b) => n + b.elapsedMs, 0);
      const mem = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory;
      const pads = [...(navigator.getGamepads?.() ?? [])]
        .filter((p): p is Gamepad => !!p && p.connected)
        .map((p) => ({ index: p.index, id: p.id, mapping: p.mapping || 'none', buttons: p.buttons.length, axes: p.axes.length }));

      return {
        webgl,
        settings: safeSettings,
        render: {
          quality: safeSettings.quality,
          scale: lastRenderer?.scale ?? null,
          calls: lastRenderer?.gl?.info?.render?.calls ?? 0,
          triangles: lastRenderer?.gl?.info?.render?.triangles ?? 0,
          menuFirstFrameOk,
          menuFirstFrameDetail,
          modelsStatus,
        },
        frameStats60s: {
          screen: lastScreen,
          windowSec: Number((totalElapsed / 1000).toFixed(1)),
          samples: totalSamples,
          fps: totalElapsed > 0 ? Number(((totalSamples * 1000) / totalElapsed).toFixed(1)) : 0,
          frameMs: {
            p50: allBuckets.length ? Number((allBuckets.reduce((n, b) => n + b.p50Gap, 0) / allBuckets.length).toFixed(1)) : 0,
            p95: allBuckets.length ? Number(Math.max(...allBuckets.map((b) => b.p95Gap)).toFixed(1)) : 0,
            worst: allBuckets.length ? Number(Math.max(...allBuckets.map((b) => b.worstGap)).toFixed(1)) : 0,
          },
          cpuMs: {
            p50: allBuckets.length ? Number((allBuckets.reduce((n, b) => n + b.p50Cpu, 0) / allBuckets.length).toFixed(1)) : 0,
            p95: allBuckets.length ? Number(Math.max(...allBuckets.map((b) => b.p95Cpu)).toFixed(1)) : 0,
            worst: allBuckets.length ? Number(Math.max(...allBuckets.map((b) => b.worstCpu)).toFixed(1)) : 0,
          },
          heapMB: mem ? Number((mem.usedJSHeapSize / 1048576).toFixed(1)) : null,
        },
        shaders: {
          programCount: lastRenderer?.gl?.info?.programs?.length ?? shaderLinks,
          linkedCount: shaderLinks,
          compileCpuMs: Number(shaderMs.toFixed(1)),
          compileWallMs: firstShaderAt ? Math.round(nowMs - firstShaderAt) : 0,
          errors: [...shaderErrors],
        },
        gamepads: pads,
        console: [...consoleRing],
      };
    },
  };

  return {
    onMenuMounted() {
      console.info(`[vs] menu-ready ${Math.round(performance.now())}ms`);
    },
    onSessionStart() {
      matchLaunchAt = performance.now();
      matchFrameLogged = false;
    },
    onModelsSettled(loaded, totalFighters, textures) {
      modelsStatus = loaded === totalFighters ? `gltf:${loaded}/${totalFighters}` : `fallback:${loaded}/${totalFighters}`;
      console.info(`[vs] models gltf=${loaded}/${totalFighters} textures=${textures} fallback=${totalFighters - loaded}`);
    },
    onFrame(nowMs, gapMs, cpuMs, inMatch, r) {
      lastRenderer = r;
      lastScreen = inMatch ? 'match' : 'menu';
      const calls = r?.gl?.info?.render?.calls ?? 0;
      if (!inMatch && !menuFrameLogged && calls > 0) {
        menuFrameLogged = true;
        checkShaderErrors(false);
        const gl = glRef;
        if (gl && !gl.isContextLost()) lastGlError = gl.getError();
        const tris = r?.gl?.info?.render?.triangles ?? 0;
        menuFirstFrameOk = lastGlError === 0 && shaderErrors.length === 0;
        menuFirstFrameDetail = menuFirstFrameOk ? 'ok' : `glError=${glErrName(lastGlError)} shaderErrors=${shaderErrors.length}`;
        console.info(`[vs] first-menu-frame ${Math.round(nowMs)}ms`);
        console.info(
          menuFirstFrameOk
            ? `[vs] menu first frame ok glError=${glErrName(lastGlError)} calls=${calls} tris=${tris}`
            : `[vs] menu first frame fail glError=${glErrName(lastGlError)} shaderErrors=${shaderErrors.length} calls=${calls} tris=${tris}`,
        );
        logShaders('menu', r, nowMs);
      } else if (inMatch && !matchFrameLogged && calls > 0) {
        matchFrameLogged = true;
        checkShaderErrors(false);
        console.info(`[vs] first-match-frame ${Math.round(nowMs - matchLaunchAt)}ms`);
        if (shaderLinks > lastLoggedShaderLinks) logShaders('match', r, nowMs);
      }

      if (gapMs > 0) {
        if (samples < MAX_SAMPLES) {
          gapBuf[samples] = gapMs;
          cpuBuf[samples] = cpuMs;
        }
        samples++;
        if (gapMs > worstGap) worstGap = gapMs;
        if (cpuMs > worstCpu) worstCpu = cpuMs;
      }

      const elapsed = nowMs - statStart;
      if (elapsed >= 10_000) {
        const bucket = summarizeWindow(nowMs, lastScreen);
        buckets60s.push(bucket);
        if (buckets60s.length > 6) buckets60s.shift();
        const scale = r?.scale;
        const tris = r?.gl?.info?.render?.triangles ?? 0;
        const heap = bucket.heapMB !== null ? `${bucket.heapMB.toFixed(1)}MB` : 'n/a';
        console.info(
          `[vs] stat screen=${bucket.screen} fps=${bucket.fps.toFixed(1)} frame=${bucket.p50Gap.toFixed(1)}/${bucket.worstGap.toFixed(1)}ms cpu=${bucket.p50Cpu.toFixed(1)}/${bucket.worstCpu.toFixed(1)}ms quality=${getSettings().quality} scale=${scale !== undefined ? scale.toFixed(2) : 'n/a'} calls=${calls} tris=${tris} heap=${heap}`,
        );
        checkShaderErrors(false);
        if (!matchReadyLogged && performance.getEntriesByName('match ready').length > 0) {
          matchReadyLogged = true;
          logShaders('match-ready', r, nowMs);
        } else if (shaderLinks > lastLoggedShaderLinks) {
          logShaders('update', r, nowMs);
        }
        samples = 0;
        worstGap = 0;
        worstCpu = 0;
        statStart = nowMs;
      }
    },
  };
}

const desktopLog = createDesktopLog(canvas);

// Lazy-loaded 3D renderer: starts immediately after menu mount so the hangar appears promptly.
let renderer: (GameRenderer & RendererStats) | null = null;
let rendererFailed = false;
const BEHIND_PROJ = { x: 0, y: 0, behind: true };

let session: GameSession | null = null;
// The last frame of the running match, redrawn while an offline match is paused.
let held: FrameResult | null = null;
let missileHeld = false;
/** Whom a dead pilot is shown in a mode without respawns. */
let watcher = new Watcher();
let watchId: number | null = null;
/** A driver that never says its shaders are done must not keep a player out for ever. */
const WARM_GIVE_UP_MS = 60_000;
let sessionAt = 0;
let matchDrawn = false;
let missileLogs = 0;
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
    watcher = new Watcher();
    watchId = null;
    sessionAt = performance.now();
    matchDrawn = false;
    desktopLog?.onSessionStart();
  },
  onQuit() {
    session?.dispose();
    session = null;
    held = null;
  },
});
desktopLog?.onMenuMounted();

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
  .then(([{ createRenderer }, { preloadShipModels, shipModelTextures }]) => {
    const r = createRenderer(canvas, { fixedResolution: params.has('fixed') });
    renderer = r;
    if (params.has('perf')) (window as unknown as { __vs?: unknown }).__vs = { renderer: r };
    resize();
    // Not awaited: the title shows at once and ships change over when their files arrive.
    void preloadShipModels(r.gl).then(() => {
      if (!desktopLog) return;
      let loaded = 0;
      for (const cls of ['interceptor', 'fighter', 'bomber'] as const) {
        for (const team of [0, 1] as const) {
          if (shipModelTextures(cls, team).length > 0) loaded++;
        }
      }
      desktopLog.onModelsSettled(loaded, 6, shipModelTextures().length);
    });
  })
  .catch((err) => {
    rendererFailed = true;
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

// Menus and lobby always cap at 60 fps; active matches follow Settings.fpsCap (default 0 = Display).
let matchFpsCap = getSettings().fpsCap;
const pacer = createFramePacer(60);
onSettingsChange((s) => {
  matchFpsCap = s.fpsCap;
});

/** Behind the loading screen: the match scene is made ready, then drawn, standing still. */
function drawLoading(s: GameSession, result: FrameResult, now: number, dt: number): void {
  // Ready one frame after the first one was drawn, so that its cost is paid by then.
  if (matchDrawn) s.markReady?.();
  if (!renderer) {
    matchDrawn = rendererFailed;
  } else if (matchDrawn || (result.state.ships.length > 0 && (renderer.matchReady || now - sessionAt > WARM_GIVE_UP_MS))) {
    renderer.renderMatch(result, s.localShipId, dt);
    matchDrawn = true;
  } else if (renderer.prepareMatch) {
    renderer.prepareMatch();
  } else {
    renderer.renderMenu(ui.showcase, dt);
  }
}

/** The opening screen of index.html: covers the menu until its picture is there, or there will be none. */
let opening = document.getElementById('opening');
/** However slow the rest is, the menu can be used from here on. */
const OPENING_MAX_MS = 15_000;
/** How long it takes to turn into the title, as in index.html. */
const OPENING_GO_MS = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 300;
let openingGoneAt = 0;
function drawOpening(el: HTMLElement, now: number): void {
  if (openingGoneAt) {
    if (now < openingGoneAt) return;
    el.remove();
    opening = null;
    return;
  }
  const done = rendererFailed || now > OPENING_MAX_MS ? 1 : renderer ? renderer.menuProgress ?? 1 : 0;
  if (done === 1) {
    el.dataset.side = String(ui.showcase.team);
    el.style.setProperty('--progress', '100');
    if (OPENING_GO_MS) el.classList.add('go');
    openingGoneAt = now + OPENING_GO_MS;
  } else {
    // 10: this script runs and the menu is built. 25: three.js and the renderer are loaded.
    el.style.setProperty('--progress', String(renderer ? Math.round(25 + 75 * done) : 10));
  }
}

let last = performance.now();
let prevRun = 0;
function frame(now: number): void {
  requestAnimationFrame(frame);
  pacer.setCap(session === null || ui.menuOpen ? 60 : matchFpsCap);
  if (!pacer.shouldRun(now)) return;
  const tStart = desktopLog ? performance.now() : 0;
  const gapMs = prevRun ? now - prevRun : 0;
  prevRun = now;
  const dt = Math.min(Math.max(0, (now - last) / 1000), 0.1);
  last = now;
  const hidden = document.hidden;
  if (opening) drawOpening(opening, now);
  if (session) {
    if (ui.paused && held) {
      // Paused offline: the world stands still, and its events do not play twice.
      pausedFrame.state = held.state;
      if (!hidden) renderer?.renderMatch(pausedFrame, watchId ?? session.localShipId, 0);
      audio.update(pausedFrame, watchId ?? session.localShipId, dt);
      if (!hidden) ui.update(pausedFrame, session, dt, watchId);
    } else {
      const cmd = input.poll(dt);
      const before = held?.state.ships[session.localShipId ?? -1]?.missiles;
      const result = session.update(dt, cmd);
      held = result;
      if (session.loading) {
        if (!hidden) {
          drawLoading(session, result, now, dt);
          ui.update(result, session, dt);
        }
      } else {
        // Why a missile press did or did not launch, for reading the log after a test flight.
        if (cmd.fireSecondary && !missileHeld && missileLogs++ < 60) {
          const me = result.state.ships[session.localShipId ?? -1];
          if (me) {
            const fired = before !== undefined && me.missiles < before;
            const why = fired ? 'launched' : me.missiles <= 0 ? 'refused: none left' : me.lockTargetId < 0 ? 'refused: no target' : me.lockProgress < 1 ? 'refused: lock not complete' : 'refused: reloading';
            console.info(`[vs] missile press ${why}; left trigger ${input.pad.lt.toFixed(2)}, missiles ${me.missiles}, target ${me.lockTargetId}, lock ${me.lockProgress.toFixed(2)}, reload ${(me.missileCooldown ?? 0).toFixed(2)}`);
          }
        }
        missileHeld = cmd.fireSecondary;
        watchId = watcher.update(result.state, session.localShipId, cmd.cycleTarget, dt);
        if (!hidden) renderer?.renderMatch(result, watchId ?? session.localShipId, dt);
        audio.update(result, watchId ?? session.localShipId, dt);
        const shake = rumbleFor(result, session.localShipId);
        if (shake) input.rumble(shake.weak, shake.strong, shake.ms);
        if (!hidden) ui.update(result, session, dt, watchId);
      }
    }
  } else if (!hidden) {
    renderer?.renderMenu(ui.showcase, dt);
    // A press on the opening screen must not choose something in the menu behind it.
    if (opening) input.pollMenu();
    else ui.update(null, null, dt);
  }
  if (desktopLog) desktopLog.onFrame(now, gapMs, performance.now() - tStart, session !== null && (matchDrawn || !session.loading), renderer);
}
requestAnimationFrame(frame);
