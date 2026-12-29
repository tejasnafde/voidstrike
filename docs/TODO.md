# Voidstrike: open items

Things decided to do later, and known issues nobody is working on. Remove a line
when it is done. Work in progress lives in branches, not here.

## Before a wider release

- **Controller rebind screen** (owner, 2026-12-28). A pad that does not report the
  standard layout gets its buttons wrong, and a tester has no fix. The owner's own
  cheap pad (HID vendor 0079, product 0006) is handled outside the game by the
  separate `bloodmap` remapper, so this is not needed for his testing. Friends will
  not have `bloodmap` or its driver. Add a rebind screen in settings (per pad,
  saved, with a reset) before the build goes to more people.
- Sign the packages. Windows SmartScreen and macOS Gatekeeper warn on the unsigned
  builds.
- Arrow-key steering as a fallback for players with no mouse.

## Planned: self-updating

A shared updater for Electron is being built in the Higher Phase project. Wait for it;
do not build a second one. Keep Voidstrike ready for it:

- The shell serves the game from one folder (`dist` in `electron/main.mjs`, behind
  `app://game/`). Keep it that way, so the folder can later point at a downloaded
  bundle outside the package. Nothing in the game may assume it lives inside the package.
- One version number that the game and the shell both read. Today `package.json` and
  `electron/package.json` each say 0.1.0 and `dist/build-info.json` holds the commit.
  Put the version in `build-info.json` when the updater arrives.
- The sim gives different results on arm64 and x64 (see `tests/sim/match.test.ts`). An
  update must not mix game bundles of different versions in one match: PROTOCOL covers this.

## Known issues

- The sim is repeatable on one kind of machine but not across them: the same seed gives a
  different match on macOS arm64, Linux x64 and Linux arm64 (found 2026-12-29).
  Cause, measured with `dev/mathprobe.mjs` (workflow "Math probe") on Node 24:
  `Math.sin`, `cos`, `acos`, `asin` and `exp` give one set of results on x64 (Linux and
  Windows agree) and another on arm64 (macOS and Linux agree); `Math.atan2` gives a third
  result on Linux arm64. Plain arithmetic, `sqrt` and `hypot` are identical everywhere.
  Not measured: Electron's own engine, which is what the game ships with.
  The host decides the match, so play still works; a client on the other chip type predicts
  slightly wrong and gets corrected. Root fix: the sim's own sin, cos, atan2, acos, asin
  and exp, built only from + - * / and sqrt, then record the baseline again and check that
  all machines give the same hash.
- Carrier hull edges are sharp and the plating repeats.
- Equipment bays look like a maze close up, and pilots are simple shapes.
- Carrier collision boxes are squarer than the tapered wings, so a ship can hit
  empty space near a wing tip.
- The camera can clip through the wall inside the station tunnel.
- HUD labels are thin at small sizes.
- Painted edges on ships are slightly jagged close up since texture compression.

## Never tested

- A real controller, a real Intel Mac, Linux on a real GPU (CI only starts the packages, with
  software drawing), installing with the Windows setup.exe, and a match between two machines over a
  real network.
- The signaling Worker has never been deployed.
