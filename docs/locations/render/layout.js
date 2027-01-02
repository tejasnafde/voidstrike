// The numbers of the four places, in metres, shared by the 3D pictures and the plans.
// Axes as in src/shared/map.ts: Y up, the two flagships lie broadside on the Z axis.

export const SUNFORGE = {
  berth: 3700,
  berthHeight: 560,
  plates: [
    { id: 'helios', x: 0, z: 3700, r: 1400 },
    { id: 'umbra', x: 0, z: -3700, r: 1400 },
    { id: 'centre', x: 0, z: 0, r: 1150 },
    { id: 'ne', x: 2350, z: -1500, r: 820 },
    { id: 'se', x: 2350, z: 1500, r: 820 },
    { id: 'nw', x: -2350, z: -1500, r: 820 },
    { id: 'sw', x: -2350, z: 1500, r: 820 },
    { id: 'east', x: 4300, z: 0, r: 700 },
    { id: 'west', x: -4300, z: 0, r: 700 },
  ],
  // Slag ducts: covered ways a fighter can fly through.
  ducts: [
    { a: [-2350, 150, 760], b: [-2350, 150, -760], outer: 96, inner: 70 },
    { a: [-1700, 150, 2150], b: [-1050, 150, 2800], outer: 96, inner: 70 },
    { a: [-1700, 150, -2150], b: [-1050, 150, -2800], outer: 96, inner: 70 },
  ],
};
