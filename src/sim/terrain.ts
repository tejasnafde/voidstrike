import { atan2, cos, hypot, sin } from '../shared/dmath';
import { CARRIER_SOLIDS, type ConvexCollider } from '../shared/carrierHull';
import {
  ASTEROIDS,
  CANYON,
  CAPITALS,
  MOON,
  MOON_FRAME,
  STATION,
  canyonOffset,
  moonHeight,
  type Collider,
  type TubeCollider,
} from '../shared/map';
import type { Quat, Vec3 } from '../shared/types';
import { normalize, rotate } from './vec';

// Everything solid that never moves, as one signed distance function: negative
// inside, positive outside. A uniform grid keeps a query down to a few shapes.

/** Distances are only exact up to this many metres; further away the answer is REACH. */
export const REACH = 100;

interface Solid {
  /** Capital ship id when this is a piece of its hull, else -1. */
  capitalId: number;
  /** Bounding sphere. */
  x: number;
  y: number;
  z: number;
  r: number;
  sdf(x: number, y: number, z: number): number;
}

/** Distance to a pipe section from a distance past its end (s), and from its axis (r). */
function pipe(s: number, r: number, outer: number, inner: number): number {
  const radial = inner > 0 ? Math.max(r - outer, inner - r) : r - outer;
  if (s <= 0) return radial <= 0 ? Math.max(s, radial) : radial;
  return radial <= 0 ? s : Math.sqrt(s * s + radial * radial);
}

/** Faces of the convex hull of a few points, as [nx, ny, nz, offset], n pointing out. */
function hullFaces(points: readonly Vec3[]): number[] {
  const faces: number[] = [];
  const n: Vec3 = [0, 0, 0];
  for (let i = 0; i < points.length; i++) {
    for (let j = i + 1; j < points.length; j++) {
      for (let k = j + 1; k < points.length; k++) {
        const [ax, ay, az] = points[i]!;
        const ux = points[j]![0] - ax;
        const uy = points[j]![1] - ay;
        const uz = points[j]![2] - az;
        const vx = points[k]![0] - ax;
        const vy = points[k]![1] - ay;
        const vz = points[k]![2] - az;
        n[0] = uy * vz - uz * vy;
        n[1] = uz * vx - ux * vz;
        n[2] = ux * vy - uy * vx;
        if (hypot(n[0], n[1], n[2]) < 1e-3) continue;
        normalize(n);
        const d = n[0] * ax + n[1] * ay + n[2] * az;
        let above = 0;
        let below = 0;
        for (const p of points) {
          const e = n[0] * p[0] + n[1] * p[1] + n[2] * p[2] - d;
          if (e > 1e-4) above++;
          else if (e < -1e-4) below++;
        }
        if (above && below) continue;
        const s = above ? -1 : 1;
        let known = false;
        for (let f = 0; f < faces.length; f += 4) {
          if (s * (n[0] * faces[f]! + n[1] * faces[f + 1]! + n[2] * faces[f + 2]!) > 1 - 1e-9) known = true;
        }
        if (!known) faces.push(s * n[0], s * n[1], s * n[2], s * d);
      }
    }
  }
  return faces;
}

/** Further from a block than this, its corners may read a little nearer than they are. */
const EXACT = 30;

