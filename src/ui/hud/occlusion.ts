// Line-of-sight occlusion against static map colliders (station, asteroids, moon, capital hulls).
// Uses only src/shared/map.ts and src/shared/carrierHull.ts (no src/sim imports) and reuses scratch buffers.

import { CARRIER_SOLIDS, type ConvexCollider } from '../../shared/carrierHull';
import {
  ASTEROIDS,
  CAPITALS,
  MOON,
  STATION,
  moonSurfaceRadius,
  type ArcCollider,
  type BoxCollider,
  type CapsuleCollider,
  type Collider,
  type TubeCollider,
} from '../../shared/map';
import type { Quat, Vec3 } from '../../shared/types';
import { clamp, rotateInto } from './math';

interface CompiledBox {
  kind: 'box';
  cx: number; cy: number; cz: number;
  ex0: number; ex1: number; ex2: number;
  ey0: number; ey1: number; ey2: number;
  ez0: number; ez1: number; ez2: number;
  hx: number; hy: number; hz: number;
  r2: number;
}

interface CompiledCapsule {
  kind: 'capsule';
  ax: number; ay: number; az: number;
  dx: number; dy: number; dz: number;
  e: number;
  r2: number;
  cx: number; cy: number; cz: number;
  br2: number;
}

interface CompiledTube {
  kind: 'tube';
  cx: number; cy: number; cz: number;
  nx: number; ny: number; nz: number;
  half: number;
  outer2: number;
  inner2: number;
  br2: number;
}

interface CompiledArc {
  kind: 'arc';
  cx: number; cy: number; cz: number;
  R: number;
  outer: number;
  inner: number;
  cm: number;
  sm: number;
  half: number;
  ce: number;
  se: number;
  br2: number;
}

interface CompiledConvex {
  kind: 'convex';
  cx: number; cy: number; cz: number;
  br2: number;
  /** Outward face planes [nx, ny, nz, offset] relative to (cx, cy, cz). */
  faces: Float64Array;
}

type CompiledShape = CompiledBox | CompiledCapsule | CompiledTube | CompiledArc;

interface CompiledCapital {
  id: number;
  cx: number; cy: number; cz: number;
  br2: number;
  parts: readonly (CompiledConvex | CompiledTube)[];
}

const tmpA: Vec3 = [0, 0, 0];
const tmpB: Vec3 = [0, 0, 0];
const tmpC: Vec3 = [0, 0, 0];

function compileBox(c: BoxCollider): CompiledBox {
  const ex = rotateInto(c.rot, 1, 0, 0, tmpA);
  const ey = rotateInto(c.rot, 0, 1, 0, tmpB);
  const ez = rotateInto(c.rot, 0, 0, 1, tmpC);
  const [hx, hy, hz] = c.half;
  return {
    kind: 'box',
    cx: c.pos[0], cy: c.pos[1], cz: c.pos[2],
    ex0: ex[0], ex1: ex[1], ex2: ex[2],
    ey0: ey[0], ey1: ey[1], ey2: ey[2],
    ez0: ez[0], ez1: ez[1], ez2: ez[2],
    hx, hy, hz,
    r2: hx * hx + hy * hy + hz * hz,
  };
}

function compileCapsule(c: CapsuleCollider): CompiledCapsule {
  const [ax, ay, az] = c.a;
  const dx = c.b[0] - ax;
  const dy = c.b[1] - ay;
  const dz = c.b[2] - az;
  const e = dx * dx + dy * dy + dz * dz;
  const br = Math.sqrt(e) * 0.5 + c.radius;
  return {
    kind: 'capsule',
    ax, ay, az, dx, dy, dz, e,
    r2: c.radius * c.radius,
    cx: ax + dx * 0.5, cy: ay + dy * 0.5, cz: az + dz * 0.5,
    br2: br * br,
  };
}

function compileTube(c: TubeCollider): CompiledTube {
  const cx = (c.a[0] + c.b[0]) * 0.5;
  const cy = (c.a[1] + c.b[1]) * 0.5;
  const cz = (c.a[2] + c.b[2]) * 0.5;
  const hx = c.b[0] - cx;
  const hy = c.b[1] - cy;
  const hz = c.b[2] - cz;
  const half = Math.hypot(hx, hy, hz);
  const inv = half > 1e-9 ? 1 / half : 0;
  return {
    kind: 'tube',
    cx, cy, cz,
    nx: hx * inv, ny: hy * inv, nz: hz * inv,
    half,
    outer2: c.outer * c.outer,
    inner2: c.inner * c.inner,
    br2: half * half + c.outer * c.outer,
  };
}

