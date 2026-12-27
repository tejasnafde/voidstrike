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
```
Packages land in `release/`, which git ignores:

| File | What it is |
|---|---|
| `Voidstrike-<version>-win-x64.zip` | Unpack and run. The one to send to a tester |
| `Voidstrike-<version>-win-x64-setup.exe` | Installer for one user, no admin rights |
| `Voidstrike-<version>-mac-arm64.zip` | `Voidstrike.app` for Apple silicon |
| `Voidstrike-<version>-mac-x64.zip` | `Voidstrike.app` for Intel Macs |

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
Send the zip with its notes: `electron/README-windows.txt` (also inside the
Windows zip) or `electron/README-mac.txt`. In short:

- **Windows, SmartScreen:** "Windows protected your PC" with an unknown publisher
  appears because the build is unsigned. Click "More info", then "Run anyway".
- **macOS, first start:** up to macOS 14, right-click the app, Open, Open. From
  macOS 15, start it once, then System Settings, Privacy & Security, "Open Anyway".
- **macOS says the app is damaged:** a zip sent over chat carries a quarantine
  mark. Run `xattr -dr com.apple.quarantine <path to Voidstrike.app>`.
- **A match:** "Fly solo", "Launch", then click once to give the game the mouse.

| Action | Keyboard and mouse | Xbox (PlayStation) |
|---|---|---|
| Steer | Mouse | Right stick |
| Throttle, roll | W / S, A / D | Left stick |
| Guns, missile | Left click, right click | RT, LT (R2, L2) |
| Next target | T | X (Square) |
| Boost, brake | Shift, Space | A, B (Cross, Circle) |
| Evade | Q / E | LB / RB (L1 / R1) |
| Scoreboard, pause | Tab, Esc | View, Menu (Create, Options) |
| Full screen | F11 or Alt+Enter; Ctrl+Cmd+F on a Mac | - |
| Fps and GPU name | F3 | - |

- **Send back:** a screenshot of a fight with F3 on (fps, worst frame, GPU model),
  any crash, whether sound and a controller worked, and `voidstrike.log`.
