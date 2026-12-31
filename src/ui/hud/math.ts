import type { Quat, ShipState, Vec3 } from '../../shared/types';

export const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
/** Inner radius of the gauge ring, and of the marks inside it that show where hits come from, in design pixels. */
export const RING = 172;
export const HIT_RING = RING - 20;
/** Radius of the incoming-missile direction arrow base, inside the hit ring so it never touches the corner numbers. */
export const MISSILE_RING = HIT_RING - 22;
/** Line width of a hit mark: weight 0.4 for a graze to 1. */
export const hitWidth = (weight: number): number => 3 + 7 * weight;

/** True if the box [left, top, right, bottom] and these edges share any ground. */
export const overlaps = (box: Float64Array, left: number, top: number, right: number, bottom: number): boolean =>
  left < box[2]! && right > box[0]! && top < box[3]! && bottom > box[1]!;

/** True if a HUD box overlaps either side gauge flank or its corner readout labels around (cx, sightY). */
export function overlapsGauge(left: number, top: number, right: number, bottom: number, cx: number, sightY: number, u: number): boolean {
  if (bottom <= sightY - 156 * u || top >= sightY + 156 * u) return false;
  // Vertical middle flanks (|dy| <= 76u).
  if (top < sightY + 76 * u && bottom > sightY - 76 * u) {
    if ((left < cx + 188 * u && right > cx + 167 * u) || (left < cx - 167 * u && right > cx - 188 * u)) return true;
  }
  // Upper and lower 45-degree bevels (76u <= |dy| <= 132u).
  for (let sign = -1; sign <= 1; sign += 2) {
    const yLo = sightY + (sign < 0 ? -132 : 76) * u;
    const yHi = sightY + (sign < 0 ? -76 : 132) * u;
    const cTop = top > yLo ? top : yLo;
    const cBot = bottom < yHi ? bottom : yHi;
    if (cTop < cBot) {
      const dA = Math.abs(cTop - sightY) / u;
      const dB = Math.abs(cBot - sightY) / u;
      const dyLow = dA < dB ? dA : dB;
      const dyHigh = dA > dB ? dA : dB;
      const inX = (243.2 - dyHigh - 5) * u;
      const outX = (257.4 - dyLow + 6) * u;
      if ((left < cx + outX && right > cx + inX) || (left < cx - inX && right > cx - outX)) return true;
    }
  }
  // Corner readout labels (Shield, Hull, Speed, Boost: 122u <= |dy| <= 156u).
  const inTopCorner = top < sightY - 122 * u && bottom > sightY - 156 * u;
  const inBotCorner = top < sightY + 156 * u && bottom > sightY + 122 * u;
  if (inTopCorner || inBotCorner) {
    if ((left < cx + 250 * u && right > cx + 136 * u) || (left < cx - 136 * u && right > cx - 245 * u)) return true;
  }
  return false;
}

/** Pick +1 (right of bracket) or -1 (left of bracket) for a target caption, staying clear of screen edges, the lead marker, and the gauge flanks. */
export function captionSide(
  px: number, py: number, r: number, captionW: number, leadX: number,
  cx: number, sightY: number, screenW: number, u: number,
): 1 | -1 {
  const pad = r + 12 * u;
  const top = py - 24 * u;
  const bot = py + 30 * u;
  const rLeft = px + pad;
  const rRight = rLeft + captionW;
  const lRight = px - pad;
  const lLeft = lRight - captionW;
  const fitsRight = rRight <= screenW - 8 * u;
  const fitsLeft = lLeft >= 8 * u;
  const clearRight = fitsRight && !overlapsGauge(rLeft, top, rRight, bot, cx, sightY, u);
  const clearLeft = fitsLeft && !overlapsGauge(lLeft, top, lRight, bot, cx, sightY, u);
  const pref: 1 | -1 = !fitsRight || (leadX > px + 4 * u && fitsLeft) ? -1 : 1;
  if (pref === 1) return clearRight ? 1 : clearLeft ? -1 : fitsRight ? 1 : -1;
  return clearLeft ? -1 : clearRight ? 1 : fitsLeft ? -1 : 1;
}

export const dist = (a: Vec3, b: Vec3): number => {
  const dx = a[0] - b[0];
  const dy = a[1] - b[1];
  const dz = a[2] - b[2];
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
};

