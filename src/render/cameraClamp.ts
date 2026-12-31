// Static-world distance queries for keeping the chase camera out of station walls,
// tunnels, asteroids, capital hulls and the moon. Built solely from WORLD (src/shared).

import type * as THREE from 'three';
import type { ConvexCollider } from '../shared/carrierHull';
import type { Collider, TubeCollider } from '../shared/map';
import type { Quat, Vec3 } from '../shared/types';
import { moonSurfaceRadius, WORLD } from './worldMap';

const REACH = 100;

interface Solid {
  x: number;
  y: number;
  z: number;
  r: number;
  sdf(px: number, py: number, pz: number): number;
}

interface Group {
  x: number;
  y: number;
  z: number;
  r: number;
  solids: readonly Solid[];
}

function rotate(q: Quat, v: Vec3): Vec3 {
  const [qx, qy, qz, qw] = q;
  const [vx, vy, vz] = v;
  const tx = 2 * (qy * vz - qz * vy);
  const ty = 2 * (qz * vx - qx * vz);
  const tz = 2 * (qx * vy - qy * vx);
  return [
    vx + qw * tx + qy * tz - qz * ty,
    vy + qw * ty + qz * tx - qx * tz,
    vz + qw * tz + qx * ty - qy * tx,
  ];
}

function pipe(s: number, r: number, outer: number, inner: number): number {
  const radial = inner > 0 ? Math.max(r - outer, inner - r) : r - outer;
  if (s <= 0) return radial <= 0 ? Math.max(s, radial) : radial;
  return radial <= 0 ? s : Math.sqrt(s * s + radial * radial);
}

function hullFaces(points: readonly Vec3[]): number[] {
  const faces: number[] = [];
  for (let i = 0; i < points.length; i++) {
    const [ax, ay, az] = points[i]!;
    for (let j = i + 1; j < points.length; j++) {
      const ux = points[j]![0] - ax;
      const uy = points[j]![1] - ay;
      const uz = points[j]![2] - az;
      for (let k = j + 1; k < points.length; k++) {
        const vx = points[k]![0] - ax;
        const vy = points[k]![1] - ay;
        const vz = points[k]![2] - az;
        let nx = uy * vz - uz * vy;
        let ny = uz * vx - ux * vz;
        let nz = ux * vy - uy * vx;
        const len = Math.hypot(nx, ny, nz);
        if (len < 1e-3) continue;
        nx /= len;
        ny /= len;
        nz /= len;
        const d = nx * ax + ny * ay + nz * az;
        let above = 0;
        let below = 0;
        for (let m = 0; m < points.length; m++) {
          const p = points[m]!;
          const e = nx * p[0] + ny * p[1] + nz * p[2] - d;
          if (e > 1e-4) above++;
          else if (e < -1e-4) below++;
        }
        if (above && below) continue;
        const s = above ? -1 : 1;
        let known = false;
        for (let f = 0; f < faces.length; f += 4) {
          if (s * (nx * faces[f]! + ny * faces[f + 1]! + nz * faces[f + 2]!) > 1 - 1e-9) {
            known = true;
            break;
          }
        }
        if (!known) faces.push(s * nx, s * ny, s * nz, s * d);
      }
    }
  }
  return faces;
}

