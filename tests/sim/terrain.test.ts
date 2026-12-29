import { expect, test } from 'vitest';
import { ASTEROIDS, CAPITALS, HANGAR, MOON, STATION, moonSurfaceRadius } from '../../src/shared/map';
import type { Vec3 } from '../../src/shared/types';
import { REACH, capitalPoint, freePath, segmentHit, worldDistance } from '../../src/sim/terrain';

const at = (p: Vec3): number => worldDistance(p[0], p[1], p[2]);

test('the line between the hangars runs clear through both ships and the hub', () => {
  for (const x of [0, 20, -20]) expect(freePath([x, 0, -2300], 0, 0, 1, 4600, 20)).toBe(4600);
});

test('every hangar slot has room for the biggest ship', () => {
  for (const cap of CAPITALS) {
    for (const s of HANGAR.slots) {
      expect(at(capitalPoint(cap.pos, cap.rot, [s[0] * cap.launchSide, s[1], s[2]], [0, 0, 0]))).toBeGreaterThan(20);
    }
  }
});

test('the ring tunnel is hollow and the rest of the ring is solid', () => {
  const onRing = (deg: number): Vec3 => [1400 * Math.cos((deg * Math.PI) / 180), 1400 * Math.sin((deg * Math.PI) / 180), 0];
  for (let a = 105; a < 195; a += 2) expect(at(onRing(a))).toBeGreaterThan(30);
  expect(at(onRing(60))).toBeLessThan(-50);
  expect(at(onRing(275))).toBeGreaterThan(50);
  expect(STATION.ringRadius).toBe(1400);
});

test('the map is a mirror image across z = 0, but for the two carriers', () => {
  let s = 7;
  const r = (): number => ((s = (s * 48271) % 2147483647) / 2147483647) * 2 - 1;
  for (let i = 0; i < 20000; i++) {
    const x = r() * 5000;
    const y = r() * 5000;
    const z = r() * 5000;
    // Each fleet has its own hull shape; keep REACH clear of both.
    if (Math.abs(x) < 540 && Math.abs(y) < 300 && Math.abs(Math.abs(z) - 2100) < 320) continue;
    expect(Math.abs(worldDistance(x, y, z) - worldDistance(x, y, -z))).toBeLessThan(1e-6);
  }
});

test('the moon is solid ground and rocks stop shots', () => {
  const p: Vec3 = [0, -3400, 500];
  const c = MOON.center;
  const above = Math.hypot(p[0] - c[0], p[1] - c[1], p[2] - c[2]) - moonSurfaceRadius(...p);
  expect(Math.sign(at(p))).toBe(Math.sign(above));
  expect(segmentHit(0, -2000, 500, 0, -2000, 0)).toBeGreaterThan(0);
  const rock = ASTEROIDS[0]!;
  const [x, y, z] = rock.pos;
  expect(segmentHit(x + rock.radius + 50, y, z, -100, 0, 0)).toBeCloseTo(0.5, 1);
  expect(at([0, 1000, 1000])).toBe(REACH);
});
