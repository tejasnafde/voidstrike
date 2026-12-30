// Signs the finished macOS apps with the owner's Developer ID certificate, has
// Apple notarize them, staples the tickets, checks the result and packs the
// zips again. Only Apple's tools and Node: nothing from npm sees the secrets.
//   node sign-mac.mjs <folder with the zips> [--required]
// Without the secrets the apps stay signed ad hoc, or with --required it fails.
import { execFileSync } from 'node:child_process';
import { lstatSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const NAMES = ['MAC_CSC_LINK', 'MAC_CSC_KEY_PASSWORD', 'APPLE_TEAM_ID', 'APPLE_API_KEY_P8', 'APPLE_API_KEY_ID', 'APPLE_API_ISSUER'];
const given = process.argv.slice(2);
const required = given.includes('--required');
const folder = given.find((a) => !a.startsWith('--'));
const secrets = Object.fromEntries(NAMES.map((n) => [n, (process.env[n] ?? '').trim()]));
// The tools started below get none of them by way of the environment.
for (const n of NAMES) delete process.env[n];

const missing = NAMES.filter((n) => !secrets[n]);
if (missing.length === NAMES.length && !required) {
  console.log('macOS: no signing secrets here, so the apps stay signed ad hoc.');
  process.exit(0);
}
if (missing.length > 0) {
  console.error(`macOS: not signed. These secrets are missing: ${missing.join(', ')}`);
  process.exit(1);
}
const zips = readdirSync(folder).filter((n) => /-mac-.*\.zip$/.test(n));
if (zips.length === 0) {
  console.error('macOS: there is no zip to sign.');
  process.exit(1);
}

const work = mkdtempSync(path.join(process.env.RUNNER_TEMP ?? tmpdir(), 'sign-'));
const keychain = path.join(work, 'sign.keychain-db');
// The logs of a public repository are public, and the tools like to name the holder.
const hide = Object.values(secrets);
const clean = (text) => hide.reduce((out, word) => out.replaceAll(word, '***'), String(text));

/** Runs a tool and gives all it said. Nothing of it reaches the log by itself. */
function run(tool, args, options = {}) {
  try {
    return execFileSync('/bin/sh', ['-c', '"$0" "$@" 2>&1', tool, ...args], { encoding: 'utf8', ...options });
  } catch (error) {
    throw new Error(clean(`${tool} ${args[0]} failed (${error.status ?? error.code}): ${error.stdout ?? ''}`));
  }
}
/** Through its input, so that no secret stands in the list of processes. */
const security = (line) => run('security', ['-i'], { input: `${line}\n` });
const wait = (ms) => new Promise((done) => setTimeout(done, ms));

const MACH_O = new Set(['cffaedfe', 'cafebabe']);
/** Everything in an app that has a signature of its own, the innermost first. */
function parts(app) {
  const found = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const file = path.join(dir, name);
      const stat = lstatSync(file);
      if (stat.isDirectory()) {
        walk(file);
        if (/\.(app|framework)$/.test(name)) found.push(file);
      } else if (stat.isFile() && MACH_O.has(readFileSync(file).toString('hex', 0, 4))) found.push(file);
    }
  };
  walk(path.join(app, 'Contents', 'Frameworks'));
  return [...found, app];
}

async function staple(app) {
  for (let attempt = 1; ; attempt++) {
    try {
      // Looking up the ticket fails now and then on GitHub's runners, after Apple has long said yes.
      return void run('xcrun', ['stapler', 'staple', app], { timeout: 300_000 });
    } catch (error) {
      if (attempt === 5) throw error;
      console.log(`The ticket could not be stapled, attempt ${attempt} of 5`);
      await wait(30_000 * attempt);
    }
  }
}

