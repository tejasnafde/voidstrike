import type { Quat, Vec3 } from '../../shared/types';

export const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
export const dist = (a: Vec3, b: Vec3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** Rotate v by q. */
export function rotate(q: Quat, v: Vec3): Vec3 {
  const [x, y, z, w] = q;
  const tx = 2 * (y * v[2] - z * v[1]);
  const ty = 2 * (z * v[0] - x * v[2]);
  const tz = 2 * (x * v[1] - y * v[0]);
  return [v[0] + w * tx + y * tz - z * ty, v[1] + w * ty + z * tx - x * tz, v[2] + w * tz + x * ty - y * tx];
}

/** World point as seen from a ship: x right, y up, z back, in metres. */
export function toLocal(pos: Vec3, rot: Quat, p: Vec3): Vec3 {
  return rotate([-rot[0], -rot[1], -rot[2], rot[3]], [p[0] - pos[0], p[1] - pos[1], p[2] - pos[2]]);
}

/**
 * Radar position of a local point, in a unit disc with +y down the screen.
 * The centre is dead ahead, halfway out is square to the ship, the rim is dead
 * astern: a blip sits the way you must steer to face it.
 */
export function radarPoint(l: Vec3): [x: number, y: number] {
  const side = Math.hypot(l[0], l[1]);
  const off = Math.atan2(side, -l[2]) / Math.PI;
  // Dead astern has no side; put it at the bottom, not in the centre.
  return side < 1e-6 ? [0, off] : [(l[0] / side) * off, (-l[1] / side) * off];
}

/** Screen angle toward a local point: 0 is right, a quarter turn is down. */
export const screenAngle = (l: Vec3): number => (Math.hypot(l[0], l[1]) < 1e-6 ? Math.PI / 2 : Math.atan2(-l[1], l[0]));

/** Where to shoot so a shot of this speed meets a target that holds its course. delay is network lag in seconds. */
export function leadPoint(from: Vec3, pos: Vec3, vel: Vec3, speed: number, delay = 0): Vec3 {
  let t = delay;
  let out: Vec3 = pos;
  for (let i = 0; i < 3; i++) {
    out = [pos[0] + vel[0] * t, pos[1] + vel[1] * t, pos[2] + vel[2] * t];
    t = dist(from, out) / speed + delay;
  }
  return [pos[0] + vel[0] * t, pos[1] + vel[1] * t, pos[2] + vel[2] * t];
}

export function clock(sec: number): string {
  const s = Math.max(0, Math.ceil(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export const metres = (m: number): string => (m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1)} km`);