function compile(c: Collider | ConvexCollider, capitalId = -1): Solid {
  switch (c.shape) {
    case 'convex': {
      const low: Vec3 = [Infinity, Infinity, Infinity];
      const high: Vec3 = [-Infinity, -Infinity, -Infinity];
      for (const p of c.points) {
        for (let i = 0; i < 3; i++) {
          low[i] = Math.min(low[i]!, p[i]!);
          high[i] = Math.max(high[i]!, p[i]!);
        }
      }
      const [x, y, z] = [(low[0] + high[0]) / 2, (low[1] + high[1]) / 2, (low[2] + high[2]) / 2];
      const local = c.points.map((p): Vec3 => [p[0] - x, p[1] - y, p[2] - z]);
      const faces = Float64Array.from(hullFaces(local));
      const out = new Float64Array(faces.length / 4);
      return {
        capitalId, x, y, z, r: Math.max(...local.map((p) => hypot(p[0], p[1], p[2]))),
        sdf(px, py, pz) {
          const dx = px - x;
          const dy = py - y;
          const dz = pz - z;
          let m = -Infinity;
          for (let f = 0, i = 0; f < faces.length; f += 4, i++) {
            const e = dx * faces[f]! + dy * faces[f + 1]! + dz * faces[f + 2]! - faces[f + 3]!;
            out[i] = e;
            if (e > m) m = e;
          }
          if (m <= 0 || m > EXACT) return m;
          // Off an edge the way to the block is the way to the line where two faces meet.
          let best = m * m;
          for (let i = 1; i < out.length; i++) {
            const a = out[i]!;
            if (a <= 0) continue;
            for (let j = 0; j < i; j++) {
              const b = out[j]!;
              if (b <= 0) continue;
              const k = faces[i * 4]! * faces[j * 4]! + faces[i * 4 + 1]! * faces[j * 4 + 1]! + faces[i * 4 + 2]! * faces[j * 4 + 2]!;
              if (a <= b * k || b <= a * k) continue;
              const e = (a * a + b * b - 2 * a * b * k) / (1 - k * k);
              if (e > best) best = e;
            }
          }
          return Math.sqrt(best);
        },
      };
    }
    case 'sphere': {
      const [x, y, z] = c.pos;
      const r = c.radius;
      return {
        capitalId, x, y, z, r,
        sdf: (px, py, pz) => hypot(px - x, py - y, pz - z) - r,
      };
    }
    case 'capsule': {
      const [ax, ay, az] = c.a;
      const dx = c.b[0] - ax;
      const dy = c.b[1] - ay;
      const dz = c.b[2] - az;
      const l2 = dx * dx + dy * dy + dz * dz;
      return {
        capitalId, x: ax + dx / 2, y: ay + dy / 2, z: az + dz / 2, r: Math.sqrt(l2) / 2 + c.radius,
        sdf(px, py, pz) {
          const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy + (pz - az) * dz) / l2));
          const x = px - ax - dx * t;
          const y = py - ay - dy * t;
          const z = pz - az - dz * t;
          return Math.sqrt(x * x + y * y + z * z) - c.radius;
        },
      };
    }
    case 'box': {
      const [x, y, z] = c.pos;
      const [hx, hy, hz] = c.half;
      const ex = rotate(c.rot, [1, 0, 0], [0, 0, 0]);
      const ey = rotate(c.rot, [0, 1, 0], [0, 0, 0]);
      const ez = rotate(c.rot, [0, 0, 1], [0, 0, 0]);
      return {
        capitalId, x, y, z, r: hypot(hx, hy, hz),
        sdf(px, py, pz) {
          const dx = px - x;
          const dy = py - y;
          const dz = pz - z;
          const qx = Math.abs(dx * ex[0] + dy * ex[1] + dz * ex[2]) - hx;
          const qy = Math.abs(dx * ey[0] + dy * ey[1] + dz * ey[2]) - hy;
          const qz = Math.abs(dx * ez[0] + dy * ez[1] + dz * ez[2]) - hz;
          const m = Math.max(qx, qy, qz);
          if (m <= 0) return m;
          const ox = Math.max(qx, 0);
          const oy = Math.max(qy, 0);
          const oz = Math.max(qz, 0);
          return Math.sqrt(ox * ox + oy * oy + oz * oz);
        },
      };
    }
    case 'tube': {
      const x = (c.a[0] + c.b[0]) / 2;
      const y = (c.a[1] + c.b[1]) / 2;
      const z = (c.a[2] + c.b[2]) / 2;
      const half = hypot(c.b[0] - x, c.b[1] - y, c.b[2] - z);
      const n = normalize([c.b[0] - x, c.b[1] - y, c.b[2] - z]);
      return {
        capitalId, x, y, z, r: hypot(half, c.outer),
        sdf(px, py, pz) {
          const dx = px - x;
          const dy = py - y;
          const dz = pz - z;
          const t = dx * n[0] + dy * n[1] + dz * n[2];
          const r = Math.sqrt(Math.max(0, dx * dx + dy * dy + dz * dz - t * t));
          return pipe(Math.abs(t) - half, r, c.outer, c.inner);
        },
      };
    }
    case 'arc': {
      const [x, y, z] = c.center;
      const half = c.sweep / 2;
      const mid = c.start + half;
      const cm = cos(mid);
      const sm = sin(mid);
      const ce = cos(half);
      const se = sin(half);
      const R = c.ringRadius;
      return {
        capitalId, x, y, z, r: R + c.outer,
        sdf(px, py, pz) {
          const dx = px - x;
          const dy = py - y;
          const dz = pz - z;
          // Turn so the middle of the arc is on +a, then fold the two halves together.
          const a = dx * cm + dy * sm;
          const b = Math.abs(dy * cm - dx * sm);
          const rho = Math.sqrt(a * a + b * b);
          const over = atan2(b, a) - half;
          if (over <= 0) return pipe(over * R, hypot(rho - R, dz), c.outer, c.inner);
          // Past the end: treat the end as the mouth of a straight pipe.
          const s = b * ce - a * se;
          const out = a * ce + b * se - R;
          return pipe(s, hypot(out, dz), c.outer, c.inner);
        },
      };
    }
  }
}