function compile(c: Collider | ConvexCollider): Solid {
  switch (c.shape) {
    case 'convex': {
      let loX = Infinity, loY = Infinity, loZ = Infinity;
      let hiX = -Infinity, hiY = -Infinity, hiZ = -Infinity;
      for (const p of c.points) {
        if (p[0] < loX) loX = p[0];
        if (p[1] < loY) loY = p[1];
        if (p[2] < loZ) loZ = p[2];
        if (p[0] > hiX) hiX = p[0];
        if (p[1] > hiY) hiY = p[1];
        if (p[2] > hiZ) hiZ = p[2];
      }
      const x = (loX + hiX) * 0.5;
      const y = (loY + hiY) * 0.5;
      const z = (loZ + hiZ) * 0.5;
      let r = 0;
      const local: Vec3[] = c.points.map((p): Vec3 => {
        const lx = p[0] - x;
        const ly = p[1] - y;
        const lz = p[2] - z;
        const d = Math.hypot(lx, ly, lz);
        if (d > r) r = d;
        return [lx, ly, lz];
      });
      const faces = Float64Array.from(hullFaces(local));
      return {
        x, y, z, r,
        sdf(px, py, pz) {
          const dx = px - x;
          const dy = py - y;
          const dz = pz - z;
          let m = -Infinity;
          for (let f = 0; f < faces.length; f += 4) {
            const e = dx * faces[f]! + dy * faces[f + 1]! + dz * faces[f + 2]! - faces[f + 3]!;
            if (e > m) m = e;
          }
          return m;
        },
      };
    }
    case 'sphere': {
      const [x, y, z] = c.pos;
      const r = c.radius;
      return { x, y, z, r, sdf: (px, py, pz) => Math.hypot(px - x, py - y, pz - z) - r };
    }
    case 'capsule': {
      const [ax, ay, az] = c.a;
      const dx = c.b[0] - ax;
      const dy = c.b[1] - ay;
      const dz = c.b[2] - az;
      const l2 = dx * dx + dy * dy + dz * dz;
      return {
        x: ax + dx * 0.5, y: ay + dy * 0.5, z: az + dz * 0.5, r: Math.sqrt(l2) * 0.5 + c.radius,
        sdf(px, py, pz) {
          const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy + (pz - az) * dz) / l2));
          return Math.hypot(px - ax - dx * t, py - ay - dy * t, pz - az - dz * t) - c.radius;
        },
      };
    }
    case 'box': {
      const [x, y, z] = c.pos;
      const [hx, hy, hz] = c.half;
      const ex = rotate(c.rot, [1, 0, 0]);
      const ey = rotate(c.rot, [0, 1, 0]);
      const ez = rotate(c.rot, [0, 0, 1]);
      return {
        x, y, z, r: Math.hypot(hx, hy, hz),
        sdf(px, py, pz) {
          const dx = px - x;
          const dy = py - y;
          const dz = pz - z;
          const qx = Math.abs(dx * ex[0] + dy * ex[1] + dz * ex[2]) - hx;
          const qy = Math.abs(dx * ey[0] + dy * ey[1] + dz * ey[2]) - hy;
          const qz = Math.abs(dx * ez[0] + dy * ez[1] + dz * ez[2]) - hz;
          const m = Math.max(qx, qy, qz);
          if (m <= 0) return m;
          return Math.hypot(Math.max(qx, 0), Math.max(qy, 0), Math.max(qz, 0));
        },
      };
    }
    case 'tube': {
      const x = (c.a[0] + c.b[0]) * 0.5;
      const y = (c.a[1] + c.b[1]) * 0.5;
      const z = (c.a[2] + c.b[2]) * 0.5;
      const hx = c.b[0] - x;
      const hy = c.b[1] - y;
      const hz = c.b[2] - z;
      const half = Math.hypot(hx, hy, hz);
      const inv = half > 1e-9 ? 1 / half : 0;
      const nx = hx * inv;
      const ny = hy * inv;
      const nz = hz * inv;
      return {
        x, y, z, r: Math.hypot(half, c.outer),
        sdf(px, py, pz) {
          const dx = px - x;
          const dy = py - y;
          const dz = pz - z;
          const t = dx * nx + dy * ny + dz * nz;
          const r = Math.sqrt(Math.max(0, dx * dx + dy * dy + dz * dz - t * t));
          return pipe(Math.abs(t) - half, r, c.outer, c.inner);
        },
      };
    }
    case 'arc': {
      const [x, y, z] = c.center;
      const half = c.sweep * 0.5;
      const mid = c.start + half;
      const cm = Math.cos(mid);
      const sm = Math.sin(mid);
      const ce = Math.cos(half);
      const se = Math.sin(half);
      const R = c.ringRadius;
      return {
        x, y, z, r: R + c.outer,
        sdf(px, py, pz) {
          const dx = px - x;
          const dy = py - y;
          const dz = pz - z;
          const a = dx * cm + dy * sm;
          const b = Math.abs(dy * cm - dx * sm);
          const rho = Math.sqrt(a * a + b * b);
          const over = Math.atan2(b, a) - half;
          if (over <= 0) return pipe(over * R, Math.hypot(rho - R, dz), c.outer, c.inner);
          const s = b * ce - a * se;
          const out = a * ce + b * se - R;
          return pipe(s, Math.hypot(out, dz), c.outer, c.inner);
        },
      };
    }
  }
}

function toWorld(c: ConvexCollider | TubeCollider, pos: Vec3, rot: Quat): ConvexCollider | TubeCollider {
  const at = (p: Vec3): Vec3 => {
    const r = rotate(rot, p);
    return [r[0] + pos[0], r[1] + pos[1], r[2] + pos[2]];
  };
  if (c.shape === 'convex') return { shape: 'convex', points: c.points.map(at) };
  return { shape: 'tube', a: at(c.a), b: at(c.b), outer: c.outer, inner: c.inner };
}

