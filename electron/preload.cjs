// F3 shows frames per second, the worst frame and the GPU, for testers to read out.
// Also gives the Settings screen its diagnostics report button and the display switch,
// tells the page when a new version can be had, and shows what the shell has to say.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('voidstrikeDesktop', {
  saveDiagnostics: () => ipcRenderer.invoke('vs:save-diagnostics'),
  // Full screen (true) or a window (false).
  display: {
    get: () => ipcRenderer.invoke('vs:get-display'),
    set: (full) => ipcRenderer.send('vs:set-display', full === true),
    onChange: (cb) => ipcRenderer.on('vs:display', (_event, full) => cb(full)),
  },
});

// The updater's side of the page. A game may be newer than the shell it runs in,
// so it has to do without this, and what is here stays as it is.
let update = null;
let heard = () => {};
contextBridge.exposeInMainWorld('shell', {
  /** null, or how the new version is had: 'reload', 'install' or 'page'. */
  update: () => update,
  onUpdate: (fn) => void (heard = fn),
  restart: () => ipcRenderer.send('vs:restart'),
  /** During a match nothing is looked for, fetched or put in place. */
  playing: (on) => ipcRenderer.send('vs:playing', on === true),
});
ipcRenderer.on('vs:update', (_event, how) => {
  update = how;
  heard();
});

// A script that cannot be fetched. What a script throws is not heard here, in a
// world of its own: the shell reads it off the console.
window.addEventListener('error', (event) => event.target?.tagName === 'SCRIPT' && ipcRenderer.send('vs:broken'), true);
window.addEventListener('DOMContentLoaded', () => !document.getElementById('game') && ipcRenderer.send('vs:broken'));

let line = null;
ipcRenderer.on('vs:say', (_event, text) => {
  line?.remove();
  const mine = (line = document.createElement('div'));
  mine.id = 'shell-say';
  mine.textContent = text;
  mine.style.cssText = 'position:fixed;right:24px;bottom:24px;z-index:9999;padding:8px 14px;background:#000c;color:#fff;font:16px/1.4 sans-serif;pointer-events:none';
  document.body.append(mine);
  setTimeout(() => mine.remove(), 10_000);
});

let box = null;
let handle = 0;

/** The GPU this page really draws on: a laptop may have two. */
function gpuName() {
  const gl = document.createElement('canvas').getContext('webgl2', { powerPreference: 'high-performance' });
  if (!gl) return 'no WebGL2';
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  const name = gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER);
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  return name;
}

function show() {
  box = document.createElement('div');
  box.id = 'shell-fps';
  box.style.cssText =
    'position:fixed;left:8px;top:8px;z-index:9999;padding:4px 8px;background:#000c;color:#fff;font:12px/1.4 monospace;white-space:pre;pointer-events:none';
  document.body.append(box);
  const gpu = gpuName();
  let since = performance.now();
  let last = since;
  let frames = 0;
  let worst = 0;
  const step = (now) => {
    frames++;
    worst = Math.max(worst, now - last);
    last = now;
    if (now - since >= 1000) {
      box.textContent = `${Math.round((frames * 1000) / (now - since))} fps   worst frame ${Math.round(worst)} ms\n${gpu}\n${innerWidth}x${innerHeight} at ${devicePixelRatio}`;
      since = now;
      frames = worst = 0;
    }
    handle = requestAnimationFrame(step);
  };
  handle = requestAnimationFrame(step);
}

window.addEventListener('keydown', (e) => {
  if (e.code !== 'F3' || e.repeat) return;
  e.preventDefault();
  if (!box) return show();
  cancelAnimationFrame(handle);
  box.remove();
  box = null;
});