function compileArc(c: ArcCollider): CompiledArc {
  const half = c.sweep * 0.5;
  const mid = c.start + half;
  const br = c.ringRadius + c.outer;
  return {
    kind: 'arc',
    cx: c.center[0], cy: c.center[1], cz: c.center[2],
    R: c.ringRadius,
    outer: c.outer,
    inner: c.inner,
    cm: Math.cos(mid),
    sm: Math.sin(mid),
    half,
    ce: Math.cos(half),
    se: Math.sin(half),
    br2: br * br,
  };
}

function compileShape(c: Collider): CompiledShape {
  switch (c.shape) {
    case 'box': return compileBox(c);
    case 'capsule': return compileCapsule(c);
    case 'tube': return compileTube(c);
    case 'arc': return compileArc(c);
    default: throw new Error(`unexpected station collider: ${c.shape}`);
  }
}

/** Outward face planes [nx, ny, nz, offset] of a small convex point set. */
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

function compileConvex(c: ConvexCollider): CompiledConvex {
  let loX = Infinity, loY = Infinity, loZ = Infinity;
  let hiX = -Infinity, hiY = -Infinity, hiZ = -Infinity;
  for (let i = 0; i < c.points.length; i++) {
    const p = c.points[i]!;
    if (p[0] < loX) loX = p[0];
    if (p[1] < loY) loY = p[1];
    if (p[2] < loZ) loZ = p[2];
    if (p[0] > hiX) hiX = p[0];
    if (p[1] > hiY) hiY = p[1];
    if (p[2] > hiZ) hiZ = p[2];
  }
  const cx = (loX + hiX) * 0.5;
  const cy = (loY + hiY) * 0.5;
  const cz = (loZ + hiZ) * 0.5;
  let r2 = 0;
  const local: Vec3[] = c.points.map((p): Vec3 => {
    const lx = p[0] - cx;
    const ly = p[1] - cy;
    const lz = p[2] - cz;
    const d2 = lx * lx + ly * ly + lz * lz;
    if (d2 > r2) r2 = d2;
    return [lx, ly, lz];
  });
  return { kind: 'convex', cx, cy, cz, br2: r2, faces: Float64Array.from(hullFaces(local)) };
}

function toWorldPart(c: ConvexCollider | TubeCollider, pos: Vec3, rot: Quat): CompiledConvex | CompiledTube {
  const at = (p: Vec3): Vec3 => {
    rotateInto(rot, p[0], p[1], p[2], tmpA);
    return [tmpA[0] + pos[0], tmpA[1] + pos[1], tmpA[2] + pos[2]];
  };
  if (c.shape === 'convex') return compileConvex({ shape: 'convex', points: c.points.map(at) });
  return compileTube({ shape: 'tube', a: at(c.a), b: at(c.b), outer: c.outer, inner: c.inner });
}

// Precompiled static map geometry.
const STATION_BR2 = (STATION.ringRadius + 240) ** 2;
const STATION_SHAPES: readonly CompiledShape[] = STATION.parts.map((p) => compileShape(p.collider));

// Flat array [x, y, z, r, r2] per asteroid for fast cache-friendly scanning.
const ASTEROID_DATA = new Float64Array(ASTEROIDS.length * 5);
for (let i = 0; i < ASTEROIDS.length; i++) {
  const rock = ASTEROIDS[i]!;
  const o = i * 5;
  ASTEROID_DATA[o] = rock.pos[0];
  ASTEROID_DATA[o + 1] = rock.pos[1];
  ASTEROID_DATA[o + 2] = rock.pos[2];
  ASTEROID_DATA[o + 3] = rock.radius;
  ASTEROID_DATA[o + 4] = rock.radius * rock.radius;
}

const MOON_CX = MOON.center[0];
const MOON_CY = MOON.center[1];
const MOON_CZ = MOON.center[2];
const MOON_OUTER_R2 = (MOON.radius + MOON.maxHeight) ** 2;
const MOON_INNER_R2 = (MOON.radius + MOON.minHeight) ** 2;