const before = run('security', ['list-keychains', '-d', 'user']).split('\n').map((l) => l.trim().replaceAll('"', '')).filter(Boolean);
let failed = null;
try {
  const p12 = path.join(work, 'certificate.p12');
  const p8 = path.join(work, 'key.p8');
  writeFileSync(p12, Buffer.from(secrets.MAC_CSC_LINK, 'base64'), { mode: 0o600 });
  writeFileSync(p8, `${secrets.APPLE_API_KEY_P8}\n`, { mode: 0o600 });
  const quoted = (word) => `"${word.replace(/["\\]/g, '\\$&')}"`;
  security(`create-keychain -p sign ${quoted(keychain)}`);
  security(`set-keychain-settings -t 7200 ${quoted(keychain)}`);
  security(`unlock-keychain -p sign ${quoted(keychain)}`);
  security(`import ${quoted(p12)} -k ${quoted(keychain)} -P ${quoted(secrets.MAC_CSC_KEY_PASSWORD)} -T /usr/bin/codesign`);
  rmSync(p12);
  security(`set-key-partition-list -S apple-tool:,apple: -s -k sign ${quoted(keychain)}`);
  run('security', ['list-keychains', '-d', 'user', '-s', keychain, ...before]);
  const identity = /([0-9A-F]{40}) "(Developer ID Application: (.*?) \([A-Z0-9]+\))"/.exec(run('security', ['find-identity', '-v', '-p', 'codesigning', keychain]));
  if (!identity) throw new Error('The certificate is not a valid Developer ID Application certificate with its key.');
  const [, hash, title, holder] = identity;
  hide.push(title, holder);

  for (const name of zips) {
    const zip = path.join(folder, name);
    const out = mkdtempSync(path.join(work, 'app-'));
    run('ditto', ['-x', '-k', zip, out]);
    const app = path.join(out, readdirSync(out).find((n) => n.endsWith('.app')));

    for (const part of parts(app)) {
      const program = part.endsWith('.app') ? ['--entitlements', path.join(import.meta.dirname, 'entitlements-mac.plist')] : [];
      run('codesign', ['--force', '--sign', hash, '--keychain', keychain, '--timestamp', '--options', 'runtime', ...program, part]);
    }
    run('codesign', ['--verify', '--deep', '--strict', '--verbose=2', app]);
    if (!run('codesign', ['-dv', '--verbose=2', app]).includes(`TeamIdentifier=${secrets.APPLE_TEAM_ID}`)) throw new Error('The certificate belongs to another team than APPLE_TEAM_ID.');
    console.log(`${name}: signed with Developer ID and the hardened runtime`);

    const upload = path.join(out, 'upload.zip');
    run('ditto', ['-c', '-k', '--sequesterRsrc', '--keepParent', app, upload]);
    const access = ['--key', p8, '--key-id', secrets.APPLE_API_KEY_ID, '--issuer', secrets.APPLE_API_ISSUER];
    const answer = run('xcrun', ['notarytool', 'submit', upload, ...access, '--wait', '--timeout', '30m', '--output-format', 'json', '--no-progress']);
    const { id, status } = JSON.parse(answer.slice(answer.indexOf('{'), answer.lastIndexOf('}') + 1));
    if (status !== 'Accepted') throw new Error(clean(`Apple says ${status}:\n${run('xcrun', ['notarytool', 'log', id, ...access])}`));
    await staple(app);
    run('codesign', ['--verify', '--deep', '--strict', '--verbose=2', app]);
    const verdict = run('spctl', ['-a', '-vv', '--type', 'exec', app]);
    if (!/: accepted/.test(verdict) || !verdict.includes('source=Notarized Developer ID')) throw new Error(clean(`Gatekeeper does not take it: ${verdict}`));
    console.log(`${name}: notarized, stapled, and accepted as "Notarized Developer ID"`);

    rmSync(zip);
    run('ditto', ['-c', '-k', '--sequesterRsrc', '--keepParent', app, zip]);
    rmSync(out, { recursive: true, force: true });
  }
  console.log('macOS: signed with the owner\'s Developer ID certificate.');
} catch (error) {
  failed = error;
} finally {
  try {
    run('security', ['list-keychains', '-d', 'user', '-s', ...before]);
    run('security', ['delete-keychain', keychain]);
  } catch {
    // It was never made. The folder goes in any case.
  }
  rmSync(work, { recursive: true, force: true });
}
if (failed) {
  console.error(`macOS: not signed. ${clean(failed.message)}`);
  process.exit(1);
}
