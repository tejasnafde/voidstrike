import { describe, expect, test } from 'vitest';
import { LAST_LIGHT } from '../../src/shared/constants';
import { FLARE, MISSILE, SHIP_STATS } from '../../src/shared/ships';
import type { ProjectileState, ShipClassId, ShipState, Sim, SimEvent, Vec3 } from '../../src/shared/types';
import { createSim } from '../../src/sim';
import { HARDPOINTS } from '../../src/sim/world';
import { attack, duel, human, input, inputs, place, run } from './helpers';

const press = inputs([5, input({ flare: true })]);
const of = <T extends SimEvent['type']>(events: SimEvent[], type: T) => events.filter((e): e is Extract<SimEvent, { type: T }> => e.type === type);
const flaresOf = (sim: Sim): ProjectileState[] => sim.state.projectiles.filter((p) => p.kind === 'flare');

/** A missile of ship 0 on its way to this target, already at full speed. */
function missile(sim: Sim, pos: Vec3, dir: Vec3, targetId: number): ProjectileState {
  const p: ProjectileState = {
    id: 50_000 + sim.state.projectiles.length, kind: 'missile', ownerId: 0, team: 0, pos: [...pos],
    vel: [dir[0] * MISSILE.speed, dir[1] * MISSILE.speed, dir[2] * MISSILE.speed], targetId, life: MISSILE.life, damage: 70, capitalDamage: 1,
  };
  sim.state.projectiles.push(p);
  return p;
}

/** Ship 5 flies away from a missile `gap` metres behind it and presses flares at once, or not at all. */
function chased(gap: number, flares: boolean, from: Vec3 = [0, 0, gap]): { events: SimEvent[]; shot: ProjectileState; b: ShipState } {
  const { sim, b } = duel(3000);
  const l = Math.hypot(...from);
  const shot = missile(sim, [b.pos[0] + from[0], b.pos[1] + from[1], b.pos[2] + from[2]], [-from[0] / l, -from[1] / l, -from[2] / l], 5);
  const events = run(sim, 1, flares ? press : undefined);
  return { events: [...events, ...run(sim, 60 * 7)], shot, b };
}

describe('a missile', () => {
  test.each<[string, Vec3]>([['behind', [0, 0, 500]], ['ahead', [0, 0, -700]], ['to the right', [500, 0, 0]], ['to the left', [-500, 60, 100]]])('%s goes for the flares and off there, and the ship is whole', (_, from) => {
    const l = Math.hypot(...from);
    expect(of(chased(l, false, from).events, 'hit')).toHaveLength(1);
    const { events, b } = chased(l, true, from);
    expect(of(events, 'flare')).toHaveLength(1);
    expect(of(events, 'hit')).toHaveLength(0);
    const [bang] = of(events, 'explode');
    expect(bang).toMatchObject({ what: 'missile' });
    expect(Math.hypot(...bang!.pos.map((v, i) => v - b.pos[i]!))).toBeGreaterThan(50);
  });

  test('about to hit, or out of range, is not fooled', () => {
    for (const gap of [FLARE.tooClose - 15, FLARE.range + 60]) {
      const { events, shot } = chased(gap, true);
      expect(of(events, 'flare')).toHaveLength(1);
      expect(shot.targetId).toBe(5);
      expect(of(events, 'hit')).toHaveLength(1);
    }
  });

  test('fired after the burst does not care about it', () => {
    const { sim, b } = duel(3000);
    run(sim, 1, press);
    missile(sim, [b.pos[0], b.pos[1], b.pos[2] + 400], [0, 0, -1], 5);
    expect(of(run(sim, 60 * 4), 'hit')).toHaveLength(1);
  });

  test('flies on without a target when its flares burn out first', () => {
    const { shot, events } = chased(FLARE.range - 20, true);
    expect(shot.targetId).toBe(-1);
    expect(of(events, 'hit')).toHaveLength(0);
  });

  test('on its way to another ship or to the flagship is left alone', () => {
    const { sim, b } = duel(3000, { mode: 'fleet' });
    attack(sim, 0);
    const gen = [...HARDPOINTS].find(([, h]) => h.team === 1)![0];
    const at = (x: number): Vec3 => [b.pos[0] + x, b.pos[1], b.pos[2] + 400];
    const own = missile(sim, at(0), [0, 0, -1], 5);
    const toShip = missile(sim, at(30), [0, 0, -1], 6);
    const toFlagship = missile(sim, at(-30), [0, 0, -1], gen);
    sim.state.ships[6]!.alive = true;
    place(sim.state.ships[6]!, [1500, 2500, -3000]);
    run(sim, 1, press);
    expect(own.targetId).toBeGreaterThanOrEqual(1000);
    expect([toShip.targetId, toFlagship.targetId]).toEqual([6, gen]);
  });
});