/** Rotate (vx, vy, vz) by q into out (zero allocations). */
export function rotateInto(q: Quat, vx: number, vy: number, vz: number, out: Vec3): Vec3 {
  const x = q[0];
  const y = q[1];
  const z = q[2];
  const w = q[3];
  const tx = 2 * (y * vz - z * vy);
  const ty = 2 * (z * vx - x * vz);
  const tz = 2 * (x * vy - y * vx);
  out[0] = vx + w * tx + y * tz - z * ty;
  out[1] = vy + w * ty + z * tx - x * tz;
  out[2] = vz + w * tz + x * ty - y * tx;
  return out;
}

/** Rotate v by q. */
export function rotate(q: Quat, v: Vec3): Vec3 {
  return rotateInto(q, v[0], v[1], v[2], [0, 0, 0]);
}

/** World point as seen from a ship into out (zero allocations). */
export function toLocalInto(pos: Vec3, rot: Quat, p: Vec3, out: Vec3): Vec3 {
  const x = -rot[0];
  const y = -rot[1];
  const z = -rot[2];
  const w = rot[3];
  const vx = p[0] - pos[0];
  const vy = p[1] - pos[1];
  const vz = p[2] - pos[2];
  const tx = 2 * (y * vz - z * vy);
  const ty = 2 * (z * vx - x * vz);
  const tz = 2 * (x * vy - y * vx);
  out[0] = vx + w * tx + y * tz - z * ty;
  out[1] = vy + w * ty + z * tx - x * tz;
  out[2] = vz + w * tz + x * ty - y * tx;
  return out;
}

/** World point as seen from a ship: x right, y up, z back, in metres. */
export function toLocal(pos: Vec3, rot: Quat, p: Vec3): Vec3 {
  return toLocalInto(pos, rot, p, [0, 0, 0]);
}

/** Radar position of a local point into out (zero allocations). */
export function radarPointInto(l: Vec3, out: [x: number, y: number]): [x: number, y: number] {
  const side = Math.sqrt(l[0] * l[0] + l[1] * l[1]);
  const off = Math.atan2(side, -l[2]) / Math.PI;
  if (side < 1e-6) {
    out[0] = 0;
    out[1] = off;
  } else {
    out[0] = (l[0] / side) * off;
    out[1] = (-l[1] / side) * off;
  }
  return out;
}

/**
 * Radar position of a local point, in a unit disc with +y down the screen.
 * The centre is dead ahead, halfway out is square to the ship, the rim is dead
 * astern: a blip sits the way you must steer to face it.
 */
export function radarPoint(l: Vec3): [x: number, y: number] {
  return radarPointInto(l, [0, 0]);
}

/** Screen angle toward a local point: 0 is right, a quarter turn is down. */
export const screenAngle = (l: Vec3): number => (l[0] * l[0] + l[1] * l[1] < 1e-12 ? Math.PI / 2 : Math.atan2(-l[1], l[0]));

/** Lead point into out (zero allocations). */
export function leadPointInto(from: Vec3, pos: Vec3, vel: Vec3, speed: number, delay: number, out: Vec3): Vec3 {
  let t = delay;
  for (let i = 0; i < 3; i++) {
    const ox = pos[0] + vel[0] * t - from[0];
    const oy = pos[1] + vel[1] * t - from[1];
    const oz = pos[2] + vel[2] * t - from[2];
    t = Math.sqrt(ox * ox + oy * oy + oz * oz) / speed + delay;
  }
  out[0] = pos[0] + vel[0] * t;
  out[1] = pos[1] + vel[1] * t;
  out[2] = pos[2] + vel[2] * t;
  return out;
}

/** Where to shoot so a shot of this speed meets a target that holds its course. delay is network lag in seconds. */
export function leadPoint(from: Vec3, pos: Vec3, vel: Vec3, speed: number, delay = 0): Vec3 {
  return leadPointInto(from, pos, vel, speed, delay, [0, 0, 0]);
}

export function clock(sec: number): string {
  const s = Math.max(0, Math.ceil(sec));
  const rem = s % 60;
  return rem < 10 ? `${Math.floor(s / 60)}:0${rem}` : `${Math.floor(s / 60)}:${rem}`;
}

export const metres = (m: number): string => (m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1)} km`);

export type MissileRefusal = 'NO LOCK' | 'NO MISSILES';

/** Why a missile press does nothing right now. Null when one can launch, or while the next one reloads. */
export function missileRefusal(me: Pick<ShipState, 'missiles' | 'missileCooldown' | 'lockTargetId' | 'lockProgress'>): MissileRefusal | null {
  if (me.missileCooldown) return null;
  if (me.missiles <= 0) return 'NO MISSILES';
  return me.lockTargetId < 0 || me.lockProgress < 1 ? 'NO LOCK' : null;
}
