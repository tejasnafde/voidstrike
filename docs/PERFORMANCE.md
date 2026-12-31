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
| Longest frame at the menu, shaders cached | 50 ms | 41 to 83 ms with sound |
| Models on disk | 14 MB | 13.5 MB |
| Model textures on the GPU | 60 MB | about 34 MB on a Mac (computed) |

## Third pass: first launch, sound, draw calls
Measured on 2026-12-28 on the same M1 Air. "Before" is commit `8c0a52c`, "after" the end of this
pass unless a line says otherwise. Old and new took turns; the 1-minute load is in brackets.

**Longest frame at the menu** (`hitch.mjs`, `PROFILE=0`, 1280x720):

| | Before | After |
|---|---|---|
| Sound on, shaders cached | 117, 150, 167 ms (3.4 to 4.3) | 41, 43, 43, 50, 67, 83 ms (3.7 to 5.8) |
| The same, frames over 50 ms | 6, 4, 3 | 0, 0, 0, 0, 1, 1 |
| First launch (`COLD=1 NOAUDIO=1`) | 333, 324, 302 ms (2.7 to 4.2) | 184, 167, 217 ms (4.8 to 5.1) |
| The same, frames over 50 ms | 16, 15, 14 | 7, 6, 8 |
| Ready for a match, cached / first launch | 6.0 to 6.3 s / 9.5 to 10.0 s | 4.6 to 6.1 s / 8.2 to 8.9 s |
| Bay on screen, shaders cached | 2.2 s, commit `a1d2421` | 1.0 to 1.3 s |

The six runs with sound are three each of two builds just before the last commit: one still made the
plain menu at every start, the other began each bake with smaller strips.

First launch misses its target of 100 ms. Commit `85029b1` reached 90 to 101 ms, but showed the
bay only after the moon, station and rocks. Now the bay comes first, and one gap is left where the
moon is first drawn, very likely the driver finishing that shader. Smaller strips did not help.

**The sounds are the same.** `sounds.mjs` compares all 143 buffers of the two builds. The
largest difference is -113 dB; two runs of the old build differ by -114 dB. Only the timing of
the work changed.

**WebGL calls a frame** (`calls.mjs`, load 3.8 to 3.9). On Windows each call goes through
Direct3D, so the number of calls times the frame rate is what loads the processor there:

| | Draws | All calls | Render targets bound | Programs alive |
|---|---|---|---|---|
| Menu, before / after | 27 / 23 | 318 / 296 | 19 / 17 | 49 / 41 |
| Match, carrier view | 166 / 99 | 1,021 / 787 | 19 / 19 | 49 / 41 |
| Match, arena | 166 / 117 | 1,103 / 912 | 19 / 19 | 49 / 41 |

