import { describe, expect, test } from 'vitest';
import { acos, asin, atan2, cos, exp, hypot, sin } from '../../src/shared/dmath';

/** Largest gap between two functions over evenly spaced inputs. */
function worst(mine: (x: number) => number, ref: (x: number) => number, lo: number, hi: number, relative = false): number {
  const n = 200_000;
  let max = 0;
  for (let i = 0; i <= n; i++) {
    const x = lo + ((hi - lo) * i) / n;
    const want = ref(x);
    const gap = Math.abs(mine(x) - want) / (relative ? want : 1);
    if (!(gap <= max)) max = gap;
  }
  return max;
}

describe('accuracy against Math', () => {
  test.each<[string, (x: number) => number, (x: number) => number, number, number, number]>([
    ['sin', sin, Math.sin, -10, 10, 1e-15],
    ['cos', cos, Math.cos, -10, 10, 1e-15],
    ['sin, far out', sin, Math.sin, -10_000, 10_000, 1e-15],
    ['cos, far out', cos, Math.cos, -10_000, 10_000, 1e-15],
    ['acos', acos, Math.acos, -1, 1, 2e-15],
    ['asin', asin, Math.asin, -1, 1, 2e-15],
    ['atan2 round the circle', (a) => atan2(Math.sin(a) * 700, Math.cos(a) * 700), (a) => Math.atan2(Math.sin(a) * 700, Math.cos(a) * 700), -3.14, 3.14, 2e-15],
    ['atan2 by slope', (t) => atan2(t, 1), (t) => Math.atan2(t, 1), -50, 50, 2e-15],
  ])('%s', (name, mine, ref, lo, hi, limit) => {
    const gap = worst(mine, ref, lo, hi);
    console.log(`${name}: worst gap ${gap.toExponential(1)}`);
    expect(gap).toBeLessThan(limit);
  });

  test('exp, relative', () => {
    const near = worst(exp, Math.exp, -5, 5, true);
    const far = worst(exp, Math.exp, -700, 700, true);
    console.log(`exp: worst relative gap ${near.toExponential(1)} on -5..5, ${far.toExponential(1)} on -700..700`);
    expect(near).toBeLessThan(1e-15);
    expect(far).toBeLessThan(1e-14);
  });
});

test('exact values at the obvious points', () => {
  expect([sin(0), cos(0), exp(0), acos(1), asin(0), atan2(0, 1)]).toEqual([0, 1, 1, 0, 0, 0]);
  expect([sin(Math.PI / 2), sin(-Math.PI / 2), cos(Math.PI)]).toEqual([1, -1, -1]);
  expect([acos(-1), acos(0), asin(1), asin(-1)]).toEqual([Math.PI, Math.PI / 2, Math.PI / 2, -Math.PI / 2]);
  expect([exp(-Infinity), exp(-800), exp(Infinity), exp(800)]).toEqual([0, 0, Infinity, Infinity]);
  expect([hypot(3, 4), hypot(2, 3, 6)]).toEqual([5, 7]);
  // Past the ends the answer is NaN, as with Math: every caller clamps.
  expect([acos(1.1), asin(-1.1), sin(NaN), exp(NaN), atan2(NaN, 1)]).toEqual([NaN, NaN, NaN, NaN, NaN]);
});

test('atan2 has the quadrants, axes and signed zeros of Math.atan2', () => {
  const vals = [0, -0, 1, -1];
  for (const y of vals) for (const x of vals) expect(atan2(y, x)).toBe(Math.atan2(y, x));
});

test('sin and asin are odd, cos is even', () => {
  for (let x = 0.01; x < 20; x += 0.0137) {
    expect(sin(-x)).toBe(-sin(x));
    expect(cos(-x)).toBe(cos(x));
    expect(asin(-x / 20)).toBe(-asin(x / 20));
  }
});

// Only these give the same bits on every machine. Anything else goes through src/shared/dmath.ts.
const EXACT = new Set(['abs', 'floor', 'ceil', 'round', 'trunc', 'sign', 'min', 'max', 'sqrt', 'imul', 'PI', 'SQRT2', 'SQRT1_2']);

/** Uses of Math outside that list, and of the ** operator, whose result the language also leaves to the engine. */
function inexact(source: string): string[] {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*/g, '');
  return [...code.matchAll(/\bMath\b(?:\s*\.\s*(\w+))?|\*\*/g)].filter((m) => !EXACT.has(m[1] ?? '')).map((m) => m[0]);
}

test('the sim and the shared files it uses call no Math function that differs between machines', () => {
  const files = import.meta.glob<string>(['../../src/sim/**/*.ts', '../../src/shared/**/*.ts'], { query: '?raw', import: 'default', eager: true });
  // Start from src/sim and follow its imports into src/shared.
  const seen = new Set(Object.keys(files).filter((f) => f.includes('/sim/')));
  for (const f of seen) {
    for (const m of files[f]!.matchAll(/from '(?:\.\.\/shared|\.)\/(\w+)'/g)) {
      const next = `../../src/${f.includes('/sim/') && !m[0].includes('shared') ? 'sim' : 'shared'}/${m[1]}.ts`;
      expect(files[next], `${f} imports ${next}`).toBeDefined();
      seen.add(next);
    }
  }
  expect([...seen]).toEqual(expect.arrayContaining(['../../src/sim/vec.ts', '../../src/shared/map.ts', '../../src/shared/dmath.ts']));
  const bad = [...seen].flatMap((f) => inexact(files[f]!).map((use) => `${f}: ${use}`));
  expect(bad).toEqual([]);

  // The scan itself works.
  expect(inexact('Math.sin(1) + Math.sqrt(2) + x ** 2; const { cos } = Math; // Math.exp')).toEqual(['Math.sin', '**', 'Math']);
});
