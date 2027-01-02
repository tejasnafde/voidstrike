// The numbers of the four places, in metres, shared by the 3D pictures and the plans.
// Axes as in src/shared/map.ts: Y up, the two flagships lie broadside on the Z axis.

export const SUNFORGE = {
  berth: 3700,
  berthHeight: 900,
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

export const STORMWELL = {
  berth: 3600,
  wall: 6000, // radius of the eye at deck height; turbulence pushes back from here
  floor: -4200,
  decks: [{ y: 0, r: 560 }, { y: 900, r: 380 }, { y: -1150, r: 420 }],
  riser: { top: 2700, bottom: -7000, r: 120 },
  masts: [0, 60, 120, 180, 240, 300].map((d) => ({ x: 2300 * Math.cos((d * Math.PI) / 180), z: 2300 * Math.sin((d * Math.PI) / 180), bottom: -700, top: 1250 })),
  cells: [30, 90, 150, 210, 270, 330].map((d) => ({ x: 1050 * Math.cos((d * Math.PI) / 180), z: 1050 * Math.sin((d * Math.PI) / 180), y: 1900, r: 400 })),
  vents: [30, 90, 150, 210, 270, 330].map((d) => ({ x: 1800 * Math.cos((d * Math.PI) / 180), z: 1800 * Math.sin((d * Math.PI) / 180), r: 260 })),
};

export const LONGFALL = {
  berth: 3700,
  top: 5200,
  bottom: -26000,
  strand: { spread: 150, r: 24 }, // three strands round an open shaft 100 m wide
  collar: { every: 500, r: 215, tube: 26 },
  gate: { ring: 820, tube: 70 },
  // Broken lengths of the upper tether that fall beside it, mirrored in z.
  wrecks: [
    { x: -1500, y: 300, z: 1700, len: 900, tilt: 0.5 }, { x: 1700, y: -700, z: 1300, len: 1200, tilt: -0.9 },
    { x: -2700, y: -900, z: 800, len: 700, tilt: 1.2 }, { x: 2900, y: 600, z: 2300, len: 600, tilt: 0.2 },
  ],
};

export const HINGE = {
  berth: 3600, // from the gate, one flagship on each side
  aperture: 790,
  ring: 930,
  tube: 105,
  shards: [{ x: -2700, y: 500, r: 240 }, { x: 2600, y: -600, r: 240 }],
  reach: 5200, // radius of each half, round a point 1.9 km in front of the gate
};
