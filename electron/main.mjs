// The desktop shell: one window that shows the built game from the packaged files.
import { app, BrowserWindow, ipcMain, Menu, powerSaveBlocker, protocol, screen, session, shell } from 'electron';
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { buildZip, formatReportStamp, sanitizeValue, stripPaths, trimGpuInfo } from './diagnostics.mjs';
import { createUpdater } from './updater.mjs';

const here = import.meta.dirname;
const dist = app.isPackaged ? path.join(here, 'dist') : path.join(here, '..', 'dist');
const ORIGIN = 'app://game';
// For check.mjs: opens the game's profiling hook, and keeps the window out of reach
// of the real mouse and keyboard, so nobody at the computer can join the run.
const checking = app.commandLine.hasSwitch('check');
if (checking && process.platform === 'darwin') app.setActivationPolicy('accessory');

// Optional developer remote debugging on localhost only (--debug-port=<n>), off by default.
let debugPort = null;
const rawDebugPort = app.commandLine.getSwitchValue('debug-port');
if (rawDebugPort) {
  const parsed = Number.parseInt(rawDebugPort, 10);
  if (Number.isInteger(parsed) && parsed >= 1024 && parsed <= 65535) {
    debugPort = parsed;
    app.commandLine.appendSwitch('remote-debugging-address', '127.0.0.1');
    app.commandLine.appendSwitch('remote-debugging-port', String(parsed));
  }
}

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

// Code comes from the package or from a bundle signed by us. unsafe-eval is for three's texture transcoder,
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

/** Answers app://game/<path> with that file from the updater's bundle, or from dist/ in the package. */
async function serve(request) {
  const url = new URL(request.url);
  let name;
  let file;
  try {
    name = decodeURIComponent(url.pathname);
    file = path.join(dist, name);
  } catch {
    return new Response('Bad path', { status: 400 });
  }
  if (url.host !== 'game' || !file.startsWith(dist + path.sep)) return new Response('Not found', { status: 404 });
  try {
    const body = game.files ? game.files.get(name.slice(1)) : await readFile(file);
    if (!body) throw new Error('not in the bundle');
    // Vite hashes everything under /assets/, so Chromium can safely reuse both HTTP
    // and V8 bytecode caches across launches while index.html always revalidates.
    // A bundle is in memory already, and nothing of it may outlive it.
    const cache = !game.files && url.pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache';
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

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return {};
  }
}
/** The commit of the game in the package. */
const packedCommit = readJson(path.join(dist, 'build-info.json')).commit || 'unknown';
/** Which game is on: the one in the package, or a newer one that the updater fetched. */
const about = () => ({ version: game.version, commit: game.build ?? packedCommit, shell: app.getVersion() });