const COMPILED_CAPITALS: readonly CompiledCapital[] = CAPITALS.map((cap) => ({
  id: cap.id,
  cx: cap.pos[0],
  cy: cap.pos[1],
  cz: cap.pos[2],
  br2: 500 * 500,
  parts: CARRIER_SOLIDS[cap.team].map((part) => toWorldPart(part.collider, cap.pos, cap.rot)),
}));

// Module-level scratch for segment-sphere intervals (zero heap allocations).
const spanBuf = new Float64Array(2);

function hitSphere(
  ax: number, ay: number, az: number,
  dx: number, dy: number, dz: number, len2: number,
  tMin: number, tMax: number,
  cx: number, cy: number, cz: number, r2: number,
): boolean {
  const ox = ax - cx;
  const oy = ay - cy;
  const oz = az - cz;
  const b = ox * dx + oy * dy + oz * dz;
  const c = ox * ox + oy * oy + oz * oz - r2;
  const disc = b * b - len2 * c;
  if (disc < 0) return false;
  const s = Math.sqrt(disc);
  const t0 = (-b - s) / len2;
  const t1 = (-b + s) / len2;
  if (t1 < tMin || t0 > tMax) return false;
  spanBuf[0] = t0 > tMin ? t0 : tMin;
  spanBuf[1] = t1 < tMax ? t1 : tMax;
  return spanBuf[0] <= spanBuf[1];
}

function hitBox(
  ax: number, ay: number, az: number,
  dx: number, dy: number, dz: number, len2: number,
  tMin: number, tMax: number,
  box: CompiledBox,
): boolean {
  if (!hitSphere(ax, ay, az, dx, dy, dz, len2, tMin, tMax, box.cx, box.cy, box.cz, box.r2)) return false;
  const ox = ax - box.cx;
  const oy = ay - box.cy;
  const oz = az - box.cz;
  let t0 = tMin;
  let t1 = tMax;

  // X slab
  const lx = ox * box.ex0 + oy * box.ex1 + oz * box.ex2;
  const vx = dx * box.ex0 + dy * box.ex1 + dz * box.ex2;
  if (Math.abs(vx) < 1e-9) {
    if (lx < -box.hx || lx > box.hx) return false;
  } else {
    const inv = 1 / vx;
    let a = (-box.hx - lx) * inv;
    let b = (box.hx - lx) * inv;
    if (a > b) { const tmp = a; a = b; b = tmp; }
    if (a > t0) t0 = a;
    if (b < t1) t1 = b;
    if (t0 > t1) return false;
  }

  // Y slab
  const ly = ox * box.ey0 + oy * box.ey1 + oz * box.ey2;
  const vy = dx * box.ey0 + dy * box.ey1 + dz * box.ey2;
  if (Math.abs(vy) < 1e-9) {
    if (ly < -box.hy || ly > box.hy) return false;
  } else {
    const inv = 1 / vy;
    let a = (-box.hy - ly) * inv;
    let b = (box.hy - ly) * inv;
    if (a > b) { const tmp = a; a = b; b = tmp; }
    if (a > t0) t0 = a;
    if (b < t1) t1 = b;
    if (t0 > t1) return false;
  }

  // Z slab
  const lz = ox * box.ez0 + oy * box.ez1 + oz * box.ez2;
  const vz = dx * box.ez0 + dy * box.ez1 + dz * box.ez2;
  if (Math.abs(vz) < 1e-9) {
    if (lz < -box.hz || lz > box.hz) return false;
  } else {
    const inv = 1 / vz;
    let a = (-box.hz - lz) * inv;
    let b = (box.hz - lz) * inv;
    if (a > b) { const tmp = a; a = b; b = tmp; }
    if (a > t0) t0 = a;
    if (b < t1) t1 = b;
    if (t0 > t1) return false;
  }

  return true;
}

