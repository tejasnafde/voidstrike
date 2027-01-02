# The Hinge

A jump gate has broken open like a clasp and jammed, and through it you see another place under another sky. Fly in and you are there: one battle with a fold in the middle, red Cinder on one side and green Verdigris on the other.

![What you see at the start](hinge-wow.webp)
![Just before the jump](hinge-play.webp)
![Plan](hinge-plan.webp)

**Sizes.** Each half is about 7 km deep and 10 km wide. Helios is berthed in Cinder and Umbra in Verdigris, each 3.6 km from the gate, 7.2 km of flying in all. The opening is 1.5 km wide. Two thrown-off shards, 2.7 km to either side, are smaller windows of 480 m, so nobody can block the one door.

**One battle, not two.** Shots, missiles, sound and radar go through. The radar shows the map unfolded, as in the plan. The hazard keeps mixing the two halves.

## Hazard: the surge
Light runs round the ring and a hum climbs, then the gate pulls in everything within 1.5 km and throws it out on the other side. It hurts only if you hit the ring.

| | Every | Warning | Pull | Extra |
|---|---|---|---|---|
| Normal modes | 60 s | 4 s | 60 m/s, 4 s | none |
| Missions | 20 s | 2.5 s | 140 m/s, 5 s | the shards swap exits |

## Modes
- **Fleet Assault:** only one flagship can be hurt at a time, so all ten are drawn to one side; the surge brings help or trouble.
- **Dogfight:** you come back on the side where more ships are.
- **Last Wing:** at 75 s the shards close, at 100 s the gate throws everyone into one half and shuts.
- **Last Light:** waves come from both sides in turn. To end a wave, clear both.

## Long mission: Through-line (30 km)
1. FLYING, 13 km, 65 s: a trench with four shards. What is walled up in Cinder is open in Verdigris, so you jump to get past.
2. COMBAT: clear the Cinder side of the gate.
3. COMBAT: clear Verdigris. The relays on both sides must fall within 30 s of each other, so the team splits.
4. FLYING, 12 km, 60 s: out through the dead shipyard while the gate comes apart behind you.

## To build
- Models: gate leaf, pin, slabs, dead gates (the same leaf again). Shader: opening, two skies. Sound: hum, jump, a different room tone on each side.
- Sim: both halves are in one space, far apart; the opening moves you by a fixed step. Bots, missiles, locks, lasers, camera and prediction must all know it.
- Collision: arcs in one plane, boxes, spheres. All exist.
- Budget: the far side is a second drawing of the scene, cut to the opening: measured in these pictures, 98 draws and 1.1 million triangles for both sides together, just over the limit until the gate has a far model. When the gate is small on screen, it is an old picture, renewed a few times a second.

**Biggest risk:** the jump touches almost every system in the sim and the net code, and the second drawing can cost the laptop a third more frame time. **Build size: large, the largest of the four.**
