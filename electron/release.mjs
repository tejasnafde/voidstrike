// Everything a release needs that is not the packager. Node alone, because the
// step that holds the signing key runs this file and nothing from npm.
//   node release.mjs key                    makes the key pair, once (on a Mac)
//   node release.mjs ready <tag>            is this tag fit to be released?
//   node release.mjs bundle <dist> <file>   packs the built game into one file
//   node release.mjs sign <folder>          signs what lies in the folder
// ready and sign read the private key from UPDATE_SIGNING_KEY.
import { execFileSync } from 'node:child_process';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { compare, isVersion, MANIFEST, openBundle, packBundle, publicOf, readManifest, signManifest } from './updater.mjs';

const json = (name) => JSON.parse(readFileSync(new URL(name, import.meta.url), 'utf8'));
const config = json('updates.json');
const { version } = json('package.json');
const [command, ...given] = process.argv.slice(2);
const stop = (text) => {
  console.error(text);
  process.exit(1);
};

/** The private key, once it is there and belongs to the public one that the shells carry. */
function signingKey() {
  const key = (process.env.UPDATE_SIGNING_KEY ?? '').trim();
  if (!config.publicKey) stop('electron/updates.json has no publicKey. Make the key first: docs/DESKTOP.md, "The signing key".');
  if (!key) stop('The secret UPDATE_SIGNING_KEY is not set, so nothing can be signed and nothing is released. See docs/DESKTOP.md, "The signing key".');
  let own = '';
  try {
    own = publicOf(key);
  } catch {
    stop('UPDATE_SIGNING_KEY is not a private key as "node electron/release.mjs key" makes them.');
  }
  if (own !== config.publicKey) stop('UPDATE_SIGNING_KEY is not the other half of publicKey in electron/updates.json. Every player would refuse this release.');
  return key;
}

const commands = {
  key() {
    const item = `${config.app}-update-key`;
    const find = ['find-generic-password', '-a', config.app, '-s', item];
    let there = true;
    try {
      execFileSync('security', find, { stdio: 'ignore' });
    } catch {
      there = false;
    }
    if (config.publicKey || there) stop(`There is a key already (publicKey in updates.json, or ${item} in the keychain). With a new one, no application out there would take an update again.`);
    const pair = generateKeyPairSync('ed25519', { publicKeyEncoding: { format: 'der', type: 'spki' }, privateKeyEncoding: { format: 'der', type: 'pkcs8' } });
    // Through its input, so that the key stands neither in the list of processes nor on the screen.
    execFileSync('security', ['-i'], { input: `add-generic-password -a ${config.app} -s ${item} -w ${pair.privateKey.toString('base64')}\n`, stdio: ['pipe', 'ignore', 'inherit'] });
    const kept = execFileSync('security', [...find, '-w'], { encoding: 'utf8' }).trim();
    if (publicOf(kept) !== pair.publicKey.toString('base64')) stop('The keychain did not keep the key as it was. Delete the item and try again.');
    console.log(`The private half is in the login keychain as ${item}.\nPut this into electron/updates.json as publicKey:\n${pair.publicKey.toString('base64')}`);
  },

  ready(tag) {
    const game = json('../package.json').version;
    if (!isVersion(version)) stop(`electron/package.json has the version ${version}. It has to be three plain numbers.`);
    if (tag !== `v${version}` || game !== version) stop(`The tag is ${tag}, package.json says ${game} and electron/package.json says ${version}. All three have to be the same.`);
    if (!isVersion(config.minShell) || compare(config.minShell, version) > 0) stop(`minShell in electron/updates.json is ${config.minShell}. It cannot be above ${version}.`);
    signingKey();
    console.log(`${tag} can be built and signed.`);
  },

  bundle(dist, out) {
    if (!dist || !out) stop('Give the folder of the built game and the file to write.');
    const files = readdirSync(dist, { recursive: true, withFileTypes: true })
      .filter((e) => e.isFile() && !e.name.endsWith('.map'))
      .map((e) => path.join(e.parentPath, e.name))
      .map((file) => ({ name: path.relative(dist, file).split(path.sep).join('/'), data: readFileSync(file) }))
      .sort((a, b) => (a.name < b.name ? -1 : 1));
    const packed = packBundle(files);
    openBundle(packed);
    writeFileSync(out, packed);
    console.log(`${path.basename(out)}: ${files.length} files, ${(packed.length / 2 ** 20).toFixed(1)} MB`);
  },

  sign(folder) {
    if (!folder) stop('Give the folder with the files of the release.');
    const key = signingKey();
    const files = readdirSync(folder);
    const one = (ending) => {
      const found = files.filter((f) => f.endsWith(ending));
      if (found.length !== 1) stop(`The folder has to hold one file that ends in ${ending}, and it holds ${found.length}.`);
      const data = readFileSync(path.join(folder, found[0]));
      return { name: found[0], size: data.length, sha256: createHash('sha256').update(data).digest('hex') };
    };
    const manifest = {
      app: config.app, version, minShell: config.minShell,
      build: (process.env.GITHUB_SHA ?? '').slice(0, 7) || null,
      bundle: one('.bundle'), installer: one('-setup.exe'),
    };
    for (const { name } of [manifest.bundle, manifest.installer]) if (!name.includes(version)) stop(`${name} is not from version ${version}.`);
    openBundle(readFileSync(path.join(folder, manifest.bundle.name)));
    const text = signManifest(manifest, key);
    readManifest(text, config.publicKey, config.app);
    if (existsSync(path.join(folder, MANIFEST))) stop(`${MANIFEST} is there already.`);
    writeFileSync(path.join(folder, MANIFEST), text);
    console.log(`Signed ${version}: ${manifest.bundle.name}, ${manifest.installer.name}`);
  },
};
if (!Object.hasOwn(commands, command ?? '')) stop('Say what to do: key, ready, bundle or sign.');
commands[command](...given);