// One small text file a tester can send back. Previous run is kept as voidstrike.prev.log.
const MAX_LOG_BYTES = 1024 * 1024;
let logFile = null;
let prevLogFile = null;
let logBytes = 0;
let logCapped = false;
function openLog() {
  logBytes = 0;
  logCapped = false;
  try {
    const dir = app.getPath('userData');
    mkdirSync(dir, { recursive: true });
    logFile = path.join(dir, 'voidstrike.log');
    prevLogFile = path.join(dir, 'voidstrike.prev.log');
    if (existsSync(logFile)) {
      try {
        copyFileSync(logFile, prevLogFile);
      } catch {
        // Keep going if previous log cannot be copied.
      }
    }
    writeFileSync(logFile, '');
  } catch {
    logFile = null; // The game matters more than its log.
    prevLogFile = null;
  }
  log(`Electron ${process.versions.electron}, ${os.version()} ${os.release()} ${process.arch}`);
  log(`${os.cpus()[0]?.model}, ${Math.round(os.totalmem() / 2 ** 30)} GB RAM`);
  if (debugPort !== null) {
    log(`[vs] remote debugging enabled on 127.0.0.1:${debugPort}`);
  }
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

let win = null;

/** The updater, and the game it chose: { version, build, files }. */
let updater = null;
let game = { version: app.getVersion(), build: null, files: null };
/** Whether the title has been drawn, or nothing better than this is to be had. */
let up = false;
/** Whether the page there is that of this game. Until then, what is heard comes from the one before. */
let there = false;
let inMatch = false;
let slow;
// Three minutes is long for the slowest machine that can play. A bundle that hangs gets no more.
const HANGS = 180_000;
const LOOK_AGAIN = 15 * 60_000;
// What src/main.ts writes to the console when the first picture of the title is drawn, and when
// there will be none. A newer game in this shell has to go on writing the first one: without it
// the game counts as hung. To change it, raise minShell in updates.json.
const DRAWN = '[vs] first-menu-frame';
const NO_PICTURE = 'Failed to load 3D renderer';

function startUpdater() {
  const { updates } = readJson(path.join(here, 'build-info.json'));
  const exe = app.getPath('exe');
  updater = createUpdater({
    folder: path.join(app.getPath('userData'), 'updates'),
    app: updates?.app,
    releases: updates?.releases,
    publicKey: app.isPackaged ? updates?.publicKey : '',
    shell: app.getVersion(),
    // The installer leaves its way out beside the game. An unpacked zip has none.
    installed: process.platform === 'win32' && existsSync(path.join(path.dirname(exe), `Uninstall ${app.getName()}.exe`)),
    log,
    onWaiting: tellUpdate,
  });
  // The updater itself says no when it has asked a short while ago.
  setInterval(() => up && void updater.check(), LOOK_AGAIN);
}
const tellUpdate = () => up && win?.webContents.send('vs:update', updater.waiting?.how ?? null);
const say = (text) => win?.webContents.send('vs:say', text);

/** Shows a game from its beginning. */
function open(chosen) {
  game = chosen;
  up = there = inMatch = false;
  updater.pause(false);
  const { version, commit, shell: own } = about();
  log(`Voidstrike ${version} (${commit}), in the application ${own}`);
  clearTimeout(slow);
  slow = setTimeout(() => {
    if (!game.files) return noTitle('it took too long');
    log('The page is ended: it took too long');
    // A page stuck in a loop would never let go of the window. Its end is heard in createWindow.
    win?.webContents.forcefullyCrashRenderer();
  }, HANGS);
  void win?.loadURL(`${ORIGIN}/index.html${checking ? '?perf' : ''}`);
}

/** The title is there: this game works. */
function titleDrawn() {
  if (up || !there) return;
  up = true;
  clearTimeout(slow);
  log('Title drawn');
  const instead = updater.good();
  if (instead) say(`Version ${instead} did not start. This is ${game.version}, the last one that worked.`);
  tellUpdate();
  void updater.check();
}

/** The game did not reach its title. False when there is no other to go back to. */
function goBack(why) {
  if (up) return false;
  log(`The game ${game.version} did not get as far as its title: ${why}`);
  clearTimeout(slow);
  const other = updater.failed();
  if (other) open(other);
  return other !== null;
}
function noTitle(why) {
  if (up || goBack(why)) return;
  // The game from the package, on a computer that cannot draw it. The menu may
  // still stand, and a newer version may be the cure, so that is looked for.
  up = true;
  void updater.check();
}

/** The player pressed the line about the new version. It is on the title page only. */
async function restart() {
  if (!up || inMatch) return;
  const how = updater.waiting?.how;
  if (how === 'reload') open(updater.choose());
  else if (how === 'page') void shell.openExternal(updater.page);
  else if (how === 'install') {
    if (await updater.install()) return app.quit();
    say('The new version could not be installed. The game will fetch it again.');
    tellUpdate();
  }
}

/** Nothing is looked for or fetched during a match. */
function setPlaying(on) {
  inMatch = on;
  updater.pause(on);
  if (!on && up) void updater.check();
}

// Full screen or a window: chosen in Settings, with F11 or from the menu, and kept for the next start.
const displayFile = () => path.join(app.getPath('userData'), 'display.json');
function startsFullScreen() {
  // An automatic check stays a small window, and so does a development run.
  if (checking || !app.isPackaged) return false;
  try {
    return JSON.parse(readFileSync(displayFile(), 'utf8')).fullscreen !== false;
  } catch {
    return true; // First start.
  }
}
function setDisplay(full) {
  if (!win) return;
  win.setFullScreen(full);
  try {
    writeFileSync(displayFile(), JSON.stringify({ fullscreen: full }));
  } catch (e) {
    log(`display choice not saved: ${e}`);
  }
}
const toggleFullScreen = () => win && setDisplay(!win.isFullScreen());
let savingDiag = false;

async function readPageDiagnostics(targetWin) {
  if (!targetWin || targetWin.isDestroyed()) return null;
  try {
    return await Promise.race([
      targetWin.webContents.executeJavaScript('window.__vsDiag ? window.__vsDiag.collect() : null', true),
      new Promise((resolve) => setTimeout(() => resolve({ error: 'page diagnostics timed out' }), 3000)),
    ]);
  } catch (e) {
    return { error: String(e) };
  }
}

async function saveDiagnosticsReport() {
  if (savingDiag) return { ok: false, error: 'Already saving diagnostics report.' };
  savingDiag = true;
  try {
    const primaryId = screen.getPrimaryDisplay().id;
    const displays = screen.getAllDisplays().map((d) => ({
      id: d.id,
      primary: d.id === primaryId,
      width: d.size.width,
      height: d.size.height,
      scaleFactor: d.scaleFactor,
      refreshRate: d.displayFrequency || null,
    }));

    const [gpuRaw, pageDiag, screenshot] = await Promise.all([
      app.getGPUInfo('complete').catch(() => null),
      readPageDiagnostics(win),
      win && !win.isDestroyed()
        ? win.webContents.capturePage().then((img) => img.toPNG()).catch(() => null)
        : Promise.resolve(null),
    ]);

    const sanitizeRoots = [os.homedir(), app.getPath('userData')];
    try {
      sanitizeRoots.push(app.getPath('desktop'));
    } catch {
      // Desktop path may be unavailable on headless Linux.
    }

    const report = sanitizeValue(
      {
        createdAt: new Date().toISOString(),
        app: {
          ...about(),
          electron: process.versions.electron,
          chrome: process.versions.chrome,
          node: process.versions.node,
          platform: process.platform,
          arch: process.arch,
        },
        system: {
          osVersion: os.version(),
          osRelease: os.release(),
          cpuModel: os.cpus()[0]?.model ?? 'unknown',
          cpuCores: os.cpus().length,
          ramGB: Math.round(os.totalmem() / 2 ** 30),
        },
        displays,
        gpu: trimGpuInfo(gpuRaw),
        gpuFeatureStatus: app.getGPUFeatureStatus(),
        webgl: pageDiag?.webgl ?? null,
        settings: pageDiag?.settings ?? null,
        render: pageDiag?.render ?? null,
        frameStats60s: pageDiag?.frameStats60s ?? null,
        shaders: pageDiag?.shaders ?? null,
        gamepads: pageDiag?.gamepads ?? [],
        console: pageDiag?.console ?? [],
        pageError: pageDiag?.error ?? null,
      },
      sanitizeRoots,
    );

    const entries = [{ name: 'report.json', data: Buffer.from(JSON.stringify(report, null, 2), 'utf8') }];
    if (logFile && existsSync(logFile)) {
      const txt = stripPaths(readFileSync(logFile, 'utf8'), sanitizeRoots);
      entries.push({ name: 'voidstrike.log', data: Buffer.from(txt, 'utf8') });
    }
    if (prevLogFile && existsSync(prevLogFile)) {
      const txt = stripPaths(readFileSync(prevLogFile, 'utf8'), sanitizeRoots);
      entries.push({ name: 'voidstrike.prev.log', data: Buffer.from(txt, 'utf8') });
    }
    if (screenshot && screenshot.length > 0) {
      entries.push({ name: 'screenshot.png', data: screenshot });
    }

    let outDir = app.getPath('userData');
    try {
      const desktop = app.getPath('desktop');
      if (desktop && existsSync(desktop)) outDir = desktop;
    } catch {
      // Fallback to userData when Desktop does not exist.
    }
    const fileName = `voidstrike-report-${formatReportStamp()}.zip`;
    const zipPath = path.join(outDir, fileName);
    writeFileSync(zipPath, buildZip(entries));
    shell.showItemInFolder(zipPath);
    log(`[vs] diagnostics saved ${fileName}`);
    return { ok: true, file: fileName };
  } catch (e) {
    log(`[vs] diagnostics failed: ${e instanceof Error ? e.message : String(e)}`);
    return { ok: false, error: 'Could not save diagnostics report.' };
  } finally {
    savingDiag = false;
  }
}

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
  page.on('did-navigate', () => (there = true));
  page.on('will-attach-webview', (event) => event.preventDefault());

  if (checking) {
    win.setIgnoreMouseEvents(true);
    win.on('page-title-updated', (event) => event.preventDefault());
  }

  // Shell shortcuts kept from the game: F11 / Alt+Enter (full screen) and F8 (diagnostics report).
  page.on('before-input-event', (event, key) => {
    if (key.type !== 'keyDown') return;
    if (key.key === 'F8') {
      event.preventDefault();
      if (!key.isAutoRepeat) void saveDiagnosticsReport();
      return;
    }
    if (key.key !== 'F11' && !(key.key === 'Enter' && key.alt)) return;
    event.preventDefault();
    if (!key.isAutoRepeat) toggleFullScreen();
  });

  page.on('console-message', (event) => {
    if (event.level === 'warning' || event.level === 'error') {
      log(`page ${event.level}: ${event.message}`);
      // Nothing was caught on the way to the title. A new game goes back at once; the one in the
      // package may still get there.
      if (event.level === 'error' && there && !up && ((game.files && event.message.startsWith('Uncaught')) || event.message.startsWith(NO_PICTURE))) noTitle('it threw an error');
    } else if (event.level === 'info' && event.message.startsWith('[vs]')) {
      log(event.message);
      if (event.message.startsWith(DRAWN)) titleDrawn();
    }
  });
  page.on('render-process-gone', (_event, details) => {
    log(`page process gone: ${details.reason} (${details.exitCode})`);
    if (details.reason !== 'clean-exit' && !goBack('the page stopped')) app.quit();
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
    clearTimeout(slow);
    win = null;
  });

  // Also when macOS changes it by itself, with the green button.
  const tellPage = (full) => !page.isDestroyed() && page.send('vs:display', full);
  win.on('enter-full-screen', () => tellPage(true));
  win.on('leave-full-screen', () => tellPage(false));

  win.once('ready-to-show', () => {
    if (checking) return win?.showInactive();
    if (startsFullScreen()) win?.setFullScreen(true);
    win?.show();
  });
  open(updater.choose());
}

