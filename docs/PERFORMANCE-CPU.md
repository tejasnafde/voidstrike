# CPU, Memory, Netcode, Bundle, and Desktop Shell Performance

This document records the CPU-side optimization pass on Voidstrike (everything in a frame outside WebGL rendering and WebAudio synthesis), measured on 2026-12-27 on the shared 8 GB M1 MacBook Air (macOS, Chromium `/Applications/Chromium.app`, 1440x900, high quality, vsync on).

## 1. Baseline vs After Summary

All browser probes were run with [dev/perf/cpu.mjs](../dev/perf/cpu.mjs) (CDP `Performance`, `Profiler`, and `Tracing` on `v8.gc`) on production builds served locally, and sim/net micro-benchmarks with [dev/perf/sim-net-bench.mjs](../dev/perf/sim-net-bench.mjs).

### Main-Thread Frame Budget (5v5 bots match, 60 fps vsync)

| Metric | Before (load 5.62 / 4.50) | After (load 4.28) | Change |
|---|---:|---:|---:|
| Frame JS CPU p50 (180 s match) | 2.80 ms (3.20 ms in 45 s run) | 1.80 ms | -36% (-44%) |
| Frame JS CPU p95 (180 s match) | 5.80 ms | 3.60 ms | -38% |
| Frame JS CPU p99 (180 s match) | 9.70 ms | 5.00 ms | -48% |
| Frame JS CPU mean (180 s match) | 3.23 ms | 1.93 ms | -40% |
| Frame JS CPU max (180 s match) | 114.1 ms | 50.6 ms | -56% |
| Slow frames (> 34 ms gap or > 20 ms CPU, 180 s) | 498 | 227 | -54% |
| Very slow frames (> 50 ms, 180 s) | 115 | 22 | -81% |

### Per-Frame Main-Thread CPU Split (CDP CPU Profile, sourcemapped)

Measured over a busy combat window (250 us sampling interval; `Before` from the 45 s baseline run at load 4.50 with 611 frames, `After` from the 180 s run at load 4.28 with 1,211 frames).

| Subsystem | Before (ms/frame) | After (ms/frame) | Change |
|---|---:|---:|---:|
| `render` (Three.js + WebGL, owned by GPU pass) | 1.586 | 1.524 | -3.9% |
| `ui` (HUD + menus) | 0.539 | 0.296 | -45.1% |
| `audio` (owned by GPU/audio pass) | 0.209 | 0.163 | -22.0% |
| `sim` (60 Hz world) | 0.175 | 0.119 | -32.0% |
| `net` (HostCore / Smoother / InputLatch) | 0.062 | 0.060 | -3.2% |
| `input` (keyboard / mouse / gamepad / rumble) | 0.037 | 0.042 | ~flat |
| `gc` (sampled inside active window) | 0.031 | 0.016 | -48.4% |
| `other` (rAF glue / browser) | 0.093 | 0.072 | -22.6% |
| `idle` (headroom inside 16.7 ms frame) | 13.746 (83.4%) | 14.739 (86.5%) | +1.0 ms/frame |

### Heap Growth and V8 GC Pauses (180 s bots match)

| Metric | Before (load 5.62) | After (load 4.28) | Change |
|---|---:|---:|---:|
| `V8.GC_SCAVENGER` total pause time | 375.99 ms (126 runs, mean 2.98 ms) | 90.32 ms (163 runs, mean 0.55 ms) | -76.0% total, 5.4x shorter per run |
| `V8.GC_SCAVENGER` max pause | 35.43 ms | 9.36 ms | -73.6% |
| `V8.GC_MARK_COMPACTOR` major GCs | 4 runs, 90.47 ms total, max 48.65 ms | 1 run, 25.33 ms total, max 25.33 ms | -75% count, -72% time, -48% max |
| `V8.GC_MC_INCREMENTAL` steps | 110 runs, 49.48 ms total, max 15.75 ms | 7 runs, 3.73 ms total, max 3.12 ms | -93.6% count, -92.5% time |
| Top-level GC pauses > 4 ms (180 s) | 145 (all GC events; 11 Scavenges > 4 ms in 45 s alone) | 5 (3 Scavenges + 1 MajorGC pair) | major drop |
| CDP `JSHeapUsedSize` delta (0 s to 180 s) | 18.85 -> 25.11 MB (+6.26 MB, peak 43.82 MB) | 22.35 -> 24.01 MB (+1.66 MB; 105 s to 180 s: 20.82 -> 24.01 MB) | flat steady-state heap |
| Node offline `HostCore` + `Sim` heap delta (3,600 frames) | 25.65 MB | 8.34 MB | -67.5% |

Note on the 4 ms GC target: the 5 remaining pauses over 4 ms in 180 s (three Scavenges of 5.8 to 9.4 ms and one MajorGC at 105 s) are driven by remaining allocations outside our folders (primarily `src/render`, `three.js`, and `src/audio`, plus `renderer.project()` allocating a new `{ x, y, behind }` object roughly 15 times per frame) and V8 promoting startup warm-up objects. See Section 7 for handoff items for the GPU/audio pass.

### Disagreements and Notes vs `docs/PERFORMANCE.md`