function hitConvex(
  ax: number, ay: number, az: number,
  dx: number, dy: number, dz: number, len2: number,
  tMin: number, tMax: number,
  convex: CompiledConvex,
): boolean {
  if (!hitSphere(ax, ay, az, dx, dy, dz, len2, tMin, tMax, convex.cx, convex.cy, convex.cz, convex.br2)) return false;
  const ox = ax - convex.cx;
  const oy = ay - convex.cy;
  const oz = az - convex.cz;
  let t0 = tMin;
  let t1 = tMax;
  const faces = convex.faces;
  for (let i = 0; i < faces.length; i += 4) {
    const nx = faces[i]!;
    const ny = faces[i + 1]!;
    const nz = faces[i + 2]!;
    const num = faces[i + 3]! - (ox * nx + oy * ny + oz * nz);
    const denom = dx * nx + dy * ny + dz * nz;
    if (Math.abs(denom) < 1e-9) {
      if (num < 0) return false;
    } else {
      const t = num / denom;
      if (denom > 0) {
        if (t < t1) t1 = t;
      } else if (t > t0) {
        t0 = t;
      }
      if (t0 > t1) return false;
    }
  }
  return true;
}

function hitCapsule(
  ax: number, ay: number, az: number,
  dx: number, dy: number, dz: number, len2: number,
  tMin: number, tMax: number,
  cap: CompiledCapsule,
): boolean {
  if (!hitSphere(ax, ay, az, dx, dy, dz, len2, tMin, tMax, cap.cx, cap.cy, cap.cz, cap.br2)) return false;
  const span = tMax - tMin;
  const q0x = ax + dx * tMin;
  const q0y = ay + dy * tMin;
  const q0z = az + dz * tMin;
  const qdx = dx * span;
  const qdy = dy * span;
  const qdz = dz * span;

  const a = qdx * qdx + qdy * qdy + qdz * qdz;
  const e = cap.e;
  const b = qdx * cap.dx + qdy * cap.dy + qdz * cap.dz;
  const rx = q0x - cap.ax;
  const ry = q0y - cap.ay;
  const rz = q0z - cap.az;
  const c = qdx * rx + qdy * ry + qdz * rz;
  const f = cap.dx * rx + cap.dy * ry + cap.dz * rz;
  const denom = a * e - b * b;

  let s = denom > 1e-9 ? clamp((b * f - c * e) / denom, 0, 1) : 0;
  let t = (b * s + f) / e;
  if (t < 0) {
    t = 0;
    s = clamp(-c / a, 0, 1);
  } else if (t > 1) {
    t = 1;
    s = clamp((b - c) / a, 0, 1);
  }

  const px = rx + qdx * s - cap.dx * t;
  const py = ry + qdy * s - cap.dy * t;
  const pz = rz + qdz * s - cap.dz * t;
  return px * px + py * py + pz * pz <= cap.r2;
}

function hitTube(
  ax: number, ay: number, az: number,
  dx: number, dy: number, dz: number, len2: number,
  tMin: number, tMax: number,
  tube: CompiledTube,
): boolean {
  if (!hitSphere(ax, ay, az, dx, dy, dz, len2, tMin, tMax, tube.cx, tube.cy, tube.cz, tube.br2)) return false;
  const ox = ax - tube.cx;
  const oy = ay - tube.cy;
  const oz = az - tube.cz;
  const z0 = ox * tube.nx + oy * tube.ny + oz * tube.nz;
  const zd = dx * tube.nx + dy * tube.ny + dz * tube.nz;

  let t0 = tMin;
  let t1 = tMax;
  if (Math.abs(zd) < 1e-9) {
    if (z0 < -tube.half || z0 > tube.half) return false;
  } else {
    const inv = 1 / zd;
    let a = (-tube.half - z0) * inv;
    let b = (tube.half - z0) * inv;
    if (a > b) { const tmp = a; a = b; b = tmp; }
    if (a > t0) t0 = a;
    if (b < t1) t1 = b;
    if (t0 > t1) return false;
  }

  const rx0 = ox - z0 * tube.nx;
  const ry0 = oy - z0 * tube.ny;
  const rz0 = oz - z0 * tube.nz;
  const rdx = dx - zd * tube.nx;
  const rdy = dy - zd * tube.ny;
  const rdz = dz - zd * tube.nz;
  const ra = rdx * rdx + rdy * rdy + rdz * rdz;
  const rb = rx0 * rdx + ry0 * rdy + rz0 * rdz;
  const rc = rx0 * rx0 + ry0 * ry0 + rz0 * rz0;

  if (ra < 1e-9) {
    if (rc > tube.outer2) return false;
    if (tube.inner2 > 0 && rc < tube.inner2) return false;
    return true;
  }

  const disc = rb * rb - ra * (rc - tube.outer2);
  if (disc < 0) return false;
  const s = Math.sqrt(disc);
  const to0 = (-rb - s) / ra;
  const to1 = (-rb + s) / ra;
  if (to0 > t0) t0 = to0;
  if (to1 < t1) t1 = to1;
  if (t0 > t1) return false;

  if (tube.inner2 === 0) return true;
  const discIn = rb * rb - ra * (rc - tube.inner2);
  if (discIn <= 0) return true;
  const sIn = Math.sqrt(discIn);
  const ti0 = (-rb - sIn) / ra;
  const ti1 = (-rb + sIn) / ra;
  // Clear only if the entire clamped segment inside the pipe stays strictly inside the open bore.
  return t0 < ti0 - 1e-6 || t1 > ti1 + 1e-6;
}

