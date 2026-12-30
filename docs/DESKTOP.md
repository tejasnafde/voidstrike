# Desktop app

An Electron shell in `electron/` shows the built game from its own files. It
needs no network for a solo match. It is a separate npm package, so work on the
game never downloads Electron.

## Build
```
npm ci
npm run desktop:install     # once: Electron and the packager, about 400 MB
npm run desktop:dev         # build the game and open it in the shell
npm run desktop:mac         # macOS, Apple silicon and Intel
npm run desktop:win         # Windows x64, also works from macOS
npm run desktop:linux       # Linux x64 (AppImage and tar.gz), also builds from macOS
```
Packages land in `release/`, which git ignores:

| File | What it is |
|---|---|
| `Voidstrike-<version>-win-x64.zip` | Unpack and run. The one to send to a Windows tester |
| `Voidstrike-<version>-win-x64-setup.exe` | Windows installer for one user, no admin rights |
| `Voidstrike-<version>-mac-arm64.zip` | `Voidstrike.app` for Apple silicon |
| `Voidstrike-<version>-mac-x64.zip` | `Voidstrike.app` for Intel Macs |
| `Voidstrike-<version>-linux-x86_64.AppImage` | Single-file Linux x64 app (needs FUSE 2) |
| `Voidstrike-<version>-linux-x64.tar.gz` | Unpacked Linux x64 archive (fallback without FUSE) |

`.github/workflows/desktop.yml` builds Windows, macOS, and Linux on their own systems. It runs only
by hand (workflow_dispatch) or for a `v*` tag, and keeps the files as artifacts. It then unpacks
and starts each package except the Windows installer (see "Check a package"). For a tag it also
leaves a draft release (see "Updates").

The icon is drawn by `electron/build/icon.mjs`. Run it again after a change and commit `icon.png`;
the packager makes the other formats from it.

## Check a package
```
npm --prefix electron run check -- "$PWD/release/mac-arm64/Voidstrike.app/Contents/MacOS/Voidstrike" /tmp/shots
```
It starts the packaged app with a fresh profile, plays 30 s against bots and
fails on a console error, a failed request, silent audio, or stand-in ships in
place of the `.glb` models. It also takes screenshots and keeps `voidstrike.log`: look at them.

The workflow runs the same check with `--ci`, for machines with no GPU, sound or player. It waits
longer, plays 3 s of game time and skips the sound. The Enter key, pointer lock, the pause menu, F3
and full screen print NOTE instead of FAIL. The app's log is in the job output; the log and the
screenshots are in the `check-<system>` artifact.

| Package | Drawn by | What CI does |
|---|---|---|
| Windows zip | Microsoft Basic Render Driver | Menu and match |
| Windows setup.exe | - | The one for users is built only. One made for the update check is installed and replaces itself |
| macOS Apple silicon | The virtual machine's Metal device | Menu and match |
| macOS Intel | Nothing: GitHub's Intel Macs cannot do WebGL | Starts, has its files, quits. Drawing is not checked |
| Linux tar.gz | SwiftShader | Menu, then a match at low quality |
| Linux AppImage | SwiftShader | Menu only |

Frame rates there say nothing about a real GPU.

`node electron/check-update.mjs /tmp/shots`, after `npx vite build`, packs the game with a server on
this machine and a key made on the spot, and lets it update itself: a good version, one that throws,
one whose page dies, one that hangs, one that needs a newer application. `--installer`, only on a
Windows machine to throw away, goes on to let the installed game replace itself. The workflow runs
it on all three systems. `electron/updater.test.mjs` holds the rest (wrong signature or hash, cut
off, older version, bad names, no network) and runs with `npm test`.

## Updates
Copied from Higher Phase (`tejasnafde/higher-phase`, folder `desktop/`); `electron/updater.mjs` and its
test are the same files, so carry a fix across. Two layers: the **application** (Electron, over
100 MB) changes rarely; the **game** (`dist/`) changes often and comes as one signed file.

| Line on the title page | A press does this |
|---|---|
| A new version is ready. Restart to play it. | Loads the new game in the same window. Without a press it is there at the next start |
| A new version is ready. Restart to install it. | Windows, installed: runs the new installer unseen and opens the game again |
| A new version is out. Open the page to download it. | macOS, Linux or an unpacked zip, when the application itself has to be newer: opens the releases page |

- **When:** at the title page after the start, then every four hours, never in a match. A download
  under way waits while a match is played, and nothing is put in place outside the title page.
  Only players with the same build can share a match, so both have to update.
- **Checked:** `update.json` on the release holds version, sizes and SHA-256 hashes under an Ed25519
  signature. The public key is in the package. Only HTTPS to GitHub, nothing larger than announced,
  nothing older than what was here before. All of it is checked again at every start.
