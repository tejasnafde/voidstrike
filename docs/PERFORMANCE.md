# Performance

NUMBERS

## How it works
- **Loading in steps.** `assemble()` in `src/render/index.ts` builds the world between
  frames: bake shaders compile in the background first, then sky, moon, station, rocks
  and the menu bay, one piece a frame. The title text is on screen from the first frame.
- **Warm-up.** Once the menu shows, `warmUp()` makes a match ready, a share each frame
  (`src/render/warm.ts`): it uploads model textures, builds the ships and carriers of a
  usual match (`Fleet.stock`), compiles every shader in the background, then draws each
  mesh once off screen, because drivers finish a pipeline only at its first draw. If the
  pilot launches sooner, the rest carries on during the match.
- **A new effect or mesh** in the match scene is picked up by itself, also when hidden.
  Do not create materials, textures or lights during a match: the number of lights is
  part of every shader, so one more light recompiles them all.
- **Shadows.** Give a caster `castShadow(mesh)` from `src/render/shadow.ts`, not
  `mesh.castShadow = true`. three picks one shared depth shader by draw order, so a new
  view could compile a new one in the middle of a fight.
- **Matrices.** `settle(object)` for scenery that never moves, `Still` for groups that are
  hidden or stand still for long.
- **Memory.** Model vertex data and decoded pictures are dropped from main memory once the
  GPU has them. Code that reads a model's vertices later finds `array === null`; only the
  `lod1` positions are kept. A lost WebGL context cannot be restored from memory; the baked
  sky and moon could not be either before this.
- **Governor.** It scales the internal picture, never the canvas: resizing a canvas blocks
  for 50 to 130 ms. After a climb that did not hold it waits longer before the next.

## Probes
Build once, then run one probe at a time. They need a Chromium: set `CHROMIUM` to its
binary if it is not `/Applications/Chromium.app`.

```
npx vite build --minify false --outDir /tmp/vs-perf/dist --emptyOutDir
node dev/perf/hitch.mjs /tmp/vs-perf/dist 52   # slow frames in menu and match, and what caused them
node dev/perf/perf.mjs /tmp/vs-perf/dist       # frame times without the frame cap, CPU profile, heap
node dev/perf/tris.mjs /tmp/vs-perf/dist       # heaviest meshes
```

`QUALITY=low` (or `medium`) before a probe picks the tier. `hitch.mjs` forces the rare events
from 24 s on: every effect, a skim over the moon, a carrier breaking up and the next match.
Its `busy` lines name what ran in each long frame. A line whose self time sits in a trivial
function (`getGamepads`, `setFromEuler`) is the system pausing the browser, not our code.

The first run after a shader changes is much slower than the next, because macOS caches
compiled shaders. That first run is what a new player gets.