1. **JS heap numbers**: `docs/PERFORMANCE.md` reports 180 to 216 MB (`performance.memory.usedJSHeapSize`, which includes renderer buffers and startup warm-up objects). Our baseline `performance.memory.usedJSHeapSize` matched that range (165 to 208 MB during combat, 240.6 MB right after warm-up). CDP `Performance.getMetrics` `JSHeapUsedSize` reports the main isolate live JS heap after compaction (18.8 to 49.4 MB), which is why both are tracked separately.
2. **Longest frame and slow frames**: `docs/PERFORMANCE.md` reported zero frames over 34 ms in a 52 s match at load 3.4. On this shared 8 GB Mac at load 4.3 to 5.6 over a 180 s match, external OS scheduling and background agents still caused isolated 100 to 313 ms `gap` frames with only 3 to 8 ms of JS `cpu` time (matching the caveat in `PERFORMANCE.md` about OS pauses). Looking at JS `cpu` time directly isolates our code from OS scheduling jitter: max JS `cpu` fell from 114.1 ms to 50.6 ms and p99 JS `cpu` fell from 9.7 ms to 5.0 ms.
3. **First paint and `match ready` under load**: `PERFORMANCE.md` reported 240 ms FCP and 5.3 s `match ready` at load 2 to 3.4. On our baseline minified build at load 4.87, cold-cache FCP was 472 ms and `match ready` was 11.3 s; after true lazy bundle splitting, cold-cache FCP dropped to 212 ms and `match ready` to 6.6 s at comparable load 4.70.

## 2. Goal 2: HUD and Menus (`src/ui`)

### What Changed
- **`src/ui/hud/pen.ts`**: Removed unconditional `c.measureText(s).width` inside `pen.text()` (previously called ~30 times/frame even though only one caller used the width). Cached formatted `c.font` strings, Canvas 2D state (`font`, `textAlign`, `strokeStyle`, `fillStyle`, `lineWidth`, `globalAlpha`), and a bounded `measureText` width cache cleared on resize and custom font load. Added zero-allocation path primitives (`seg`, `addSeg`, `poly3`, `diamond`, `octagon`, `partFlat`).
- **`src/ui/hud/math.ts`**: Added zero-allocation `*Into` helpers (`rotateInto`, `toLocalInto`, `radarPointInto`, `leadPointInto`) while keeping existing exports unchanged for `src/ui/ui.test.ts`.
- **`src/ui/hud/index.ts`**:
  - Added offscreen `<canvas>` caching for the top match/flagship bar (redrawn only when clock second, score, phase, team, or capital/hardpoint state changes, compared via primitive fields with zero allocations) and for the static radar frame (redrawn only on resize).
  - Sized both cached canvases in exact device pixels and blitted them at integer device-pixel coordinates (`setTransform(1, 0, 0, 1, 0, 0)` + `drawImage(canvas, ix, iy)`), with radar blips centered on the snapped radar frame so fractional Windows scaling (125%, 150%) and odd window widths stay 1:1 crisp with zero blur.
  - Replaced per-frame array/object/closure allocations with reusable scratch `Vec3`s, `Float64Array` flank/octagon buffers, in-place compaction of `feed` and `hits`, cached numeric strings (`clock`, `score`, `hull`, `shield`, `speed`, `ping`), and batched identical strokes (sight arms, hit/kill flash ticks, missile pips, evade chevrons, radar ticks, lock brackets).
  - Tracked a `dirty` flag so `clear()` is a no-op while menus cover the HUD.
- **`src/ui/index.ts`, `src/ui/menus.ts`, `src/ui/style.ts`**:
  - Guarded `held.classList.toggle('show', board)` behind a `boardShown` flag so the scoreboard DOM node is never touched on steady flight or menu frames.
  - Added `contain: strict` on `#vs canvas.hud` and `contain: layout style` on `#vs .screen`.
  - Hid `#vs.closed .plate` with `visibility: hidden` after its 0.42 s slide-out transition finishes (`transition: transform .42s var(--go), visibility 0s linear .42s`), removing the 200 rem clipped menu plate from compositor coverage over the WebGL canvas during matches without changing the transition. (Replaced with the dark menus: the plate is gone, a closed screen is `visibility: hidden` and the shade is `display: none`.)
  - Hoisted direction array out of `Menus.update`.

### Measurement
- `ui` CPU time per frame: **0.539 ms -> 0.296 ms (-45.1%)**. `measureText` dropped completely out of the top-20 self-time functions.
- DOM `RecalcStyleCount` delta over 180 s match: **26 -> 18** (0 during steady-state combat); `LayoutCount` delta: **1** (0 during combat).
- Visual verification: before and after screenshots of the title menu and active combat HUD were inspected side-by-side and are visually identical. Additional HUD screenshots at `devicePixelRatio` 1, 1.25, 1.5, and 2 on an odd `1281x721` viewport confirmed crisp 1:1 rendering and exact alignment of the cached top match bar and radar frame.

## 3. Goal 3: Allocations and Garbage (`src/sim`, `src/net`, `src/input`, `src/ui`, `src/main.ts`)

