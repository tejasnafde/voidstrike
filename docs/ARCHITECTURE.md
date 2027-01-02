# Architecture

## Stack
- TypeScript, Vite, three.js (WebGL2 renderer, post-processing from three/addons).
- Desktop shell: Electron (Chromium gives solid WebRTC and Gamepad API on both
  Windows and macOS, wired and Bluetooth). It lives in `electron/` as its own
  package so game work never downloads Electron.
- Tests: vitest for sim and net.

## Modules (one owner each)
| Folder | Job | Exports |
|---|---|---|
| `src/shared` | Contracts and constants | types |
| `src/sim` | Deterministic 60 Hz world: flight, weapons, bots, capital ships, match flow | `createSim(config): Sim` |
| `src/net` | Offline, host and client sessions; lobby by room code; WebRTC transport | `net: NetApi` |
| `src/input` | Keyboard, mouse and gamepad to `InputCmd` and `MenuNav`; rumble | `createInput(el): InputSource` |
| `src/render` | Scene, environment, VFX, camera, post-processing | `createRenderer(canvas): GameRenderer` |
| `src/render/ships` | Procedural fighter and capital ship models | `buildShipModel`, `buildCapitalModel` |
| `src/ui` | DOM menus, lobby, HUD, scoreboard | `createUI(root, deps): GameUI` |
| `src/audio` | Procedural WebAudio sound and music | `createAudio(): GameAudio` |
| `src/main.ts` | Wiring and the frame loop only | - |

## Frame loop
`input.poll()` -> `session.update(dt, input)` -> `FrameResult { state, events }`
-> `renderer.renderMatch`, `audio.update`, `ui.update`. The session hides where
the sim runs.

The opening screen is plain HTML, CSS and one picture in `index.html`, so it
paints before any script. `main.ts` moves its lamps from
`GameRenderer.menuProgress` and turns it into the title once the menu picture has
been drawn, when the renderer fails, or 15 seconds after the page opened: its
sunrise and its slash move to their places on the title (`.go` in `index.html`,
`.title` in `src/ui/style.ts`).

## Multiplayer: peer-to-peer, no server we pay for
- **Topology:** star. One player hosts; the host's machine runs the only
  authoritative `Sim`, bots included. Up to 9 clients connect to it over WebRTC
  data channels.
- **Signaling** (how peers find each other): a room code maps to one Durable
  Object on a Cloudflare Worker (free plan) that passes WebRTC offers, answers
  and ICE candidates over a WebSocket. It lives in `signal/` as its own package.
  The transport sits behind an interface, so tests use an in-memory loopback.
- **NAT traversal:** free public STUN servers. No TURN relay (owner decision):
  a peer behind a strict symmetric NAT gets a clear "cannot connect" message.
- **Protocol:** clients send `InputCmd` every tick on an unreliable channel; the
  host sends world snapshots at `SNAPSHOT_RATE` (unreliable) and lobby, start
  and kill-feed messages reliably. Clients predict their own ship and replay
  unacknowledged inputs on each snapshot, and interpolate everything else about
  100 ms in the past.
- **Loading:** a match starts with its sim held at the first tick and a loading
  screen on every machine. Each one says `ready` once its renderer has the scene
  warm and has drawn a frame; the host tells all who is ready (`loading`) and
  starts when everyone still linked is, or after 20 seconds. The first snapshot
  tells the clients that it started. A bot flies for a player who still loads.
  A restarted game that rejoins shows the same screen until it is ready. The
  state is `GameSession.loading`; only `src/ui/loading.ts` draws it, with the
  pictures in `src/ui/art/seats/`.
- **Host migration:** every client keeps the latest full snapshot. When the
  host is lost, the next peer in a fixed order (lobby join order) calls
  `sim.restore(snapshot)`, becomes host, and the others reconnect to it through
  the same room. Players see a short "Host left, resuming" pause. Scores,
  positions, the random stream and projectile ids carry over; bots go on with
  brains at most about 2 seconds old, and turrets start ready.
- **Rejoin:** at the start of a match the game saves its room code, peer id and
  room token in localStorage. After a restart or "Connection lost" it signs in to
  the room with them and asks the peers there (`back`) until the one who hosts
  now answers with the whole match (`match`): config, order and seats. Snapshots
  bring the rest. A host that was only cut off is told by the new one (`moved`)
  and joins it, if it plays with bots alone.
