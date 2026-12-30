# Voidstrike: open items

Things decided to do later, and known issues nobody is working on. Remove a line
when it is done. Work in progress lives in branches, not here.

## Before a wider release

- Sign the packages. Windows SmartScreen and macOS Gatekeeper warn on the unsigned
  builds.
- Sign and notarize the macOS app (owner, 2026-12-30: wanted, an Apple developer account
  exists). Higher Phase has `sign-mac.mjs` for this; it needs six secrets in a GitHub
  environment.
- Distribution (owner, 2026-12-30, paused): a page on itch.io, and apply to GOG later.
  Releases are on GitHub today. The owner creates the accounts; upload keys come through
  the secret prompt, never chat.

## Planned: self-updating

A shared updater for Electron exists in the Higher Phase project (public repo
tejasnafde/higher-phase, branch `build`, commit 6604832, folder `desktop/`, steps in
`desktop/README.md`). Copy it; do not build a second one. Reported checked there: 13 of 13
checks in packaged apps on macOS arm64 and Windows. Not yet checked there: a download from
a real GitHub release, Intel Macs, SmartScreen. Owner decisions before it goes in: making
the signing key (one per game, never shared; if it is lost no installed copy can update
again, and a package built without a public key can never update itself), tagging and
releasing, and a GitHub environment for macOS signing. Keep Voidstrike ready for it:

- The shell serves the game from one folder (`dist` in `electron/main.mjs`, behind
  `app://game/`). Keep it that way, so the folder can later point at a downloaded
  bundle outside the package. Nothing in the game may assume it lives inside the package.
- One version number that the game and the shell both read. Today `package.json` and
  `electron/package.json` each say 0.1.0 and `dist/build-info.json` holds the commit.
  Put the version in `build-info.json` when the updater arrives.
- The sim uses its own maths (`src/shared/dmath.ts`) so a match is identical on every
  machine and engine version; the gate checks one baseline on Linux x64, Linux arm64 and
  Windows. Measured 2026-12-29 with `dev/mathprobe.mjs`: the engine's `Math.sin`, `cos`,
  `atan2`, `acos`, `asin` and `exp` differ between Node 24 on x64 and arm64, and between
  Node 24 and Electron 45, so players on different shell versions would otherwise drift.
  An update must still not mix game bundles of different versions in one match: PROTOCOL
  covers this.

## Known issues

- Carrier hull edges are sharp and the plating repeats.
- Equipment bays look like a maze close up, and pilots are simple shapes.
- The HUD hides a target marker behind a carrier using the old simple boxes, while the sim's
  collision and line of sight now follow the hull (`src/shared/carrierHull.ts`). Make the HUD
  use the same shape. Ships still pass through generators, turrets and engine nozzles.
- The camera can clip through the wall inside the station tunnel.
- HUD labels are thin at small sizes.
- Painted edges on ships are slightly jagged close up since texture compression.

## Never tested

- A real Intel Mac, Linux on a real GPU (CI only starts the packages, with
  software drawing), installing with the Windows setup.exe, and a match between two machines over a
  real network.
