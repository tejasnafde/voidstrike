// The arena, as static data. The sim collides with it and render draws it, so a
// change here moves both. Owned by the sim job.
//
// Units and space: metres, one right-handed world space, Y up, origin at the hub
// of the ring station. Angles are radians. "Local" means a capital ship's own
// space: forward -Z, up +Y, right +X, origin at the middle of its hull.
//
// Layout: the ring stands upright in the XY plane, so its axis is Z. The two
// capital ships lie broadside to each other on that axis, 4200 m apart, and each
// hangar opens straight at the station. The moon is below, the asteroid field is
// out on -X. Everything but the shape of the two carriers is mirrored across z = 0, so
// neither team has better ground.

import { cos, hypot, sin } from './dmath';
import type { CapitalState, HardpointKind, Quat, Team, Vec3 } from './types';

// ---------------------------------------------------------------- colliders

export interface SphereCollider {
  shape: 'sphere';
  pos: Vec3;
  radius: number;
}
/** A rod with round ends. */
export interface CapsuleCollider {
  shape: 'capsule';
  a: Vec3;
  b: Vec3;
  radius: number;
}
/** half is the half-size along each of the box's own axes. */
export interface BoxCollider {
  shape: 'box';
  pos: Vec3;
  rot: Quat;
  half: Vec3;
}
/** A straight pipe from a to b with flat open ends. inner = 0 makes a solid cylinder. */
export interface TubeCollider {
  shape: 'tube';
  a: Vec3;
  b: Vec3;
  outer: number;
  inner: number;
}
/**
 * A piece of a torus in a plane of constant Z, with flat ends. The centre line runs
 * from angle `start` for `sweep` radians, measured from +X toward +Y.
 * inner = 0 is solid; inner > 0 is a curved pipe you can fly through.
 */
export interface ArcCollider {
  shape: 'arc';
  center: Vec3;
  ringRadius: number;
  outer: number;
  inner: number;
  start: number;
  sweep: number;
}

export type Collider = SphereCollider | CapsuleCollider | BoxCollider | TubeCollider | ArcCollider;

const NO_ROT: Quat = [0, 0, 0, 1];
const DEG = Math.PI / 180;

const box = (pos: Vec3, half: Vec3, rot: Quat = NO_ROT): BoxCollider => ({ shape: 'box', pos, rot, half });

// ------------------------------------------------------------ capital ships

export interface CapitalPlacement {
  team: Team;
  /** Id of the capital in CapitalState. Its hardpoints are id + 1, id + 2, ... in CAPITAL_HARDPOINTS order. */
  id: number;
  pos: Vec3;
  rot: Quat;
  /** Local X direction (+1 or -1) of the hangar mouth that faces the enemy; ships launch this way. */
  launchSide: 1 | -1;
}

const S = Math.SQRT1_2;

/** Both ships point their bow at world +X, so their flanks and hangars face each other. */
export const CAPITALS: readonly [CapitalPlacement, CapitalPlacement] = [
  { team: 0, id: 100, pos: [0, 0, -2100], rot: [0, -S, 0, S], launchSide: 1 },
  { team: 1, id: 200, pos: [0, 0, 2100], rot: [0, -S, 0, S], launchSide: -1 },
];

/** Overall size of a capital ship: x beam, y height, z length. */
export const CAPITAL_SIZE: Vec3 = [416, 284, 822];

/**
 * A clear passage straight through the hull along local X, from one flank to the other.
 * half.x is the depth of the hull here; the mouth is half.z wide and half.y high each way.
 */
export const HANGAR = {
  center: [0, 0, -40] as Vec3,
  half: [100, 36, 90] as Vec3,
  /** Local launch positions, one per seat on the team. Multiply x by the ship's launchSide: slot 0 is nearest the exit. */
  slots: [
    [0, -6, -40],
    [-34, 8, -76],
    [-34, 8, -4],
    [-66, -12, -104],
    [-66, -12, 24],
  ] as Vec3[],
} as const;

/** The core that opens in the hangar at the end of a Fleet Assault. Shots hit it, ships fly through it: launches pass here. */
export const REACTOR = { localPos: HANGAR.center, radius: 18 } as const;

/** Everything a flagship has lost so far, hull and hardpoints. */
export const damageTaken = (c: CapitalState): number => c.hardpoints.reduce((n, h) => n + h.hpMax - h.hp, c.hullMax - c.hull);

export interface HullPart {
  name:
    | 'prow'
    | 'fore'
    | 'hangarFloor'
    | 'hangarRoof'
    | 'aft'
    | 'wingPort'
    | 'wingStarboard'
    | 'tower'
    | 'towerHead'
    | 'enginePort'
    | 'engineMid'
    | 'engineStarboard';
  collider: BoxCollider | TubeCollider;
}

