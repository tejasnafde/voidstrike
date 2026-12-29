import { asin, atan2, cos, sin } from '../shared/dmath';
import type { Quat, Vec3 } from '../shared/types';

// Small vector helpers. The sim writes into existing arrays instead of making new
// ones on hot paths; functions here that return a Vec3 are for the cold ones.

export const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
export const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const len = (a: Vec3): number => Math.sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2]);
export const dist = (a: Vec3, b: Vec3): number => {
  const x = a[0] - b[0];
  const y = a[1] - b[1];
  const z = a[2] - b[2];
  return Math.sqrt(x * x + y * y + z * z);
};

export function normalize(a: Vec3): Vec3 {
  const l = len(a);
  if (l > 1e-9) {
    a[0] /= l;
    a[1] /= l;
    a[2] /= l;
  }
  return a;
}

/** Rotate v by q into out (out may be v). */
export function rotate(q: Quat, v: Vec3, out: Vec3): Vec3 {
  const [x, y, z, w] = q;
  const vx = v[0];
  const vy = v[1];
  const vz = v[2];
  const tx = 2 * (y * vz - z * vy);
  const ty = 2 * (z * vx - x * vz);
  const tz = 2 * (x * vy - y * vx);
  out[0] = vx + w * tx + y * tz - z * ty;
  out[1] = vy + w * ty + z * tx - x * tz;
  out[2] = vz + w * tz + x * ty - y * tx;
  return out;
}

/** Rotate v by the inverse of q: world direction to local. */
export function unrotate(q: Quat, v: Vec3, out: Vec3): Vec3 {
  const x = -q[0];
  const y = -q[1];
  const z = -q[2];
  const w = q[3];
  const vx = v[0];
  const vy = v[1];
  const vz = v[2];
  const tx = 2 * (y * vz - z * vy);
  const ty = 2 * (z * vx - x * vz);
  const tz = 2 * (x * vy - y * vx);
  out[0] = vx + w * tx + y * tz - z * ty;
  out[1] = vy + w * ty + z * tx - x * tz;
  out[2] = vz + w * tz + x * ty - y * tx;
  return out;
}

export function forward(q: Quat, out: Vec3): Vec3 {
  const [x, y, z, w] = q;
  out[0] = -2 * (x * z + w * y);
  out[1] = -2 * (y * z - w * x);
  out[2] = -(1 - 2 * (x * x + y * y));
  return out;
}

/** q = q * (axis-angle in local space), renormalized. (ax, ay, az) is axis times angle. */
export function spinLocal(q: Quat, ax: number, ay: number, az: number): void {
  const angle = Math.sqrt(ax * ax + ay * ay + az * az);
  if (angle < 1e-12) return;
  const s = sin(angle / 2) / angle;
  mulInto(q, ax * s, ay * s, az * s, cos(angle / 2));
}

/** Turn q in world space by up to maxAngle so that unit direction `from` moves toward unit `to`. */
export function turnToward(q: Quat, from: Vec3, to: Vec3, maxAngle: number): void {
  let cx = from[1] * to[2] - from[2] * to[1];
  let cy = from[2] * to[0] - from[0] * to[2];
  let cz = from[0] * to[1] - from[1] * to[0];
  let s = Math.sqrt(cx * cx + cy * cy + cz * cz);
  const angle = Math.min(maxAngle, atan2(s, dot(from, to)));
  if (angle < 1e-6) return;
  if (s < 1e-6) {
    // Exactly opposite: any perpendicular axis will do.
    cx = Math.abs(from[1]) < 0.9 ? -from[2] : 0;
    cy = Math.abs(from[1]) < 0.9 ? 0 : from[2];
    cz = Math.abs(from[1]) < 0.9 ? from[0] : -from[1];
    s = Math.sqrt(cx * cx + cy * cy + cz * cz);
  }
  const h = sin(angle / 2) / s;
  const ax = cx * h;
  const ay = cy * h;
  const az = cz * h;
  const aw = cos(angle / 2);
  const [bx, by, bz, bw] = q;
  q[0] = aw * bx + ax * bw + ay * bz - az * by;
  q[1] = aw * by - ax * bz + ay * bw + az * bx;
  q[2] = aw * bz + ax * by - ay * bx + az * bw;
  q[3] = aw * bw - ax * bx - ay * by - az * bz;
  renorm(q);
}

function mulInto(q: Quat, bx: number, by: number, bz: number, bw: number): void {
  const [ax, ay, az, aw] = q;
  q[0] = aw * bx + ax * bw + ay * bz - az * by;
  q[1] = aw * by - ax * bz + ay * bw + az * bx;
  q[2] = aw * bz + ax * by - ay * bx + az * bw;
  q[3] = aw * bw - ax * bx - ay * by - az * bz;
  renorm(q);
}

function renorm(q: Quat): void {
  const l = Math.sqrt(q[0] * q[0] + q[1] * q[1] + q[2] * q[2] + q[3] * q[3]);
  q[0] /= l;
  q[1] /= l;
  q[2] /= l;
  q[3] /= l;
}

/** Orientation that looks along unit direction d with world up kept up. */
export function lookAlong(d: Vec3): Quat {
  const yaw = atan2(-d[0], -d[2]);
  const pitch = asin(clamp(d[1], -1, 1));
  const sy = sin(yaw / 2);
  const cy = cos(yaw / 2);
  const sp = sin(pitch / 2);
  const cp = cos(pitch / 2);
  return [cy * sp, sy * cp, -sy * sp, cy * cp];
}
