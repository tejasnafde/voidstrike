// Where a sound sits relative to the local ship. Pure maths.

import type { Quat, Vec3 } from '../shared/types';

export interface Listener {
  pos: Vec3;
  rot: Quat;
}

export interface Placement {
  gain: number;
  /** -1 left .. 1 right. */
  pan: number;
  /** Low-pass cutoff in Hz: far things and things behind you are duller. */
  cutoff: number;
}

/** World offset into the listener's own axes (right, up, back). */
export function toLocal(l: Listener, p: Vec3): Vec3 {
  const x = p[0] - l.pos[0];
  const y = p[1] - l.pos[1];
  const z = p[2] - l.pos[2];
  // Rotate by the inverse quaternion.
  const [qx, qy, qz, qw] = [-l.rot[0], -l.rot[1], -l.rot[2], l.rot[3]];
  const tx = 2 * (qy * z - qz * y);
  const ty = 2 * (qz * x - qx * z);
  const tz = 2 * (qx * y - qy * x);
  return [x + qw * tx + qy * tz - qz * ty, y + qw * ty + qz * tx - qx * tz, z + qw * tz + qx * ty - qy * tx];
}

/** reach is the distance in metres at which the sound has lost half its level. */
export function place(l: Listener, p: Vec3, reach: number): Placement {
  const [x, y, z] = toLocal(l, p);
  const d = Math.hypot(x, y, z);
  if (!Number.isFinite(d)) return { gain: 0, pan: 0, cutoff: 200 };
  const r = d / reach;
  const gain = 1 / (1 + r ** 1.5);
  // Close sounds stay near the middle: hard left at five metres is unpleasant on headphones.
  const side = d > 0 ? (x / d) * Math.min(1, d / 40) : 0;
  const behind = d > 0 ? Math.max(0, z / d) : 0;
  const cutoff = Math.max(320, 18000 / (1 + r * 1.1) * (1 - 0.45 * behind));
  return { gain, pan: side * 0.85, cutoff };
}
