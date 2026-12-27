// The desktop shell: one window that shows the built game from the packaged files.
import { app, BrowserWindow, Menu, powerSaveBlocker, protocol, screen, session, shell } from 'electron';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const here = import.meta.dirname;
const dist = app.isPackaged ? path.join(here, 'dist') : path.join(here, '..', 'dist');
const ORIGIN = 'app://game';
// For check.mjs: opens the game's profiling hook, and keeps the window out of reach
// of the real mouse and keyboard, so nobody at the computer can join the run.
const checking = app.commandLine.hasSwitch('check');
if (checking && process.platform === 'darwin') app.setActivationPolicy('accessory');

// Sound must start for a player who only holds a controller.
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
// Laptops with two GPUs: use the fast one. Vsync stays on, the game paces itself by it.
app.commandLine.appendSwitch('force_high_performance_gpu');
// A covered window keeps its frames, or the game would take the pause for a slow
// GPU and lower its resolution, and a match host would stall everyone else.
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
// Prevent accidental laptop trackpad pinch-zoom from creating compositor zoom layers.
app.commandLine.appendSwitch('disable-pinch');

// A file:// page may not fetch its own models. This scheme acts like a web origin.
protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, codeCache: true } },
]);

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.wasm': 'application/wasm',
  '.glb': 'model/gltf-binary',
  '.ktx2': 'image/ktx2',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
};

// Code comes from the package only. unsafe-eval is for three's texture transcoder,
// which builds its bindings with new Function. Sockets are open for multiplayer signaling.
const CSP = [
  "default-src 'self'",
  "script-src 'self' blob: 'wasm-unsafe-eval' 'unsafe-eval'",
  "worker-src 'self' blob:",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' blob: data:",
  "font-src 'self' data:",
  "media-src 'self' blob: data:",
  "connect-src 'self' blob: data: ws: wss:",
  "object-src 'none'",
  "base-uri 'none'",
  "frame-src 'none'",
].join('; ');

