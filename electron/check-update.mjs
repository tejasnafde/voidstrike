// Packages the game with a server on this machine and a key made here in place
// of the real ones, and lets it update itself: a good version, one that throws,
// one whose page dies, one that hangs, one that needs a newer application.
// Usage, after the game is built and "desktop:install" ran:
//   node check-update.mjs [folder for pictures] [--installer] [-- flags for the app]
// --installer goes on to install the game with the Windows installer and lets it
// replace itself. It uses the real profile, so only on a machine to throw away.
import { execFileSync } from 'node:child_process';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { _electron } from 'playwright-core';
import { MANIFEST, packBundle, signManifest } from './updater.mjs';

const here = import.meta.dirname;
const win = process.platform === 'win32';
const mac = process.platform === 'darwin';
const argv = process.argv.slice(2);
const cut = argv.includes('--') ? argv.indexOf('--') : argv.length;
const flags = argv.slice(cut + 1);
const options = argv.slice(0, cut);
const withInstaller = options.includes('--installer');
if (withInstaller && !win) throw new Error('--installer is for Windows');
const shots = path.resolve(options.find((a) => !a.startsWith('--')) ?? 'shots');
mkdirSync(shots, { recursive: true });
const work = mkdtempSync(path.join(tmpdir(), 'update-check-'));
const profile = path.join(work, 'profile');
const out = path.join(here, '..', 'release', 'update-check');
const { version: own, productName } = JSON.parse(readFileSync(path.join(here, 'package.json'), 'utf8'));
const app = JSON.parse(readFileSync(path.join(here, 'updates.json'), 'utf8')).app;
const next = (n) => own.replace(/\d+$/, (last) => Number(last) + n);

let failed = 0;
function report(name, ok, detail = '') {
  if (!ok) failed += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail === '' ? '' : `: ${detail}`}`);
}
/** For what takes a moment, on a machine without a graphics card that is busy with other things. */
const SOON = 90_000;
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
async function until(what, ms = 120_000) {
  for (const end = Date.now() + ms; Date.now() < end; await wait(250)) if (await what()) return true;
  return false;
}

const pair = generateKeyPairSync('ed25519', { publicKeyEncoding: { format: 'der', type: 'spki' }, privateKeyEncoding: { format: 'der', type: 'pkcs8' } });
const routes = new Map();
const server = createServer((req, res) => {
  const body = routes.get(req.url);
  res.writeHead(body ? 200 : 404).end(body);
});
await new Promise((done) => server.listen(0, '127.0.0.1', done));
const releases = `http://127.0.0.1:${server.address().port}/releases`;
const config = path.join(work, 'updates.json');
writeFileSync(config, JSON.stringify({ app, releases, publicKey: pair.publicKey.toString('base64') }));

const about = (name, data) => ({ name, size: data.length, sha256: createHash('sha256').update(data).digest('hex') });
const dist = path.join(here, '..', 'dist');
const built = readdirSync(dist, { recursive: true, withFileTypes: true }).filter((e) => e.isFile() && !e.name.endsWith('.map')).map((e) => {
  const file = path.join(e.parentPath, e.name);
  return { name: path.relative(dist, file).split(path.sep).join('/'), data: readFileSync(file) };
});
const THROWS = 'setTimeout(() => { throw new Error("later"); }); void Promise.reject(new Error("refused")); throw new Error("made to fail");';
/** Puts the built game on the server as another version, or with code in place of its own. The page says which one it is. */
function release(version, { code = null, minShell = own, installer = null } = {}) {
  const files = built.map(({ name, data }) => {
    if (name === 'index.html') return { name, data: Buffer.from(data.toString().replace('<html', `<html data-build="${version}"`)) };
    return code && /^assets\/index-.*\.js$/.test(name) ? { name, data: Buffer.from(code) } : { name, data };
  });
  const bundle = packBundle(files);
  const base = `/releases/download/v${version}`;
  routes.set(`${base}/game-${version}.bundle`, bundle);
  if (installer) routes.set(`${base}/setup.exe`, installer);
  routes.set(`/releases/latest/download/${MANIFEST}`, signManifest({ app, version, minShell, build: 'check', bundle: about(`game-${version}.bundle`, bundle), installer: installer && about('setup.exe', installer) }, pair.privateKey.toString('base64')));
}

