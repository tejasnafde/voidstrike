# Stormwell

A refinery hangs from six gas-filled lift cells in the eye of a storm, deep in a gas giant, with a burning layer far below. Lightning puts out your instruments and rising columns of air throw you kilometres up, and good pilots use both.

![What you see at the start](stormwell-wow.webp)
![Instruments out in an updraft](stormwell-play.webp)
![Plan](stormwell-plan.webp)

**Sizes.** The eye is 12 km across and 7 km of height is in play. Berths 7.2 km apart. In the middle a riser with three decks, six arms of 2.3 km that end in lightning masts, and six lift cells 800 m wide. The cloud wall has no hard edge: turbulence turns you round, as the boundary does today.

## Hazard: lightning, with updrafts
Charge crawls up one mast, blue and crackling, then it is struck. Within 900 m the HUD, radar, locks and missile guidance are out; guns and engines work. Masts are struck in an order set by the clock that changes sides each time. Six updrafts stand still and blow in opposite pairs; the cloud floor swells under the next one.

| | Strike every | Warning | Instruments out | Updraft |
|---|---|---|---|---|
| Normal modes | 40 s, one mast | 3.5 s | 3 s | +150 m/s, 5 s in 20 |
| Missions | 12 s, two masts | 2.5 s | 6 s | +250 m/s, always on |

## Modes
- **Fleet Assault:** a strike near a flagship blinds its turrets for 3 s. That is the moment to go in.
- **Dogfight:** height is the prize. Ride up, then dive out of the sun of a flash.
- **Last Wing:** no dull hiding: a flash shows everyone's outline against the wall, and after 90 s the decks' lamps and the radar show all.
- **Last Light:** waves come up out of the floor. One strike called on a mast by the team, once a wave.

## Long mission: The Intake (30 km)
1. FLYING, 12 km, 60 s: along the intake line through a cloud canyon. Inside the pipe (160 m wide) or over it in the lightning.
2. COMBAT: take the pump station, mostly without instruments.
3. FLYING, 15 km, 70 s: dive to the burning layer, then ride an updraft up the eye.
4. COMBAT: cut the lift cells from below. The Umbra deck drops, and the flagship moored to it.

## To build
- Models: riser piece, deck, mast, lift cell. Shader: cloud wall and floor. Sound: wind, thunder by distance, dead-instrument hum.
- Sim: a wind that pushes ships, and a "blind" timer on each ship. Both are new rules.
- Collision: tubes, capsules, spheres. Clouds have none.
- Budget: walls and floor are **solid** surfaces with a cloud shader, about 50 thousand triangles and two draws, not see-through. Soft puffs: at most 40, none on low. The cloud noise must be baked into a texture; the picture computes it for each pixel, which a laptop could not do. Measured in these pictures: 79 draws and 0.58 million triangles.

**Biggest risk:** the cloud shader on the laptop, as it covers the whole screen. Test that alone first. **Build size: medium, second of the four.**