- **Kept:** `updates/` beside `voidstrike.log`, one file for each version, read into memory. The
  version before stays beside it.
- **Going back:** a game that throws, dies or takes three minutes before its title is drawn is put
  aside for good; the last one that worked comes back and says so. The one in the package is the
  last resort. A fixed game needs a new version number.
- **The sign that a game works** is the console line `[vs] first-menu-frame` from `src/main.ts`.
  Shells already out there wait for it: change it only together with a higher `minShell`.
- **Off** while `publicKey` in `electron/updates.json` is empty, and in `npm run desktop:dev`.
  A package made without the key can never update itself.

### The signing key
Once, on the owner's Mac. If it is lost, no application out there takes an update again and everyone
has to download by hand, so keep a copy in a password manager.

1. `node electron/release.mjs key` puts the private half into the login keychain
   (`voidstrike-update-key`) and prints the public half.
2. Put the public half into `electron/updates.json` as `publicKey`, and merge that to `main`.
3. On GitHub, under Settings, Environments, make the environment `release` and let in only tags `v*`
   and branches `release-check/*`. Do this before the first tag: a run would otherwise make it with no
   limits.
4. Hand GitHub the private half without showing it:
   ```
   security find-generic-password -s voidstrike-update-key -w | gh secret set UPDATE_SIGNING_KEY --env release
   ```

Never into a file, a chat or the repository. Only the two jobs that check and sign can read it, and
they run nothing from npm. It has nothing to do with Apple's key below.

### Signing on macOS
A release is signed with the owner's Developer ID Application certificate under the hardened runtime,
with one entitlement (`allow-jit`, which V8 needs), then notarized, stapled and checked with `codesign`
and `spctl` by `electron/sign-mac.mjs`. That runs in a job of its own with Apple's tools and Node alone.
The signed app is then started in jobs that hold no secret. The bundle id is `dev.tn07.voidstrike`
(`appId` in `electron/electron-builder.yml`) and must not change. It needs no registration at Apple.

Six secrets in the environment `release`; a tag without them fails in the first job:

| Secret | What it is |
|---|---|
| `MAC_CSC_LINK` | The certificate with its private key, a `.p12` file in base64 |
| `MAC_CSC_KEY_PASSWORD` | The password of that `.p12` |
| `APPLE_TEAM_ID` | The ten characters of the team |
| `APPLE_API_KEY_P8` | The text of the App Store Connect team API key (`.p8`), for notarizing |
| `APPLE_API_KEY_ID` | The id of that key |
| `APPLE_API_ISSUER` | The issuer id above the list of keys |

1. Set each one from its file or by the prompt, never as an argument, for example
   `base64 -i <certificate>.p12 | gh secret set MAC_CSC_LINK --env release`,
   `gh secret set APPLE_API_KEY_P8 --env release < <key>.p8` and
   `gh secret set MAC_CSC_KEY_PASSWORD --env release`.
2. Try the signing without a release: `git push origin main:release-check/first`. The run signs and starts
   the app and releases nothing. Delete the branch afterwards: `git push origin :release-check/first`.

A run by hand and a build on your own Mac stay signed ad hoc and say so. The signature in the app names
the holder of the certificate, and anyone can read it there.

### Release
1. Set the same new version, three numbers, in `package.json` and `electron/package.json`
   (`npm version 0.2.0 --no-git-tag-version`, then `npm --prefix electron version 0.2.0
   --no-git-tag-version`). The build puts it into `dist/build-info.json`; packaging stops if the three differ.
2. Raise `minShell` in `electron/updates.json` to this version only if the game needs something new
   from `main.mjs`, `preload.cjs` or Electron, or if Electron has a security fix that everyone should
   have. Then everybody downloads the large package.
3. Merge to `main`, then `git tag v0.2.0 && git push origin v0.2.0`.
4. The workflow tests, builds, signs and leaves a **draft** release. Without the key or a secret for
   macOS it stops in the first job.
5. Try the packages from the draft, then press "Publish release", with "Set as the latest release" on
   and "pre-release" off. Now the players get it.

## How the shell works
- **Files:** `app://game/` serves `dist/` from inside the package, or a newer game
  from the updater. From `file://`
  the models could not be fetched, and the game would quietly show its stand-ins.
- **Closed in:** the page has no Node access, cannot open windows or leave
  `app://game/`, and a content policy lets it load nothing from the network. Only
  WebSockets are open, for multiplayer rooms. The shell's one request of its own is for updates. The policy allows `unsafe-eval`
  because three's KTX2 transcoder needs it.
- **Sound** starts without a click. **Frames** follow vsync and do not slow down
  when the window is covered. On a laptop with two GPUs it asks for the fast one;
  if F3 still names the slow one, set it in Windows under Settings, System,
  Display, Graphics.