function pack(...args) {
  const cli = createRequire(import.meta.url).resolve('electron-builder/cli.js');
  const env = { ...process.env, UPDATES_CONFIG: config, CSC_IDENTITY_AUTO_DISCOVERY: 'false' };
  execFileSync(process.execPath, ['build-info.mjs'], { cwd: here, env });
  execFileSync(process.execPath, [cli, ...args, '--publish', 'never', `-c.directories.output=${out}`], { cwd: here, env, stdio: 'inherit' });
}

let run = null;
const text = () => (existsSync(path.join(profile, 'voidstrike.log')) ? readFileSync(path.join(profile, 'voidstrike.log'), 'utf8') : '');
async function start(exe) {
  const electron = await _electron.launch({ executablePath: exe, args: ['--mute-audio', '--check', `--user-data-dir=${profile}`, ...flags], timeout: 90_000 });
  const child = electron.process();
  const exited = new Promise((done) => child.once('exit', done));
  const page = await electron.firstWindow();
  run = {
    electron, child, page,
    /** Asked through the shell, which also works after the page has died once. */
    ask: (code) => electron.evaluate(({ BrowserWindow }, c) => BrowserWindow.getAllWindows()[0].webContents.executeJavaScript(c), code).catch(() => null),
    loaded: (times) => until(() => (text().match(/ Title drawn/g) ?? []).length >= times, 240_000),
    close: async () => {
      void electron.evaluate(({ app: a }) => a.quit()).catch(() => {});
      await Promise.race([exited, wait(15_000).then(() => child.kill('SIGKILL'))]);
    },
  };
  await run.loaded(1);
  return run;
}
const LINE = `document.querySelector('.act.news')?.textContent ?? ''`;
const BUILD = `document.documentElement.dataset.build ?? 'package'`;
// The opening screen covers the menu and takes the clicks until the menu picture is drawn.
const offered = (words) => until(async () => (await run.ask(`document.getElementById('opening') ? '' : ${LINE}`)) === words, SOON);
/** A click on the line, the way a mouse makes one. */
const press = () => run.ask(`(() => { const r = document.querySelector('.act.news').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`).then(([x, y]) =>
  run.electron.evaluate(({ BrowserWindow }, at) => {
    const contents = BrowserWindow.getAllWindows()[0].webContents;
    contents.sendInputEvent({ type: 'mouseMove', ...at });
    for (const type of ['mouseDown', 'mouseUp']) contents.sendInputEvent({ type, ...at, button: 'left', clickCount: 1 });
  }, { x: Math.round(x), y: Math.round(y) }));