function pipeDist(s: number, r: number, outer: number, inner: number): number {
  const radial = inner > 0 ? Math.max(r - outer, inner - r) : r - outer;
  if (s <= 0) return radial <= 0 ? Math.max(s, radial) : radial;
  return radial <= 0 ? s : Math.sqrt(s * s + radial * radial);
}

function arcSdf(arc: CompiledArc, px: number, py: number, pz: number): number {
  const x = px - arc.cx;
  const y = py - arc.cy;
  const z = pz - arc.cz;
  const a = x * arc.cm + y * arc.sm;
  const b = Math.abs(y * arc.cm - x * arc.sm);
  const rho = Math.sqrt(a * a + b * b);
  const over = Math.atan2(b, a) - arc.half;
  if (over <= 0) return pipeDist(over * arc.R, Math.hypot(rho - arc.R, z), arc.outer, arc.inner);
  const s = b * arc.ce - a * arc.se;
  const out = a * arc.ce + b * arc.se - arc.R;
  return pipeDist(s, Math.hypot(out, z), arc.outer, arc.inner);
}

function hitArc(
  ax: number, ay: number, az: number,
  dx: number, dy: number, dz: number, len: number, len2: number,
  tMin: number, tMax: number,
  arc: CompiledArc,
): boolean {
  if (!hitSphere(ax, ay, az, dx, dy, dz, len2, tMin, tMax, arc.cx, arc.cy, arc.cz, arc.br2)) return false;
  let t0 = spanBuf[0]!;
  let t1 = spanBuf[1]!;

  // Clip to the thin Z-slab containing the ring arc.
  const z0 = az - arc.cz;
  if (Math.abs(dz) < 1e-9) {
    if (z0 < -arc.outer || z0 > arc.outer) return false;
  } else {
    const inv = 1 / dz;
    let a = (-arc.outer - z0) * inv;
    let b = (arc.outer - z0) * inv;
    if (a > b) { const tmp = a; a = b; b = tmp; }
    if (a > t0) t0 = a;
    if (b < t1) t1 = b;
    if (t0 > t1) return false;
  }

  // Sphere-trace the short clipped interval using the exact torus-arc SDF.
  const invLen = 1 / len;
  const ux = dx * invLen;
  const uy = dy * invLen;
  const uz = dz * invLen;
  let s = t0 * len;
  const sEnd = t1 * len;
  for (let i = 0; i < 64 && s <= sEnd; i++) {
    const d = arcSdf(arc, ax + ux * s, ay + uy * s, az + uz * s);
    if (d <= 0) return true;
    s += d > 2 ? d : 2;
  }
  return arcSdf(arc, ax + ux * sEnd, ay + uy * sEnd, az + uz * sEnd) <= 0;
}

function hitMoon(
  ax: number, ay: number, az: number,
  dx: number, dy: number, dz: number, len: number, len2: number,
  tMin: number, tMax: number,
): boolean {
  if (!hitSphere(ax, ay, az, dx, dy, dz, len2, tMin, tMax, MOON_CX, MOON_CY, MOON_CZ, MOON_OUTER_R2)) return false;
  const t0 = spanBuf[0]!;
  const t1 = spanBuf[1]!;
  if (hitSphere(ax, ay, az, dx, dy, dz, len2, t0, t1, MOON_CX, MOON_CY, MOON_CZ, MOON_INNER_R2)) return true;

  // Grazing the crater/canyon height band: sample along the clipped sub-interval.
  const spanDist = (t1 - t0) * len;
  const steps = Math.max(2, Math.min(16, Math.ceil(spanDist / 150)));
  for (let i = 0; i <= steps; i++) {
    const t = t0 + ((t1 - t0) * i) / steps;
    const px = ax + dx * t;
    const py = ay + dy * t;
    const pz = az + dz * t;
    const r = Math.hypot(px - MOON_CX, py - MOON_CY, pz - MOON_CZ);
    if (r < moonSurfaceRadius(px, py, pz)) return true;
  }
  return false;
}