- **Log and diagnostics:** `voidstrike.log` (and previous launch `voidstrike.prev.log`)
  in `%APPDATA%\Voidstrike` (Windows), `~/Library/Application Support/Voidstrike`
  (macOS), or `~/.config/Voidstrike` (Linux): system, displays, GPU, 10 s frame stats,
  shader compile counts/errors, gamepad connects, page errors, crashes, capped at 1 MB.
  Press `F8` (or Settings -> Diagnostics -> Save report, or Help -> "Save diagnostics report"
  on macOS) to write a single sanitized `voidstrike-report-<date-time>.zip` to the Desktop
  containing `voidstrike.log`, `voidstrike.prev.log`, `report.json`, and `screenshot.png`.
- **Developer debugging:** pass `--debug-port=<n>` (1024..65535) to enable Chromium remote
  debugging on `127.0.0.1` only. Off by default.

## Linux (Ubuntu) notes
- **Two targets:** `AppImage` is the single-file download; `tar.gz` is the
  unpacked fallback for systems without FUSE. Both target `x64`.
- **FUSE on Ubuntu 22.04+:** Ubuntu 22.04 and later omit FUSE 2 by default.
  AppImage testers need `sudo apt install libfuse2t64` (Ubuntu 24.04+) or
  `sudo apt install libfuse2` (Ubuntu 22.04), or they can unpack the `tar.gz`.
- **Ubuntu 24.04 Chromium sandbox (AppArmor):** Ubuntu 24.04 restricts
  unprivileged user namespaces by default (`apparmor_restrict_unprivileged_userns=1`),
  which can stop Chromium's sandbox from starting in an AppImage or unpacked
  `tar.gz`. The shell keeps the OS sandbox enabled by default and does not
  silently pass `--no-sandbox`. Testers can either keep the sandbox enabled in
  the `tar.gz` build (`sudo chown root:root chrome-sandbox && sudo chmod 4755 chrome-sandbox`)
  or opt in to `./Voidstrike-*-linux-x86_64.AppImage --no-sandbox` (logged to
  `voidstrike.log`).
- **Display backend:** The shell keeps Electron's default X11/XWayland backend
  rather than forcing native Wayland, because `requestPointerLock` is more
  reliable under XWayland on Ubuntu GNOME.
- **Launched in CI only:** both packages start on GitHub's Ubuntu machines with
  software drawing. Nobody has played on a Linux desktop with a real GPU yet.

## For the tester
Send the package with its notes: `electron/README-windows.txt` (also inside the
Windows zip), `electron/README-mac.txt`, or `electron/README-linux.txt` (also
inside the Linux tar.gz). In short:

- **Windows, SmartScreen:** "Windows protected your PC" with an unknown publisher
  appears because the build is unsigned. Click "More info", then "Run anyway".
- **macOS, first start:** a signed release asks once whether to open it. A test build made by hand
  is not signed: up to macOS 14, right-click the app, Open, Open. From
  macOS 15, start it once, then System Settings, Privacy & Security, "Open Anyway".
- **macOS says the app is damaged:** a zip sent over chat carries a quarantine
  mark. Run `xattr -dr com.apple.quarantine <path to Voidstrike.app>`.
- **Linux (Ubuntu):** `chmod +x Voidstrike-*-linux-x86_64.AppImage` and run it
  (Ubuntu 22.04+ needs `libfuse2` / `libfuse2t64`), or unpack the `.tar.gz` and
  run `./voidstrike`. On Ubuntu 24.04 AppArmor may require configuring
  `chrome-sandbox` (`tar.gz`) or passing `--no-sandbox`; see `electron/README-linux.txt`.
- **A match:** "Fly solo", "Launch", then click once to give the game the mouse.

| Action | Keyboard and mouse | Xbox (PlayStation) |
|---|---|---|
| Steer | Mouse or arrow keys | Right stick |
| Throttle, roll | W / S, A / D | Left stick |
| Guns, missile | Left click or F, right click or G | RT, LT (R2, L2) |
| Next target | T | X (Square) |
| Stop turning | Middle click or C | Let go of the stick |
| Boost, brake | Shift, Space | A, B (Cross, Circle) |
| Evade | Q / E | LB / RB (L1 / R1) |
| Scoreboard, pause | Tab, Esc | View, Menu (Create, Options) |
| Full screen or window (starts in full screen, remembers the last choice) | Settings, Display; F11 or Alt+Enter; Ctrl+Cmd+F on a Mac | Settings, Display |
| Fps and GPU name | F3 | - |
| Save diagnostics report zip | F8 | - |

- **Send back:** press `F8` to save `voidstrike-report-<date-time>.zip` to your Desktop
  (includes the screenshot, logs, and GPU/WebGL report) and send that zip back, along
  with any crash notes and whether sound and a controller worked.
