# Building a place

Every game mode must work in every place. A place is data plus a few pure functions of the
match clock (`src/shared/places/types.ts`) and a scene (`src/render/places/types.ts`). Nothing
in the sim, the bots, the HUD or the renderer may ask for a place by name.

## Files of one place, and nobody else edits them
| Path | What |
|---|---|
| `src/shared/places/<id>.ts` | exports `place: Place`: berths, solids, hazard, routes, cover |
| `src/render/places/<id>/` | `index.ts` exports `build: BuildPlace`; shaders and helpers beside it |
| `src/audio/places/<id>.ts` | the sound bed and the hazard's sounds, synthesised |
| `assets/blender/places/<id>.py` | model script, when models are built in Blender |
| `public/models/place-<id>.glb` | its packed output |
| `tests/places/<id>.test.ts` | layout and hazard tests |

Shared files (`types.ts`, the registries `src/shared/places/index.ts` and
`src/render/places/index.ts`) belong to the engine job; a place adds only its own line to a registry.

## Rules
- Clean-room, original designs. No names, shapes, text or sounds from any franchise.
- Code-built or Blender-built models; CC0 textures only, listed in `THIRD-PARTY.md`.
- Sim side is deterministic: `src/shared/dmath.ts`, no `Math.random`, `Date` or DOM.
- What you see is what you hit: drawn surface and collider agree within 3 m near routes, 10 m elsewhere.
- Fair: mirrored, or the same after half a turn. Berths 7 to 8 km apart, battle zone 10 to 14 km across.
- Budget for the whole frame with ten ships and two carriers: 200 draw calls, 1.0 million triangles.
  A place may use 120 draws and 650 thousand triangles at the worst camera spot. Instance and use distance levels.
- Detail must hold up from 30 m away at boost: edges with bevels, panel lines, wear, normal maps
  or shader detail at two scales, lamps and windows with believable size. Large smooth faces look unfinished.
- Team colours must stay readable: never fill the screen with saturated red or blue behind ships.
- `mild` never kills a ship with a full shield. Give at least 3 s of warning that can be seen and heard.

## Order of work
1. Layout, routes, hazard and their tests. 2. Models and scene. 3. Sound. 4. Tuning with bots in all modes.
The long mission routes come later: leave room for them, do not build them.

## Heavy work runs on GitHub, never on the Mac
- Tests: `gh workflow run test.yml --ref <branch>`.
- Pictures: entries in `dev/shots.json`, then a push whose last commit message holds `[shots]`.
- Blender: a push whose last commit message holds `[models]` builds every script in
  `assets/blender/places/` that differs from `main` and packs it; artifact `models`.
  Scripts run as `blender -b -P <script>` and write `$VOIDSTRIKE_RAW/place-<id>.glb`.