const engineBlock = (x: number): TubeCollider => ({
  shape: 'tube',
  a: [x, 0, 325],
  b: [x, 0, 388],
  outer: 30,
  inner: 0,
});

/**
 * Rough outline of a carrier in local space, the same for both factions, for drawings and
 * HUD checks. The sim collides with CARRIER_SOLIDS in carrierHull.ts, which follows each model.
 */
export const CAPITAL_HULL: readonly HullPart[] = [
  { name: 'prow', collider: box([0, -4, -335], [34, 24, 65]) },
  { name: 'fore', collider: box([0, 0, -200], [72, 48, 70]) },
  { name: 'hangarFloor', collider: box([0, -54, -40], [100, 18, 90]) },
  { name: 'hangarRoof', collider: box([0, 54, -40], [100, 18, 90]) },
  { name: 'aft', collider: box([0, 0, 190], [95, 62, 140]) },
  { name: 'wingPort', collider: box([-150, -8, 210], [58, 10, 85]) },
  { name: 'wingStarboard', collider: box([150, -8, 210], [58, 10, 85]) },
  { name: 'tower', collider: box([0, 109, 170], [24, 47, 38]) },
  { name: 'towerHead', collider: box([0, 170, 160], [52, 14, 24]) },
  { name: 'enginePort', collider: engineBlock(-62) },
  { name: 'engineMid', collider: engineBlock(0) },
  { name: 'engineStarboard', collider: engineBlock(62) },
];

export interface HardpointSpec {
  kind: HardpointKind;
  /** Centre of its sphere collider, local space. The sphere sits partly sunk in the hull. */
  localPos: Vec3;
  radius: number;
  /** Local direction pointing away from the hull; a turret covers the half-space around it. */
  up: Vec3;
  hp: number;
}

const turret = (localPos: Vec3, up: Vec3): HardpointSpec => ({ kind: 'turret', localPos, radius: 10, up, hp: 160 });
const shieldgen = (localPos: Vec3, up: Vec3): HardpointSpec => ({ kind: 'shieldgen', localPos, radius: 25, up, hp: 2000 });
const engine = (x: number): HardpointSpec => ({ kind: 'engine', localPos: [x, 0, 392], radius: 30, up: [0, 0, 1], hp: 700 });

/** Order is fixed: a hardpoint's id is its capital's id + 1 + its index here. */
export const CAPITAL_HARDPOINTS: readonly HardpointSpec[] = [
  shieldgen([-180, 14, 210], [0, 1, 0]),
  shieldgen([180, 14, 210], [0, 1, 0]),
  shieldgen([0, -74, 150], [0, -1, 0]),
  turret([0, 53, -230], [0, 1, 0]),
  turret([0, -53, -230], [0, -1, 0]),
  turret([-72, 77, -40], [0, 1, 0]),
  turret([72, 77, -40], [0, 1, 0]),
  turret([-72, -77, -40], [0, -1, 0]),
  turret([72, -77, -40], [0, -1, 0]),
  turret([-68, 67, 290], [0, 1, 0]),
  turret([68, 67, 290], [0, 1, 0]),
  engine(-62),
  engine(0),
  engine(62),
  { kind: 'bridge', localPos: [0, 172, 130], radius: 18, up: [0, 0, -1], hp: 600 },
];

// ------------------------------------------------------------- ring station

const RING_RADIUS = 1400;

export interface StationPart {
  id: string;
  /** 'tunnel' is the hollow arc of the ring; 'hub' is the central pipe on the Z axis. */
  kind: 'ring' | 'tunnel' | 'hub' | 'drum' | 'spoke' | 'module';
  collider: Collider;
}

const arc = (id: string, startDeg: number, endDeg: number, outer: number, inner = 0): StationPart => ({
  id,
  kind: inner > 0 ? 'tunnel' : 'ring',
  collider: {
    shape: 'arc',
    center: [0, 0, 0],
    ringRadius: RING_RADIUS,
    outer,
    inner,
    start: startDeg * DEG,
    sweep: (endDeg - startDeg) * DEG,
  },
});

const spoke = (id: string, deg: number, from: number, to: number): StationPart => {
  const c = cos(deg * DEG);
  const s = sin(deg * DEG);
  return { id, kind: 'spoke', collider: { shape: 'capsule', a: [c * from, s * from, 0], b: [c * to, s * to, 0], radius: 20 } };
};

