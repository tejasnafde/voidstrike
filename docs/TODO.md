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

## Self-updating: what is left

It is built and switched off (`docs/DESKTOP.md`, "Updates").

- The signing key is not made yet, and the GitHub environment `release` does not exist. Copies
  packaged before the key is in `electron/updates.json` can never update themselves.
- macOS signing is not built in (see above). A new application is downloaded by hand on a Mac; new
  game files need no certificate.
- Never tried against a real GitHub release: only against a server on the same machine.
- The sim uses its own maths (`src/shared/dmath.ts`) because the engine's `Math.sin`, `cos`, `atan2`,
  `acos`, `asin` and `exp` differ between Node 24 on x64 and arm64, and between Node 24 and
  Electron 45 (measured 2026-12-29 with `dev/mathprobe.mjs`). An update can put the same game on
  different Electron versions, so keep it that way.

## Known issues

- Carrier hull edges are sharp and the plating repeats.
- Equipment bays look like a maze close up, and pilots are simple shapes.
- The HUD hides a target marker behind a carrier using the old simple boxes, while the sim's
  collision and line of sight now follow the hull (`src/shared/carrierHull.ts`). Make the HUD
  use the same shape. Ships still pass through generators, turrets and engine nozzles.
- The camera can clip through the wall inside the station tunnel.
- If a ship texture fails to load, the hull shader does not compile (`vMapUv` is used in
  `hull.ts` without checking for a map), the menu falls back to the plain ship, and the match
  is not ready after 90 seconds. Seen 2026-12-30 while taking README pictures.
- At launch the "Flagship" label and the locked "Shield generator" label are drawn over each
  other, the orange damage arc covers the Shield number, and HUD text is hard to read over
  the bright moon.
- `assets/blender/shoot.mjs` and `shoot-game.mjs` get 403 for the texture decoder when run in
  a worktree whose `node_modules` is a link; `dev/readme-shots.mjs` has the fix
  (`server.fs.allow` with the real path).
- HUD labels are thin at small sizes.
- Painted edges on ships are slightly jagged close up since texture compression.

## Never tested

- A real Intel Mac, Linux on a real GPU (CI only starts the packages, with
  software drawing), installing with the Windows setup.exe by hand, and a match between two machines over a
  real network.
