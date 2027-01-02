import { describe, expect, test } from 'vitest';
import { TICK_DT } from '../../src/shared/constants';
import { CAPITALS } from '../../src/shared/map';
import { SHIP_STATS } from '../../src/shared/ships';
import type { ShipClassId, Vec3 } from '../../src/shared/types';
import { sightTo } from '../../src/sim/combat';
import { lookAlong, normalize } from '../../src/sim/vec';
import { HARDPOINTS } from '../../src/sim/world';
import { attack, duel, input, inputs, place, run } from './helpers';

/**
 * Fly a human-like straight approach at a generator from `offset` (world metres from the generator),
 * returning seconds to full lock (lockProgress >= 1 on that generator) or null if never locked within `maxSec`.
 */
function approachGenerator(opts: {
  cls: ShipClassId;
  generatorIndex: 0 | 1 | 2;
  offset: Vec3;
  staleShipAt?: Vec3;
  flankerAt?: Vec3;
  pressCycle?: boolean;
  wobble?: boolean;
  maxSec?: number;
}): { seconds: number | null; lockedId: number; sawSight: boolean } {
  const { cls, generatorIndex, offset, staleShipAt, flankerAt, pressCycle = false, wobble = false, maxSec = 6 } = opts;
  const { sim, a, b } = duel(3000, { mode: 'fleet' });
  attack(sim, 0);
  a.cls = cls;
  const cap = CAPITALS[1];
  const genId = cap.id + 1 + generatorIndex;
  const genPos = HARDPOINTS.get(genId)!.pos;

  const start: Vec3 = [genPos[0] + offset[0], genPos[1] + offset[1], genPos[2] + offset[2]];
  const toGen: Vec3 = [genPos[0] - start[0], genPos[1] - start[1], genPos[2] - start[2]];
  normalize(toGen);
  place(a, start);
  a.rot = lookAlong(toGen);
  const speed = SHIP_STATS[cls].maxSpeed * 0.75;
  a.vel = [toGen[0] * speed, toGen[1] * speed, toGen[2] * speed];
  a.lockTargetId = -1;
  a.lockProgress = 0;

  // Move enemy ship b out of the way unless the scenario places it specifically.
  place(b, staleShipAt ?? [0, 2500, -3500]);
  b.vel = [0, 0, 0];
  if (staleShipAt) {
    a.lockTargetId = b.id;
    a.lockProgress = 0;
  }
  if (flankerAt) {
    const flanker = sim.state.ships[6]!;
    flanker.alive = true;
    place(flanker, flankerAt);
    flanker.vel = [0, 0, 0];
  }

  const sawSight = sightTo(start, genPos);
  const maxTicks = Math.round(maxSec / TICK_DT);
  for (let t = 1; t <= maxTicks; t++) {
    const yaw = wobble ? Math.sin(t * 0.14) * 0.18 : 0;
    const pitch = wobble ? Math.cos(t * 0.11) * 0.12 : 0;
    const cmd = input({ throttle: 0.6, yaw, pitch, cycleTarget: pressCycle && t === 1 });
    run(sim, 1, inputs([0, cmd], [5, input({ throttle: 0 })]));
    if (a.lockTargetId === genId && a.lockProgress >= 1) {
      return { seconds: Number((t * TICK_DT).toFixed(3)), lockedId: a.lockTargetId, sawSight };
    }
  }
  return { seconds: null, lockedId: a.lockTargetId, sawSight };
}