/** A block bolted to the outside of the ring, its X axis pointing away from the hub. */
const module = (id: string, deg: number, half: Vec3): StationPart => {
  const r = RING_RADIUS + 78 + half[0];
  const a = (deg * DEG) / 2;
  return {
    id,
    kind: 'module',
    collider: box([cos(deg * DEG) * r, sin(deg * DEG) * r, 0], half, [0, 0, sin(a), cos(a)]),
  };
};

/** The derelict ring, about 3 km across. Gaps between the arcs are real openings. */
export const STATION = {
  center: [0, 0, 0] as Vec3,
  ringRadius: RING_RADIUS,
  parts: [
    arc('ring-east', 20, 95, 85),
    // Fly in one end and out of the other: about 1950 m of curved pipe, 132 m wide.
    arc('ring-tunnel', 110, 190, 100, 66),
    arc('ring-south', 205, 262, 85),
    arc('ring-broken', 290, 350, 85),
    // The straight line between the two hangars runs through this pipe.
    { id: 'hub', kind: 'hub', collider: { shape: 'tube', a: [0, 0, -260], b: [0, 0, 260], outer: 150, inner: 55 } },
    { id: 'drum', kind: 'drum', collider: { shape: 'tube', a: [0, 0, -90], b: [0, 0, 90], outer: 240, inner: 145 } },
    spoke('spoke-ne', 57, 230, 1325),
    spoke('spoke-nw', 150, 230, 1310),
    spoke('spoke-sw', 233, 230, 1325),
    spoke('spoke-se-inner', 320, 230, 720),
    spoke('spoke-se-outer', 320, 1000, 1325),
    module('module-a', 38, [48, 70, 60]),
    module('module-b', 76, [36, 95, 44]),
    module('module-c', 222, [54, 60, 70]),
    module('module-d', 312, [40, 80, 52]),
  ] as readonly StationPart[],
} as const;

// ---------------------------------------------------------------- asteroids

export interface Asteroid {
  pos: Vec3;
  /** Collider sphere. Keep the drawn surface within about 10 percent of it. */
  radius: number;
  /** 0..1, stable per rock: use it to pick a shape and a resting orientation. */
  variant: number;
}

function buildAsteroids(): Asteroid[] {
  // A tiny fixed-seed generator: the field is part of the map, not of the match.
  let s = 0x2f6e2b1;
  const rnd = (): number => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
  const rocks: Asteroid[] = [];
  const place = (count: number, c: Vec3, ext: Vec3, rMin: number, rMax: number): void => {
    let placed = 0;
    for (let tries = 0; placed < count && tries < count * 60; tries++) {
      const big = rnd();
      const radius = rMin + (rMax - rMin) * big * big * big;
      const x = c[0] + (rnd() * 2 - 1) * ext[0];
      const y = c[1] + (rnd() * 2 - 1) * ext[1];
      const z = radius + 45 + rnd() * ext[2];
      const variant = rnd();
      if (hypot(x, y, z) > 5300) continue;
      // Leave room around the ring, the capital ships and the other rocks.
      if (Math.abs(z) < 260 + radius && hypot(x, y) < RING_RADIUS + 260 + radius) continue;
      if (hypot(x, y, z - 2100) < 900 + radius) continue;
      if (rocks.some((o) => hypot(o.pos[0] - x, o.pos[1] - y, o.pos[2] - z) < o.radius + radius + 70)) continue;
      rocks.push({ pos: [x, y, z], radius, variant }, { pos: [x, y, -z], radius, variant: 1 - variant });
      placed++;
    }
  };
  place(5, [-3000, 250, 0], [900, 600, 1500], 130, 230);
  place(30, [-3000, 250, 0], [1200, 900, 2300], 18, 120);
  place(6, [2700, 1200, 0], [700, 500, 1500], 25, 130);
  return rocks;
}

/** Sphere colliders in mirrored pairs. The main field is centred near x = -3000. */
export const ASTEROIDS: readonly Asteroid[] = buildAsteroids();

// --------------------------------------------------------------------- moon

/** Its nearest ground is about 2.6 km below the station; the arena cuts a disc about 5 km in radius out of it. */
export const MOON = {
  center: [3500, -22300, 0] as Vec3,
  radius: 20000,
  /** moonHeight never leaves this range (metres above and below `radius`). */
  minHeight: -420,
  maxHeight: 75,
} as const;

const MOON_DIST = hypot(MOON.center[0], MOON.center[1]);

/**
 * Frame of the reachable ground: `pole` points from the moon's centre to the world
 * origin. (u, v) are metres along the surface from the pole; v is world Z.
 */
