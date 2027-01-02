# Sunforge

A foundry hangs 4 km over a dying red star, held up by the light that pushes on its own heat shields. Above a shield you are in shade; between two shields there is nothing under you but the star, and when it flares, the gaps fill with fire.

![What you see at the start](sunforge-wow.webp)
![A flare, from behind a fighter](sunforge-play.webp)
![Plan](sunforge-plan.webp)

**Sizes.** Battle zone 13 km across. Berths 7.4 km apart, 900 m above its own shield (2.8 km wide). Seven more shields, 1.4 to 2.3 km wide, with gaps of 0.8 to 1.2 km: about 3 s at boost. In the middle the Crucible, 1.3 km of gantry with a stream of molten metal under it.

## Hazard: solar flare
A front crosses the zone from side to side at 1.8 km/s, so it reaches both fleets at once. First the star brightens and a horn sounds, then light stands in the gaps. Only the column above a shield is safe: one point-in-hexagon test, the same on every machine, and bots can ask for the nearest shade.

| | Every | Warning | Lasts | Hurts |
|---|---|---|---|---|
| Normal modes | 75 s | 4 s | 5 s | 15 a second, shield first: a full ship lives |
| Missions | 25 s | 2.5 s | 7 s | 45 a second: cross or die |

## Modes
- **Fleet Assault:** flagships are always in shade. Attackers time their run to arrive behind a flare, when the defenders have just left the gaps.
- **Dogfight:** chase someone out into the light, or be chased.
- **Last Wing:** after 90 s the outer shields turn edge-on, one pair at a time. The shade, and so the fight, shrinks to the middle.
- **Last Light:** waves come between flares. Bots caught in the open burn, so holding a shield edge is a weapon.

## Long mission: The Slagway (29 km)
1. FLYING, 12 km, 60 s: shade to shade along ten small shields, or through the slag ducts under them: covered, 140 m wide, slow.
2. COMBAT: silence the guns of the Ladle Yard.
3. FLYING, 13 km, 60 s: below the shields in raw light, dipping into the shade of hanging plant.
4. COMBAT: shoot four locks so the Crucible tips over the Umbra dock. Get out while the shields turn and the shade shrinks.

## To build
- Models: one shield kit in three sizes, Crucible, duct, fins. Shader: star, walls of light. Sound: horn, roar.
- Collision: boxes (each shield as three turned boxes), tubes, capsules. Nothing new.
- Budget: the star is part of the sky pass. Nine shields from one instanced kit, three distance levels. The lit air is one extra pass, only during a flare, drawn at a quarter of the pixels: for each one, nine six-sided columns are subtracted from a formula, with no steps. Measured in these pictures: 115 draws and 0.64 million triangles.

**Biggest risk:** glare. In a flare the HUD and red Umbra marks fade against orange, so they need a dark edge and the flare a limit on brightness. **Build size: medium, the smallest of the four.**
