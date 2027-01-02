# Locations: concept pictures

Four places for new maps. Concept only: nothing here is in the game yet.

| Place | Build size | Sheet |
|---|---|---|
| Glasswake, a planet split in two | large | [glasswake.md](glasswake.md) |
| The Ribs, a dead creature with towns in its bones | medium | [ribs.md](ribs.md) |
| Icefall, a comet breaking up at its sun | medium | [icefall.md](icefall.md) |
| Hollow, a world with a sun inside | large, the biggest | [hollow.md](hollow.md) |

Every game mode is meant to work in every place. Sizes in the plans and the scenes agree, but a plan is the
layout to build and a scene is only built where its camera looks: Icefall's far lobe and melt hall, for
example, exist only in the plan.

## How the pictures are made
- `render/<place>.py` builds the scene in Blender 4.5 from noise and simple shapes, with the real ships
  from `public/models` at true size. No textures, no downloads.
- `render/grade.py` adds sky, fog, shafts of light, bloom and tone mapping from formulas a game shader can run.
- `render/plans.mjs` draws the plans.

```
node docs/locations/render/unpack.mjs models-plain
VS_MODELS=models-plain blender -b --factory-startup -P docs/locations/render/run.py -- ribs wow 1 96 out
python3 docs/locations/render/grade.py out out          # needs numpy and pillow
node docs/locations/render/plans.mjs out
```
Do not run Blender on a small machine: a full-size picture took 3 to 17 minutes on a 4-core GitHub runner.

## What would look different in the game
- Light here bounces and every lamp casts true shadows. In the game most of that is one shadow map and baked or faked light.
- Scenes are not cut to the budget: they use several million triangles. The budgets in the sheets are estimates, not measurements.
- The opening pictures place the ships for the view, not exactly on their berths.
