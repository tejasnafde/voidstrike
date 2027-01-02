# The Ribs

A dead creature the size of a city drifts in the dark, and people live in its bones. Where its heart was they hung a red lamp, and it still beats.

![Match start](ribs-wow.webp)
![In play](ribs-play.webp)
![Plan](ribs-plan.webp)

**Sizes.** 28 km from tail to beak. Chest 7 km long, 4.5 km wide, 4 km high, 24 ribs. Spine: a tube 280 m wide with gaps between the bones. Skull 4 km long with a hall 1.2 km wide. Berths 7.8 km apart, left and right of the chest. A body has two equal sides, so the map is fair by nature.

**Hazard: the Heartbeat.** The lamp pulses and a ring of shock runs out through the chest at 900 m/s. Bone between you and the Heart protects you.

| | Warning | What happens | Every |
|---|---|---|---|
| Mild | 3 s: lamps on the bones go dark, a low double thump | A push of 40 m/s and about a fifth of the shield | 30 s |
| Wild | 2 s: the same | Three times the damage, and arcs jump between the bones of the spine on every second beat | 12 s |

**Modes**
- **Fleet Assault:** the chest is the fortress between the fleets. Cross it past the Heart (short), by the back ribs (covered), or round the neck (long, quiet).
- **Dogfight:** ribs are 200 to 300 m thick and 620 m apart, just right to break a lock.
- **Last Wing:** hiding behind a rib works for one beat. Whoever times the beat attacks while the other one is pushed.
- **Last Light:** the waves come down the spine and out between the ribs. Keep the Heart lit.

**Long mission: The Marrow Run** (28 km)
1. FLYING: into the tail, 16 km of spine. Inside is tight and safe; outside is fast and under fire. 65 s.
2. FLYING: the arcs. Slip out through the gaps and back in between beats.
3. COMBAT: the chest. Free the towns on four ribs.
4. COMBAT: hold at the Heart for five beats.
5. FLYING, then one shot: through the neck into the skull, hit the Umbra relay in the hall, leave through the face.

**To build**
- Models: one vertebra, 3 ribs (bent and scaled to 24), skull, jaw, Heart and cage, 6 kinds of homes, cable with lamps.
- Shaders: bone, home lights, the shock ring (a sphere with a bright rim), red fog round the Heart.
- Collision: capsule chains for ribs, short tubes for the spine, spheres, capsules and a tube for the skull.
- Sound: heartbeat, creaking bone, town hum, the ring as it passes.

**Budget.** Target 110 draw calls, 0.7 M triangles. 50 vertebrae and 24 ribs are instanced, homes are one mesh per rib with 2 distance levels, lamps are sprites.

**Biggest risk.** The skull. Its hall and holes need a good fit between what you see and what you hit. It lies on the edge of the battle zone, so the normal modes can ship with simple solid shapes first.

**Build size: medium.**
