# The Long Fall

Somebody has cut the elevator, and 26 km of tether falls with both fleets beside it. The place falls too, so the tether stands still around you while the planet comes up, a little closer each minute, until its lower end burns.

![What you see at the start](longfall-wow.webp)
![Down the tether, from behind a fighter](longfall-play.webp)
![Plan](longfall-plan.webp)

**Sizes.** Battle zone 13 km across and 10 km high. Berths 7.4 km apart; both flagships fall at the same speed, so for the game they stand still. In the middle the dock ring Highgate, 1.8 km wide. The tether is three strands round an open shaft 100 m wide, with a collar every 500 m. Eight broken lengths of 600 to 1200 m float beside it, the same for both sides.

## Hazard: the whip
A bend runs down the tether at 900 m/s and couplings burst off as it passes. You see it coming as a line of sparks and hear steel groan. The bend is a formula of height and time, so every machine and every bot knows where the strands are.

| | Every | Warning | Bend | Shed pieces |
|---|---|---|---|---|
| Normal modes | 60 s | 4 s | 120 m | 2, along marked lines |
| Missions | 20 s | 3 s | 330 m | 8, and the shaft pinches shut |

## Modes
- **Fleet Assault:** shoot an orange coupling just before the whip and the shed piece flies at the enemy flagship.
- **Dogfight:** up and down matter: dive along the strands, break out at a collar.
- **Last Wing:** the planet is the clock. At 90 s the air reaches the lower half and closes it, 50 m a second upward.
- **Last Light:** waves climb the tether from below; Highgate is what you hold.

## Long mission: Last Car Down (26 km)
1. FLYING, 12 km, 60 s: dive down the outside, or inside the shaft past climbers.
2. COMBAT: guard the last car with people in it while it is uncoupled.
3. FLYING, 12 km, 60 s: on down, with a whip every 20 s.
4. COMBAT: cut six couplings so the burning end falls in the sea and not on the city.

## To build
- Models: strand piece, collar, climber, Highgate. Shader: planet with its edge of air, burning end. Sound: groan, snap, wind near the end.
- Collision: capsules and arcs **that move by the clock**. The engine's are all fixed today: this is the real work, with the client's prediction.
- Budget: one 500 m tether piece, instanced, bent in the vertex shader, three distance levels; below 9 km only three plain rods. The planet is sky. Measured in these pictures: 79 draws and 0.57 million triangles.

**Biggest risk:** moving collision that must agree on all machines. The fallback keeps the tether still in normal modes and lets only the shed pieces move. **Build size: large, third of the four.**
