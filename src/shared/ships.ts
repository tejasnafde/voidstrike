// Stats of the three fighter classes. Metres, seconds, radians. The sim flies by
// these numbers; UI may read them for the ship picker and the lead marker.

import type { ShipClassId, ShipState } from './types';

export interface ShipStats {
  label: string;
  /** Nose to tail, for the model. */
  length: number;
  /** Collider sphere, also the laser hit sphere. */
  radius: number;
  hull: number;
  shield: number;
  /** Shield points per second, once shieldDelay seconds pass without a hit. */
  shieldRegen: number;
  shieldDelay: number;
  /** Speed at throttle 0, throttle 1 and in boost. */
  minSpeed: number;
  maxSpeed: number;
  boostSpeed: number;
  /** Metres per second squared toward the wanted speed. */
  accel: number;
  /** Turn rates at full stick, radians per second. Braking adds to them. */
  pitchRate: number;
  yawRate: number;
  rollRate: number;
  /** How fast sideways drift dies, per second: higher is more on rails. */
  grip: number;
  /** Boost energy (0..1) used and regained per second. */
  boostDrain: number;
  boostRegen: number;
  evadeCooldown: number;
  laserDamage: number;
  /** Seconds between shots while the trigger is held. */
  laserInterval: number;
  heatPerShot: number;
  /** Heat lost per second, after a short pause in fire. */
  coolRate: number;
  /** Gun muzzles in ship space; shots alternate between them. */
  muzzles: readonly (readonly [x: number, y: number, z: number])[];
  missiles: number;
  missileDamage: number;
  /** Seconds to restock one missile. */
  missileReload: number;
  /** Bursts of flares at launch, and seconds to restock one. */
  flares: number;
  flareReload: number;
  /** Seconds the target must stay in the lock cone. */
  lockTime: number;
  /** Damage multiplier against capital ship hull and hardpoints. */
  capitalDamage: number;
}

export const SHIP_STATS: Readonly<Record<ShipClassId, ShipStats>> = {
  interceptor: {
    label: 'Interceptor',
    length: 13,
    radius: 8,
    hull: 75,
    shield: 65,
    shieldRegen: 16,
    shieldDelay: 4,
    minSpeed: 75,
    maxSpeed: 215,
    boostSpeed: 390,
    accel: 150,
    pitchRate: 4.13,
    yawRate: 3.71,
    rollRate: 3.6,
    grip: 11.5,
    boostDrain: 0.26,
    boostRegen: 0.13,
    evadeCooldown: 3.5,
    laserDamage: 7,
    laserInterval: 0.115,
    heatPerShot: 0.036,
    coolRate: 0.42,
    muzzles: [
      [-3.2, -0.4, -6],
      [3.2, -0.4, -6],
    ],
    missiles: 2,
    missileDamage: 60,
    missileReload: 11,
    flares: 1,
    flareReload: 20,
    lockTime: 1,
    capitalDamage: 0.7,
  },
  fighter: {
    label: 'Fighter',
    length: 16,
    radius: 9.5,
    hull: 110,
    shield: 85,
    shieldRegen: 16,
    shieldDelay: 4.5,
    minSpeed: 65,
    maxSpeed: 185,
    boostSpeed: 330,
    accel: 125,
    pitchRate: 3.54,
    yawRate: 3.19,
    rollRate: 3.1,
    grip: 10,
    boostDrain: 0.24,
    boostRegen: 0.11,
    evadeCooldown: 4,
    laserDamage: 9,
    laserInterval: 0.135,
    heatPerShot: 0.04,
    coolRate: 0.38,
    muzzles: [
      [-4.5, 0, -6],
      [4.5, 0, -6],
    ],
    missiles: 4,
    missileDamage: 70,
    missileReload: 9,
    flares: 2,
    flareReload: 18,
    lockTime: 0.9,
    capitalDamage: 1,
  },
  bomber: {
    label: 'Bomber',
    length: 23,
    radius: 13,
    hull: 180,
    shield: 120,
    shieldRegen: 15,
    shieldDelay: 5,
    minSpeed: 55,
    maxSpeed: 155,
    boostSpeed: 265,
    accel: 90,
    pitchRate: 2.64,
    yawRate: 2.38,
    rollRate: 2.3,
    grip: 8,
    boostDrain: 0.22,
    boostRegen: 0.1,
    evadeCooldown: 5.5,
    laserDamage: 13,
    laserInterval: 0.2,
    heatPerShot: 0.055,
    coolRate: 0.34,
    muzzles: [
      [-5.5, -1, -9],
      [5.5, -1, -9],
    ],
    missiles: 8,
    missileDamage: 85,
    missileReload: 6,
    flares: 3,
    flareReload: 15,
    lockTime: 0.75,
    capitalDamage: 2.4,
  },
};

/**
 * How the ships handle, in one place: the sim reads it every tick, and only
 * dev/input.html writes to it. In a real match every peer must fly on the same
 * numbers, so the game itself never changes them.
 */
export const FEEL = {
  /** Multipliers on the rates and grip of every class. */
  pitch: 1,
  yaw: 1,
  roll: 1,
  grip: 1,
  /** How fast turn rates follow the stick, per second. 30 reaches 95% in 0.1 s. */
  response: 30,
  /** Share of the turn rate left at the worst speeds: idle, full throttle and boost. 1 is no penalty. */
  turnFloor: 1,
  /** Aim assist: it starts when the nose is this close to the lead point, radians. */
  assistCone: 0.24,
  /** The guns bend fully inside this angle. */
  assistFull: 0.12,
  /** Share of the turn rate left with the nose right on the lead point. */
  assistSlow: 0.4,
  /** Radians per second at most that assist turns the nose toward the lead point by itself. */
  assistPull: 0.9,
};

/** The same for every class, so one lead formula works for all: aim at pos + vel * distance / speed. */
export const LASER = { speed: 1150, range: 1500 } as const;

export const MISSILE = {
  speed: 430,
  /** Radians per second it can turn. */
  turnRate: 1.45,
  life: 8,
  /** Lock needs the target inside this range and half-angle, in clear sight. */
  lockRange: 2000,
  lockCone: 0.4,
  /** Lock lost per second while the target is out of that view. */
  lockDecay: 1,
  /** An evade shakes off missiles closer than this. */
  evadeRange: 650,
} as const;

/** One press drops two flares, one to each side. They fool the missiles in the air at that moment, and only those. */
export const FLARE = {
  /** Seconds one burns. */
  life: 2.5,
  /** Seconds between two bursts. */
  cooldown: 1,
  /** A missile farther from the ship than this does not see them; one closer than tooClose is not fooled any more. */
  range: 1300,
  tooClose: 110,
  /** A fooled missile goes off this close to its flare. */
  fuse: 22,
  /** Share of the ship's speed a flare keeps, and how fast it is thrown to the side, m/s. */
  carry: 0.3,
  kick: 60,
} as const;

/** Barrel roll: one full turn in `time` seconds with a sideways dash. */
export const EVADE = { time: 0.6, dash: 190 } as const;

/** Collider of this very ship: a boss is larger than its class. */
export const shipRadius = (s: Pick<ShipState, 'cls' | 'scale'>): number => SHIP_STATS[s.cls].radius * (s.scale ?? 1);