test('a burst breaks the lock on the ship, and the enemy can lock again at once', () => {
  const { sim, a, b } = duel(600);
  const lock = inputs([0, input()], [5, input()]);
  run(sim, 120, lock);
  expect(a).toMatchObject({ lockTargetId: 5, lockProgress: 1 });
  run(sim, 1, inputs([0, input()], [5, input({ flare: true })]));
  expect(b.flares).toBe(SHIP_STATS.fighter.flares - 1);
  expect(a.lockTargetId).toBe(5);
  expect(a.lockProgress).toBeLessThan(0.05);
  run(sim, Math.ceil(SHIP_STATS.fighter.lockTime * 60) + 2, lock);
  expect(a.lockProgress).toBe(1);
});

test.each<[ShipClassId, number]>([['interceptor', 1], ['fighter', 2], ['bomber', 3]])('%s launches with %i, and gets them back one at a time', (cls, most) => {
  const { sim, b } = duel(3000, { b: cls });
  const st = SHIP_STATS[cls];
  expect(st.flares).toBe(most);
  expect(b.flares).toBe(most);
  let dropped = 0;
  const reload = Math.round(st.flareReload * 60);
  for (let n = 0; n < most; n++) {
    dropped += of(run(sim, 1, press), 'flare').length;
    run(sim, Math.ceil(FLARE.cooldown * 60) + 1, inputs([5, input()]));
  }
  expect(dropped).toBe(most);
  expect(b.flares).toBe(0);
  expect(of(run(sim, 1, press), 'flare')).toHaveLength(0);
  place(b, [0, 2500, -3000]);
  const spent = most * (Math.ceil(FLARE.cooldown * 60) + 2) + 1;
  run(sim, reload - spent - 1, inputs([5, input()]));
  expect(b.flares).toBe(0);
  run(sim, 4, inputs([5, input()]));
  expect(b.flares).toBe(1);
  if (most > 1) expect(b.flareReload).toBeGreaterThan(st.flareReload - 1);
  // And a new ship is full again.
  Object.assign(b, { alive: false, respawnIn: 0.01 });
  run(sim, 2);
  expect(b).toMatchObject({ flares: most, flareReload: 0 });
});

test('the restock times are 15 to 20 s, the bomber fastest', () => {
  const t = (c: ShipClassId): number => SHIP_STATS[c].flareReload;
  for (const c of ['interceptor', 'fighter', 'bomber'] as const) expect(t(c)).toBeGreaterThanOrEqual(15);
  expect(t('interceptor')).toBeLessThanOrEqual(20);
  expect(t('bomber')).toBeLessThan(Math.min(t('fighter'), t('interceptor')));
});

test('one press is one burst, and a second one waits for the cooldown', () => {
  const { sim, b } = duel(3000, { b: 'bomber' });
  expect(of(run(sim, 120, press), 'flare')).toHaveLength(1);
  expect(flaresOf(sim)).toHaveLength(2);
  run(sim, 1, inputs([5, input()]));
  expect(of(run(sim, 1, press), 'flare')).toHaveLength(1);
  run(sim, 20, inputs([5, input()]));
  expect(of(run(sim, 1, press), 'flare')).toHaveLength(0);
  expect(b.flares).toBe(1);
});

