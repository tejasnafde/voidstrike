# Icefall

A comet is breaking up in front of its sun, and the fight happens in its wake. Ice tunnels open and close through its heart, and its tail blinds everybody's sensors.

![Match start](icefall-wow.webp)
![In play](icefall-play.webp)
![Plan](icefall-plan.webp)

**Sizes.** Main piece with its far lobe 15 km, two shelter rocks of 3.4 km. Berths 7.5 km apart, each in the shade of its own rock, mirrored. Main tunnel 340 m wide, side tunnel 150 m. Crumbs of 10 to 340 m fill the middle.

**Hazard: the Shear.** The ice cracks on a fixed beat. In the battle zone three vents burst; in the tunnels gates of ice slide shut while others open.

| | Warning | What happens | Every |
|---|---|---|---|
| Mild | 3.5 s: cracking, gate lamps turn red, seams glow | Vents push at 60 m/s and hide you; gates close to a hole 100 m wide | 36 s |
| Wild | 2.5 s: the same | Gates close fully for 6 s and the next one opens; a vent strips the shield | 18 s |

**The tail hides you.** Inside it a lock works only to 600 m. Engine glow still shows, so it is cover, not a hiding place.

**Modes**
- **Fleet Assault:** the crumb field is the short way with good cover, the tail is the blind way round, the sunward side is fast with the sun behind you.
- **Dogfight:** the sun is a weapon: attack out of it.
- **Last Wing:** after 60 s the tail thins out, so nobody can wait in it.
- **Last Light:** waves come out of the sun, first as shadows on the disc.

**Long mission: The Long Thaw** (26 km)
1. FLYING: up the tail to the tunnel mouth, 20 s.
2. FLYING: the ice tunnel, 70 s. Race the gates on the wide line, or take the narrow side tunnel without gates.
3. COMBAT: the melt hall, 2 km wide. Destroy the Umbra heaters that split the comet.
4. FLYING: the last gates, each slower to open than the one before.
5. COMBAT: out on the sunny side, in full glare, against the ship that gave the order.

**To build**
- Models: 3 large rocks, 10 crumbs, tunnel piece in 5 forms, gate blade, vent.
- Shaders: ice with light in thin edges, crust, sun disc, streaked tail (long sprites and fog).
- Collision: spheres and hulls of boxes for rocks, tubes for tunnels, boxes for blades.
- Sound: cracking, steam, a muffled mix inside the tail.

**Budget.** Target 120 draw calls, 0.6 M triangles. Crumbs are instanced like today's asteroids, tunnels are drawn by section, the sun is sky.

**Biggest risk.** Overdraw. Large soft sprites for the tail are what a GTX 1650 Ti handles worst. The tail should be fog by formula plus few sprites, at half size.

**Build size: medium,** the smallest of the four for the battle zone alone.
