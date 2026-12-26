# Build plan

Six jobs run in parallel, one agent each, then an integrator merges, plays the
result and rewrites anything that looks or feels generic. Read `AGENTS.md` and
`docs/ARCHITECTURE.md` first; this file only adds the per-job scope.

## For every job
- Work in your own git worktree and branch, never in the main checkout. Commit
  as you go. Do not push and do not merge into `main`.
- You own only the paths listed for your job, plus additive edits to
  `src/shared`. Other folders hold stubs with final signatures that other
  agents are replacing at the same time: code against `src/shared/types.ts`.
- Finish with `npm run typecheck && npm test && npx vite build` passing and a
  report under 300 words: what you built, every change in `src/shared`, what
  you checked and how, what is not done, and what a human should try.
- Quality bar: this must not look, read or sound machine-made. No default
  three.js look, no purple gradients, no glow on everything, no filler copy,
  no raw oscillator beeps. Pick a direction and commit to it.

## Owner review gates
The owner signs off on look, sound and feel before they count as done. Each
job below with a `dev/*.html` page must make that page good enough to judge
from: the integrator serves it with `npm run dev` and sends the owner the link
and screenshots.

| What the owner reviews | Page |
|---|---|
| Ship and capital ship models, animations | `dev/gallery.html` |
| Scene, effects, camera motion | `dev/render.html` |
| Menus, lobby, HUD | `dev/ui.html` |
| Sound effects and soundtrack (a soundboard) | `dev/audio.html` |
| Controller mapping and rumble | `dev/input.html` |

## Job 1: sim and bots
Owns `src/sim/`, `tests/sim/`, `src/shared/ships.ts`, `src/shared/map.ts`.
1. Arcade flight: always moving forward; throttle between a min and max speed;
   best turn rate near mid throttle; boost drains energy; brake tightens turns;
   evade is a barrel-roll dash on a cooldown that briefly breaks missile locks.
   Smooth angular response.
2. Three classes in a stats table in `src/shared/ships.ts`: interceptor (fast,
   fragile), fighter (balanced), bomber (slow, tough, more missiles, heavy
   damage to capital ships).
3. Weapons: lasers with heat and overheat lockout and mild aim assist toward
   the locked target; lock-on homing missiles, limited and slowly restocked;
   shields regenerate after a delay, hull does not.
4. Map in `src/shared/map.ts` as static data both sim and render read: two
   capital ships about 4 km apart with hardpoints (flak turrets, shield
   generators, engines, bridge) and a fly-through hangar; a ring station about
   3 km across with a tunnel; an asteroid field; a moon of radius about 20 km
   whose surface is a collider (a height function for a few canyons is welcome
   if it stays cheap and deterministic). Export collider shapes so models can
   match them. Soft boundary that turns ships back.
5. Modes from `MatchConfig.mode`: Fleet Assault (capital hull immune while a
   shield generator lives; destroying it wins) and Dogfight (kill limit,
   capital ships indestructible). Warmup 5 s, battle, ended. Respawn about 5 s
   after death from the team hangar. `setPilot` swaps a seat between human and
   bot mid match.
6. Bots that are fun to fight: pick and spread targets, lead aim, burst fire,
   break off, dodge missiles, avoid terrain and each other, attack hardpoints,
   defend their capital, use the station and moon for cover. `botSkill` 0..1
   scales aim error, reaction time and aggression. Original call-sign names.
7. Deterministic from `config.seed`. `snapshot()` then `restore()` then the same
   inputs must move a human ship exactly as before (clients predict with it,
   and a new host resumes from it). State that affects movement or firing
   lives in `ShipState` as optional fields.
8. One step under 0.5 ms with 10 ships and 300 projectiles.
Tests: determinism, snapshot round trip, a bots-only match of each mode runs
to its end with no NaN and kills on both teams, and the weapon and shield rules.

## Job 2: netcode, lobby, host migration, signaling
Owns `src/net/`, `tests/net/`, `signal/` (the Worker, its own package).
1. A `Transport` interface (reliable and unreliable sends to a peer or all,
   join and leave events) with an in-memory loopback that can add latency,
   jitter and loss for tests, and a WebRTC implementation.
2. `signal/`: a Cloudflare Worker with one Durable Object per room code
   (WebSocket hibernation, free-plan limits, at most 10 peers, rooms expire).
   It only relays offers, answers and ICE candidates. Test it locally with
   `wrangler dev`. Do not deploy it and do not touch any Cloudflare account;
   the signaling URL is config with a localhost default.
3. Public STUN only, no TURN. A failed connection gives a clear message.
4. Lobby per the `Lobby` type: room code, team and ship choice, ready state,
   host start with mode, duration and bot skill, at most 10 humans.
5. Host session: runs the `Sim`, applies client inputs, sends binary quantized
   snapshots at `SNAPSHOT_RATE`, delivers `SimEvent`s exactly once. Client
   session: predicts its own ship with `restore` and `step`, reconciles on each
   snapshot, interpolates the rest about 100 ms back, measures ping.
6. A player who leaves is replaced by a bot through `setPilot`.
7. Host migration as described in the architecture doc, with a test: kill the
   host on the loopback transport and assert the match resumes with scores.
8. The sim is a stub while you work: test against a small fake `Sim`.
Tests: codec round trip, client converges to host under latency and loss,
events are not lost or duplicated, lobby rules, migration.

