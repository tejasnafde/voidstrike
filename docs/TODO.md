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
- Replace the default Electron icon.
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
  different match on macOS arm64, Linux x64 and Linux arm64 (found 2026-12-29 by running
  `tests/sim/match.test.ts` on GitHub). The likely cause is `Math.sin`, `cos`, `atan2`, `acos`,
  `asin`, `exp` and `hypot` in `src/sim`, which differ in the last bit between builds of the
  JavaScript engine. The host decides the match, so play still works; clients predict slightly
  wrong and get corrected. Root fix: the sim's own versions of those functions, built only
  from + - * / and sqrt, then record the baseline again and compare all three machines.
- Carrier hull edges are sharp and the plating repeats.
- Equipment bays look like a maze close up, and pilots are simple shapes.
- Carrier collision boxes are squarer than the tapered wings, so a ship can hit
  empty space near a wing tip.
- The camera can clip through the wall inside the station tunnel.
- HUD labels are thin at small sizes.
- Painted edges on ships are slightly jagged close up since texture compression.

## Never tested

- A real controller, an Intel Mac, Linux, and a match between two machines over a
  real network.
- The signaling Worker has never been deployed.