function toWorld(c: ConvexCollider | TubeCollider, pos: Vec3, rot: Quat): ConvexCollider | TubeCollider {
  const at = (p: Vec3): Vec3 => {
    const o = rotate(rot, p, [0, 0, 0]);
    return [o[0] + pos[0], o[1] + pos[1], o[2] + pos[2]];
  };
  if (c.shape === 'convex') return { ...c, points: c.points.map(at) };
  return { ...c, a: at(c.a), b: at(c.b) };
}

const CELL = 300;
const SPAN = 42;
const HALF_SPAN = (CELL * SPAN) / 2;
const NONE: readonly Solid[] = [];

function buildGrid(): (readonly Solid[])[] {
  const solids: Solid[] = [];
  for (const cap of CAPITALS) {
    for (const part of CARRIER_SOLIDS[cap.team]) solids.push(compile(toWorld(part.collider, cap.pos, cap.rot), cap.id));
  }
  for (const part of STATION.parts) solids.push(compile(part.collider));
  for (const rock of ASTEROIDS) solids.push(compile({ shape: 'sphere', pos: rock.pos, radius: rock.radius }));

  const cells: Solid[][] = new Array(SPAN * SPAN * SPAN);
  const slack = (CELL * Math.sqrt(3)) / 2 + REACH;
  const cellOf = (v: number): number => Math.max(0, Math.min(SPAN - 1, Math.floor((v + HALF_SPAN) / CELL)));
  const mid = (i: number): number => (i + 0.5) * CELL - HALF_SPAN;
  for (const s of solids) {
    const e = s.r + REACH;
    for (let i = cellOf(s.x - e); i <= cellOf(s.x + e); i++) {
      for (let j = cellOf(s.y - e); j <= cellOf(s.y + e); j++) {
        for (let k = cellOf(s.z - e); k <= cellOf(s.z + e); k++) {
          if (s.sdf(mid(i), mid(j), mid(k)) > slack) continue;
          const n = (i * SPAN + j) * SPAN + k;
          (cells[n] ??= []).push(s);
        }
      }
    }
  }
  return Array.from(cells, (c) => c ?? NONE);
}

const grid = buildGrid();

function near(x: number, y: number, z: number): readonly Solid[] {
  const i = Math.floor((x + HALF_SPAN) / CELL);
  const j = Math.floor((y + HALF_SPAN) / CELL);
  const k = Math.floor((z + HALF_SPAN) / CELL);
  if (i < 0 || j < 0 || k < 0 || i >= SPAN || j >= SPAN || k >= SPAN) return NONE;
  return grid[(i * SPAN + j) * SPAN + k] ?? NONE;
}

