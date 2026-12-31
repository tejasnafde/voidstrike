import type { Vec3 } from '../shared/types';
import { CARRIER_SOLIDS } from '../shared/carrierHull';
import * as MAP from '../shared/map';

// Everything render knows about the arena comes through here. Capital ship poses
// and hardpoints are not listed: they come from WorldState.

export { moonHeight, moonSurfaceRadius } from '../shared/map';

export const WORLD = {
  moon: { ...MAP.MOON, frame: MAP.MOON_FRAME, craters: MAP.MOON_CRATERS, canyon: MAP.CANYON },
  station: MAP.STATION,
  asteroids: MAP.ASTEROIDS,
  giant: MAP.BACKDROP.gasGiant,
  sunDir: MAP.BACKDROP.sunDir,
  capitals: MAP.CAPITALS,
  capitalHull: MAP.CAPITAL_HULL,
  carrierSolids: CARRIER_SOLIDS,
  capitalHardpoints: MAP.CAPITAL_HARDPOINTS,
  capitalSize: MAP.CAPITAL_SIZE,
  hangar: MAP.HANGAR,
} as const;

/**
 * GLSL twin of moonHeight(u, v). Keep it in step with src/shared/map.ts; the test
 * in tests/render checks the constants it is built from. Needs craterList below.
 */
export const MOON_MACRO_GLSL = /* glsl */ `
#define NK ${MAP.MOON_CRATERS.length}
uniform vec4 uCrater[NK]; // u, v, radius, depth
float sm(float t){ t = clamp(t, 0., 1.); return t * t * (3. - 2. * t); }
float macro(float u, float v){
  float av = abs(v);
  float h = 22. * sin(u / 700. + .6) * cos(v / 900.) + 7. * sin(u / 210.) * cos(v / 260.);
  for (int i = 0; i < NK; i++) {
    float q = length(vec2(u, av) - uCrater[i].xy) / uCrater[i].z;
    if (q < 1.) h -= uCrater[i].w * (1. - q * q);
    float rim = (q - 1.) * 4.;
    h += uCrater[i].w * .3 * max(0., 1. - rim * rim);
  }
  float fade = 1. - sm((length(vec2(u, v)) - ${MAP.CANYON.fadeStart.toFixed(1)}) / ${(MAP.CANYON.fadeEnd - MAP.CANYON.fadeStart).toFixed(1)});
  if (fade > 0.) {
    float off = min(abs(u - (-150. + 480. * cos(v / 1050.))), abs(av - (1650. + 300. * sin(u / 850.))));
    h -= ${MAP.CANYON.depth.toFixed(1)} * fade * sm((${MAP.CANYON.rimHalf.toFixed(1)} - off) / ${(MAP.CANYON.rimHalf - MAP.CANYON.floorHalf).toFixed(1)});
  }
  return h;
}`;

/** Small deterministic generator, so the scenery is the same on every machine. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const vec = (v: Vec3 | readonly [number, number, number]): Vec3 => [v[0], v[1], v[2]];
