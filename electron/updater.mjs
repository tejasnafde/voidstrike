// Keeps a packaged game up to date from GitHub Releases, without a paid
// certificate. This one file is all of it and knows no game by name: copy it
// into another Electron game as it stands. It needs Node alone.
//
// The shell (the application on disk) is never changed here. The game's own
// files travel as one signed bundle, which stays one file in the user's data
// folder and is read into memory at the start. Nothing is unpacked to disk.
//
// A release carries update.json, { manifest, signature }: the manifest is text,
// signed with Ed25519 as it stands. Read as JSON it is
//   app        which game this is, so that a key used twice cannot mix them up
//   version    x.y.z
//   minShell   the lowest shell this game runs in
//   build      the commit, for the log
//   bundle     { name, size, sha256 }
//   installer  { name, size, sha256 } for Windows, or null
import { createHash, createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';

export const MANIFEST = 'update.json';
const MB = 2 ** 20;
const MAX_MANIFEST = 64 * 1024;
const MAX_BUNDLE = 200 * MB;
const MAX_OPENED = 600 * MB;
const MAX_INSTALLER = 500 * MB;
const HOUR = 3_600_000;
/** After an answer, and after none. */
const REST = 4 * HOUR;
const RETRY = HOUR / 4;
/** Starts that a new bundle gets to reach the menu, if the computer or the player ends them before it can. */
const TRIES = 3;

// Versions: three plain numbers, so they sort and are safe in a file name.
const VERSION = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/;
export const isVersion = (v) => typeof v === 'string' && VERSION.test(v);
/** Below zero when a is older than b, above when it is newer. */
export function compare(a, b) {
  const [x, y] = [a, b].map((v) => v.split('.').map(Number));
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
}

// The bundle: gzip over the length of the list (4 bytes), the list of names and
// sizes as JSON, and the files one after another. It has no word for a link.
/** Files of { name, data }, names with forward slashes. */
export function packBundle(files) {
  const list = Buffer.from(JSON.stringify(files.map(({ name, data }) => [name, data.length])));
  const length = Buffer.alloc(4);
  length.writeUInt32LE(list.length);
  return gzipSync(Buffer.concat([length, list, ...files.map((f) => f.data)]), { level: 9 });
}

const plain = (name) =>
  typeof name === 'string' && name.length < 300 && !/[\\:\0]/.test(name) && name.split('/').every((part) => part !== '' && part !== '.' && part !== '..');

/** The files by name. Throws on anything that is not a whole and plain bundle. */
export function openBundle(packed) {
  const all = gunzipSync(packed, { maxOutputLength: MAX_OPENED });
  let at = 4 + all.readUInt32LE(0);
  const files = new Map();
  for (const [name, size] of JSON.parse(all.toString('utf8', 4, at))) {
    if (!plain(name)) throw new Error(`the bundle holds a name that is not allowed: ${JSON.stringify(name)}`);
    if (files.has(name)) throw new Error(`the bundle holds ${name} twice`);
    if (!Number.isSafeInteger(size) || size < 0 || at + size > all.length) throw new Error('the bundle is not whole');
    files.set(name, all.subarray(at, at + size));
    at += size;
  }
  if (at !== all.length) throw new Error('the bundle is longer than its list');
  if (!files.has('index.html')) throw new Error('the bundle has no index.html');
  return files;
}

// Keys are one line of base64: PKCS 8 for the private half, SPKI for the public.
const publicFrom = (key) => createPublicKey({ key: Buffer.from(key, 'base64'), format: 'der', type: 'spki' });
const privateFrom = (key) => createPrivateKey({ key: Buffer.from(key, 'base64'), format: 'der', type: 'pkcs8' });
export const publicOf = (privateKey) => createPublicKey(privateFrom(privateKey)).export({ format: 'der', type: 'spki' }).toString('base64');

export function signManifest(manifest, privateKey) {
  const text = JSON.stringify(manifest);
  return JSON.stringify({ manifest: text, signature: sign(null, Buffer.from(text), privateFrom(privateKey)).toString('base64') });
}

function checkFile(file, limit) {
  if (typeof file?.name !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/.test(file.name)) throw new Error('the manifest names a file badly');
  if (!Number.isSafeInteger(file.size) || file.size <= 0 || file.size > limit) throw new Error(`the manifest gives ${file.name} a size that is not allowed`);
  if (typeof file.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(file.sha256)) throw new Error(`the manifest has no hash for ${file.name}`);
}

/** The manifest, once its signature holds. Throws if anything is off. */
export function readManifest(text, publicKey, app) {
  const { manifest, signature } = JSON.parse(text);
  if (typeof manifest !== 'string' || typeof signature !== 'string' || !verify(null, Buffer.from(manifest), publicFrom(publicKey), Buffer.from(signature, 'base64'))) {
    throw new Error('the signature is wrong');
  }
  const m = JSON.parse(manifest);
  if (m.app !== app) throw new Error('the manifest is for another game');
  if (!isVersion(m.version) || !isVersion(m.minShell)) throw new Error('the manifest has no proper version');
  checkFile(m.bundle, MAX_BUNDLE);
  if (m.installer) checkFile(m.installer, MAX_INSTALLER);
  return m;
}

/** GitHub sends a download on to its file store. Nobody else is followed. */
const ours = (url) => url.protocol === 'https:' && (url.hostname === 'github.com' || url.hostname.endsWith('.githubusercontent.com'));

async function hashOf(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

/**
 * options:
 *   folder     where bundles are kept, in the user's data folder
 *   app        the name in the manifest
 *   releases   https://github.com/<owner>/<repo>/releases
 *   publicKey  the public half. Empty: nothing is looked for and nothing is started from the folder
 *   shell      version of the application on disk, which is also that of the game packed in it
 *   installed  true on Windows when the installer put the application there, so that it may do so again
 *   log        (line) => void
 *   onWaiting  (waiting) => void, when a new version can be had
 * waiting is null or { version, how }, where how is
 *   'reload'   a new game is here: choose() again gives it
 *   'install'  a new application is here: install(), then quit
 *   'page'     a new application has to be fetched by hand from the page of releases
 */
export function createUpdater({ folder, app, releases, publicKey, shell, installed = false, log = () => {}, onWaiting = () => {} }) {
  const at = (name) => path.join(folder, name);
  // Only a build made for a test names a server on this machine. A real one is held to GitHub.
  const local = /^http:\/\/127\.0\.0\.1:\d+\//.test(releases) ? new URL(releases).origin : null;
  const allowed = (url) => (local ? url.origin === local : ours(url));
  const packed = { version: shell, build: null, files: null };

  // What has to outlast a start. newest: the highest version ever held. good: reached the menu.
  // bad: did not. trying: started, and not heard of since.
  let state = { newest: shell, good: [], bad: [], trying: null };
  function read() {
    try {
      const s = JSON.parse(readFileSync(at('state.json'), 'utf8'));
      const versions = (list) => (Array.isArray(list) ? list.filter(isVersion) : []);
      state = {
        newest: isVersion(s.newest) && compare(s.newest, shell) > 0 ? s.newest : shell,
        good: versions(s.good), bad: versions(s.bad),
        trying: isVersion(s.trying?.version) ? { version: s.trying.version, times: Number(s.trying.times) || 0 } : null,
      };
    } catch {
      // The first start, or a file that was cut off. The bundles speak for themselves.
    }
  }
  function write() {
    try {
      mkdirSync(folder, { recursive: true });
      writeFileSync(at('state.json.part'), JSON.stringify(state));
      renameSync(at('state.json.part'), at('state.json'));
    } catch (error) {
      log(`Update: the state could not be written: ${error.message}`);
    }
  }
  const drop = (name) => {
    try {
      rmSync(at(name), { force: true });
    } catch {
      // In use, or not ours to delete. The next start tries again.
    }
  };
  const names = () => (existsSync(folder) ? readdirSync(folder) : []);
  /** Versions of the game in the folder that are newer than the one in the package, newest first. */
  const held = () => names().filter((n) => n.endsWith('.json')).map((n) => n.slice(0, -5)).filter((v) => isVersion(v) && compare(v, shell) > 0).sort(compare).reverse();

  read();
  let running = packed;
  /** What failed in this run. If the last resort fails too, the fault was not theirs. */
  let failedNow = [];
  let waiting = null;
  let paused = false;
  let wake = () => {};
  let busy = null;
  let nextCheck = 0;

  function load(version) {
    const manifest = readManifest(readFileSync(at(`${version}.json`), 'utf8'), publicKey, app);
    if (manifest.version !== version) throw new Error('the file goes by another version');
    if (compare(manifest.minShell, shell) > 0) throw new Error(`it needs the application ${manifest.minShell}`);
    const bytes = readFileSync(at(`${version}.bundle`));
    if (bytes.length !== manifest.bundle.size || createHash('sha256').update(bytes).digest('hex') !== manifest.bundle.sha256) throw new Error('the file is damaged');
    return { version, build: manifest.build ?? null, files: openBundle(bytes) };
  }

  /** The newest game that is whole and has not failed: { version, build, files }, where files is null for the one in the package. */
  function choose() {
    waiting = null;
    running = packed;
    if (!publicKey) return running;
    for (const version of held()) {
      if (state.bad.includes(version)) continue;
      if (state.trying?.version === version && state.trying.times >= TRIES) {
        log(`Update: ${version} was started ${TRIES} times and never reached the menu`);
        state.bad.push(version);
        failedNow.push(version);
        write();
        continue;
      }
      try {
        running = load(version);
      } catch (error) {
        log(`Update: ${version} is not used: ${error.message}`);
        drop(`${version}.json`);
        drop(`${version}.bundle`);
        continue;
      }
      if (!state.good.includes(version)) {
        state.trying = { version, times: state.trying?.version === version ? state.trying.times + 1 : 1 };
        write();
      }
      break;
    }
    return running;
  }

  /** The game reached its menu. Gives the version it stands in for, if a newer one failed just now. */
  function good() {
    const instead = failedNow[0] ?? null;
    failedNow = [];
    state.trying = null;
    if (running !== packed && !state.good.includes(running.version)) state.good.push(running.version);
    // The one before stays, in case this one fails some other day.
    const older = held().filter((v) => compare(v, running.version) < 0 && !state.bad.includes(v));
    const keep = [running === packed ? null : running.version, older[0], ...held().filter((v) => compare(v, running.version) > 0 && !state.bad.includes(v))];
    for (const name of names()) {
      const version = /^(\d+\.\d+\.\d+)\.(json|bundle)$/.exec(name)?.[1];
      const setup = /^setup-(\d+\.\d+\.\d+)\.exe$/.exec(name)?.[1];
      if ((version && !keep.includes(version)) || (setup && compare(setup, shell) <= 0) || (name.endsWith('.part') && !busy)) drop(name);
    }
    state.good = state.good.filter((v) => keep.includes(v));
    state.bad = state.bad.filter((v) => compare(v, shell) > 0);
    if (publicKey) write();
    return instead;
  }

  /** The game did not reach its menu. Gives the one to start instead, or null when there is none left. */
  function failed() {
    if (running === packed) {
      // Even the game from the package fails, so it is this computer. The others get another chance.
      state.bad = state.bad.filter((v) => !failedNow.includes(v));
      state.trying = null;
      failedNow = [];
      if (publicKey) write();
      return null;
    }
    log(`Update: ${running.version} did not start`);
    state.bad.push(running.version);
    state.good = state.good.filter((v) => v !== running.version);
    state.trying = null;
    failedNow.push(running.version);
    write();
    return choose();
  }

  /** Follows GitHub to its file store, over HTTPS and to no other host. */
  async function request(address, signal) {
    let url = new URL(address);
    for (let hop = 0; hop < 5; hop++) {
      if (!allowed(url)) throw new Error(`the address ${url.origin} is not allowed`);
      const answer = await fetch(url, { redirect: 'manual', signal, headers: { 'Cache-Control': 'no-cache' } });
      if (answer.status === 200) return answer;
      await answer.body?.cancel();
      const next = answer.headers.get('location');
      if (answer.status < 300 || answer.status >= 400 || !next) throw new Error(`the server answered ${answer.status}`);
      url = new URL(next, url);
    }
    throw new Error('the server sends us round and round');
  }

  /** Hands on the body piece by piece. Gives up on too much of it, and on half a minute of silence. */
  async function receive(address, limit, take) {
    const stop = new AbortController();
    let timer;
    const alive = () => {
      clearTimeout(timer);
      timer = setTimeout(() => stop.abort(new Error('the server went silent')), 30_000);
    };
    alive();
    try {
      const answer = await request(address, stop.signal);
      let size = 0;
      for await (const chunk of answer.body) {
        size += chunk.length;
        if (size > limit) throw new Error('more came than was announced');
        await take(chunk);
        if (paused) {
          // Nothing is read during a game, so the sender has to wait as well.
          clearTimeout(timer);
          await new Promise((done) => (wake = done));
        }
        alive();
      }
      return size;
    } finally {
      clearTimeout(timer);
      stop.abort();
    }
  }

  /** Into a temporary file, checked, and only then under its own name. */
  async function download(version, file, name) {
    mkdirSync(folder, { recursive: true });
    const part = `${name}.part`;
    const hash = createHash('sha256');
    try {
      const out = await open(at(part), 'w');
      try {
        const size = await receive(`${releases}/download/v${version}/${file.name}`, file.size, async (chunk) => {
          hash.update(chunk);
          await out.writeFile(chunk);
        });
        if (size !== file.size) throw new Error(`${file.name} was cut off at ${size} of ${file.size} bytes`);
        if (hash.digest('hex') !== file.sha256) throw new Error(`${file.name} has the wrong hash`);
        await out.sync();
      } finally {
        await out.close();
      }
      renameSync(at(part), at(name));
    } catch (error) {
      drop(part);
      throw error;
    }
  }

  function tell(version, how, manifest) {
    waiting = { version, how, manifest };
    log(`Update: ${version} is ready (${how})`);
    onWaiting(api.waiting);
  }

  async function look() {
    const chunks = [];
    await receive(`${releases}/latest/download/${MANIFEST}`, MAX_MANIFEST, (chunk) => void chunks.push(chunk));
    const text = Buffer.concat(chunks).toString('utf8');
    const manifest = readManifest(text, publicKey, app);
    const { version } = manifest;
    if (compare(version, state.newest) < 0) throw new Error(`${version} is older than ${state.newest}, which was here already`);
    if (compare(version, running.version) <= 0 || state.bad.includes(version)) return log(`Update: nothing newer than ${running.version}`);
    if (waiting?.version === version) return;

    if (compare(manifest.minShell, shell) > 0) {
      if (!installed || !manifest.installer) return tell(version, 'page', manifest);
      const name = `setup-${version}.exe`;
      if (!existsSync(at(name)) || (await hashOf(at(name))) !== manifest.installer.sha256) await download(version, manifest.installer, name);
      return tell(version, 'install', manifest);
    }
    if (!held().includes(version)) {
      await download(version, manifest.bundle, `${version}.bundle`);
      // Opened once now, so that nobody is offered a bundle that cannot be opened.
      try {
        openBundle(readFileSync(at(`${version}.bundle`)));
      } catch (error) {
        drop(`${version}.bundle`);
        throw error;
      }
      // The manifest comes last: without it the bundle does not count.
      writeFileSync(at(`${version}.json.part`), text);
      renameSync(at(`${version}.json.part`), at(`${version}.json`));
    }
    state.newest = version;
    write();
    tell(version, 'reload', manifest);
  }

  const api = {
    choose, good, failed,
    get waiting() {
      return waiting && { version: waiting.version, how: waiting.how };
    },
    /** Where a person finds the newest version. */
    page: `${releases}/latest`,
    /** Looks for a new version, unless it did so a short while ago. Never throws: without a network the game goes on as it is. */
    check() {
      if (busy) return busy;
      if (!publicKey || paused || Date.now() < nextCheck) return Promise.resolve();
      nextCheck = Date.now() + REST;
      busy = look()
        .catch((error) => {
          nextCheck = Date.now() + RETRY;
          log(`Update: not this time: ${error.message}${error.cause ? ` (${error.cause.code ?? error.cause.message})` : ''}`);
        })
        .finally(() => (busy = null));
      return busy;
    },
    /** While a game is played nothing is looked for, and a download waits where it is. */
    pause(on) {
      paused = on;
      if (!on) wake();
    },
    /** Starts the waiting installer, which closes the application, replaces it and opens it again. True: quit now. */
    async install() {
      if (waiting?.how !== 'install') return false;
      const { version, manifest } = waiting;
      const file = at(`setup-${version}.exe`);
      try {
        if ((await hashOf(file)) !== manifest.installer.sha256) throw new Error('the installer is damaged');
        // The switches of electron-builder's NSIS installer: an update, no questions, open it afterwards.
        const child = spawn(file, ['--updated', '/S', '--force-run'], { detached: true, stdio: 'ignore' });
        await new Promise((done, fail) => child.once('spawn', done).once('error', fail));
        child.unref();
        return true;
      } catch (error) {
        log(`Update: the installer did not start: ${error.message}`);
        drop(`setup-${version}.exe`);
        waiting = null;
        nextCheck = 0;
        return false;
      }
    },
  };
  return api;
}
