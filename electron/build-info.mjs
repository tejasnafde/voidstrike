// Runs before every packaging: writes where the application looks for new
// versions. The commit and the version are in dist/build-info.json (vite.config.ts).
// A check bakes in a server and a key of its own by naming another file in
// UPDATES_CONFIG; the finished application takes no such orders.
import { readFileSync, writeFileSync } from 'node:fs';

const json = (file) => JSON.parse(readFileSync(file, 'utf8'));
const beside = (name) => new URL(name, import.meta.url);

// The updater takes the shell's version for that of the game packed in it.
const versions = [beside('../package.json'), beside('package.json'), beside('../dist/build-info.json')].map((file) => json(file).version);
if (new Set(versions).size !== 1) {
  console.error(`package.json, electron/package.json and the built game have the versions ${versions.join(', ')}. They have to be the same; build the game again after a change.`);
  process.exit(1);
}
const { app, releases, publicKey } = json(process.env.UPDATES_CONFIG || beside('updates.json'));
writeFileSync(beside('build-info.json'), JSON.stringify({ updates: { app, releases, publicKey } }));