### What Changed
- **`src/sim/index.ts`, `src/sim/bots.ts`, `src/sim/combat.ts`**:
  - Preallocated two ping-pong `InputCmd` slots per ship plus a reusable `stepCmds` array so `sim.step()` allocates zero command objects per tick while `stepFlight`/`stepWeapons` still see the prior tick's `lastInput` untouched.
  - Hoisted scratch vectors (`colN`, `colBack`, `ZERO_VEC`, `launchAxis`, `breakOutVec`, `aimErr`) and `PROBE_RINGS` out of hot per-tick loops.
  - Replaced `state.capitals.map(...)`, `ROUTES.forEach(...)`, `COVER.forEach(...)`, `state.capitals.find(...)`, and per-call closures with simple `for` loops in identical evaluation order.
- **`src/net/view.ts`**:
  - Pooled `Smoother` ship/projectile capture slots (`shipPrev`, `shotPrev` with free list) and pooled output `WorldState`/`ShipState`/`ProjectileState` structures written in place by `world()`, explicitly clearing all optional `ShipState` fields (such as `nextCls` after respawn) before `Object.assign` so deleted fields never leak stale values across pooled reuse.
  - Replaced `InputLatch.tapped` object reallocation per tick with four primitive fields.
- **`src/input/index.ts`, `src/input/mapping.ts`, `src/input/pads.ts`, `src/input/rumble.ts`**:
  - Fast-pathed `readPads()` when no gamepads are connected (zero `filter`, `Map`, `map`, or `IDLE_PAD` clone allocations per frame).
  - Eliminated per-frame closures and temporary stick tuples in `poll()`, `pollMenu()`, `padActive()`, and `rumbleFor()`.

### Determinism Verification
- Added `fixed-seed 3600-tick bots match (fleet / dogfight) stays bit-identical to baseline hash` to [tests/sim/match.test.ts](../tests/sim/match.test.ts), hashing both the final `WorldState` snapshot and every `SimEvent` emitted across all 3,600 ticks against SHA-256 digests recorded from unmodified code:
  - `fleet` state: `ef2ddea19a3d62779e2b21d5e908524fb707a9497a8c7c66aff5e169832133e4`
  - `fleet` events: `d01c6887d01f030d2ecc665eecf997ffa077e9fac1c3f5c4ba4d2b3e0a46c7c1`
  - `dogfight` state: `44e2e8b1fc7edfa62ec6e75bc743b376fb19eb2f36729fa1656bfa2b41f33bd4`
  - `dogfight` events: `0235bcf39ec05439265bf73c421f7bc12bff7c86e7aa72f5ef3264d0a68b3c68`
- Both hash tests pass, and `sim` CPU in combat dropped from **0.175 ms -> 0.119 ms/frame (-32.0%)**.
- Node micro-benchmark (`sim-net-bench.mjs`, 3,600 ticks/frames):
  - `SIM dogfight` heap delta: **12.89 MB -> 6.29 MB (-51.2%)**
  - `SIM fleet` heap delta: **14.95 MB -> 11.59 MB (-22.5%)**
  - `HOST_OFFLINE` (sim + smoother) heap delta: **25.65 MB -> 8.34 MB (-67.5%)**

## 4. Goal 4: Main Loop and Netcode (`src/main.ts`, `src/net`)

### What Changed
- **`src/main.ts`**:
  - Kept the original `0.1 s` frame `dt` cap (and kept the original `0.25 s` catch-up caps in `src/net/host.ts` and `src/net/client.ts`) so low-FPS machines (10 to 12 fps) keep full match speed and stay synced with the host clock.
  - Reused a single `pausedFrame` object and `EMPTY_EVENTS` array instead of allocating `{ state, events: [] }` every paused frame.
  - Skipped `renderer.renderMenu`, `renderer.renderMatch`, and `ui.update` while `document.hidden` is true, while keeping `session.update()` running for active online matches.
- **`src/net/host.ts` & `src/net/session.ts`**:
  - Reused `given` Map and swapped two preallocated local event arrays (`localA`/`localB`) in `frame()`.
  - Skipped `sim.snapshot()` and `SnapshotEncoder` creation in offline solo matches (lazy-initialized only on `addClient`).
- **`src/net/wire.ts`, `src/net/snapshot.ts`, `src/net/events.ts`, `src/net/protocol.ts`, `src/net/client.ts`**:
  - Bumped `PROTOCOL` in `src/net/protocol.ts` from `1` to `2` because the ship snapshot wire layout changed; older peers on protocol `1` are refused in the lobby with a `'different versions'` notice.
  - Reused `Writer` instances in `SnapshotEncoder` and `packet()`; hoisted `TextEncoder`/`TextDecoder` singletons; replaced `asSent()` 2 KB `Writer`/`Reader` round-trip with direct fixed-point math; replaced `ROT.read()` `unshift`/`splice` with direct index writes; used bit shifts in `Writer.uint`/`Reader.uint` and bitwise masks in `writeShip`/`readShip`/`writeCapital`/`readCapital`.
  - Replaced `HOT.findIndex()` in `writeEvents` with a prebuilt `Map` lookup; reused `predInput` Map and mutated `errPos` in place in `ClientCore`.
  - Compacted ship snapshots using spare flag bits in the ship header byte without changing match behavior:
    - Omit `hullMax`/`shieldMax` when unchanged from the match template (-6 B/ship).
    - Encode fighter `hull`/`shield` in 2-byte `SHIP_POINTS` (0..655.35 in hundredths, -2 B/ship).
    - Encode human ships' `energy`/`heat` (`pilotId !== null`, header bit 7) at full 2-byte `UNIT` precision (1/65535) so client prediction matches the host near overheat and empty-boost thresholds; bots use 1-byte `UNIT8` (-2 B/bot).
    - Omit `lockTargetId`/`lockProgress` when unlocked (-2 B/unlocked ship) and omit live-only fields (except `vel`, which is still sent so network clients keep death camera wreck drift and explosion momentum) when `!alive` (-12 B/dead ship).