/**
 * Returns true when solid map geometry (station, asteroids, moon, or capital hulls)
 * blocks line of sight between `from` and `to`. Pass `skipCapitalId` when targeting
 * a capital ship or one of its hardpoints so its own hull does not self-occlude.
 */
export function isOccluded(from: Vec3, to: Vec3, skipCapitalId = -1): boolean {
  const ax = from[0];
  const ay = from[1];
  const az = from[2];
  const dx = to[0] - ax;
  const dy = to[1] - ay;
  const dz = to[2] - az;
  const len2 = dx * dx + dy * dy + dz * dz;
  if (len2 < 1e-4) return false;
  const len = Math.sqrt(len2);
  const pad = Math.min(2, len * 0.05) / len;
  const tMin = pad;
  const tMax = 1 - pad;

  // 1. Ring station (1 broadphase sphere -> at most 15 parts).
  if (hitSphere(ax, ay, az, dx, dy, dz, len2, tMin, tMax, 0, 0, 0, STATION_BR2)) {
    for (let i = 0; i < STATION_SHAPES.length; i++) {
      const s = STATION_SHAPES[i]!;
      if (s.kind === 'arc') {
        if (hitArc(ax, ay, az, dx, dy, dz, len, len2, tMin, tMax, s)) return true;
      } else if (s.kind === 'tube') {
        if (hitTube(ax, ay, az, dx, dy, dz, len2, tMin, tMax, s)) return true;
      } else if (s.kind === 'capsule') {
        if (hitCapsule(ax, ay, az, dx, dy, dz, len2, tMin, tMax, s)) return true;
      } else {
        if (hitBox(ax, ay, az, dx, dy, dz, len2, tMin, tMax, s)) return true;
      }
    }
  }

  // 2. Moon (1 outer-sphere reject; inner-sphere fast accept + height-band samples).
  if (hitMoon(ax, ay, az, dx, dy, dz, len, len2, tMin, tMax)) return true;

  // 3. Asteroids (AABB reject per rock, then exact sphere hit).
  const minX = ax < to[0] ? ax : to[0];
  const maxX = ax > to[0] ? ax : to[0];
  const minY = ay < to[1] ? ay : to[1];
  const maxY = ay > to[1] ? ay : to[1];
  const minZ = az < to[2] ? az : to[2];
  const maxZ = az > to[2] ? az : to[2];
  for (let i = 0; i < ASTEROID_DATA.length; i += 5) {
    const cx = ASTEROID_DATA[i]!;
    const r = ASTEROID_DATA[i + 3]!;
    if (cx + r < minX || cx - r > maxX) continue;
    const cy = ASTEROID_DATA[i + 1]!;
    if (cy + r < minY || cy - r > maxY) continue;
    const cz = ASTEROID_DATA[i + 2]!;
    if (cz + r < minZ || cz - r > maxZ) continue;
    if (hitSphere(ax, ay, az, dx, dy, dz, len2, tMin, tMax, cx, cy, cz, ASTEROID_DATA[i + 4]!)) return true;
  }

  // 4. Capital ship hulls (2 broadphase spheres).
  for (let i = 0; i < COMPILED_CAPITALS.length; i++) {
    const cap = COMPILED_CAPITALS[i]!;
    if (cap.id === skipCapitalId) continue;
    if (!hitSphere(ax, ay, az, dx, dy, dz, len2, tMin, tMax, cap.cx, cap.cy, cap.cz, cap.br2)) continue;
    const parts = cap.parts;
    for (let j = 0; j < parts.length; j++) {
      const part = parts[j]!;
      if (part.kind === 'convex') {
        if (hitConvex(ax, ay, az, dx, dy, dz, len2, tMin, tMax, part)) return true;
      } else if (hitTube(ax, ay, az, dx, dy, dz, len2, tMin, tMax, part)) {
        return true;
      }
    }
  }

  return false;
}