export const MOON_FRAME = {
  pole: [-MOON.center[0] / MOON_DIST, -MOON.center[1] / MOON_DIST, 0] as Vec3,
  u: [-MOON.center[1] / MOON_DIST, MOON.center[0] / MOON_DIST, 0] as Vec3,
  v: [0, 0, 1] as Vec3,
} as const;

/** Flat floor out to floorHalf from the centre line, then walls up to the plain at rimHalf. */
export const CANYON = { floorHalf: 80, rimHalf: 220, depth: 260, fadeStart: 5200, fadeEnd: 6800 } as const;

/** Centre lines. 'long' runs along v; 'cross' runs along u, once on each side of v = 0. */
export const canyonLongU = (v: number): number => -150 + 480 * cos(v / 1050);
export const canyonCrossV = (u: number): number => 1650 + 300 * sin(u / 850);

/** Distance in metres from (u, v) to the nearest canyon centre line (measured along one axis). */
export function canyonOffset(u: number, v: number): number {
  return Math.min(Math.abs(u - canyonLongU(v)), Math.abs(Math.abs(v) - canyonCrossV(u)));
}

/** Craters on the +v side; each has a mirror at -v. All in metres. */
export const MOON_CRATERS: readonly { u: number; v: number; radius: number; depth: number }[] = [
  { u: 1500, v: 620, radius: 520, depth: 95 },
  { u: -1450, v: 700, radius: 430, depth: 80 },
  { u: 2700, v: 1050, radius: 300, depth: 60 },
  { u: -2700, v: 900, radius: 620, depth: 105 },
  { u: 1250, v: 2750, radius: 640, depth: 110 },
  { u: -1300, v: 3000, radius: 480, depth: 90 },
  { u: 3300, v: 2800, radius: 420, depth: 75 },
  { u: -3500, v: 2700, radius: 520, depth: 90 },
  { u: 900, v: 1250, radius: 130, depth: 30 },
  { u: -700, v: 560, radius: 160, depth: 36 },
  { u: 2150, v: 420, radius: 140, depth: 32 },
];

const smooth = (t: number): number => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

/** Ground height in metres relative to MOON.radius at surface coordinates (u, v) on the near side. */
export function moonHeight(u: number, v: number): number {
  const av = Math.abs(v);
  let h = 22 * sin(u / 700 + 0.6) * cos(v / 900) + 7 * sin(u / 210) * cos(v / 260);
  for (const c of MOON_CRATERS) {
    const du = u - c.u;
    const dv = av - c.v;
    const q2 = (du * du + dv * dv) / (c.radius * c.radius);
    if (q2 > 2.2) continue;
    const q = Math.sqrt(q2);
    if (q < 1) h -= c.depth * (1 - q2);
    const rim = (q - 1) * 4;
    h += c.depth * 0.3 * Math.max(0, 1 - rim * rim);
  }
  const rho = Math.sqrt(u * u + v * v);
  const fade = 1 - smooth((rho - CANYON.fadeStart) / (CANYON.fadeEnd - CANYON.fadeStart));
  if (fade > 0) {
    const off = canyonOffset(u, v);
    h -= CANYON.depth * fade * smooth((CANYON.rimHalf - off) / (CANYON.rimHalf - CANYON.floorHalf));
  }
  return h;
}

/**
 * Distance from the moon's centre to its ground, in the direction of a world point.
 * Craters and canyons exist on the hemisphere that faces the arena only.
 */
export function moonSurfaceRadius(x: number, y: number, z: number): number {
  const dx = x - MOON.center[0];
  const dy = y - MOON.center[1];
  const dz = z - MOON.center[2];
  const k = MOON.radius / Math.sqrt(dx * dx + dy * dy + dz * dz);
  const f = MOON_FRAME;
  if (dx * f.pole[0] + dy * f.pole[1] < 0) return MOON.radius;
  return MOON.radius + moonHeight((dx * f.u[0] + dy * f.u[1]) * k, dz * k);
}

// ----------------------------------------------------- backdrop and boundary

/** Drawn only, never reachable. Directions are unit vectors from the origin. */
export const BACKDROP = {
  gasGiant: {
    dir: [-0.78, 0.34, 0.525] as Vec3,
    /** Half the angle the disc covers, radians. */
    angularRadius: 0.5,
    /** Ring size as a multiple of the disc radius. */
    ringInner: 1.35,
    ringOuter: 2.25,
    /** Normal of the ring plane. */
    ringNormal: [0.31, 0.89, -0.335] as Vec3,
  },
  /** Direction to the sun: the light comes from here. */
  sunDir: [0.62, 0.58, -0.53] as Vec3,
} as const;

/** Distance from the origin where ships start to be turned back, and where the turn is at full strength. */
export const BOUNDARY = { soft: 5400, hard: 6000 } as const;