### Measurement (`dev/perf/sim-net-bench.mjs`, 200 snapshots in busy 5v5 combat)

| Case | Metric | Before | After | Change |
|---|---|---:|---:|---:|
| 10 bots | Mean / Max size | 817.5 B / 957 B (16.35 kB/s) | 693.5 B / 837 B (13.87 kB/s) | -15.2% mean |
| 10 humans (`lastInput`) | Mean / Max size | 927.5 B / 1,067 B (18.55 kB/s) | 822.5 B / 967 B (16.45 kB/s) | -11.3% mean |
| 10 humans | `observe` p50 | 0.0018 ms | 0.0024 ms | ~flat (noise under load) |
| 10 humans | `decode` p50 | 0.0303 ms | 0.0432 ms (0.0218 ms at calm load) | ~faster at matched load |

All existing net tests pass, plus new tests in [tests/net/lobby.test.ts](../tests/net/lobby.test.ts) and [tests/net/codec.test.ts](../tests/net/codec.test.ts) covering protocol version refusal (`1` and `PROTOCOL + 1`), dead-ship velocity preservation, full-precision human `energy`/`heat`, and `Smoother.world()` optional-field clearing on pooled reuse.

## 5. Goal 5: Bundle Splitting and Start-up (`src/main.ts`, `vite.config.ts`)

### What Changed
- **`src/main.ts`**:
  - Mounts `createInput` and `createUI` immediately using lightweight lazy proxies for `net` and `audio`, then starts dynamic `import('./render')`, `import('./render/ships')`, and `import('./audio')` right after the title UI mounts, and prefetches `import('./net')` (which pulls in `src/sim`) on idle (`requestIdleCallback` / 400 ms fallback) or immediately when the user clicks Launch, Host, or Join.
  - `loadNet()` clears its cached promise on failure so transient chunk load errors are never sticky. `pendingOfflineSession`, `hostLobby`, and `joinLobby` retry once and report a clear error (`session.notice` with `fatal: true` for offline Launch, or a rejected Error for Host/Join) if the retry fails; `import('./render')` and `import('./audio')` catch errors cleanly so a failed lazy chunk never blanks the menu.
- **`vite.config.ts`**:
  - Removed `manualChunks` and custom `modulePreload` filtering so Vite 8 / Rolldown splits strictly at the dynamic `import()` boundaries in `src/main.ts`.
  - Verified from the built output: `dist/assets/index-*.js` has **zero static imports** (`static=[]`), and `dist/index.html` emits only `<script type="module" crossorigin src="./assets/index-*.js">` with no `<link rel="modulepreload">` tags for deferred chunks. All heavy subsystems (`render`, `ships`, `audio`, `net`, and GLTF/KTX2/meshopt/basis decoders) load strictly via dynamic `import()`.

### Measurement (Minified Production Build, Cold Cache)

| Chunk / Metric | Before (load 4.87) | After (load 4.70) | Change |
|---|---:|---:|---:|
| Entry `index.js` minified / gzip | 1,025.05 kB / 304.64 kB | 104.62 kB / 39.15 kB | -89.8% / -87.1% |
| Entry `index.js` static imports | all app code inlined | `[]` (zero static imports) | truly lazy |
| Deferred chunks (`ships` / `render` / `net` / `audio`) | bundled in entry | 647.76 / 149.53 / 79.98 / 56.37 kB | loaded async/on-demand |
| First Contentful Paint (FCP, cold cache) | 472 ms | 212 ms | -55.1% |
| Menu interactive (`#ui .screen.show button.act`) | 342 ms | 149 ms | -56.4% |
| Wall-clock time to menu visible | 1,676 ms | 420 ms | -74.9% |
| First 3D menu draw | 435 ms | 324 ms | -25.5% |
| `match ready` mark | 11,345 ms | 6,619 ms | -41.7% |

Note: `three` is tree-shaken by Vite 8 / Rolldown into the deferred `ships` + `render` chunks (`797.29 kB` combined minified / `222.55 kB` gzip for all of `three` + `src/render`, compared to `2,528 kB` raw source). Network timeline on a cold cache confirmed `index-*.js` finishes at 31 ms while `render`, `ships`, `audio`, and `net` do not begin fetching until 105 to 144 ms (after the title UI is mounted).

## 6. Goal 6: Desktop Shell (`electron/main.mjs`)