## Job 3: scene, effects, camera
Owns `src/render/` except `src/render/ships/`, and `dev/render.html`.
1. WebGL2 renderer with an HDR pipeline, tone mapping and bloom, tuned so only
   truly bright things bloom. Quality tiers from settings; 60 fps on an
   integrated GPU at 1440 by 900.
2. Environment, all procedural: layered nebula and star field; the gas giant
   with rings and lit atmosphere at true angular size; the moon with craters
   and canyons you can skim; the ring station; instanced asteroids; dust and
   debris that sell speed. Read positions and sizes from `src/shared/map.ts`.
3. Effects driven by `SimEvent`s: laser bolts in team colours, missile trails,
   layered explosions (flash, fireball, sparks, shock ring, debris, light),
   shield impact ripples, hull sparks, flak bursts, hardpoint and capital ship
   destruction sequences, engine trails, evade roll streaks.
4. Camera: chase camera with lag, roll follow, field of view kick on boost,
   shake from hits and near explosions, a death camera, and spectate.
5. `renderMenu`: a hangar orbit of the chosen ship. `project()` for the HUD.
6. Pool and instance everything; no per-frame allocation in hot paths.
7. `dev/render.html`: a scripted fake battle (no sim needed) that shows every
   effect, with keys to trigger each one. Check your work with Playwright
   screenshots and look at them.

## Job 4: ship and capital ship models
Owns `src/render/ships/` and `dev/gallery.html`.
1. Three fighter classes in two faction design languages, so six fighters, plus
   one capital ship per faction. Helios Vanguard: sleek, pale hull, gold trim,
   cyan engines. Umbra Syndicate: angular, dark hull, crimson engines. Original
   silhouettes that read at a glance from 500 m; nothing that resembles a
   known franchise ship.
2. Built by Blender Python scripts in `assets/blender/` (run headless, one
   Blender process at a time), exported to glTF in `public/models/` and loaded
   in `src/render/ships/`. PBR materials with baked or CC0 normal, roughness and
   occlusion maps, emissive windows and engines. Moving parts, engine emitters
   and hardpoints are named nodes that the code animates.
3. Budgets: a fighter under 15k triangles and 6 draw calls with a low-detail
   version for distance; a capital ship under 150k triangles using instanced
   greebles, with a hangar bay, towers, engine banks and one object per
   hardpoint (matching the collider shapes the sim exports).
4. Animation in `update`: engine glow and flare with throttle and boost, moving
   parts (wings or flaps that open in boost), running lights, damage states
   from `hullFrac` (scorching, flicker, venting).
5. `dev/gallery.html`: every model on a turntable with orbit controls and
   sliders for throttle, boost and damage. Check with Playwright screenshots
   from several angles and iterate until they are striking.

## Job 5: menus, lobby, HUD
Owns `src/ui/` and `dev/ui.html`.
1. Screens: title, solo setup (mode, team, ship with stats, bot skill), host,
   join by code, lobby (two team columns, ship pick, ready, code to copy),
   settings (the fields of `src/shared/settings.ts`), pause, end of match.
2. HUD: crosshair and lead marker, target brackets and off-screen arrows through
   `project()`, hull, shield, boost and heat, missiles and lock state, throttle,
   a forward-relative radar, kill feed, score and clock, capital ship and
   hardpoint health, damage direction, respawn countdown, scoreboard, ping,
   and the "Host left, resuming" notice.
3. Everything works with a controller alone through `input.pollMenu()`, and
   button hints switch between keyboard and the connected pad family.
4. A distinct visual identity with its own type, spacing and motion; restrained,
   legible at a glance mid-fight. Animate with transforms; no layout thrash.
5. `dev/ui.html`: every screen and a HUD driven by fake frames.

## Job 6: input and audio
Owns `src/input/`, `src/audio/`, `tests/input/`, `tests/audio/`,
`dev/input.html`, `dev/audio.html`.
1. Gamepad API for wired and Bluetooth pads on macOS and Windows (Xbox,
   PlayStation, Switch Pro): hot plug, most recently used pad, standard mapping
   plus a fallback, radial deadzones, a response curve, analog triggers, rumble
   guarded by support and settings.
2. Layout to tune: right stick pitch and yaw; left stick throttle and roll;
   right trigger fire; left trigger missile; bumpers evade; face buttons boost,
   brake, cycle target; Start pause.
3. Keyboard and mouse: pointer-lock mouse flight with a virtual stick, W/S
   throttle, A/D roll, Shift boost, Space brake, clicks to fire, Q/E evade,
   T cycle target, Esc pause. Release the pointer in menus.
4. `device` follows the last device used; export binding labels per device and
   pad family for the HUD. Respect invert and sensitivity settings live.
5. Audio, all synthesized with WebAudio: a throttle-following engine; team
   laser timbres; missile launch and lock tones; shield and hull hits;
   explosions sized by what blew up; evade whoosh; low hull and overheat
   warnings; positioned relative to the local ship; a voice cap; a limiter on
   the master bus. An adaptive score whose intensity follows nearby combat,
   with a calmer menu theme.
6. `dev/audio.html`: a soundboard with a button per effect and a slider for
   music intensity. `dev/input.html`: live input values and a rumble test.
Tests: pure mapping functions (deadzone, curve, layout, edges, device switch);
audio must not throw before unlock or without an AudioContext.

## After the six jobs
1. Integrator merges, plays, fixes seams, and removes anything generic.
2. `desktop/`: the Electron shell and installer config.
3. CI: build installers for macOS (signed, notarized) and Windows (unsigned).
4. Owner review of each gate above, then tuning passes on feel.
