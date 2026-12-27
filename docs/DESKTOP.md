# Desktop app

An Electron shell in `electron/` shows the built game from its own files. It
needs no network for a solo match. It is a separate npm package, so work on the
game never downloads Electron.

## Build
```
npm ci
npm run desktop:install     # once: Electron and the packager, about 400 MB
npm run desktop:dev         # build the game and open it in the shell
npm run desktop:mac         # macOS, Apple silicon
npm run desktop:win         # Windows x64, also works from macOS
```
Packages land in `release/`, which git ignores:

| File | What it is |
|---|---|
| `Voidstrike-<version>-win-x64.zip` | Unpack and run. The one to send to a tester |
| `Voidstrike-<version>-win-x64-setup.exe` | Installer for one user, no admin rights |
| `Voidstrike-<version>-mac-arm64.zip` | `Voidstrike.app` |

`.github/workflows/desktop.yml` builds both on their own systems. It runs only
by hand (workflow_dispatch) or for a `v*` tag, and keeps the files as artifacts.

## Check a package
```
npm --prefix electron run check -- "$PWD/release/mac-arm64/Voidstrike.app/Contents/MacOS/Voidstrike" /tmp/shots
```
It starts the packaged app with a fresh profile, plays 30 s against bots and
fails on a console error, a failed request, silent audio, or stand-in ships in
place of the `.glb` models. It also takes screenshots: look at them.

## How the shell works
- **Files:** `app://game/` serves `dist/` from inside the package. From `file://`
  the models could not be fetched, and the game would quietly show its stand-ins.
- **Closed in:** the page has no Node access, cannot open windows or leave
  `app://game/`, and a content policy lets it load nothing from the network. Only
  WebSockets are open, for multiplayer rooms. The policy allows `unsafe-eval`
  because three's KTX2 transcoder needs it.
- **Sound** starts without a click. **Frames** follow vsync and do not slow down
  when the window is covered. On a laptop with two GPUs it asks for the fast one;
  if F3 still names the slow one, set it in Windows under Settings, System,
  Display, Graphics.
- **Log:** `voidstrike.log` in `%APPDATA%\Voidstrike` or
  `~/Library/Application Support/Voidstrike`: system, GPU, page errors, crashes.
  It starts fresh at each launch.

## For the tester
Send the zip. `electron/README.txt` goes inside it and holds the tester's notes:
starting the game, the controls, and what to send back. In short:

- **SmartScreen:** Windows says "Windows protected your PC" with an unknown
  publisher, because the build is unsigned. Click "More info", then "Run anyway".
- **A match:** "Fly solo", "Launch", then click once to give the game the mouse.
  Mouse steers, W / S throttle, A / D roll, left click guns, right click missile,
  T next target, Shift boost, Space brake, Q / E evade, Tab scoreboard, Esc menu.
  F11 or Alt+Enter is full screen.
- **Send back:** a screenshot of a fight with F3 on (fps, worst frame, GPU model),
  any crash, whether sound and a controller worked, and `voidstrike.log`.

**On a Mac:** the app has no Developer ID, so macOS blocks a downloaded copy the
first time. Open it once, then allow it under System Settings, Privacy & Security,
"Open Anyway".