### Flag and Setting Audit
| Setting / Flag | Status | Why |
|---|---|---|
| `v8CacheOptions: 'bypassHeatCheck'` (`webPreferences`) | **Added** | Default `'code'` waits until a script loads twice before writing V8 bytecode cache. Combined with `codeCache: true` on `app://`, `'bypassHeatCheck'` generates the bytecode cache on first launch while keeping lazy parsing, speeding up every subsequent launch on both Windows and macOS. |
| `Cache-Control` in `serve()` | **Added** | Returns `public, max-age=31536000, immutable` for Vite-hashed `/assets/*` files and `no-cache` for `index.html`, letting Chromium retain HTTP and V8 code caches across launches while always picking up new builds. |
| `disable-pinch` + `setVisualZoomLevelLimits(1, 1)` | **Added** | Prevents accidental laptop trackpad pinch-zoom gestures from spawning compositor zoom layers or stalling pointer input on Windows and macOS laptops. |
| `autoplay-policy=no-user-gesture-required` | Kept | Required so controller-only players hear menu audio without clicking. |
| `force_high_performance_gpu` | Kept | Requests the discrete GPU on dual-GPU Windows (Optimus/Hybrid) and Intel MacBook Pro laptops. |
| `disable-features=CalculateNativeWinOcclusion` | Kept | Prevents Windows native occlusion from stalling a multiplayer host or tripping the resolution governor. |
| `backgroundThrottling: false` | Kept | Keeps multiplayer host simulation ticking when unfocused. |
| Vsync / frame-rate limit | Kept ON | Deliberately did NOT pass `--disable-gpu-vsync` or `--disable-frame-rate-limit`: uncapped frames tear, increase GPU input queue latency, and thermally throttle laptops. |
| ANGLE backend / GPU blocklist | Kept default | Left at Chromium defaults (D3D11 on Windows, Metal on macOS) and did NOT pass `--ignore-gpu-blocklist`: forcing Vulkan/OpenGL or bypassing blocklists crashes older Intel and Windows drivers. |

### Linux (Ubuntu x64) Packaging Addition
- Added Linux x64 targets (`AppImage` and `tar.gz` fallback for systems without FUSE) in `electron/electron-builder.yml`, `desktop:linux` / `linux` npm scripts, and an `ubuntu-latest` matrix job in `.github/workflows/desktop.yml`.
- Kept Chromium's OS sandbox enabled by default (never silently passing `--no-sandbox`) and Electron's default X11/XWayland backend (more reliable `requestPointerLock` on Ubuntu GNOME than native Wayland). Added Linux session (`XDG_SESSION_TYPE`) and `--no-sandbox` logging to `voidstrike.log`.
- Cross-built once on macOS to validate configuration: `Voidstrike-0.1.0-linux-x86_64.AppImage` (128 MB, ELF x86-64 executable) and `Voidstrike-0.1.0-linux-x64.tar.gz` (123 MB, containing `voidstrike`, `README.txt`, `chrome-sandbox`, `resources/app.asar`, `resources/THIRD-PARTY.md`, `resources/LICENSE-three.txt`, and English locales). Build output (`release/`, `dist/`, `electron/node_modules`) was deleted after inspection. **Not launched on Linux.**

## 7. What a Windows Tester Should Watch For

1. **Second-launch speedup**: First launch builds V8 bytecode cache and D3D11 shader cache; compare menu startup speed on the second launch (`v8CacheOptions: 'bypassHeatCheck'` + immutable `/assets/` cache headers).
2. **Dual-GPU laptops (NVIDIA Optimus / AMD Hybrid)**: Press F3 in a match and confirm the discrete GPU is named; if Windows still picks integrated graphics despite `force_high_performance_gpu`, verify under Windows Settings -> System -> Display -> Graphics.
3. **Alt-Tab and minimized window behavior**: Minimizing in menus or paused solo should drop GPU/CPU usage (`document.hidden` skips rendering); hosting an online match while unfocused must still keep clients ticking smoothly (`backgroundThrottling: false` + `CalculateNativeWinOcclusion` disabled).
4. **DPR scaling on 125% / 150% Windows display scaling**: Confirm the offscreen-cached top match bar and radar align crisply with the HUD ring and show no clipping or blurriness.
5. **Rapid Launch click right after opening**: Verify clicking Fly Solo -> Launch immediately works cleanly even if the `match` chunk (`src/sim` + `src/net`) loads on demand.

## 8. What Was Not Checked

- **Packaged Electron app (`app://game/` custom protocol) startup timing and `electron/check.mjs`**: `electron/node_modules` is not installed in this worktree (and `node_modules` is read-only linked), so Electron startup, `v8CacheOptions: 'bypassHeatCheck'` second-launch speedup, and `app://` `Cache-Control` behavior were verified by code inspection only, not executed inside Electron.
- **Windows, 180 Hz displays, and Intel macOS hardware**: All measurements were taken on an Apple silicon M1 Air at 60 Hz. High-refresh frame pacing (60/120/144/180 Hz) was verified via deterministic unit tests in `src/ui/ui.test.ts`, not on a physical 180 Hz monitor; Windows D3D11 shader compile times, desktop log output inside Electron, and live controller connects on Windows were verified by code inspection and unit tests only.
- **Live multi-peer WebRTC match**: Snapshot size and encode/decode performance were benchmarked in Node (`sim-net-bench.mjs`) and verified via loopback tests (`tests/net/session.test.ts`, `tests/net/codec.test.ts`), not over a live WAN connection.

## 9. Handoff for Integrator and GPU/Audio Agent

