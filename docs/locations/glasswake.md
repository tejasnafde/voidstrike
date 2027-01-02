# Glasswake

A small planet split in two, its walls melted to black glass, its core still burning in the gap. Someone tried to stitch it shut with towers and cables, and the stitches are tearing.

![Match start](glasswake-wow.webp)
![In play](glasswake-play.webp)
![Plan](glasswake-plan.webp)

**Sizes.** Planet 28 km across. Crack 3.6 km wide at the top, about 0.7 km at its narrowest (5 to 8 km down), then a core hall 8 km wide around a core of 4.6 km. Berths 7.3 km apart, in the mouth of the crack. The layout is the same after half a turn, so it is fair.

**Hazard: the Grind.** The halves shift against each other. Four marked strips of wall take turns.

| | Warning | What happens | Every |
|---|---|---|---|
| Mild | 4 s: horn, seams in the strip turn white, grit falls | Rocks cross one strip for 5 s, a hit costs about a quarter of the shield and never kills | 40 s |
| Wild | 3 s: the same | Two strips at once, and the walls there close by up to 120 m a side; the gap never drops below 150 m | 20 s |

**Modes**
- **Fleet Assault:** attack over the top in the open, along the North ledge, or from below out of the glow. Torn cables make gates in front of each flagship.
- **Dogfight:** the Keystones, slabs of hanging glass, are the ring everybody circles.
- **Last Wing:** no quiet corner. The ledges are rock fall strips, and a ship deep in the crack stands out against the glow.
- **Last Light:** waves climb out of the crack, lit from below, so you see them come.

**Long mission: Through the Planet** (30 km, either way)
1. FLYING: dive from the battle zone past the last stitch.
2. FLYING: the narrows, 70 s. Fast line in the middle, or covered line behind ribs of glass.
3. COMBAT: the core hall. Break three Umbra drills that circle the core.
4. FLYING: out the other side while the walls close behind you, 75 s.
5. COMBAT: an Umbra flagship waits at the far mouth.

**To build**
- Models: one wall piece of 1 x 1 km in 4 forms, 12 slabs, tower, cable piece, core.
- Shaders: black glass with seams, core, depth glow fog (one formula, no volume texture).
- Collision: two height fields (one per wall, like the moon), hull spheres and boxes for slabs, capsules for cables.
- Sound: horn, grinding, rock hits, a core rumble that grows with depth.

**Budget.** Target 130 draw calls, 0.8 M triangles. Walls are instanced with 3 distance levels; you never see more than about 6 km of crack at full detail. The outer planet is one low mesh.

**Biggest risk.** Moving walls. Collision must move with the clock on every machine, and bots must know which strip is closed. Ship it first with rock falls only.

**Build size: large.**