Programs linked by "match ready" at high: 57 before, 55 after, 11 and 4 of them in mid-draw
(`programs.mjs`, commit `2611c8c`; the plain menu's two are no longer made in a normal launch).

**Frame time did not improve on this Mac** (`views.mjs`, 1440x900, median ms, commit `2611c8c`,
load 3.3 to 5.8):

| View | High, before | High, after | Medium, before | Medium, after | Low, before | Low, after |
|---|---|---|---|---|---|---|
| carrier | 7.4, 7.8 | 8.0, 7.3 | 5.7, 5.7 | 7.2, 6.2 | 3.5, 4.3 | 3.7, 4.0 |
| arena | 6.9, 7.1 | 7.5, 7.3 | 5.6, 5.5 | 7.9, 6.2 | 4.0, 4.6 | 3.6, 4.7 |
| rocks | 6.5, 6.3 | 6.4, 6.3 | 5.0, 4.9 | 6.1, 5.0 | 2.6, 3.0 | 2.9, 3.6 |
| moon | 7.0, 7.4 | 7.3, 7.0 | 5.4, 5.6 | 6.7, 5.8 | 3.0, 3.0 | 3.0, 3.5 |

Medium is slower in every pair, by 0.1 to 2.3 ms. The cause is not known.

## Second pass: menu, low tier, size
Measured on 2026-12-27 on the same M1 Air. "Before" is commit `d4df9e9`. Load is the 1-minute
load at the start of the run.

**Menu** (`hitch.mjs`, `PROFILE=0`, 1280x720, longest frame and frames over 50 ms):

| | Before | After |
|---|---|---|
| Shaders cached, `NOAUDIO=1` | 317 ms, 4 over (load 3.8) | 35 to 43 ms, none over, 7 runs (load 2 to 3.4) |
| Shaders cached, with sound | 318 ms, 7 over (load 4.4) | 117 ms, 3 over (load 2) |
| Shaders not cached (`COLD=1`), `NOAUDIO=1` | 731 ms, 24 over | 320 ms, 16 over |
| Ready for a match, cached / not cached | 5.1 to 5.8 s / 11.6 s | 5.5 to 5.9 s / 10.5 s |
| Launch about 2.5 s in (`EARLY=1`), longest frame in the match | under 50 ms, after 335 ms in the menu | 60 ms in one run, under 50 ms in the other |

A 52 s match with every rare effect still has no slow frame (load 3.4).

**Tiers** (`views.mjs`, 1440x900, median ms):

| View | Low, three runs | Medium, three runs | Less, per pair |
|---|---|---|---|
| carrier | 3.9, 4.0, 4.1 | 6.8, 8.0, 8.1 | 43 to 50% |
| arena | 4.0, 4.3, 4.4 | 6.9, 7.5, 8.2 | 42 to 46% |
| rocks | 3.2, 3.6, 3.8 | 6.3, 6.7, 7.0 | 46 to 49% |
| moon | 3.6, 3.7, 3.9 | 7.1, 7.7, 7.9 | 49 to 52% |

Low and medium took turns, load 4.7 to 5.5. This Mac's speed drifts, so compare only runs that
took turns: in a faster spell medium took 4.5 to 5.8 ms, and against that low is about 30% cheaper.
Old and new build in turns (load 2.8 to 11, the high and low runs above 6):

| Tier | Before | After |
|---|---|---|
| high | 6.7 to 8.0 | 6.5 to 7.5 |
| medium | 5.0 to 6.1 | 4.5 to 5.8 |
| low, one run each | 4.1 to 5.1 | 3.5 to 3.9 |

What low draws, against medium:

| | Low | Medium |
|---|---|---|
| Picture shaded | 1152x720 | 1440x900 |
| Draw calls (carrier, arena, rocks, moon) | 106, 136, 42, 28 | 166, 172, 65, 45 |
| Triangles | 326k, 307k, 125k, 274k | 583k, 562k, 314k, 753k |
| Planet map, width | 2048 | 3072 |

Low also leaves the finest layers out of the moon and rock shaders (`plain` in `quality.ts`).
In a 480x300 window it still takes 1.6 to 3.1 ms, so about a third to a half of a low frame is pixels.

**Size:**

| | Before | After |
|---|---|---|
| `public/models` | 28 MB | 12.7 MB |
| Helios / Umbra carrier | 9.8 / 11.6 MB | 3.2 / 3.5 MB |
| Each fighter | 1.2 to 1.5 MB | 0.9 to 1.0 MB |
| Model textures on the GPU, mips included | 213 MB | 27 MB (ETC2) |
| Model geometry on the GPU | 24.8 MB | 21.3 MB |
| Main script, minified / gzip | 1,065 / 316 kB | 1,026 / 305 kB |

GPU sizes are computed from formats and sizes, not read from the driver. The 152 MB in older
notes left out the mips. On Windows the same files probably become BC7, about 54 MB. The
model loaders are scripts of their own now (172 kB, plus a 585 kB transcoder), fetched after the
title starts, so the total script download grew while the first part shrank.

## First pass, before and after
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
- **First launch.** The driver finishes a shader at its first draw and blocks for up to 217 ms
  here. Direct3D compiles slower still.
- **Medium frame time**, see the third pass.
- **Picture quality.** ETC1S makes painted edges slightly blocky within about 11 m of a ship. Since
  2026-12-31 metalness has its own channel (alpha), which took out the large teeth; small steps stay
  at worn wing edges. It costs 0.8 MB on disk and about 7 MB on the GPU (computed).
- **Carrier hull shader.** It now reads the plating in sections, each with its own offset and tone.
  Its frame cost has not been measured.
- **Not tested:** an integrated Intel GPU, Windows, the desktop app and `file://`, and
  changing quality in the middle of a match.

## How it works
- **Loading in steps.** `assemble()` in `src/render/index.ts` builds the world between
  frames: bake shaders compile in the background first, then sky, moon, station, rocks
  and the menu bay, one piece a frame. The title text is on screen from the first frame.
- **Warm-up.** Once the menu shows, `warmUp()` makes a match ready, a share each frame
  (`src/render/warm.ts`): it uploads model textures, builds the ships and carriers of a
  usual match (`Fleet.stock`), compiles every shader in the background, then draws each
  mesh once off screen, because drivers finish a pipeline only at its first draw. If the
  pilot launches sooner, the rest carries on during the match.
- **Baking in strips.** `bake()` in `src/render/fullscreen.ts` draws the sky, planet and moon maps
  a strip at a time and sizes the next strip from how long the last one took. Loading steps
  wait for a GPU fence (`gpuBehind`), at most 50 ms, so work does not pile up behind a frame.
- **Packed models.** `assets/blender/pack.mjs`, run by `run.sh`, writes meshopt geometry and KTX2
  pictures. Workers decode both. If a file or a decoder fails to load, the code-built ship stays.
- **Merged parts.** `mergeParts` (`ships/gltf/parts.ts`) makes one mesh per material out of a
  carrier's hardpoints. The nodes stay, so hiding one still hides its part: `sync()` rewrites
  the index. The part's role travels in the `aPart` attribute.
- **Lights.** The menu bay and a match both hold two directional lights, `POINT_LIGHTS` (4) point
  lights and a fog, so they share their lit shaders. Change one and you must change the other.
  `shortenLights()` turns three's written-out light code into one loop, which compiles faster.
  The `+ uZero` in loop bounds stops the compiler from writing the loop out again.
- **Sounds in slices.** `src/audio/slices.ts` spreads the building of sounds over many tasks. Set a
  source's `buffer` before `start()`: Chromium loses the offset otherwise.
- **Pace.** The governor aims at the fastest pace the display has shown, or at the frame limit
  if that is lower (`pace.ts`).
- **Menu first.** `assemble()` builds the bay and its ship first (`front`); the moon, station and
  rocks follow while the menu shows. The log line "menu shown" lists the time of each step.
- **When the menu fails.** If the bay is not ready after 6 s, or its light is not a number, the menu
  shows the ship with one simple material (`plain.ts`). `health.ts` copies every stage of the
  picture into one small target, reads that once and logs a black, broken or incomplete stage as a
  `[vs]` line. `diagnostics()` returns all of it. three's reflection textures are cubes: read them
  with a `samplerCube`.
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
node dev/perf/pipelines.mjs /tmp/vs-perf/dist  # what each shader costs at its first draw
node dev/perf/programs.mjs /tmp/vs-perf/dist   # how many shader programs, and which link in mid-draw
node dev/perf/costs.mjs /tmp/vs-perf/dist      # what each part of a match costs, on and off in turns
node dev/perf/calls.mjs /tmp/vs-perf/dist      # WebGL calls a frame; LIST=1 names every draw
node dev/perf/broken.mjs /tmp/vs-perf/dist /tmp/vs-perf/shots  # fakes driver faults (CASE=slow, black, lost...)
node dev/perf/sounds.mjs <old tree> <new tree>  # compares every sound, sample by sample
```

`views.mjs` pins the resolution (`GOVERN=1` lets the governor run) and takes `SHOTS=<prefix>`
for pictures and `SIZE=480x300` to tell pixel cost from the rest. `perf.mjs` flies a real
battle, which differs each time. For `hitch.mjs`, `PROFILE=0` leaves the CPU profiler off
(starting it costs 80 to 100 ms at launch) `PROFILE=menu`
profiles the menu instead, `COLD=1` defeats the shader cache, `NOAUDIO=1` leaves the sounds out
and `EARLY=1` launches before the warm-up is done.

`QUALITY=low` (or `medium`) before a probe picks the tier. `hitch.mjs` forces the rare events
from 24 s on: every effect, a skim over the moon, a carrier breaking up and the next match.
Its `busy` lines name what ran in each long frame. A line whose self time sits in a trivial
function (`getGamepads`, `setFromEuler`) is the system pausing the browser, not our code.

The first run after a shader changes is much slower than the next, because macOS caches
compiled shaders. That first run is what a new player gets.