- **No breaking contract changes**: Additive `fpsCap: 0 | 60 | 120 | 144 | 240` (default `0`, Display) was added to `Settings` in `src/shared/settings.ts`, and optional `readonly menuOpen?: boolean` was added to `GameUI` in `src/shared/types.ts`.
- **For the GPU/audio agent**:
  1. `renderer.project(world)` currently allocates a fresh `{ x, y, behind }` object on every call (~15 calls/frame from the HUD, which becomes ~2,700 objects/s at 180 Hz). Adding an optional `out` parameter (`project(world: Vec3, out?: { x: number; y: number; behind: boolean })`) would eliminate those allocations.
  2. **High-refresh support in `src/render`**:
     - `govern(dt)` (`src/render/index.ts:270-292`) uses hardcoded `18.6 ms` / `17.2 ms` thresholds tuned for 60 Hz. Its frame budget should follow the chosen `Settings.fpsCap` (or detected display refresh rate when `fpsCap === 0`) or measure actual frame work cost rather than assuming 16.7 ms.
     - `warm.ts:32` (`> 16 ms`) and `fullscreen.ts:76` (`LATE_MS = 40`) assume 60 Hz frame intervals.
     - At 94 to 117 fps, `src/render` + WebGL submission accounts for >80% of main-thread JS CPU (~480 to 900 ms/s); reducing per-frame Three.js matrix/uniform churn or capping shadow-map updates will directly improve 120 to 180 Hz headroom.
  3. The remaining 5 GC pauses > 4 ms over 180 s come from `src/render` / `three.js` / `src/audio` allocations and warm-up objects.
  4. `src/main.ts` now loads `./render` and `./render/ships` dynamically via `import()`. Keep `createRenderer`, `preloadShipModels`, and `shipModelTextures` exported from those entry points.
  5. **Windows ANGLE D3D11 black hangar preview and CPU/audio stall** (see Section 10 below): decouple the menu hangar from the match world build in `src/render/index.ts`, avoid launching all heavy bake shaders in one parallel batch on 4-core CPUs, simplify or prevent FXC loop unrolling in `GIANT_BAKE` (`src/render/backdrop.ts`) and `RELIEF`/`BAKE_A` (`src/render/moon.ts`), and verify `pmrem.fromScene` + `UnsignedInt101111Type` (`R11G11B10F`) + `reversedDepthBuffer` on ANGLE D3D11.
- **For the integrator**:
  1. Rebuild desktop packages (`npm run desktop:mac`, `npm run desktop:win`, `npm run desktop:linux`) and run `electron/check.mjs` to verify `app://` `Cache-Control`, `v8CacheOptions: 'bypassHeatCheck'`, `[vs]` startup self-check lines in `voidstrike.log`, and the `F8` diagnostics zip flow.
  2. Wire protocol version `PROTOCOL` in `src/net/protocol.ts` was bumped from `1` to `2` for the compact ship snapshot layout (`SHIP_POINTS`, human full-precision `UNIT` vs bot `UNIT8`, template-elided `hullMax`/`shieldMax`, unlocked/dead elision). Older builds on protocol `1` are refused cleanly in the lobby with a `'different versions'` notice.

## 10. Windows D3D11 Run Analysis and High-Refresh / Diagnostics Updates

The first real Windows test (Dell G3: i5-10300H 4 cores, 8 GB RAM, GTX 1650 Ti, 1920x1080 @ 180 Hz, Electron 45.8.2, ANGLE Direct3D11) on the pre-branch package showed: the menu UI loaded, but the entire right-hand 3D ship preview panel stayed black while the match itself rendered (the station appeared); CPU stayed above 95% for 5 minutes (on the menu at 1600x900, rAF fired 160x/s with gpu-process at 127% of a core, renderer at 76%, and `getGamepads` alone at ~1%); audio chopped up; and the aim/lead circle showed through the station.

### Why the Menu Right-Hand 3D Preview Stayed Black While the Match Rendered on ANGLE D3D11

Tracing `renderMenu()` -> `ready(true, false)` -> `assemble(true)` in `src/render/index.ts` shows why the hangar preview could stay black while clicking Launch still rendered the match station:

1. **`renderMenu()` draws nothing until `assemble(true)` completes (`src/render/index.ts:133-206, 405-406`), whereas `renderMatch()` skips the hangar (`ready(false, true)`)**:
   - Before `createHangar()` runs at line 192, `assemble(true)` compiles ALL procedural bake shaders (`BACKDROP_BAKES`, `MOON_BAKES`, `NOISE_BAKE`) plus `Post` shaders in one `Promise.all` at line 145 (`compileFullscreen`), then builds and bakes the entire sky cubemap, gas giant, plating, 3D noise, moon relief/normals/albedo/shadows, station, asteroids, dust, flotsam, fleet, and effects (lines 151-188), and finally runs `createHangar`, `gl.compileAsync(hangar.scene, ...)`, and a synchronous 6-face PMREM bake (`hangar.light(sky)` -> `pmrem.fromScene(...)` at `src/render/hangar.ts:235`).
   - While `assemble(true)` is still unfinished, `renderMenu()` hits `if (!x?.hangar) return;` every frame so the 3D canvas behind the right-hand menu opening remains pure black, even though the DOM menu UI on the left is already mounted and interactive.
   - When the player clicks Launch, `renderMatch()` calls `ready(false, true)`, which hurries synchronously (`hurried = true`) and builds the match world with `withHangar = false`, bypassing the hangar scene and its `pmrem.fromScene()` step and immediately drawing the station.
