import { describe, expect, test } from 'vitest';
import { type Award, awardsOf } from '../../src/shared/awards';
import { SHIP_STATS } from '../../src/shared/ships';
import type { ShipStats, Sim, WorldState } from '../../src/shared/types';
import { createSim } from '../../src/sim';
import { HARDPOINTS } from '../../src/sim/world';
import { NO_INPUT, attack, duel, input, inputs, run } from './helpers';

const hold = input();
/** One shot that lands on this tick. */
function hit(sim: Sim, kind: 'laser' | 'missile', at: readonly number[], damage: number, ownerId = 0): void {
  sim.state.projectiles.push({ id: 999, kind, ownerId, team: 0, pos: [at[0]!, at[1]!, at[2]!], vel: [0, 0, 0.1], targetId: -1, life: 1, damage, capitalDamage: 1 });
  run(sim, 1, inputs([0, hold], [5, hold]));
}

describe('stats', () => {
  test('damage to ships counts what it took off, missiles that hit, and kills in a row', () => {
    const { sim, b } = duel(3000);
    hit(sim, 'laser', b.pos, 10);
    hit(sim, 'missile', b.pos, 20);
    expect(sim.state.stats![0]).toEqual({ shipDamage: 30, flagshipDamage: 0, generators: 0, missileHits: 1, bestStreak: 0, streak: 0 });
    b.spawnProtect = 1;
    hit(sim, 'missile', b.pos, 20);
    expect(sim.state.stats![0]).toMatchObject({ shipDamage: 30, missileHits: 1 });
    b.spawnProtect = 0;
    hit(sim, 'laser', b.pos, 1e6);
    const { hull, shield } = SHIP_STATS.fighter;
    expect(sim.state.stats![0]!.shipDamage).toBeCloseTo(hull + shield, 0);
    expect(sim.state.stats![0]).toMatchObject({ bestStreak: 1, streak: 1 });
  });

  test('flagship parts and generators', () => {
    const { sim } = duel(3000, { mode: 'fleet' });
    attack(sim, 0);
    const gens = sim.state.capitals[1]!.hardpoints.filter((h) => h.kind === 'shieldgen');
    const at = (id: number): readonly number[] => HARDPOINTS.get(id)!.pos;
    hit(sim, 'laser', at(gens[0]!.id), 15);
    hit(sim, 'missile', at(gens[0]!.id), 1e6);
    expect(sim.state.stats![0]).toMatchObject({ shipDamage: 0, generators: 1, missileHits: 1 });
    expect(sim.state.stats![0]!.flagshipDamage).toBeCloseTo(gens[0]!.hpMax);
  });

  test.each(['fleet', 'dogfight'] as const)('a whole bots match adds up (%s)', { timeout: 60_000 }, (mode) => {
    const sim = createSim({ seed: 11, mode, players: [], durationSec: 300, botSkill: 0.6 });
    const now = new Array<number>(10).fill(0);
    const best = [...now];
    while (sim.state.phase !== 'ended') {
      for (const e of sim.step(NO_INPUT)) {
        if (e.type !== 'kill') continue;
        now[e.victimId] = 0;
        if (e.killerId < 10 && e.killerId !== e.victimId) best[e.killerId] = Math.max(best[e.killerId]!, ++now[e.killerId]!);
      }
    }
    const stats = sim.state.stats!;
    expect(stats.map((s) => s.bestStreak)).toEqual(best);
    const sum = (key: keyof ShipStats): number => stats.reduce((n, s) => n + s[key], 0);
    expect(sum('generators')).toBe(sim.state.capitals.flatMap((c) => c.hardpoints).filter((h) => h.kind === 'shieldgen' && !h.alive).length);
    expect(sum('flagshipDamage') > 0).toBe(mode === 'fleet');
    expect(sum('shipDamage')).toBeGreaterThan(1000);
  });
});

describe('awards', () => {
  const zero: ShipStats = { shipDamage: 0, flagshipDamage: 0, generators: 0, missileHits: 0, bestStreak: 0, streak: 0 };
  const match = (ships: { kills?: number; deaths?: number; stats?: Partial<ShipStats> }[]): WorldState =>
    ({
      ships: ships.map((s, id) => ({ id, kills: s.kills ?? 0, deaths: s.deaths ?? 0 })),
      stats: ships.map((s) => ({ ...zero, ...s.stats })),
    }) as unknown as WorldState;

  test('each goes to the best at it, and no ship gets two', () => {
    const awards = awardsOf(match([
      { deaths: 4, stats: { generators: 2, flagshipDamage: 900, bestStreak: 3 } },
      { deaths: 3, kills: 9, stats: { bestStreak: 6, shipDamage: 800 } },
      { deaths: 5, stats: { missileHits: 7, shipDamage: 300 } },
      { deaths: 1 },
    ]));
    // Ship 0 also did the most to the flagship and ship 1 the most to ships: nobody else may claim that.
    expect(awards).toEqual<Award[]>([
      { shipId: 0, kind: 'generators', value: 2 },
      { shipId: 1, kind: 'streak', value: 6 },
      { shipId: 2, kind: 'missiles', value: 7 },
      { shipId: 3, kind: 'losses', value: 1 },
    ]);
  });

  test('equal ships: one without an award first, then the one with more kills', () => {
    const awards = awardsOf(match([
      { kills: 9, stats: { generators: 1, bestStreak: 4 } },
      { kills: 2, stats: { bestStreak: 4 } },
      { kills: 5, stats: { bestStreak: 4 } },
    ]));
    expect(awards).toEqual([{ shipId: 0, kind: 'generators', value: 1 }, { shipId: 2, kind: 'streak', value: 4 }]);
  });

  test('nothing for a match in which nothing happened, and no stats are fine', () => {
    expect(awardsOf(match([{}, {}]))).toEqual([]);
    expect(awardsOf({ ...match([{ deaths: 2 }, { deaths: 0 }]), stats: undefined })).toEqual([{ shipId: 1, kind: 'losses', value: 0 }]);
  });
});
