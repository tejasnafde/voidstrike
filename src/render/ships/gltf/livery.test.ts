import { expect, test } from 'vitest';
import { CAPITAL_LIVERY, liveryOf, SHIP_LIVERY } from './livery';

test('only Helios gets the livery, with its own number for each hull', () => {
  const hulls = ['interceptor', 'fighter', 'bomber', undefined] as const;
  expect(hulls.map((c) => liveryOf(1, c))).toEqual([0, 0, 0, 0]);
  const helios = hulls.map((c) => liveryOf(0, c));
  expect(new Set(helios).size).toBe(4);
  expect(helios).not.toContain(0);
  // Umbra must leave the shader before anything is painted.
  for (const glsl of [SHIP_LIVERY, CAPITAL_LIVERY]) expect(glsl).toMatch(/void livery\([^)]*\) \{\s*if \(uLivery == 0\) return;/);
});
