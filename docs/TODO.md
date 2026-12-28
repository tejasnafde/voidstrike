# Voidstrike: open items

Things decided to do later, and known issues nobody is working on. Remove a line
when it is done. Work in progress lives in branches, not here.

## Before a wider release

- **Controller rebind screen** (owner, 2026-12-28). A pad that does not report the
  standard layout gets its buttons wrong, and a tester has no fix. The owner's own
  cheap pad (HID vendor 0079, product 0006) is handled outside the game by the
  separate `bloodmap` remapper, so this is not needed for his testing. Friends will
  not have `bloodmap` or its driver. Add a rebind screen in settings (per pad,
  saved, with a reset) before the build goes to more people.
- Sign the packages. Windows SmartScreen and macOS Gatekeeper warn on the unsigned
  builds.
- Replace the default Electron icon.
- Arrow-key steering as a fallback for players with no mouse.

## Known issues

- Carrier hull edges are sharp and the plating repeats.
- Equipment bays look like a maze close up, and pilots are simple shapes.
- Carrier collision boxes are squarer than the tapered wings, so a ship can hit
  empty space near a wing tip.
- The camera can clip through the wall inside the station tunnel.
- HUD labels are thin at small sizes.
- Painted edges on ships are slightly jagged close up since texture compression.

## Never tested

- A real controller, an Intel Mac, Linux, and a match between two machines over a
  real network.
- The signaling Worker has never been deployed.
