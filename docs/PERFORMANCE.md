# Performance

## Budget
At high quality, 1440x900, on the M1 Air:

| | Budget | Now |
|---|---|---|
| Frame, cap off | 8 ms | 6.4 to 7.7 ms |
| Triangles drawn, shadows included | 1.0M, 1.5M close to the moon | 0.5M to 0.9M, 1.34M |
| Draw calls | 200 | 45 to 220 |
| Longest frame in a match | 50 ms | under 34 ms |
| JS heap | 220 MB | 180 to 216 MB |
| Models on disk | 28 MB | 28 MB |

## Before and after
Measured on 2026-12-27 on an 8 GB M1 Air shared with other work, 1-minute load 2 to 5 at the
start of each run. "Before" is commit `e473e85`.

**Freezes** (`hitch.mjs`, 1280x720, profiler off, frames that took over 34 ms or 20 ms of JS):

| | Before | After |
|---|---|---|
| Match, 52 s, shaders cached | 5 slow frames, worst 347 ms | none |
| Match, 40 s, shaders not cached (`COLD=1`) | 7 slow frames, worst 4.1 s | 1, of 21 ms |
| First paint, cached / not cached | 1.26 s / 4.2 s | 0.24 s / 0.6 s |
| Ready for a match without a stall, cached / not cached | never | 5.3 s / 9.6 s |

**Frame time** (`views.mjs`, high, median ms, two runs each):

| View | Before | Culling and warm-up | Plus packed HDR | Triangles before | Triangles after |
|---|---|---|---|---|---|
| carrier | 8.7, 8.9 | 8.5, 8.6 | 7.7, 7.3 | 966k | 766k |
| arena | 8.1, 8.2 | 8.2, 8.1 | 6.9, 7.1 | 1,019k | 736k |
| rocks | 7.8, 7.7 | 7.8, 7.6 | 6.4, 6.4 | 748k | 515k |
| moon | 8.2, 8.3 | 8.2, 8.3 | 7.0, 7.0 | 2,087k | 1,344k |

The frame is bound by pixels here: the same views take 3.1 to 3.9 ms at 480x300. So fewer
triangles gave no measurable time on this GPU, and halving the bytes per pixel did. The
triangle cuts stay because they clearly remove work, which should matter more on weaker GPUs.

**Tiers** (median ms, one run each):

| Tier | Before | After |
|---|---|---|
| high | 7.7 to 8.9 | 6.4 to 7.7 |
| medium | 6.1 to 6.7 | 5.0 to 6.0 |
| low | 3.8 to 4.1 | 3.7 to 4.3 |

Low is no faster than before on this Mac, though it draws 19 to 58% fewer triangles.

## What is left
- **Stalls while the menu loads.** Until a match is ready the menu can still hitch: up to
  about 300 ms with cached shaders, about 400 ms without. Launching before then moves the rest
  of that work into the match.
- **Download.** The carriers are 9.8 and 11.6 MB, but gzip to 2.6 and 2.9 MB, so any
  compressed installer or server already saves most of it. Meshopt (`gltfpack`) would shrink
  them without gzip; it is not installed here. three ships the decoder.
- **Texture memory.** Ship and carrier textures take about 152 MB decoded. KTX2 would cut
  that about four times; it needs `toktx` or `basisu`, which are not installed.
- **One bundle.** The script is about 316 kB gzipped and the title paints in 0.24 s, so it was not split.
- **Not tested:** an integrated Intel GPU, Windows, and changing quality in the middle of a match.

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
- **HDR frame.** The scene and bloom targets are R11F_G11F_B10F, 4 bytes a pixel, with no
  alpha: do not write a blend that reads the frame's alpha.
- **Governor.** It scales the internal picture, never the canvas: resizing a canvas blocks
  for 50 to 130 ms. After a climb that did not hold it waits longer before the next.

## Probes
Build once, then run one probe at a time. They need a Chromium: set `CHROMIUM` to its
binary if it is not `/Applications/Chromium.app`.

```
npx vite build --minify false --outDir /tmp/vs-perf/dist --emptyOutDir
node dev/perf/hitch.mjs /tmp/vs-perf/dist 52   # slow frames in menu and match, and what caused them
node dev/perf/views.mjs /tmp/vs-perf/dist      # frame cost from four fixed views: use this to compare builds
node dev/perf/perf.mjs /tmp/vs-perf/dist       # frame times without the frame cap, CPU profile, heap
node dev/perf/tris.mjs /tmp/vs-perf/dist       # heaviest meshes
```

`views.mjs` pins the resolution (`GOVERN=1` lets the governor run) and takes `SHOTS=<prefix>`
for pictures and `SIZE=480x300` to tell pixel cost from the rest. `perf.mjs` flies a real
battle, which differs each time. For `hitch.mjs`, `PROFILE=0` leaves the CPU profiler off
(starting it costs 80 to 100 ms at launch) and `COLD=1` defeats the shader cache.

`QUALITY=low` (or `medium`) before a probe picks the tier. `hitch.mjs` forces the rare events
from 24 s on: every effect, a skim over the moon, a carrier breaking up and the next match.
Its `busy` lines name what ran in each long frame. A line whose self time sits in a trivial
function (`getGamepads`, `setFromEuler`) is the system pausing the browser, not our code.

The first run after a shader changes is much slower than the next, because macOS caches
compiled shaders. That first run is what a new player gets.
