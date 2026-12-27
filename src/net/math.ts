import type { Quat, Vec3 } from '../shared/types';

export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

export const lerp3 = (a: Vec3, b: Vec3, t: number): Vec3 => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];

export function lerp3Into(a: Vec3, b: Vec3, t: number, out: Vec3): Vec3 {
  out[0] = a[0] + (b[0] - a[0]) * t;
  out[1] = a[1] + (b[1] - a[1]) * t;
  out[2] = a[2] + (b[2] - a[2]) * t;
  return out;
}

/** p + v * t. */
export const along = (p: Vec3, v: Vec3, t: number): Vec3 => [p[0] + v[0] * t, p[1] + v[1] * t, p[2] + v[2] * t];

export const distSq = (a: Vec3, b: Vec3): number => {
  const dx = a[0] - b[0];
  const dy = a[1] - b[1];
  const dz = a[2] - b[2];
  return dx * dx + dy * dy + dz * dz;
};

export const dist = (a: Vec3, b: Vec3): number => Math.sqrt(distSq(a, b));

export function nlerpInto(a: Quat, b: Quat, t: number, out: Quat): Quat {
  const s = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3] < 0 ? -1 : 1;
  const x = a[0] + (b[0] * s - a[0]) * t;
  const y = a[1] + (b[1] * s - a[1]) * t;
  const z = a[2] + (b[2] * s - a[2]) * t;
  const w = a[3] + (b[3] * s - a[3]) * t;
  const l = Math.sqrt(x * x + y * y + z * z + w * w);
  if (l > 1e-9) {
    out[0] = x / l;
    out[1] = y / l;
    out[2] = z / l;
    out[3] = w / l;
  } else {
    out[0] = 0;
    out[1] = 0;
    out[2] = 0;
    out[3] = 1;
  }
  return out;
}

/** Shortest-way blend, normalized. Good enough for the small turns between two snapshots. */
export function nlerp(a: Quat, b: Quat, t: number): Quat {
  return nlerpInto(a, b, t, [0, 0, 0, 1]);
}

export function unit(q: Quat): Quat {
  const l = Math.hypot(q[0], q[1], q[2], q[3]);
  return l > 1e-9 ? [q[0] / l, q[1] / l, q[2] / l, q[3] / l] : [0, 0, 0, 1];
}

export const mul = (a: Quat, b: Quat): Quat => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
];

export const conj = (q: Quat): Quat => [-q[0], -q[1], -q[2], q[3]];