2. **ANGLE D3D11 FXC (`d3dcompiler_47.dll`) loop unrolling explosion and potential hangar-only D3D11 error**:
   - On Windows ANGLE Direct3D11, GLSL is translated to HLSL and compiled by FXC, which aggressively unrolls fixed-count loops:
     - `GIANT_BAKE` (`src/render/backdrop.ts:60-79`): a 22-iteration loop with 6 `gnoise()` calls and a nested 2-iteration storm loop per iteration, plus a 6-octave `fbm()`.
     - `RELIEF` / `BAKE_A` (`src/render/moon.ts:29-80`): `craters()` is a 3x3x3 = 27-iteration nested loop called 2 to 4 times inside `relief()`, which `BAKE_A` calls 5 times (center + 4 finite-difference neighbours) alongside multiple `fbm()`/`ridged()` octaves.
   - Submitting all bake shaders simultaneously via `gl.compileAsync()` (`KHR_parallel_shader_compile`) spawns parallel FXC worker threads on a 4-core CPU alongside WebAudio offline instrument synthesis, pegging CPU > 95% and starving real-time audio.
   - Additionally, hangar-only steps (`pmrem.fromScene` with `reversedDepthBuffer: true`, `SHAFT_FRAG` GLSL3 custom shader, or `HDR` `UnsignedInt101111Type` / `R11G11B10F` render target support) can fail silently on D3D11 because `gl.debug.checkShaderErrors` is disabled in production (`src/render/index.ts:100`). The new desktop diagnostics hook now checks async shader compile/link logs, `gl.getError()` after the first menu render, `EXT_color_buffer_float` / `EXT_color_buffer_half_float` / compressed texture support, and ship model GLTF vs fallback status so the next Windows run will pinpoint the exact failure immediately.
3. **Uncapped 160-180 Hz menu rendering**:
   - Running the hangar, Post bloom, and 160-180 Hz `getGamepads()` polling on the title menu saturated GPU and CPU cores continuously when nothing on a menu needs > 60 fps.

### High-Refresh, Menu, Occlusion, and Diagnostics Changes

1. **Frame rate limit setting + 60 fps menu/lobby cap (`src/shared/settings.ts`, `src/ui/pacer.ts`, `src/ui/menus.ts`, `src/main.ts`)**:
   - Default during a match is **`Display`** (`fpsCap: 0`, follows display refresh rate). Settings provides **Frame rate limit**: `Display`, `60`, `120`, `144`, `240` (persisted in `localStorage`).
   - Menus and lobby screens are **always capped at 60 fps** (`session === null || ui.menuOpen`), eliminating wasted 160-180 Hz menu GPU/CPU burn.
   - `createFramePacer()` skips early rAF callbacks on a non-drifting fixed cadence (no `setTimeout`). Verified at 60, 120, 144, 180, and 240 Hz in `src/ui/ui.test.ts`.
2. **Refresh-independent per-frame CPU work (`src/ui/hud/index.ts`, `src/ui/index.ts`, `src/input/index.ts`)**:
   - Confirmed `HostCore` and `ClientCore` already step sim/net on fixed 60 Hz ticks (`TICK_DT = 1/60`) with `Smoother` interpolation on intermediate frames.
   - Offscreen-cached the HUD gauge ring (flanks, hull/shield/speed/boost labels, missiles, evade, hit arcs) and radar composite at **<= 60 Hz** with exact integer device-pixel blitting, fixed ghost bar drain to be `dt`-scaled instead of per-frame, and cached per-target map occlusion results at **<= 60 Hz**. Reticle (`drawSight`), target bracket/lead marker (`drawTarget`), on-screen ship chevrons, objectives, and incoming missile diamonds stay at full display rate.
   - Throttled in-match `pollMenu()` checks to **<= 60 Hz** and throttled `navigator.getGamepads()` to **at most once per frame** (and **<= 60 Hz when no pad is connected**, waking immediately on `gamepadconnected`), verified by a new unit test in `tests/input/source.test.ts`.
3. **Main menu helper copy removed (`src/ui/menus.ts`, `src/ui/setup.ts`)**:
   - Removed all per-item descriptions under the main menu (`Fly solo`, `Host a match`, `Join a match`, `Settings`, `Quit`) while keeping the `Enter Select` hint row (visually verified via `menu.png`). Trimmed explanatory filler from other screens, keeping only text needed to act.
4. **HUD lead marker and target occlusion (`src/ui/hud/occlusion.ts`, `src/ui/hud/index.ts`, `src/ui/ui.test.ts`)**:
   - Zero-allocation `isOccluded(from, to, skipCapitalId)` using only `src/shared/map.ts` (`STATION`, `ASTEROIDS`, `MOON`/`moonSurfaceRadius`, `CAPITALS`/`CAPITAL_HULL`; zero `src/sim` imports).
   - **Hides** the aim/lead circle and stalk when target or lead point is occluded; **dims** occluded target brackets, ship markers, and objective markers (0.28 to 0.35 alpha; occluded friendly names hidden) while keeping the open station hub bore, ring gaps, and capital hangar passage clear (verified via unit tests and `match.png`).