const shoot = async (name) => {
  // The line fades in, and a machine without a graphics card draws a frame or two in a second.
  await wait(3000);
  const seen = await run.ask(`(() => { const e = document.querySelector('.act.news'); const r = e.getBoundingClientRect(); return e.checkVisibility() ? [getComputedStyle(e).opacity, ...[r.x, r.y, r.width, r.height].map(Math.round)].join(' ') : 'none'; })()`);
  console.log(`${name}: the line's opacity and box: ${seen}`);
  writeFileSync(path.join(shots, `${name}.png`), Buffer.from(await run.electron.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64')), 'base64'));
};
const RESTART = 'A new version is ready. Restart to play it.';

try {
  if (win) pack('--win', 'dir', '--x64');
  else if (mac) pack('--mac', 'dir', `--${process.arch}`);
  else pack('--linux', 'dir', '--x64');
  const exe = win ? path.join(out, 'win-unpacked', `${productName}.exe`)
    : mac ? path.join(out, readdirSync(out).find((n) => n.startsWith('mac')), `${productName}.app`, 'Contents', 'MacOS', productName)
    : path.join(out, 'linux-unpacked', 'voidstrike');

  server.close();
  server.closeAllConnections();
  await start(exe);
  await until(() => text().includes('not this time'), SOON);
  report('without a network it starts, and says so only in the log', (await run.ask(BUILD)) === 'package' && (await run.ask(LINE)) === '' && text().includes('not this time'));
  await run.close();
  await new Promise((done) => server.listen(Number(new URL(releases).port), '127.0.0.1', done));

  release(next(1));
  await start(exe);
  report('the title page offers the new version', await offered(RESTART));
  await shoot('update-1-offered');
  await press();
  await run.loaded(2);
  report('a press on the line starts it', (await run.ask(BUILD)) === next(1), await run.ask(BUILD));
  report('and the line is gone', (await run.ask(LINE)) === '');
  await shoot('update-2-new');
  await run.close();

  release(next(2), { code: THROWS });
  await start(exe);
  report('the next start has it from the beginning', (await run.ask(BUILD)) === next(1));
  report('a third version is offered', await offered(RESTART));
  await press();
  await run.loaded(2);
  report('it throws, and the last one that worked is back', (await run.ask(BUILD)) === next(1) && text().includes(`${next(2)} did not start`), await run.ask(BUILD));
  const words = `Version ${next(2)} did not start. This is ${next(1)}, the last one that worked.`;
  report('and the player is told', await until(async () => (await run.ask(`document.getElementById('shell-say')?.textContent`)) === words, SOON));
  await shoot('update-3-back');
  await run.close();

  release(next(3));
  await start(exe);
  report('the failed version is not tried again', (await run.ask(BUILD)) === next(1));
  await offered(RESTART);
  await press();
  await until(() => text().includes(`Voidstrike ${next(3)}`), SOON);
  await run.electron.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.forcefullyCrashRenderer());
  await run.loaded(2);
  report('a page that dies on the way goes back as well', (await run.ask(BUILD)) === next(1) && text().includes(`${next(3)} did not start`), await run.ask(BUILD));
  await run.close();

  release(next(4), { code: 'for (;;) {}' });
  await start(exe);
  await offered(RESTART);
  await press();
  // The shell gives it three minutes.
  await run.loaded(2);
  report('a page that hangs goes back as well', (await run.ask(BUILD)) === next(1) && text().includes(`${next(4)} did not start`), await run.ask(BUILD));
  await run.close();

  release(next(5), { minShell: next(5) });
  await start(exe);
  report('a version for a newer application says so', await offered('A new version is out. Open the page to download it.'));
  await run.electron.evaluate(({ shell }) => { shell.openExternal = async (url) => { globalThis.opened = url; }; });
  await press();
  const opened = () => run.electron.evaluate(() => globalThis.opened ?? '');
  report('and opens the page of releases', await until(async () => (await opened()) === `${releases}/latest`, SOON), await opened());
  await run.close();
  console.log(`\n${text()}`);

  if (withInstaller) {
    // Windows lets go of a program's files a moment after it has ended.
    rmSync(out, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 });
    pack('--win', 'nsis', '--x64');
    const setup = (version) => path.join(out, `Voidstrike-${version}-win-x64-setup.exe`);
    const target = path.join(work, 'installed');
    execFileSync(setup(own), ['/S', `/D=${target}`]);
    const there = path.join(target, `${productName}.exe`);
    report('the installer puts the game there', existsSync(there));
    pack('--win', 'nsis', '--x64', `-c.extraMetadata.version=${next(6)}`);
    release(next(6), { minShell: next(6), installer: readFileSync(setup(next(6))) });
    // The new one is opened by the installer, without our switches and so with the real profile.
    const real = path.join(process.env.APPDATA, productName, 'voidstrike.log');
    await start(there);
    // Over 100 MB, on a machine that also draws the title page without a graphics card.
    const from = Date.now();
    const answered = await until(() => /Update: (\S+ is ready|not this time)/.test(text()), 300_000);
    console.log(`The updater ${answered ? 'answered' : 'was silent'} after ${Math.round((Date.now() - from) / 1000)} s`);
    report('the new application is offered', await offered('A new version is ready. Restart to install it.'));
    await shoot('update-4-install');
    await press();
    report('it replaced itself and opened again', await until(() => existsSync(real) && readFileSync(real, 'utf8').includes(`in the application ${next(6)}`) && readFileSync(real, 'utf8').includes(' Title drawn'), 300_000));
    if (existsSync(real)) console.log(`\n${readFileSync(real, 'utf8')}`);
    try { execFileSync('taskkill', ['/F', '/IM', `${productName}.exe`], { stdio: 'ignore' }); } catch { /* It is not running. */ }
    await wait(2000);
  }
} catch (error) {
  report('the check ran to its end', false, error.stack);
  console.log(text());
} finally {
  if (run && run.child.exitCode === null) run.child.kill('SIGKILL');
  server.close();
  server.closeAllConnections();
  for (const folder of [work, out]) {
    try {
      rmSync(folder, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 });
    } catch (error) {
      console.log(`Left behind: ${folder} (${error.code})`);
    }
  }
  rmSync(path.join(here, 'build-info.json'), { force: true });
}
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