/** Answers app://game/<path> with the file dist/<path>. */
async function serve(request) {
  const url = new URL(request.url);
  let file;
  try {
    file = path.join(dist, decodeURIComponent(url.pathname));
  } catch {
    return new Response('Bad path', { status: 400 });
  }
  if (url.host !== 'game' || !file.startsWith(dist + path.sep)) return new Response('Not found', { status: 404 });
  try {
    const body = await readFile(file);
    // Vite hashes everything under /assets/, so Chromium can safely reuse both HTTP
    // and V8 bytecode caches across launches while index.html always revalidates.
    const cache = url.pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache';
    return new Response(body, {
      headers: {
        'Content-Type': TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream',
        'Cache-Control': cache,
        'Content-Security-Policy': CSP,
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch {
    log(`missing file ${url.pathname}`);
    return new Response('Not found', { status: 404 });
  }
}

// One small text file a tester can send back. It starts fresh at each launch and stops at 1 MB.
const MAX_LOG_BYTES = 1024 * 1024;
let logFile = null;
let logBytes = 0;
let logCapped = false;
function openLog() {
  logBytes = 0;
  logCapped = false;
  try {
    mkdirSync(app.getPath('userData'), { recursive: true });
    logFile = path.join(app.getPath('userData'), 'voidstrike.log');
    writeFileSync(logFile, '');
  } catch {
    logFile = null; // The game matters more than its log.
  }
  log(`Voidstrike ${app.getVersion()}, Electron ${process.versions.electron}, ${os.version()} ${os.release()} ${process.arch}`);
  log(`${os.cpus()[0]?.model}, ${Math.round(os.totalmem() / 2 ** 30)} GB RAM`);
  if (process.platform === 'linux') {
    log(`Linux session=${process.env.XDG_SESSION_TYPE ?? 'unknown'} display=${process.env.DISPLAY ?? 'none'} wayland=${process.env.WAYLAND_DISPLAY ?? 'none'}`);
  }
  if (app.commandLine.hasSwitch('no-sandbox')) {
    log('OS sandbox disabled via --no-sandbox flag');
  }
}
function log(line) {
  if (!logFile || logCapped) return;
  const text = `${new Date().toISOString()} ${line}\n`;
  const bytes = Buffer.byteLength(text, 'utf8');
  if (logBytes + bytes > MAX_LOG_BYTES - 96) {
    logCapped = true;
    try {
      appendFileSync(logFile, `${new Date().toISOString()} [vs] log size limit (1 MB) reached; stopping log\n`);
    } catch {
      logFile = null;
    }
    return;
  }
  try {
    appendFileSync(logFile, text);
    logBytes += bytes;
  } catch {
    logFile = null;
  }
}

function toggleFullScreen(win) {
  win.setFullScreen(!win.isFullScreen());
}

let win = null;

function createWindow() {
  const primary = screen.getPrimaryDisplay();
  const { width, height } = primary.workAreaSize;
  log(`Display ${primary.size.width}x${primary.size.height} @ ${primary.displayFrequency || 'unknown'} Hz, scale ${primary.scaleFactor}`);
  win = new BrowserWindow({
    width: Math.min(1600, Math.round(width * 0.9)),
    height: Math.min(900, Math.round(height * 0.9)),
    minWidth: 960,
    minHeight: 540,
    useContentSize: true,
    show: false,
    backgroundColor: '#000000',
    title: checking ? 'Voidstrike: automatic check, closes by itself' : 'Voidstrike',
    focusable: !checking,
    webPreferences: {
      preload: path.join(here, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: false,
      spellcheck: false,
      backgroundThrottling: false,
      // Generate V8 bytecode cache on the first launch (keeping lazy parsing) so
      // subsequent launches skip parsing/compiling the game chunks.
      v8CacheOptions: 'bypassHeatCheck',
      devTools: !app.isPackaged,
    },
  });
  const page = win.webContents;
  void page.setVisualZoomLevelLimits(1, 1);

  page.setWindowOpenHandler(() => ({ action: 'deny' }));
  for (const type of ['will-navigate', 'will-redirect', 'will-frame-navigate']) {
    page.on(type, (event) => {
      if (!event.url.startsWith(`${ORIGIN}/`)) event.preventDefault();
    });
  }
  page.on('will-attach-webview', (event) => event.preventDefault());

  if (checking) {
    win.setIgnoreMouseEvents(true);
    win.on('page-title-updated', (event) => event.preventDefault());
  }

  // Only these two chords are kept from the game. Esc goes through untouched.
  page.on('before-input-event', (event, key) => {
    if (key.type !== 'keyDown') return;
    if (key.key !== 'F11' && !(key.key === 'Enter' && key.alt)) return;
    event.preventDefault();
    if (!key.isAutoRepeat) toggleFullScreen(win);
  });

  page.on('console-message', (event) => {
    if (event.level === 'warning' || event.level === 'error') {
      log(`page ${event.level}: ${event.message}`);
    } else if (event.level === 'info' && event.message.startsWith('[vs]')) {
      log(event.message);
    }
  });
  page.on('render-process-gone', (_event, details) => {
    log(`page process gone: ${details.reason} (${details.exitCode})`);
    if (details.reason !== 'clean-exit') app.quit();
  });
  page.on('unresponsive', () => log('page unresponsive'));

  // A controller does not count as activity, so the display would sleep mid-match.
  let awake = null;
  const release = () => {
    if (awake !== null) powerSaveBlocker.stop(awake);
    awake = null;
  };
  win.on('focus', () => (awake ??= powerSaveBlocker.start('prevent-display-sleep')));
  win.on('blur', release);
  win.on('closed', () => {
    release();
    win = null;
  });

  win.once('ready-to-show', () => (checking ? win?.showInactive() : win?.show()));
  void win.loadURL(`${ORIGIN}/index.html${checking ? '?perf' : ''}`);
}

// Windows needs no menu, and its shortcuts (Ctrl+W, Ctrl+R, Alt) would hit players.
// macOS needs one for Cmd+Q and Cmd+H.
function setMenu() {
  if (process.platform !== 'darwin') return Menu.setApplicationMenu(null);
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      { role: 'appMenu' },
      { label: 'View', submenu: [{ role: 'togglefullscreen' }] },
      { label: 'Window', submenu: [{ role: 'minimize' }] },
      { label: 'Help', submenu: [{ label: 'Show log file', click: () => logFile && shell.showItemInFolder(logFile) }] },
    ]),
  );
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (win?.isMinimized()) win.restore();
    win?.focus();
  });
  app.on('window-all-closed', () => app.quit());
  app.on('child-process-gone', (_event, details) => log(`${details.type} process gone: ${details.reason} (${details.exitCode})`));

  void app.whenReady().then(() => {
    openLog();
    const allowed = new Set(['pointerLock', 'fullscreen', 'clipboard-sanitized-write']);
    session.defaultSession.setPermissionRequestHandler((_page, permission, done) => done(allowed.has(permission)));
    session.defaultSession.setPermissionCheckHandler((_page, permission) => allowed.has(permission));
    protocol.handle('app', serve);
    setMenu();
    createWindow();
    app.getGPUInfo('complete').then(
      (info) => log(`GPU ${info.auxAttributes?.glRenderer ?? JSON.stringify(info.gpuDevice)}`),
      (error) => log(`GPU unknown: ${error}`),
    );
  });
}
