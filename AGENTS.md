# Voidstrike: rules for agents

A 5v5 space fighter combat game (humans plus bots, at most 10 humans in a
lobby), peer-to-peer, with controller support. Ships as a desktop app for
Windows and macOS; the same build runs in a browser for debugging.
Read `docs/ARCHITECTURE.md` before you write code.

## Hard rules
- **Original universe only.** The feel is inspired by classic space dogfight
  games, but never use names, ship designs, logos, sounds or text from Star Wars
  or any other franchise. Factions are Helios Vanguard and Umbra Syndicate.
- **Assets are built here or are CC0** (owner decision, 2026-12-26). Sounds,
  music, effects and the environment are generated in code (shaders, canvas
  textures, WebAudio). Ship and capital ship models may be built by Blender
  Python scripts kept in `assets/blender/` and exported to glTF in
  `public/models/`: the script is the source, the `.glb` is its committed
  output. Texture files are allowed only when CC0 (for example Poly Haven),
  each listed in `THIRD-PARTY.md` with its source URL. Nothing else is
  downloaded, and nothing enters the repo without a licence that allows
  redistribution: a download link is not a licence.
- **Stay in your module.** Each folder under `src/` has one owner. Import
  siblings only through `src/shared/types.ts` and the factory each `index.ts`
  exports. `src/main.ts` belongs to the integrator.
- **Contracts:** additive edits to `src/shared/types.ts` and `constants.ts` are
  fine (optional fields, new event variants). For a rename or removal, do not
  edit: describe it in your report.
- `src/sim` is deterministic: no `Math.random()`, no `Date`, no DOM, no timers.
- No em dashes (U+2014) and no emoji anywhere: code, comments, UI copy, commits.
- No work or employer data in this repo. Commit only as the repo's configured
  git identity. Never use `--no-verify`. Merge, never rebase.

## This machine
- 8 GB RAM and many agents at once. Run `npm test` (already `--maxWorkers=2`),
  never a watch mode. Do not leave `vite` dev servers or browsers running:
  start one, check, stop it. One Playwright screenshot run at a time.
- Shell is zsh on macOS: no `timeout` (use `gtimeout`), quote globs, BSD sed.

## Gate before you report
`npm run typecheck && npm test && npx vite build` must pass. For visual work,
take a Playwright screenshot and look at it; a build that compiles is not proof
that it looks right. Say plainly what you did not check.
