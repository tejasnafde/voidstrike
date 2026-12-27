# Ship models

Blender Python scripts are the source; `public/models/*.glb` is their committed
output. The game builds without Blender.

- One model: `assets/blender/run.sh helios_fighter [texture size]`
- All: `npm run build:models`, or name some: `npm run build:models -- helios_fighter`
- `guard.sh` refuses to start when the load is 5 or more for Blender (6 for the browser), swap is above 3300 MB, or
  another model build or screenshot run is going. `run.sh` runs Blender on two
  threads at background priority and kills it above 1500 MB or after 8 minutes
  without a finished bake. Iterate at 1024 px (the default)
- `run.sh` ends by packing the model (see below), so Node and `npm install` are needed too.
- Look at them: `npx vite`, then `/dev/models.html`. Screenshots: `shoot.mjs`.

## How a fighter is made
1. The script builds parts in game space (metres, +X right, +Y up, forward -Z)
   with `vslib/geo.py` and `vslib/kit.py`. Each face carries a material id, a
   texel density and the node it belongs to; each corner carries panel
   coordinates in metres.
2. `vslib/export.py` drops faces nobody can see, trims to the triangle budget,
   unwraps, and has `vslib/bake.py` bake position, normals, rounded edges and
   occlusion with Cycles.
3. `vslib/paint.py` paints on that data: plating, fasteners, doors, machinery
   height fields, markings, soot, streaks, chips. Everything is placed in metres
   on the ship, so it crosses UV seams.
4. The result is one textured mesh split into nodes, a low-detail copy, and
   empties: `engine.N` (radius, depth), `light.*` (colour, blink), `muzzle.N`,
   `fire.N`. A moving part's `boost_turn` and `boost_shift` say how it opens.

Bakes are cached in the temp folder while the mesh is unchanged, so a paint
change rebuilds in about 40 seconds.

Bakes run at the first size given and the file holds the second: `run.sh helios_fighter 2048 1024`.
Fighters ship 1024 px maps: side by side with 2048 they differ only in a cockpit close-up.
Capital ships use no bake: `helios_capital.py` and `umbra_capital.py` paint two tiling sheets
(`vslib/sheets.py`) and `vslib/capital.py` stops the build if anything enters the clear hangar
or the overall size leaves `CAPITAL_SIZE`. `shoot-game.mjs` takes screenshots of the real game.

## Packing
Blender writes a large plain file to the temp folder (`voidstrike-raw`). `pack.mjs` turns it into
the one in `public/models`: meshopt for the geometry, KTX2 (ETC1S) for the pictures, which stay
compressed on the GPU. `run.sh` does this by itself. To repeat only this step:
`node assets/blender/pack.mjs $TMPDIR/voidstrike-raw public/models helios-fighter`.
- Never edit or commit an unpacked `.glb`; `src/render/ships/packed.test.ts` checks.
- Corners are rounded to a grid of 1 mm on a fighter and 3 cm on a carrier, and still
  load as floats in metres, because the hull shaders read them so.
- A new picture kind needs a rule in `PICTURES`. ETC1S blurs hard colour edges a little within
  4 x 4 pixels: visible with the camera at arm's length, not in play.