// Windows needs no menu, and its shortcuts (Ctrl+W, Ctrl+R, Alt) would hit players.
// macOS needs one for Cmd+Q and Cmd+H.
function setMenu() {
  if (process.platform !== 'darwin') return Menu.setApplicationMenu(null);
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      { role: 'appMenu' },
      { label: 'View', submenu: [{ label: 'Toggle Full Screen', accelerator: 'Ctrl+Cmd+F', click: () => toggleFullScreen() }] },
      { label: 'Window', submenu: [{ role: 'minimize' }] },
      {
        label: 'Help',
        submenu: [
          { label: 'Save diagnostics report', accelerator: 'F8', click: () => void saveDiagnosticsReport() },
          { label: 'Show log file', click: () => logFile && shell.showItemInFolder(logFile) },
        ],
      },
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
    startUpdater();
    const allowed = new Set(['pointerLock', 'fullscreen', 'clipboard-sanitized-write']);
    session.defaultSession.setPermissionRequestHandler((_page, permission, done) => done(allowed.has(permission)));
    session.defaultSession.setPermissionCheckHandler((_page, permission) => allowed.has(permission));
    protocol.handle('app', serve);
    ipcMain.handle('vs:save-diagnostics', () => saveDiagnosticsReport());
    ipcMain.handle('vs:get-display', () => win?.isFullScreen() ?? false);
    ipcMain.on('vs:set-display', (_event, full) => setDisplay(full === true));
    ipcMain.on('vs:restart', () => void restart());
    ipcMain.on('vs:playing', (_event, on) => there && setPlaying(on === true));
    ipcMain.on('vs:broken', () => there && noTitle('no page was drawn'));
    setMenu();
    createWindow();
    app.getGPUInfo('complete').then(
      (info) => log(`GPU ${info.auxAttributes?.glRenderer ?? JSON.stringify(info.gpuDevice)}`),
      (error) => log(`GPU unknown: ${error}`),
    );
  });
}