test('held through the countdown it drops nothing at launch', () => {
  const sim = createSim({ seed: 1, mode: 'dogfight', players: [human('me', 0)], durationSec: 60, botSkill: 0 });
  expect(of(run(sim, 320, inputs([0, input({ flare: true })])), 'flare').filter((e) => e.shipId === 0)).toHaveLength(0);
});

test('flares burn 2.5 s, hurt nobody and go out', () => {
  const { sim, a } = duel(30);
  place(a, [0, 2500, 60]);
  const events = run(sim, 1, press);
  expect(flaresOf(sim)).toHaveLength(2);
  events.push(...run(sim, FLARE.life * 60 - 2));
  expect(flaresOf(sim)).toHaveLength(2);
  events.push(...run(sim, 4));
  expect(flaresOf(sim)).toHaveLength(0);
  expect(of(events, 'hit')).toHaveLength(0);
  expect(of(events, 'explode')).toHaveLength(0);
});

test('the boss of Last Light has none', () => {
  const sim = createSim({ seed: 3, mode: 'lastlight', players: [human('me', 0)], durationSec: 1800, botSkill: 0.5 });
  run(sim, 301);
  Object.assign(sim.state.wave!, { n: 4, left: 0 });
  run(sim, LAST_LIGHT.pauseSec * 60 + 5);
  const boss = sim.state.ships.find((s) => s.scale)!;
  run(sim, 60 * 16);
  expect(boss).toMatchObject({ scale: LAST_LIGHT.boss.scale, flares: 0 });
});

test('a snapshot with burning flares and a fooled missile plays on exactly alike', () => {
  const { sim, b } = duel(3000);
  missile(sim, [b.pos[0], b.pos[1], b.pos[2] + 600], [0, 0, -1], 5);
  run(sim, 1, press);
  run(sim, 20);
  expect(flaresOf(sim)).toHaveLength(2);
  const next = createSim({ seed: 99, mode: 'dogfight', players: [], durationSec: 600, botSkill: 0.5 });
  next.restore(sim.snapshot());
  for (let t = 0; t < 240; t++) expect(next.step(new Map())).toEqual(sim.step(new Map()));
  expect(next.snapshot()).toEqual(sim.snapshot());
});

describe('bots', () => {
  /** A bot in seat 5 with a missile behind it that it has noticed, and its roll just used. */
  const hunted = (skill: number, rollIn: number): { used: number; rolled: number } => {
    const got = { used: 0, rolled: 0 };
    for (let seed = 1; seed <= 40; seed++) {
      const players = Array.from({ length: 10 }, (_, i) => human(`p${i}`, i < 5 ? 0 : 1));
      const sim = createSim({ seed, mode: 'dogfight', players, durationSec: 600, botSkill: skill });
      run(sim, 301);
      for (const s of sim.state.ships) if (s.id !== 5) Object.assign(s, { alive: false, respawnIn: 1e6 });
      sim.setPilot(5, null);
      const b = sim.state.ships[5]!;
      place(b, [0, 2500, -500]);
      b.evadeCooldown = rollIn;
      missile(sim, [0, 2500, 500], [0, 0, -1], 5).id += seed;
      const events = run(sim, 200);
      got.used += of(events, 'flare').length;
      got.rolled += of(events, 'evade').length;
    }
    return got;
  };

  test('roll when they can, and use flares when the roll will not be ready', () => {
    const ready = hunted(0.9, 0);
    expect(ready.rolled).toBeGreaterThan(25);
    expect(ready.used).toBe(0);
    expect(hunted(0.9, 9).used).toBeGreaterThan(25);
  });

  test('beginners forget far more often than aces', () => {
    const cadet = hunted(0.1, 9).used;
    expect(cadet).toBeGreaterThan(0);
    expect(cadet).toBeLessThan(hunted(0.95, 9).used / 2);
  });
});
