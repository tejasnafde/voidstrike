# Hollow

You enter a dead-looking world through a hole and find a small red sun inside, with cities all the way round on the inner walls. There is no up: every pilot picks their own.

![Match start](hollow-wow.webp)
![In play](hollow-play.webp)
![Plan](hollow-plan.webp)

**Sizes.** Inside 14 km across, shell 3.6 km thick. Sun 0.8 km, in a cage of six turning shutters 2.3 km wide. The Throat is 1.4 km wide. Berths 7.2 km apart with the sun between them. Six shutters and half a turn of symmetry give both fleets the same light at every moment.

**Hazard: Noon.** The shutters turn, and six beams of light sweep round like a lighthouse.

| | Warning | What happens | Turn |
|---|---|---|---|
| Mild | 3 s: city lamps in front of the edge go out, sirens, the edge itself is visible | In a beam your shield does not recharge and you shine on everybody's scope | 4 min, a beam every 40 s |
| Wild | 3 s: the same | The beam burns. Near the walls its edge moves at 440 m/s, faster than any ship: get behind a spire | 100 s, a beam every 17 s |

**Modes**
- **Fleet Assault:** the cage blocks the straight line. Go round it in the light, along the spires, or on the canyon floor under the guns.
- **Dogfight:** everybody meets at the cage; the gaps between shutters are 500 m wide.
- **Last Wing:** the beams sweep every hiding place in turn. Shade is shelter for 20 seconds.
- **Last Light:** the cities go dark one by one as waves break through. A dark map means you are losing.

**Long mission: The Way In** (27 km)
1. COMBAT: break the picket outside, in front of the hole.
2. FLYING: the Throat, 3.6 km straight down, then out into the light.
3. FLYING: a third of the way round the world in the city canyon, 75 s, in step with the shade.
4. COMBAT: the gun towers at the canyon's end.
5. FLYING, then one shot: climb to the cage, in through a gap, hit the shutter drive, out through the next.

**To build**
- Models: shell in 20 equal plates with 3 distance levels, 12 buildings, spire kit, shutter, lift shaft, Throat ring.
- Shaders: ground with city lights, sun, beams (one formula for light, fog and damage).
- Collision: one height field on the inside of a sphere (the moon's, turned inside out), capsules and boxes for spires, arcs for shutters.
- Sound: city bed, sirens, a deep drone when a beam passes.

**Budget.** Target 180 draw calls, 1.0 M triangles: the tightest of the four, because the far side is always in view. Beyond 3 km cities are only a light texture; buildings exist within 3 km of the camera.

**Biggest risk.** That budget, and the missing horizon: new pilots may get lost. Each quarter of the world needs its own look and the HUD an arrow to the own flagship.

**Build size: large,** the biggest of the four.