let groups: readonly Group[] | null = null;
let rocks: Float64Array | null = null;

function ensureCompiled(): void {
  if (groups) return;
  const stationGroup: Group = {
    x: WORLD.station.center[0],
    y: WORLD.station.center[1],
    z: WORLD.station.center[2],
    r: WORLD.station.ringRadius + 240,
    solids: WORLD.station.parts.map((p) => compile(p.collider)),
  };
  const capGroups: Group[] = WORLD.capitals.map((cap) => ({
    x: cap.pos[0],
    y: cap.pos[1],
    z: cap.pos[2],
    r: 500,
    solids: WORLD.carrierSolids[cap.team].map((part) => compile(toWorld(part.collider, cap.pos, cap.rot))),
  }));
  groups = [stationGroup, ...capGroups];
  rocks = new Float64Array(WORLD.asteroids.length * 4);
  for (let i = 0; i < WORLD.asteroids.length; i++) {
    const a = WORLD.asteroids[i]!;
    const o = i * 4;
    rocks[o] = a.pos[0];
    rocks[o + 1] = a.pos[1];
    rocks[o + 2] = a.pos[2];
    rocks[o + 3] = a.radius;
  }
}

/** Metres to the nearest static solid (station, carrier hull, asteroid, moon), capped at REACH. Negative inside one. */
export function staticWorldDistance(x: number, y: number, z: number): number {
  ensureCompiled();
  let d = REACH;

  const mc = WORLD.moon.center;
  const mdx = x - mc[0];
  const mdy = y - mc[1];
  const mdz = z - mc[2];
  const md2 = mdx * mdx + mdy * mdy + mdz * mdz;
  const mFar = WORLD.moon.radius + WORLD.moon.maxHeight + REACH;
  if (md2 < mFar * mFar) {
    const gap = (Math.sqrt(md2) - moonSurfaceRadius(x, y, z)) * 0.85;
    if (gap < d) d = gap;
  }

  for (let gi = 0; gi < groups!.length; gi++) {
    const g = groups![gi]!;
    const gx = x - g.x;
    const gy = y - g.y;
    const gz = z - g.z;
    const gr = d + g.r;
    if (gr <= 0 || gx * gx + gy * gy + gz * gz > gr * gr) continue;
    const list = g.solids;
    for (let i = 0; i < list.length; i++) {
      const s = list[i]!;
      const sx = x - s.x;
      const sy = y - s.y;
      const sz = z - s.z;
      const sr = d + s.r;
      if (sr <= 0 || sx * sx + sy * sy + sz * sz > sr * sr) continue;
      const e = s.sdf(x, y, z);
      if (e < d) d = e;
    }
  }

  const rk = rocks!;
  for (let i = 0; i < rk.length; i += 4) {
    const rx = x - rk[i]!;
    const ry = y - rk[i + 1]!;
    const rz = z - rk[i + 2]!;
    const rr = rk[i + 3]!;
    const reach = d + rr;
    if (reach <= 0 || rx * rx + ry * ry + rz * rz > reach * reach) continue;
    const e = Math.sqrt(rx * rx + ry * ry + rz * rz) - rr;
    if (e < d) d = e;
  }

  return d;
}

/**
 * Fraction (0..1) along `from -> to` that stays at least `clearance` metres from static geometry.
 * Pulls the camera toward the ship when a tunnel wall, hull, or asteroid sits on the line.
 */
export function clampCameraSegment(from: THREE.Vector3, to: THREE.Vector3, clearance = 3.5): number {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const dz = to.z - from.z;
  const len = Math.hypot(dx, dy, dz);
  if (len < 1e-4) return 1;
  const ux = dx / len;
  const uy = dy / len;
  const uz = dz / len;

  const start = staticWorldDistance(from.x, from.y, from.z);
  const need = start < clearance ? Math.max(0.5, start * 0.85) : clearance;
  let prev = 0;
  let t = 0;
  let d = start;
  while (t < len) {
    const step = d - need;
    t = Math.min(len, t + (step > 0.5 ? step : 0.5));
    d = staticWorldDistance(from.x + ux * t, from.y + uy * t, from.z + uz * t);
    if (d < need) {
      let lo = prev;
      let hi = t;
      for (let i = 0; i < 6; i++) {
        const mid = (lo + hi) * 0.5;
        if (staticWorldDistance(from.x + ux * mid, from.y + uy * mid, from.z + uz * mid) < need) hi = mid;
        else lo = mid;
      }
      return lo / len;
    }
    prev = t;
  }
  return 1;
}