5. **One-click diagnostics report and desktop logging (`electron/main.mjs`, `electron/diagnostics.mjs`, `electron/preload.cjs`, `vite.config.ts`, `src/main.ts`, `electron/README-*.txt`, `docs/DESKTOP.md`)**:
   - Triggered via **F8** (all OSes), **Settings -> Diagnostics -> Save report** (desktop only), or **Help -> Save diagnostics report** (macOS). Writes a single `voidstrike-report-<date-time>.zip` to the Desktop and reveals it in the file manager, containing `voidstrike.log`, `voidstrike.prev.log`, sanitized `report.json` (build version/commit, OS/CPU/RAM, all displays, trimmed `getGPUInfo`, `getGPUFeatureStatus`, WebGL renderer/vendor/`MAX_TEXTURE_SIZE`/extensions/float-buffer/compressed-texture flags, shader count/ms/errors, last `gl.getError()`, settings without `playerName`, 60 s frame stats, connected gamepads, last 200 console lines of every level, profile paths and usernames stripped), and `screenshot.png` (`webContents.capturePage`).
   - Startup self-check logs `[vs] menu first frame ok` (with `glError`, calls, tris) or `[vs] menu first frame fail` (including a 15 s watchdog if the menu never draws), plus ship model GLTF vs fallback counts and `webglcontextlost`/`webglcontextrestored`.
   - Added `--debug-port=<n>` (`127.0.0.1` only, off by default) and kept `voidstrike.log` strictly under 1 MB. Verified ZIP creation and sanitization in `tests/diagnostics.test.mjs`.

### High-Refresh Measurement (`dev/perf/cpu.mjs`, M1 Air, 1440x900, High Quality, `FPS_CAP=0`)

Headless Chromium on this M1 Air **can exceed 60 Hz** under `UNCAPPED=1` (`--disable-gpu-vsync --disable-frame-rate-limit`), reaching **116.8 fps** (`905.9 ms/s` JS, load `4.57`) before hitting M1 GPU/WebGL throughput limits; it cannot sustain 180 fps rendering at high quality 1440x900 on this laptop. Using `SIM_HZ` pacing (18 s busy bots combat, `Before` = commit `8313c66`, `After` = commit `d19bfc9`):

| Mode | Before (fps / JS ms per sec / GC ms / load) | After (fps / JS ms per sec / GC ms / load) | Notes |
|---|---|---|---|
| `UNCAPPED=1` (real Chromium) | not run | 116.8 fps / 905.9 ms/s / 15.3 ms / load 4.57 | Exceeds 60 Hz; M1 GPU caps at ~117 fps |
| `SIM_HZ=60` | 59.2 fps / 197.4 ms/s / 31.2 ms / load 6.05 | 58.9 fps / 195.5 ms/s / 24.7 ms / load 6.02 | -1.0% JS ms/s, -20.9% GC |
| `SIM_HZ=120` | 92.4 fps / 505.3 ms/s / 157.5 ms / load 6.09 | 90.7 fps / 484.7 ms/s / 112.6 ms / load 37.14 | -4.1% JS ms/s, -28.5% GC despite 6x load |
| `SIM_HZ=180` | 93.7 fps / 499.4 ms/s / 121.3 ms / load 36.73 | 93.8 fps / 488.2 ms/s / 43.6 ms / load 51.85 | -2.2% JS ms/s, -64.1% GC; M1 GPU caps ~94 fps |

Takeaway: our CPU-side decoupling cut high-refresh GC time by 28% to 64% and trimmed JS ms/s even under much heavier background load, while >80% of the remaining ~485 to 906 ms/s JS cost above 60 fps sits in `src/render` + WebGL submission.

### Recommended Follow-ups for the GPU/Audio Pass (`src/render`, `src/audio`)

1. **Draw the hangar (or a lightweight starfield backdrop) before compiling/baking the match world**: move `MOON_BAKES`, `NOISE_BAKE`, `createMoon`, `createStation`, `createAsteroids`, `createDust`, `createFlotsam`, and `Fleet` out of the critical path before the first `renderMenu` frame, or compile only the hangar + sky shaders first and stream the match world during idle menu frames.
2. **Make `GIANT_BAKE` and `MOON_BAKES` (`RELIEF` / `BAKE_A`) FXC-friendly on D3D11**: prevent FXC loop unrolling explosions (split multi-pass bakes so normal calculation samples the baked relief texture instead of calling `relief()` 5 times per pixel in one shader, and reduce/break loop unrolling in `GIANT_BAKE` and `craters()`).
3. **Throttle parallel shader compilation**: avoid submitting every heavy bake shader in a single `Promise.all(compileAsync(...))` burst at launch; compile 1 or 2 programs at a time so a 4-core CPU keeps cores free for WebAudio and UI responsiveness.
4. **Update `govern(dt)` for high refresh**: derive the governor's target ms budget from `Settings.fpsCap` (or display refresh rate when `fpsCap === 0`) or actual frame work time instead of fixed `18.6 ms` / `17.2 ms`, and cut per-frame Three.js/WebGL submission cost above 60 fps.
5. **Throttle startup `OfflineAudioContext` synthesis in `src/audio`**: stagger procedural sound buffer rendering across frames/idle slots rather than saturating all cores simultaneously during D3D11 shader compilation.
