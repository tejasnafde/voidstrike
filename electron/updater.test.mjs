// The updater against a small server on this machine in place of GitHub, with a key made here and thrown away.
import { createHash, generateKeyPairSync } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { createUpdater, MANIFEST, openBundle, packBundle, readManifest, signManifest } from './updater.mjs';

const pair = () => {
  const p = generateKeyPairSync('ed25519', { publicKeyEncoding: { format: 'der', type: 'spki' }, privateKeyEncoding: { format: 'der', type: 'pkcs8' } });
  return { open: p.publicKey.toString('base64'), secret: p.privateKey.toString('base64') };
};
const key = pair();
const sha = (data) => createHash('sha256').update(data).digest('hex');
const page = (text) => packBundle([{ name: 'index.html', data: Buffer.from(text) }, { name: 'assets/a.js', data: Buffer.from('1') }]);

let folder, server, releases, routes, asked, lines;
beforeEach(async () => {
  folder = mkdtempSync(path.join(tmpdir(), 'updater-'));
  routes = new Map();
  asked = [];
  lines = [];
  server = createServer((req, res) => {
    asked.push(req.url);
    const answer = routes.get(req.url);
    if (typeof answer === 'function') return answer(res);
    res.writeHead(answer ? 200 : 404).end(answer);
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  releases = `http://127.0.0.1:${server.address().port}/releases`;
});
afterEach(() => {
  server.closeAllConnections();
  server.close();
  rmSync(folder, { recursive: true, force: true });
});

const start = (more = {}) => {
  const u = createUpdater({ folder, app: 'game', releases, publicKey: key.open, shell: '1.0.0', log: (l) => lines.push(l), ...more });
  return { u, first: u.choose() };
};
/** Puts a version on the server as the newest. */
function release(version, { bundle = page(version), secret = key.secret, change = {}, served = bundle } = {}) {
  const manifest = { app: 'game', version, minShell: '1.0.0', build: 'abc', bundle: { name: `game-${version}.bundle`, size: bundle.length, sha256: sha(bundle) }, installer: null, ...change };
  routes.set(`/releases/latest/download/${MANIFEST}`, signManifest(manifest, secret));
  routes.set(`/releases/download/v${version}/game-${version}.bundle`, served);
}
const said = (word) => expect(lines.join('\n')).toContain(word);
const nothingKept = () => expect(existsSync(folder) ? readdirSync(folder).filter((n) => n !== 'state.json') : []).toEqual([]);
/** Fetches a version and starts it, as a player who comes back the next day. */
async function take(version) {
  release(version);
  const { u } = start();
  u.good();
  await u.check();
  expect(u.waiting).toEqual({ version, how: 'reload' });
}

test('a good update is fetched, and played from the next start on', async () => {
  release('1.1.0');
  const told = [];
  const { u, first } = start({ onWaiting: (w) => told.push(w) });
  expect(first).toMatchObject({ version: '1.0.0', files: null });
  u.good();
  await u.check();
  expect(told).toEqual([{ version: '1.1.0', how: 'reload' }]);
  const next = start();
  expect(next.first).toMatchObject({ version: '1.1.0', build: 'abc' });
  expect(next.first.files.get('index.html').toString()).toBe('1.1.0');
  expect(next.u.good()).toBe(null);
  // Or at once, without a new start.
  expect(u.choose().version).toBe('1.1.0');
});

test('it asks again only after some hours, and not during a game', async () => {
  release('1.0.0');
  const { u } = start();
  u.pause(true);
  await u.check();
  expect(asked).toEqual([]);
  u.pause(false);
  await u.check();
  await u.check();
  expect(asked.length).toBe(1);
});

test('a download waits while a game is played', async () => {
  const bundle = page('x');
  let rest;
  release('1.1.0', { bundle, served: (res) => { res.writeHead(200); res.write(bundle.subarray(0, 10)); rest = () => res.end(bundle.subarray(10)); } });
  const { u } = start();
  const looking = u.check();
  while (!rest) await new Promise((done) => setTimeout(done, 5));
  u.pause(true);
  rest();
  expect(await Promise.race([looking.then(() => 'done'), new Promise((done) => setTimeout(done, 150, 'waits'))])).toBe('waits');
  u.pause(false);
  await looking;
  expect(u.waiting?.version).toBe('1.1.0');
});

test('a wrong signature is refused', async () => {
  release('1.1.0', { secret: pair().secret });
  const { u } = start();
  await u.check();
  expect(u.waiting).toBe(null);
  said('the signature is wrong');
  nothingKept();
  // Signed by us, and changed afterwards.
  const good = JSON.parse(signManifest({ app: 'game', version: '1.1.0' }, key.secret));
  expect(() => readManifest(JSON.stringify({ ...good, manifest: good.manifest.replace('1.1.0', '1.2.0') }), key.open, 'game')).toThrow('signature');
});

test('a wrong hash is refused', async () => {
  const bundle = page('1.1.0');
  const other = Buffer.from(bundle);
  other[other.length - 1] ^= 1;
  release('1.1.0', { bundle, served: other });
  const { u } = start();
  await u.check();
  expect(u.waiting).toBe(null);
  said('wrong hash');
  nothingKept();
});

test('a download that is cut off half way leaves nothing behind', async () => {
  const bundle = page('1.1.0');
  release('1.1.0', { bundle, served: (res) => { res.writeHead(200, { 'Content-Length': bundle.length }); res.write(bundle.subarray(0, 20), () => res.destroy()); } });
  const { u } = start();
  await u.check();
  expect(u.waiting).toBe(null);
  said('not this time');
  nothingKept();
  // The same when the server calls it finished.
  lines = [];
  release('1.1.0', { bundle, served: bundle.subarray(0, 20) });
  await start().u.check();
  said('cut off at 20');
  nothingKept();
});

test('more than was announced is refused', async () => {
  const bundle = page('1.1.0');
  release('1.1.0', { bundle, served: Buffer.concat([bundle, Buffer.alloc(10)]) });
  await start().u.check();
  said('more came');
  nothingKept();
});

test('an older version is refused, even after the newer files are gone', async () => {
  await take('1.2.0');
  release('1.1.0');
  const { u, first } = start();
  expect(first.version).toBe('1.2.0');
  u.good();
  await u.check();
  expect(u.waiting).toBe(null);
  said('1.1.0 is older than 1.2.0');
  for (const end of ['json', 'bundle']) rmSync(path.join(folder, `1.2.0.${end}`));
  lines = [];
  const again = start();
  expect(again.first.version).toBe('1.0.0');
  await again.u.check();
  expect(again.u.waiting).toBe(null);
  said('1.1.0 is older than 1.2.0');
  // The same version may be fetched again.
  release('1.2.0');
  const last = start();
  await last.u.check();
  expect(last.u.waiting?.version).toBe('1.2.0');
});

test('a bundle that fails goes back to the last that worked, and is not fetched again', async () => {
  await take('1.1.0');
  await take('1.2.0');
  release('1.3.0');
  const { u, first } = start();
  expect(first.version).toBe('1.2.0');
  u.good();
  await u.check();
  expect(u.choose().version).toBe('1.3.0');
  expect(u.failed().version).toBe('1.2.0');
  expect(u.good()).toBe('1.3.0');
  const next = start();
  expect(next.first.version).toBe('1.2.0');
  expect(next.u.good()).toBe(null);
  await next.u.check();
  expect(next.u.waiting).toBe(null);
  release('1.3.1');
  const later = start();
  await later.u.check();
  expect(later.u.waiting?.version).toBe('1.3.1');
});

test('the package is the last resort', async () => {
  await take('1.1.0');
  const { u } = start();
  expect(u.failed()).toMatchObject({ version: '1.0.0', files: null });
  expect(u.good()).toBe('1.1.0');
});

test('when even the package fails, the new version is not to blame', async () => {
  await take('1.1.0');
  const { u } = start();
  expect(u.failed().version).toBe('1.0.0');
  expect(u.failed()).toBe(null);
  expect(start().first.version).toBe('1.1.0');
});

test('a bundle that takes the whole application down is given up after three starts', async () => {
  await take('1.1.0');
  for (let n = 0; n < 3; n++) expect(start().first.version).toBe('1.1.0');
  const { u, first } = start();
  expect(first.version).toBe('1.0.0');
  expect(u.good()).toBe('1.1.0');
});

test('two versions stay in the folder, and none that the package has overtaken', async () => {
  await take('1.1.0');
  await take('1.2.0');
  await take('1.3.0');
  start().u.good();
  expect(readdirSync(folder).sort()).toEqual(['1.2.0.bundle', '1.2.0.json', '1.3.0.bundle', '1.3.0.json', 'state.json']);
  const { u, first } = start({ shell: '1.3.0' });
  expect(first).toMatchObject({ version: '1.3.0', files: null });
  u.good();
  nothingKept();
});

test('a bundle damaged on the disk is not started', async () => {
  await take('1.1.0');
  writeFileSync(path.join(folder, '1.1.0.bundle'), readFileSync(path.join(folder, '1.1.0.bundle')).subarray(0, 30));
  expect(start().first.version).toBe('1.0.0');
  said('damaged');
});

test('names that lead out of the bundle are refused', async () => {
  const index = { name: 'index.html', data: Buffer.from('x') };
  for (const name of ['../evil.js', 'a/../../evil.js', '/etc/evil', 'C:/evil', 'a\\..\\evil', 'a//b', './a', '', 'a\0b']) {
    expect(() => openBundle(packBundle([index, { name, data: Buffer.from('y') }])), JSON.stringify(name)).toThrow('not allowed');
  }
  expect(() => openBundle(packBundle([index, index]))).toThrow('twice');
  expect(() => openBundle(packBundle([]))).toThrow('no index.html');
  const list = Buffer.from('[["index.html",99]]');
  const length = Buffer.alloc(4);
  length.writeUInt32LE(list.length);
  expect(() => openBundle(gzipSync(Buffer.concat([length, list, Buffer.from('short')])))).toThrow('not whole');
  // Even with a proper signature.
  release('1.1.0', { bundle: packBundle([index, { name: '../evil.js', data: Buffer.from('y') }]) });
  const { u } = start();
  await u.check();
  expect(u.waiting).toBe(null);
  said('not allowed');
  nothingKept();
});

test('without a network the game simply starts', async () => {
  const { u, first } = start({ releases: 'http://127.0.0.1:1/releases' });
  expect(first.version).toBe('1.0.0');
  await u.check();
  expect(u.waiting).toBe(null);
  said('not this time');
});

test('a shell that is too old is sent to the page of releases, or gets the installer where there is one', async () => {
  const installer = Buffer.from('a setup program');
  const change = { minShell: '1.1.0', installer: { name: 'game-1.1.0-setup.exe', size: installer.length, sha256: sha(installer) } };
  release('1.1.0', { change });
  routes.set('/releases/download/v1.1.0/game-1.1.0-setup.exe', installer);
  const mac = start().u;
  await mac.check();
  expect(mac.waiting).toEqual({ version: '1.1.0', how: 'page' });
  nothingKept();
  const windows = start({ installed: true }).u;
  await windows.check();
  expect(windows.waiting).toEqual({ version: '1.1.0', how: 'install' });
  expect(readFileSync(path.join(folder, 'setup-1.1.0.exe'))).toEqual(installer);
  // Changed on the disk since.
  writeFileSync(path.join(folder, 'setup-1.1.0.exe'), 'something else');
  expect(await windows.install()).toBe(false);
  expect(existsSync(path.join(folder, 'setup-1.1.0.exe'))).toBe(false);
});

test('a manifest for another game, or with a file name that leads elsewhere, is refused', async () => {
  release('1.1.0', { change: { app: 'other' } });
  await start().u.check();
  said('another game');
  for (const name of ['../x', 'a/b', '.hidden', 'a?b']) {
    lines = [];
    release('1.1.0', { change: { bundle: { name, size: 1, sha256: '0'.repeat(64) } } });
    await start().u.check();
    said('names a file badly');
  }
});

test('nobody is followed to another server, and a real address has to be GitHub over HTTPS', async () => {
  routes.set(`/releases/latest/download/${MANIFEST}`, (res) => res.writeHead(302, { location: 'https://example.com/update.json' }).end());
  await start().u.check();
  said('https://example.com is not allowed');
  for (const bad of ['http://github.com/a/b/releases', 'https://example.com/releases', 'http://127.0.0.1.example.com/releases']) {
    lines = [];
    await start({ releases: bad }).u.check();
    said('is not allowed');
  }
});

test('without a key built in, nothing is asked and nothing is started from the folder', async () => {
  await take('1.1.0');
  asked = [];
  const { u, first } = start({ publicKey: '' });
  expect(first.version).toBe('1.0.0');
  await u.check();
  expect(asked).toEqual([]);
});