/** Height above the ground of the moon, and a safe estimate of the distance to it. */
function moonDistance(x: number, y: number, z: number): number {
  const dx = x - MOON.center[0];
  const dy = y - MOON.center[1];
  const dz = z - MOON.center[2];
  const d2 = dx * dx + dy * dy + dz * dz;
  const far = MOON.radius + MOON.maxHeight + REACH;
  if (d2 > far * far) return REACH;
  const d = Math.sqrt(d2);
  const k = MOON.radius / d;
  const u = (dx * MOON_FRAME.u[0] + dy * MOON_FRAME.u[1]) * k;
  const v = dz * k;
  const alt = d - MOON.radius;
  const gap = alt - moonHeight(u, v);
  const off = canyonOffset(u, v);
  if (off > CANYON.rimHalf + REACH || gap <= 0) return gap * 0.9;
  // Down in a canyon the wall is often nearer than the floor.
  const rise = (CANYON.rimHalf - CANYON.floorHalf) / CANYON.depth;
  const wall = CANYON.floorHalf + (alt + CANYON.depth) * rise - off;
  return Math.max(gap * 0.35, Math.min(gap * 0.9, wall * 0.75));
}

/** Metres to the nearest solid, at most REACH. Negative inside one. */
export function worldDistance(x: number, y: number, z: number): number {
  let d = Math.min(REACH, moonDistance(x, y, z));
  const cell = near(x, y, z);
  for (let i = 0; i < cell.length; i++) {
    const s = cell[i]!;
    // Most pieces are further off than the nearest one so far: their bounding sphere settles that.
    const dx = x - s.x;
    const dy = y - s.y;
    const dz = z - s.z;
    const reach = d + s.r;
    if (reach <= 0 || dx * dx + dy * dy + dz * dz > reach * reach) continue;
    const e = s.sdf(x, y, z);
    if (e < d) d = e;
  }
  return d;
}

/** Outward surface normal near a solid. */
export function worldNormal(x: number, y: number, z: number, out: Vec3): Vec3 {
  const e = 0.5;
  out[0] = worldDistance(x + e, y, z) - worldDistance(x - e, y, z);
  out[1] = worldDistance(x, y + e, z) - worldDistance(x, y - e, z);
  out[2] = worldDistance(x, y, z + e) - worldDistance(x, y, z - e);
  return normalize(out);
}

/** Capital ship whose hull is at (or within 3 m of) this point, or -1. */
export function capitalAt(x: number, y: number, z: number): number {
  const cell = near(x, y, z);
  for (let i = 0; i < cell.length; i++) {
    const s = cell[i]!;
    if (s.capitalId >= 0 && s.sdf(x, y, z) < 3) return s.capitalId;
  }
  return -1;
}

/** Where along the segment p + d * t, t in 0..1, it enters a solid; -1 if it does not. */
export function segmentHit(x: number, y: number, z: number, dx: number, dy: number, dz: number): number {
  const length = Math.sqrt(dx * dx + dy * dy + dz * dz);
  if (length < 1e-6) return -1;
  let t = 0;
  while (t <= length) {
    const f = t / length;
    const d = worldDistance(x + dx * f, y + dy * f, z + dz * f);
    if (d <= 0.2) return f;
    if (d > length - t) return -1;
    t += Math.max(d, 1);
  }
  return -1;
}

/**
 * How far a ball of radius `clear` can fly from p along unit direction d before it
 * touches something, up to `length`. Starting closer than `clear` is allowed: then
 * it only has to not get closer.
 */
export function freePath(p: Vec3, dx: number, dy: number, dz: number, length: number, clear: number): number {
  const start = worldDistance(p[0], p[1], p[2]);
  const need = start < clear ? start * 0.85 : clear;
  let t = Math.max(6, start - need);
  while (t < length) {
    const d = worldDistance(p[0] + dx * t, p[1] + dy * t, p[2] + dz * t);
    if (d < need) return t;
    t += Math.max(6, d - need);
  }
  return length;
}

/** True when nothing solid is between a and b. */
export function clearSight(a: Vec3, b: Vec3): boolean {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const dz = b[2] - a[2];
  const length = Math.sqrt(dx * dx + dy * dy + dz * dz);
  let t = 0;
  while (t < length) {
    const f = t / length;
    const d = worldDistance(a[0] + dx * f, a[1] + dy * f, a[2] + dz * f);
    if (d < 1) return false;
    t += Math.max(d, 4);
  }
  return true;
}

/** Local point of a capital ship to world space. */
export function capitalPoint(pos: Vec3, rot: Quat, local: Vec3, out: Vec3): Vec3 {
  rotate(rot, local, out);
  out[0] += pos[0];
  out[1] += pos[1];
  out[2] += pos[2];
  return out;
}

