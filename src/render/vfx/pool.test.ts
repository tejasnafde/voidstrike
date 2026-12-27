import { expect, test } from 'vitest';
import { InstancePool, QUAD } from './pool';

const pool = (capacity: number): InstancePool => new InstancePool(QUAD, capacity, 4, { aPos: 4 });

test('draws only up to the last live instance and shrinks again', () => {
  const p = pool(100);
  for (let i = 0; i < 10; i++) p.next(0, i < 5 ? 9 : 1);
  p.flush(0);
  expect(p.geometry.instanceCount).toBe(10);
  p.flush(2);
  expect(p.geometry.instanceCount).toBe(5);
  p.flush(10);
  expect(p.geometry.instanceCount).toBe(1);
});

test('never takes the place of a live instance while there is room', () => {
  const p = pool(200);
  const live = new Map<number, number>();
  let seed = 7;
  const rnd = (): number => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let now = 0; now < 60; now += 0.1) {
    for (let k = 0; k < 3; k++) {
      const until = now + rnd() * 5;
      const at = p.next(now, until);
      expect(live.get(at) ?? -1).toBeLessThanOrEqual(now);
      live.set(at, until);
    }
    p.flush(now);
    for (const [at, until] of live) if (until > now) expect(at / 4).toBeLessThan(p.geometry.instanceCount);
  }
});

test('a full pool gives up places one after the other', () => {
  const p = pool(8);
  for (let i = 0; i < 8; i++) p.next(0, 99);
  expect(new Set(Array.from({ length: 8 }, () => p.next(0, 99))).size).toBe(8);
});
