import { EVADE } from '../../src/shared/ships';
import { CameraRig } from '../../src/render/camera';
import { staticWorldDistance } from '../../src/render/cameraClamp';
import { SimMatch } from '../../src/render/dev/simMatch';
import * as THREE from 'three';
import { expect, test } from 'vitest';
import { canyonCrossV, canyonLongU, moonHeight } from '../../src/shared/map';
import { FakeBattle } from '../../src/render/dev/battle';
import { hurry } from '../../src/render/warm';
import { InstancePool, QUAD } from '../../src/render/vfx/pool';
import { MOON_MACRO_GLSL } from '../../src/render/worldMap';

const numbers = (source: string): Set<number> => new Set((source.match(/(?<![\w.])(\d+\.?\d*|\.\d+)/g) ?? []).map(Number));

test('the moon shader uses the same numbers as the sim height function', () => {
  const glsl = numbers(MOON_MACRO_GLSL);
  // 2.2 is an early-out in the sim, not part of the shape.
  for (const f of [moonHeight, canyonLongU, canyonCrossV]) for (const n of numbers(f.toString())) if (n !== 2.2) expect(glsl, `${n} from ${f.name}`).toContain(n);
});

test('behind the loading screen a frame does several shares of work, but not for long', () => {
  let now = 0;
  const run = (left: number, ms: number): number => {
    const before = left;
    hurry(() => { left--; now += ms; }, () => left === 0, () => now);
    return before - left;
  };
  expect(run(100, 1)).toBe(8);
  expect(run(3, 1)).toBe(3);
  expect(run(100, 30)).toBe(2);
});

test('an instance pool uploads only what was written, across the wrap', () => {
  const pool = new InstancePool(QUAD, 4, 8, { a: 4, b: 4 });
  const buffer = (pool.geometry.getAttribute('a') as THREE.InterleavedBufferAttribute).data;
  pool.flush(0);
  expect(buffer.updateRanges).toEqual([{ start: 0, count: 8 }]);
  for (let i = 0; i < 3; i++) pool.next(0, 1);
  pool.flush(0);
  expect(buffer.updateRanges).toEqual([{ start: 0, count: 24 }]);
  // The first is still alive, then it is not.
  expect([pool.next(0.5, 9), pool.next(2, 9)]).toEqual([24, 0]);
  pool.flush(2);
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

test('the chase camera keeps the horizon level while an evade spins the ship through a full turn', () => {
  const { state } = new SimMatch(3);
  const ship = state.ships[0]!;
  const rig = new CameraRig();
  const flat = new THREE.Quaternion(...ship.rot);
  const up = new THREE.Vector3(0, 1, 0).applyQuaternion(flat);
  const seen = new THREE.Vector3();
  rig.update(state, 0, 1 / 60);
  for (let left = EVADE.time; left > 0; left -= 1 / 60) {
    ship.evadeTime = left;
    const roll = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), (1 - left / EVADE.time) * Math.PI * 2);
    ship.rot = flat.clone().multiply(roll).toArray() as typeof ship.rot;
    rig.update(state, 0, 1 / 60);
    seen.set(0, 1, 0).applyQuaternion(rig.camera.quaternion);
    expect(seen.dot(up)).toBeGreaterThan(0.995);
  }
});

test('the bots match on the dev page plays past the warm-up and hands over the shots fired', () => {
  const match = new SimMatch(7);
  expect(match.state.phase).toBe('battle');
  let shots = 0;
  for (let i = 0; i < 60 * 40; i++) {
    match.step(1 / 60);
    for (const e of match.frame().events) if (e.type === 'fire') shots++;
  }
  expect(match.state.tick).toBeGreaterThan(60 * 39);
  expect(shots).toBeGreaterThan(0);
});

test('the chase camera pulls inside the station tunnel instead of clipping through its wall', () => {
  const { state } = new SimMatch(3);
  const ship = state.ships[0]!;
  // Inside ring-tunnel at 150 deg (radius 1400, bore inner radius 66), close to the +Z wall
  // and facing -Z so the default chase offset behind the ship extends past z = 66 into solid wall.
  const ang = (150 * Math.PI) / 180;
  const cx = Math.cos(ang) * 1400;
  const cy = Math.sin(ang) * 1400;
  ship.pos = [cx, cy, 46];
  ship.rot = [0, 0, 0, 1];
  ship.vel = [0, 0, -150];
  ship.boosting = false;
  const rig = new CameraRig();
  rig.update(state, 0, 1 / 60);
  const cam = rig.camera.position;
  // Unclamped chase offset would sit > 26 m behind z = 46 (z > 72, outside the 66 m bore).
  expect(cam.z).toBeLessThan(63.5);
  expect(staticWorldDistance(cam.x, cam.y, cam.z)).toBeGreaterThanOrEqual(3);

  // In open space the camera sits at its full chase distance.
  ship.pos = [0, 1500, 0];
  rig.reset();
  rig.update(state, 0, 1 / 60);
  expect(rig.camera.position.distanceTo(new THREE.Vector3(0, 1500, 0))).toBeGreaterThan(25);
});