describe('human missile lock on enemy shield generators', () => {
  test('a human pilot flying straight at the near wing generator locks on without pressing cycle target', () => {
    const results: Record<string, number | null> = {};
    for (const cls of ['interceptor', 'fighter', 'bomber'] as const) {
      const r = approachGenerator({ cls, generatorIndex: 0, offset: [0, 120, -1400] });
      results[cls] = r.seconds;
      expect(r.sawSight, cls).toBe(true);
      expect(r.seconds, `${cls} time to lock`).not.toBeNull();
      expect(r.seconds!, `${cls} time to lock`).toBeLessThanOrEqual(SHIP_STATS[cls].lockTime + 0.15);
    }
    console.log('generator approach (no prior target):', results);
  });

  test('a stale off-nose ship target does not prevent locking onto a generator right under the nose', () => {
    // Enemy ship 5 was auto-targeted earlier and is now behind/abeam of the player at 2200 m.
    const r = approachGenerator({
      cls: 'fighter',
      generatorIndex: 0,
      offset: [0, 120, -1400],
      staleShipAt: [1200, 300, 0],
    });
    console.log('generator approach (with stale ship target):', r);
    expect(r.seconds).not.toBeNull();
    expect(r.seconds!).toBeLessThanOrEqual(SHIP_STATS.fighter.lockTime + 0.15);
  });

  test('level approach from hangar height and belly approach to generator 2 both have clear sight and lock quickly', () => {
    const level = approachGenerator({ cls: 'fighter', generatorIndex: 0, offset: [0, -10, -1400] });
    const belly = approachGenerator({ cls: 'bomber', generatorIndex: 2, offset: [0, -220, -1300] });
    console.log('generator approaches (level, belly):', { level, belly });
    expect(level.sawSight).toBe(true);
    expect(level.seconds).not.toBeNull();
    expect(belly.sawSight).toBe(true);
    expect(belly.seconds).not.toBeNull();
  });

  test('a nearby enemy fighter off to the side does not steal a generator lock in progress', () => {
    const genPos = HARDPOINTS.get(CAPITALS[1].id + 1)!.pos;
    // Flanker sits 400 m nearer than the generator, 16 deg off the approach line.
    const r = approachGenerator({
      cls: 'fighter',
      generatorIndex: 0,
      offset: [0, 120, -1400],
      flankerAt: [genPos[0] + 280, genPos[1] + 60, genPos[2] - 1000],
    });
    console.log('generator approach (with flanker):', r);
    expect(r.seconds).not.toBeNull();
    expect(r.seconds!).toBeLessThanOrEqual(SHIP_STATS.fighter.lockTime + 0.15);
  });

  test('cycleTarget picks a shield generator ahead of turrets on the same carrier', () => {
    // Approach with gentle stick wobble while a stale ship sits at ~32 deg (inside cycleTarget cone) and turrets sit nearby.
    const genPos = HARDPOINTS.get(CAPITALS[1].id + 1)!.pos;
    const r = approachGenerator({
      cls: 'fighter',
      generatorIndex: 0,
      offset: [0, 120, -1400],
      staleShipAt: [genPos[0] + 620, genPos[1] + 120, genPos[2] - 400],
      pressCycle: true,
      wobble: true,
    });
    expect(r.seconds).not.toBeNull();
    expect(r.seconds!).toBeLessThanOrEqual(SHIP_STATS.fighter.lockTime + 0.2);
  });

  test('an enemy ship in the corner of the view does not keep the lock from a generator under the nose', () => {
    const genPos = HARDPOINTS.get(CAPITALS[1].id + 1)!.pos;
    // 0.25 and 0.5 rad off the line: inside the lock cone, and outside it but still on screen.
    for (const side of [330, 700]) {
      const r = approachGenerator({
        cls: 'fighter', generatorIndex: 0, offset: [0, 120, -1400],
        staleShipAt: [genPos[0] + side, genPos[1] + 120, genPos[2] - 130],
      });
      expect(r.seconds, `${side} m to the side`).not.toBeNull();
      expect(r.seconds!).toBeLessThanOrEqual(SHIP_STATS.fighter.lockTime + 0.15);
    }
  });

  test('outside an attack no generator can be locked', () => {
    const { sim, a } = duel(3000, { mode: 'fleet' });
    const p = HARDPOINTS.get(CAPITALS[1].id + 1)!.pos;
    place(a, [p[0], p[1] + 120, p[2] - 1400]);
    a.rot = lookAlong(normalize([0, -120, 1400]));
    a.lockTargetId = -1;
    run(sim, 90, inputs([0, input({ throttle: 0 })]));
    expect(HARDPOINTS.has(a.lockTargetId)).toBe(false);
  });

  test.each([['fleet', 6], ['dogfight', 5], ['lastwing', 5]] as const)('%s: a target 0.5 rad off the nose gives way to a ship under it only in a fleet battle', (mode, id) => {
    const { sim, a, b } = duel(1000, { mode });
    const c = sim.state.ships[6]!;
    c.alive = true;
    place(a, [0, 2500, 0]);
    place(b, [1000 * Math.sin(0.5), 2500, -1000 * Math.cos(0.5)]);
    place(c, [0, 2500, -1000]);
    a.lockTargetId = b.id;
    run(sim, 2, inputs([0, input()]));
    expect(a.lockTargetId).toBe(id);
  });
});
