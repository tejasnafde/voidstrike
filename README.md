<h1 align="center">VOIDSTRIKE</h1>

<p align="center"><b>5v5 space dogfights. Kill the generators, break the flagship.</b></p>

<p align="center">
  <a href="https://github.com/tejasnafde/voidstrike/releases/tag/v0.1.0"><b>Download for Windows, macOS and Linux</b></a>
  &nbsp;·&nbsp; free &nbsp;·&nbsp; no account &nbsp;·&nbsp; works offline with bots
</p>

![A Helios fighter flying at the station with a gas giant behind it](docs/shots/models/ingame-chase.jpg)

Two carriers hang over a ringed gas giant. Ten pilots launch from their hangars, fight through
an asteroid field and a broken station, and try to bring the other flagship down. Fly solo
against nine bots, or open a lobby and fill the seats with friends. Empty seats get bots.

## Play

1. Get the package for your machine from the [release page](https://github.com/tejasnafde/voidstrike/releases/tag/v0.1.0).
2. Unpack it and start Voidstrike.
3. The builds are not signed yet, so the first start needs one extra click:
   - **Windows:** on the blue "Windows protected your PC" box, click "More info", then "Run anyway".
   - **macOS:** open it once, then go to System Settings > Privacy & Security and press "Open Anyway".
4. "Fly solo" starts a match at once. "Host a match" gives you a six-letter code to share;
   friends type it under "Join a match". Everyone in a match needs the same build.

## The fight

![Attacking the Umbra flagship, its hangar open and generators marked](docs/shots/models/ingame-carrier-wide.jpg)

- Each flagship is kept alive by **three generators**. Destroy them and the hull is open.
- Guns are always ready. **Missiles need a lock:** hold the target near the centre until the
  lock completes, then fire.
- Shields come back when you stay out of fire. Hull does not.
- You launch from your own carrier's hangar, and you launch again every time you die.

## The ships

Two factions, three classes each. All of them were designed for this game and built by
scripts in `assets/blender/`.

| Helios Vanguard | Umbra Syndicate |
|---|---|
| ![Helios interceptor](docs/shots/models/helios-interceptor-hero.jpg) | ![Umbra fighter](docs/shots/models/umbra-fighter-hero.jpg) |
| ![Helios bomber](docs/shots/models/helios-bomber-hero.jpg) | ![Umbra flagship](docs/shots/models/umbra-capital-hero.jpg) |

| Class | Good at |
|---|---|
| Interceptor | Speed and turning. Wins the chase, loses the slugging match. |
| Fighter | A bit of everything. |
| Bomber | Slow and tough, with the fastest missile lock. Built for generators. |

## Controls

Every controller button can be changed under Settings > Controller.

| | Mouse and keyboard | Controller |
|---|---|---|
| Steer | Mouse or arrow keys | Right stick |
| Roll and throttle | A / D and W / S | Left stick |
| Guns | Left click or F | RT |
| Missile | Right click or G | LT |
| Boost | Shift | A |
| Brake | Space | B |
| Evade left / right | Q / E | LB / RB |
| Next target | T | X |

![Launching from the hangar](docs/shots/models/ingame-hangar-launch.jpg)

## How it is built

- **TypeScript, three.js and Vite**, in an Electron shell. The same build runs in a browser.
- **Peer-to-peer:** one player's machine runs the match and the others connect to it directly
  over WebRTC. A small Cloudflare Worker only introduces the players to each other. If the
  host leaves, another player takes the match over.
- **The same match on every machine:** the simulation is deterministic and uses its own
  maths (`src/shared/dmath.ts`), because `Math.sin` and friends give different answers on
  different chips and engine versions. CI checks one result on Linux x64, Linux arm64 and Windows.
- **Nothing downloaded:** ships are built by Blender scripts, and sounds, music, effects and
  the sky are generated in code.
- **Every package is started in CI** on Windows, macOS and Linux before it can be released.

More in [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md), [`docs/DESKTOP.md`](docs/DESKTOP.md)
and [`docs/PERFORMANCE.md`](docs/PERFORMANCE.md).

## Run it from source

```
npm install
npm run dev          # the game in a browser
npm test             # the tests
npm run desktop:install && npm run desktop:dev   # the desktop app
```

## Status

An early test build. Known rough edges are listed in [`docs/TODO.md`](docs/TODO.md).
Third-party code is listed in [`THIRD-PARTY.md`](THIRD-PARTY.md).

## Licence

The code is under the [MIT licence](LICENSE). The ships, textures, music, sounds, icon and
screenshots are under [CC BY-NC 4.0](LICENSE-ASSETS.md): share and change them with credit, but
do not sell them or anything that contains them. The name Voidstrike stays with this project.
