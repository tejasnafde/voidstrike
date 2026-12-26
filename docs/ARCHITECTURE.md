# Architecture

## Stack
- TypeScript, Vite, three.js (WebGL2 renderer, post-processing from three/addons).
- Desktop shell: Electron (Chromium gives solid WebRTC and Gamepad API on both
  Windows and macOS, wired and Bluetooth). It lives in `desktop/` as its own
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

## Multiplayer: peer-to-peer, no server we pay for
- **Topology:** star. One player hosts; the host's machine runs the only
  authoritative `Sim`, bots included. Up to 9 clients connect to it over WebRTC
  data channels.
- **Signaling** (how peers find each other): a room code maps to a room on free
  public relays through Trystero (Nostr relays or BitTorrent trackers). No
  server of ours.
- **NAT traversal:** free public STUN servers. Peers behind strict (symmetric)
  NAT need a TURN relay; that is optional config, off by default.
- **Protocol:** clients send `InputCmd` every tick on an unreliable channel; the
  host sends world snapshots at `SNAPSHOT_RATE` (unreliable) and lobby, start
  and kill-feed messages reliably. Clients predict their own ship and replay
  unacknowledged inputs on each snapshot, and interpolate everything else about
  100 ms in the past.
- **Host leaves:** the match ends for everyone (v1). Host migration is later.

## Game mode: Fleet Assault
Two fleets of 5 fighters (humans first, bots fill the rest), each defending one
capital ship. Kills score points. A capital ship's hull is immune until its
shield generators are destroyed; destroying the capital ship wins at once,
otherwise the higher score wins when the clock runs out. Dead pilots respawn
from their capital ship's hangar after a few seconds.