- **Stats:** `WorldState.stats` counts damage, generators, missile hits and
  streaks for each ship. It is not in the snapshots. It goes with the bot brains
  (`minds`), every 2 seconds and once when the match ends, so a new host goes on
  counting. `src/shared/awards.ts` turns it into the awards of the end board.
- **Rematch:** the room stays open after a match, and so do its links. Whoever
  leaves the end screen with "Back to lobby" gives the transport from the session
  to a new lobby (`GameSession.backToLobby`). The first player of the last order
  who is still in the room hosts it; the others say `hello` once a second until
  that one is back too. Players on the end screen are not part of the next match.
  The client does not use the Worker's `lock`: the host of a running match turns
  newcomers away itself, and a peer that does not host names the one who does.
- **Limits:** the host shuts out a peer that sends more than 300 packets a
  second, and shares the lobby with everyone at most 4 times a second. The Worker
  has its own limits, listed in `signal/README.md`.

## Game modes
- **Fleet Assault:** two fleets of 5 fighters (humans first, bots fill the
  rest), each defending one capital ship. Kills push one momentum bar. The side
  that fills its end attacks for up to 90 seconds: only then can the other
  flagship be hurt, generators first, then the hull. Time and the defenders'
  kills drain the attack; damage stays for the next one. With the generators
  down and the hull at 70% the reactor in the hangar opens: one hit from inside
  the hangar wins at once, and so does wearing the hull down from outside. On
  the clock the side that did more damage to the other flagship wins, then the
  higher score. Rules and numbers: `src/sim/momentum.ts`. To check the balance
  with bots: `BALANCE=1 npx vitest run tests/sim/balance.test.ts --silent=false`.
- **Dogfight:** team deathmatch to a kill limit or the clock. Same map, capital
  ships present as terrain and spawn points but indestructible.
- **Last Wing:** no respawns in a round, first side to 3 rounds, 7 rounds at
  most. A round goes to the side with a ship left; after 150 s to the side with
  more ships, then more hull and shield. `phase` is `roundover` for 4 s, then
  `warmup` again with everybody in the hangar. `score` holds the rounds won and
  `round` the round number. A dead pilot watches a teammate (`src/shared/watch.ts`).
- **Last Light:** co-op. One to five pilots, all on one side with bots in the
  free seats, hold their flagship through ten waves of bots. `wave` in the state
  holds the wave number, the side, the enemies left, the shared lives and the
  pause before the next wave; `phase` stays `battle`. At most five enemies fly,
  and a fallen one is replaced while the wave has more. Waves 5 and 10 bring a
  boss: a ship with `scale`, which counts for the picture and for every hit
  (`shipRadius`). Only the players' flagship can be hurt. A pilot's return costs
  a life; bots of the wing return between waves. The clock decides nothing.
  Numbers: `LAST_LIGHT` in `src/shared/constants.ts`. To check the balance:
  `BALANCE=1 npx vitest run tests/sim/lastlight.balance.test.ts --silent=false`.
In Fleet Assault and Dogfight dead pilots respawn from their capital ship's hangar after a
few seconds. Where a mode decides who respawns, when the battle ends and who won
is `stepPhase` in `src/sim/index.ts`; the rules of Last Wing are in
`src/sim/lastwing.ts`, those of Last Light in `src/sim/lastlight.ts`.

## The map and its scale
The map is a static description in `src/shared/map.ts` (owned by the sim),
read by both sim (collision) and render (drawing):
- Fighters 10 to 25 m, capital ships about 800 m with a hangar you can fly through.
- A derelict ring station about 3 km across with gaps and a tunnel to thread.
- An asteroid field for cover (sphere colliders).
- A cratered moon, radius about 20 km, close enough to skim: its surface is a
  real collider and its canyons are a place to shake a pursuer.
- A gas giant with rings that fills a third of the sky. It is backdrop only,
  drawn at true angular size, never reachable.
Things you can touch are in metres in one coordinate space; render draws
camera-relative so the far moon stays precise.

## Release and signing
GitHub Actions builds the installers. macOS builds are signed and notarized
with the owner's Developer ID (same secrets and `afterSign` approach as the
owner's other desktop app). Windows builds are unsigned.

## Later experiment
Port `src/sim` to Blood compiled to WebAssembly behind the same `Sim`
interface, once the game is fun and tuned.
