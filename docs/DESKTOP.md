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
and starts each package except the Windows installer (see "Check a package").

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
| Windows setup.exe | - | Built only, never installed |
| macOS Apple silicon | The virtual machine's Metal device | Menu and match |
| macOS Intel | Nothing: GitHub's Intel Macs cannot do WebGL | Starts, has its files, quits. Drawing is not checked |
| Linux tar.gz | SwiftShader | Menu, then a match at low quality |
| Linux AppImage | SwiftShader | Menu only |

Frame rates there say nothing about a real GPU.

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
- **macOS, first start:** up to macOS 14, right-click the app, Open, Open. From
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
| Boost, brake | Shift, Space | A, B (Cross, Circle) |
| Evade | Q / E | LB / RB (L1 / R1) |
| Scoreboard, pause | Tab, Esc | View, Menu (Create, Options) |
| Full screen or window (starts in full screen, remembers the last choice) | Settings, Display; F11 or Alt+Enter; Ctrl+Cmd+F on a Mac | Settings, Display |
| Fps and GPU name | F3 | - |
| Save diagnostics report zip | F8 | - |

- **Send back:** press `F8` to save `voidstrike-report-<date-time>.zip` to your Desktop
  (includes the screenshot, logs, and GPU/WebGL report) and send that zip back, along
  with any crash notes and whether sound and a controller worked.
