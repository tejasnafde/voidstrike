import * as THREE from 'three';
import { expect, test } from 'vitest';
import { canyonCrossV, canyonLongU, moonHeight } from '../../src/render/mapSnapshot';
import { FakeBattle } from '../../src/render/dev/battle';
import { InstancePool, QUAD } from '../../src/render/vfx/pool';
import { MOON_MACRO_GLSL } from '../../src/render/worldMap';

const numbers = (source: string): Set<number> => new Set((source.match(/(?<![\w.])(\d+\.?\d*|\.\d+)/g) ?? []).map(Number));

test('the moon shader uses the same numbers as the sim height function', () => {
  const glsl = numbers(MOON_MACRO_GLSL);
  // 2.2 is an early-out in the sim, not part of the shape.
  for (const f of [moonHeight, canyonLongU, canyonCrossV]) for (const n of numbers(f.toString())) if (n !== 2.2) expect(glsl, `${n} from ${f.name}`).toContain(n);
});

test('an instance pool uploads only what was written, across the wrap', () => {
  const pool = new InstancePool(QUAD, 4, 8, { a: 4, b: 4 });
  const buffer = (pool.geometry.getAttribute('a') as THREE.InterleavedBufferAttribute).data;
  pool.flush();
  expect(buffer.updateRanges).toEqual([{ start: 0, count: 32 }]);
  for (let i = 0; i < 3; i++) pool.next();
  pool.flush();
  expect(buffer.updateRanges).toEqual([{ start: 0, count: 24 }]);
  expect([pool.next(), pool.next()]).toEqual([24, 0]);
  pool.flush();
  expect(buffer.updateRanges).toEqual([{ start: 24, count: 8 }, { start: 0, count: 8 }]);
});

test('the scripted battle stays finite and fires every event the renderer draws', () => {
  const b = new FakeBattle();
  const seen = new Set<string>();
  const drain = (): void => { for (const e of b.frame().events) seen.add(e.type === 'explode' ? `explode ${e.what}` : e.type); };
  for (let i = 0; i < 1500; i++) {
    b.step(1 / 60);
    if (i === 100) { b.evade(1); b.missile(); b.hardpoint(); b.shieldHit(); b.impact(); b.explodeTarget(); }
    if (i === 700) b.capital();
    drain();
  }
  for (const s of b.state.ships) expect([...s.pos, ...s.rot, ...s.vel].every(Number.isFinite)).toBe(true);
  for (const t of ['fire', 'hit', 'evade', 'impact', 'flakburst', 'kill', 'spawn', 'explode ship', 'explode hardpoint', 'explode capital']) expect(seen).toContain(t);
});
