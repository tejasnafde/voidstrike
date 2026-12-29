// The solid shape of each carrier, for the sim: a few convex blocks that follow the
// drawn hull. The numbers come from the Blender scripts that build the models
// (assets/blender/helios_capital.py and umbra_capital.py); change them together.
// CAPITAL_HULL in map.ts is the older, rougher outline that drawings still use.
//
// Local carrier space as in map.ts: metres, forward -Z, up +Y, right +X.
//
// Two things are simpler than the model on purpose. Masts, rails, trusses and gun feet
// (all under about 6 m) are left out. The bay ends are flat walls on the planes that
// HANGAR promises, although the drawn wall sits up to 4.4 m behind them.

import type { Team, Vec3 } from './types';
import type { TubeCollider } from './map';

/** The smallest convex solid around its points. */
export interface ConvexCollider {
  shape: 'convex';
  points: Vec3[];
}

export interface HullSolid {
  name: string;
  collider: ConvexCollider | TubeCollider;
}

type Row = readonly [y: number, halfWidth: number];
type Station = readonly [z: number, scale: number];
type Chord = readonly [x: number, zLead: number, zTrail: number];
type Span = readonly [low: number, high: number];

const solid = (name: string, points: Vec3[]): HullSolid => ({ name, collider: { shape: 'convex', points } });

const block = (name: string, x: Span, y: Span, z: Span): HullSolid =>
  solid(name, x.flatMap((px) => y.flatMap((py) => z.map((pz): Vec3 => [px, py, pz]))));

/** A cross-section, the same on both flanks, scaled about (0, cy) at each station along the hull. */
const loft = (name: string, rows: readonly Row[], stations: readonly [Station, Station], cy = 0): HullSolid =>
  solid(name, stations.flatMap(([z, k]) => rows.flatMap(([y, w]): Vec3[] => [[-w * k, cy + (y - cy) * k, z], [w * k, cy + (y - cy) * k, z]])));

/** A slab wing on one side: its outline seen from above, its thickness at the first and the last chord. */
const wing = (name: string, side: 1 | -1, chords: readonly Chord[], root: Span, tip: Span): HullSolid => {
  const x0 = chords[0]![0];
  const x1 = chords[chords.length - 1]![0];
  return solid(name, chords.flatMap(([x, lead, trail]) => {
    const t = (x - x0) / (x1 - x0);
    return [0, 1].flatMap((i): Vec3[] => {
      const y = root[i]! + (tip[i]! - root[i]!) * t;
      return [[side * x, y, lead], [side * x, y, trail]];
    });
  }));
};

const engines: readonly HullSolid[] = [-62, 0, 62].map((x) => ({
  name: 'engine',
  collider: { shape: 'tube', a: [x, 0, 325], b: [x, 0, 388], outer: 30, inner: 0 },
}));

// ---------------------------------------------------------- Helios Vanguard

const H_PROW: readonly Row[] = [[-28, 18], [-16, 33], [6, 34], [20, 17]];
const H_FORE: readonly Row[] = [[-48, 38], [-22, 70], [14, 72], [48, 42]];
const H_AFT: readonly Row[] = [[-62, 52], [-30, 92], [18, 95], [62, 62]];
const H_WING: readonly Chord[] = [[84, 118, 304], [128, 132, 300], [168, 154, 288], [202, 176, 266], [208, 186, 256]];

const HELIOS: readonly HullSolid[] = [
  loft('prowTip', H_PROW, [[-398, 0.48], [-355, 0.84]], -4),
  loft('prow', H_PROW, [[-355, 0.86], [-262, 1]], -4),
  loft('foreTip', H_FORE, [[-270, 0.55], [-225, 0.88]]),
  loft('foreNeck', H_FORE, [[-225, 0.88], [-185, 1]]),
  loft('fore', H_FORE, [[-185, 1], [-134, 1]]),
  block('foreGunFeet', [-13, 13], [-46, 46], [-243, -217]),
  block('bayWallFore', [-99, 99], [-37, 37], [-142, -130]),
  solid('bayFloor', [-136, 56].flatMap((z) => [-1, 1].flatMap((q): Vec3[] => [[q * 98, -36, z], [q * 99, -52, z], [q * 80, -72, z]]))),
  solid('bayRoof', [-136, 56].flatMap((z) => [-1, 1].flatMap((q): Vec3[] => [[q * 98, 36, z], [q * 99, 52, z], [q * 80, 72, z]]))),
  block('bayWallAft', [-99, 99], [-37, 37], [50, 62]),
  loft('aft', H_AFT, [[54, 1], [250, 1]]),
  loft('stern', H_AFT, [[250, 1], [328, 0.9]]),
  block('gunHousePort', [-80, -47], [25, 60], [263, 317]),
  block('gunHouseStarboard', [47, 80], [25, 60], [263, 317]),
  wing('wingPort', -1, H_WING, [-20, 4], [-16, 0]),
  wing('wingStarboard', 1, H_WING, [-20, 4], [-16, 0]),
  block('deckhouse', [-45, 45], [60, 75], [109, 243]),
  block('deckhouseTop', [-34, 34], [75, 87], [126, 234]),
  block('tower', [-23, 23], [87, 156], [133, 207]),
  block('towerHead', [-51, 51], [155, 176], [137, 183]),
  ...engines,
];

