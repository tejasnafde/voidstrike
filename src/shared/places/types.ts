// What a place (a location to fight in) is. Every game mode runs in every place, so the
// sim, the bots, the HUD and the renderer only know this contract, never a place by name.
// How to build one: docs/locations/BUILDING.md.
//
// Everything here is plain data or a pure function of the match clock `t` in seconds
// (tick / TICK_RATE), so the host and every client agree without sending it. Use
// src/shared/dmath.ts for sin, cos and friends. No Math.random, no Date, no DOM.

import type { CapitalPlacement, Collider } from '../map';
import type { Vec3 } from '../types';

export type PlaceId = 'ring' | 'sunforge' | 'stormwell' | 'longfall' | 'hinge' | 'glasswake' | 'ribs' | 'icefall' | 'hollow';

/** 'mild' is the default in every mode; 'wild' is the lobby's choice, and for missions. */
export type HazardLevel = 'mild' | 'wild';

/** Ground or walls too large for simple shapes: a planet side, the inside of a shell. */
export interface Field {
  /** Nothing of it lies outside this sphere. */
  center: Vec3;
  radius: number;
  /** Signed distance in metres, negative inside rock. Within 100 m of the surface it may be at most 10 percent too large; farther out any value of 100 or more will do. */
  sdf(x: number, y: number, z: number): number;
}

/** A solid that moves by the clock and never turns: a blade, a falling rock, a piece of tether. */
export interface Mover {
  /** Its shape and place when offset is zero. */
  collider: Collider;
  /** No offset is ever longer than this, metres. */
  reach: number;
  /** Writes how far it is from its rest place at time t. Return false while it is not there at all. Keep it under 300 m/s. */
  offset(t: number, level: HazardLevel, out: Vec3): boolean;
}

/** What a hazard does to a ship at one point. The sim sets every field to its neutral value before each call. */
export interface HazardEffect {
  /** Acceleration in m/s2. Neutral: 0, 0, 0. */
  push: Vec3;
  /** Damage per second, shield first. Neutral: 0. */
  damage: number;
  /** No HUD marks, radar, locks or missile guidance here. Neutral: false. */
  blind: boolean;
  /** Locks reach no farther than this, metres. Neutral: Infinity. */
  lockRange: number;
  /** The shield does not recharge here. Neutral: false. */
  noRecharge: boolean;
  /** Everybody's radar shows this ship. Neutral: false. */
  exposed: boolean;
}

export interface Hazard {
  /** For the HUD, for example "SOLAR FLARE". */
  name: string;
  /** One line for the loading screen: what to do about it. */
  hint: string;
  /** Where the cycle stands. left: seconds until the next stage. */
  stage(t: number, level: HazardLevel): { stage: 'calm' | 'warning' | 'active'; left: number };
  /** Called for every living ship every tick: no allocation, no loops over more than a few dozen things. */
  effect(t: number, level: HazardLevel, pos: Vec3, out: HazardEffect): void;
  /** For bots: writes the nearest point that is safe for the next few seconds. False when pos is fine as it is. */
  shelter?(t: number, level: HazardLevel, pos: Vec3, out: Vec3): boolean;
}

/** A way for bots from Helios' berth to Umbra's. Umbra flies it backwards. Straight lines between points must be clear by 60 m. */
export interface Route {
  name: string;
  points: readonly Vec3[];
}

/** Flying in through one disc puts a ship, shot or missile out of the other: position plus step, course unchanged. The Hinge only. */
export interface Portal {
  center: Vec3;
  /** Unit vector; only crossings along it count. Its twin has the opposite normal and step. */
  normal: Vec3;
  radius: number;
  step: Vec3;
}

export interface Place {
  id: PlaceId;
  /** As the menus show it. */
  name: string;
  /** One short sentence for the menus. */
  blurb: string;
  /** Spheres, usually one. In the nearest one, ships are turned back from `soft` metres out and never pass `hard`. */
  bounds: readonly { center: Vec3; soft: number; hard: number }[];
  /** Ids stay 100 and 200. Each hangar needs a clear launch lane of 800 m. */
  berths: readonly [CapitalPlacement, CapitalPlacement];
  /** Everything that never moves. At most about 600 shapes. */
  solids: readonly Collider[];
  fields?: readonly Field[];
  movers?: readonly Mover[];
  hazard: Hazard | null;
  /** Three or more: one short, one covered, one wide. */
  routes: readonly Route[];
  /** Round things bots can circle to break a lock. */
  cover: readonly { pos: Vec3; r: number }[];
  portals?: readonly Portal[];
  /** Direction to the key light, unit vector, for the sim's "out of the sun" checks and the renderer. */
  sunDir: Vec3;
}