// --------------------------------------------------------- Umbra Syndicate

// Its flanks step in near the top, so the hull is a wide lower block and a narrower upper one.
const U_FORE: readonly Row[] = [[-48, 46], [-34, 67], [30, 67]];
const U_FORE_TOP: readonly Row[] = [[30, 52], [48, 46]];
const U_AFT: readonly Row[] = [[-62, 70], [-44, 91], [26, 91]];
const U_AFT_TOP: readonly Row[] = [[26, 81], [62, 74]];

/** One of the two unequal prongs of the split prow. */
const ram = (name: string, x: Span, z: number): HullSolid =>
  solid(name, x.flatMap((px) => ([[z, 5], [z + 26, 15], [-262, 23]] as const).flatMap(([pz, h]): Vec3[] => [[px, -4 - h, pz], [px, -4 + h, pz]])));

const UMBRA: readonly HullSolid[] = [
  ram('ramPort', [-34, -8], -400),
  ram('ramStarboard', [14, 34], -374),
  solid('prowGuns', [-397, -350].flatMap((z): Vec3[] => [[-7, 4, z], [7, 4, z], [0, -11, z]])),
  loft('prow', [[-20, 15], [12, 15]], [[-352, 0.8], [-262, 1]], -4),
  loft('foreTip', [[-48, 46], [-34, 66], [30, 66], [48, 46]], [[-268, 0.71], [-250, 0.76]]),
  loft('foreNeck', U_FORE, [[-250, 0.89], [-205, 0.93]]),
  loft('foreNeckTop', U_FORE_TOP, [[-250, 0.89], [-205, 0.93]]),
  loft('fore', U_FORE, [[-205, 1], [-134, 1]]),
  loft('foreTop', U_FORE_TOP, [[-205, 1], [-134, 1]]),
  block('bayWallFore', [-99, 99], [-37, 37], [-143, -130]),
  block('bayFloor', [-99, 99], [-60, -36], [-136, 56]),
  block('bayFloorPlate', [-87, 87], [-72, -60], [-136, 56]),
  block('bayRoof', [-99, 99], [36, 60], [-136, 56]),
  block('bayRoofPlate', [-87, 87], [60, 72], [-136, 56]),
  block('bayWallAft', [-99, 99], [-37, 37], [50, 63]),
  loft('aft', U_AFT, [[54, 1], [276, 1]]),
  loft('aftTop', U_AFT_TOP, [[54, 1], [276, 1]]),
  loft('stern', U_AFT, [[276, 0.93], [328, 0.89]]),
  loft('sternTop', U_AFT_TOP, [[276, 0.93], [328, 0.89]]),
  block('gunHousePort', [-82, -45], [25, 60], [265, 315]),
  block('gunHouseStarboard', [45, 82], [25, 60], [265, 315]),
  wing('wingPort', -1, [[84, 126, 294], [150, 126, 294]], [-18, 2], [-18, 2]),
  wing('wingTipPort', -1, [[150, 140, 270], [208, 168, 262]], [-18, 2], [-16, 0]),
  wing('wingStarboard', 1, [[84, 128, 260], [140, 150, 292]], [-18, 2], [-18, 2]),
  wing('wingTipStarboard', 1, [[140, 150, 292], [207, 164, 292]], [-18, 2], [-18, 1]),
  block('deckhouse', [-55, 43], [60, 77], [107, 253]),
  block('deckhouseTop', [-32, 40], [77, 89], [128, 232]),
  block('tower', [-23, 23], [89, 157], [134, 206]),
  block('towerHead', [-51, 31], [155, 176], [137, 184]),
  block('towerPod', [31, 51], [160, 178], [147, 173]),
  ...engines,
];

/** Everything solid on each team's carrier, except the hardpoints. */
export const CARRIER_SOLIDS: Readonly<Record<Team, readonly HullSolid[]>> = { 0: HELIOS, 1: UMBRA };
