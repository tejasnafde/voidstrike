import { describe, expect, test } from 'vitest';
import { awardsOf } from '../../src/shared/awards';
import { LAST_LIGHT, TICK_RATE, isBossWave } from '../../src/shared/constants';
import { SHIP_STATS, shipRadius } from '../../src/shared/ships';
import type { PlayerSlot, Sim, SimEvent, WorldState } from '../../src/shared/types';
import { Watcher } from '../../src/shared/watch';
import { createSim } from '../../src/sim';
import { RESPAWN_TIME } from '../../src/sim/combat';
import { waveSize, waveSkill } from '../../src/sim/lastlight';
import { NO_INPUT, human, place, run } from './helpers';

const sec = (n: number): number => Math.round(n * TICK_RATE);

/** At the first tick of wave one. */
function start(players: PlayerSlot[] = [human('me', 0)], botSkill = 0): Sim {
  const sim = createSim({ seed: 3, mode: 'lastlight', players, durationSec: 1800, botSkill });
  while (sim.state.phase === 'warmup') sim.step(NO_INPUT);
  return sim;
}
const enemies = (s: Sim) => s.state.ships.filter((x) => x.team !== s.state.wave!.side);
const wing = (s: Sim) => s.state.ships.filter((x) => x.team === s.state.wave!.side);
const up = (list: { alive: boolean }[]): number => list.filter((x) => x.alive).length;

/** One shot that is enough. */
function destroy(sim: Sim, ...ids: number[]): SimEvent[] {
  for (const id of ids) {
    const s = sim.state.ships[id]!;
    Object.assign(s, { hull: 0.1, shield: 0, spawnProtect: 0 });
    sim.state.projectiles.push({ id: 900 + id, kind: 'laser', ownerId: id < 5 ? 5 : 0, team: s.team === 0 ? 1 : 0, pos: [...s.pos], vel: [1, 0, 0], targetId: -1, life: 1, damage: 9, capitalDamage: 1 });
  }
  return sim.step(NO_INPUT);
}
/** Destroys enemies until the wave is over. */
function clear(sim: Sim): SimEvent[] {
  const all: SimEvent[] = [];
  const { n } = sim.state.wave!;
  for (let i = 0; i < sec(300) && sim.state.wave!.n === n && sim.state.wave!.pause === 0 && sim.state.phase === 'battle'; i++) {
    for (const s of wing(sim)) s.spawnProtect = 1;
    all.push(...destroy(sim, ...enemies(sim).filter((s) => s.alive).map((s) => s.id)));
  }
  return all;
}
/** To the launch of wave n. */
function toWave(sim: Sim, n: number): void {
  Object.assign(sim.state.wave!, { n: n - 1, left: 0 });
  run(sim, sec(LAST_LIGHT.pauseSec) + 2);
  expect(sim.state.wave).toMatchObject({ n, pause: 0 });
}

describe('waves', () => {
  test('a wave is a number of enemies: five fly, the fallen are replaced, and empty seats stay out', () => {
    const sim = start();
    const size = waveSize(1, 1);
    expect(size).toBeGreaterThan(5);
    expect(sim.state.wave).toMatchObject({ n: 1, side: 0, left: size });
    expect(up(enemies(sim))).toBe(5);
    destroy(sim, 5, 6);
    expect(sim.state.wave!.left).toBe(size - 2);
    expect(up(enemies(sim))).toBe(3);
    run(sim, sec(RESPAWN_TIME) + 2);
    expect(up(enemies(sim))).toBe(Math.min(5, size - 2));
    // Two are left: nobody else comes.
    sim.state.wave!.left = 2;
    for (const s of enemies(sim).slice(0, 3)) Object.assign(s, { alive: false, respawnIn: 0 });
    for (let i = 0; i < sec(RESPAWN_TIME + 3); i++) {
      for (const s of enemies(sim)) s.spawnProtect = 1;
      sim.step(NO_INPUT);
    }
    expect(up(enemies(sim))).toBe(2);
  });

  test('waves grow in number and skill, and a little with each pilot', () => {
    for (const n of [2, 3, 4, 7, 8, 9]) expect(waveSize(n, 1)).toBeGreaterThan(waveSize(n - 1 === 5 ? 4 : n - 1, 1));
    for (let n = 1; n <= LAST_LIGHT.waves; n++) {
      expect(waveSize(n, 5)).toBeGreaterThanOrEqual(waveSize(n, 1));
      expect(waveSize(n, 5)).toBeLessThanOrEqual(waveSize(n, 1) * 1.6);
    }
    const wave = { n: 1, side: 0 as const, left: 1, lives: 1, pause: 0 };
    expect(waveSkill({ ...wave, n: 10 }, 1, 0.4)).toBeGreaterThan(waveSkill(wave, 1, 0.4));
    expect(waveSkill(wave, 1, 0.95)).toBeGreaterThan(waveSkill(wave, 1, 0.15));
    expect(waveSkill({ ...wave, n: 10 }, 0, 0.95)).toBe(waveSkill(wave, 0, 0.15));
  });

  test('between waves the wing is back and whole, and one generator and some hull return', () => {
    const sim = start();
    const cap = sim.state.capitals[0]!;
    const gens = cap.hardpoints.filter((h) => h.kind === 'shieldgen');
    for (const g of gens) Object.assign(g, { hp: 0, alive: false });
    Object.assign(cap, { shielded: false, hull: 1000 });
    destroy(sim, 1, 2);
    sim.state.ships[3]!.hull = 5;
    const { lives } = sim.state.wave!;
    run(sim, sec(RESPAWN_TIME + 1));
    // Bots of the wing wait, and cost no lives.
    expect([sim.state.ships[1]!.alive, sim.state.ships[2]!.alive]).toEqual([false, false]);
    expect(sim.state.wave!.lives).toBe(lives);

    expect(clear(sim)).toContainEqual({ type: 'wave', n: 1, cleared: true });
    expect(sim.state.wave).toMatchObject({ n: 1, left: 0, lives: lives + LAST_LIGHT.livesPerWave });
    expect(up(wing(sim))).toBe(5);
    expect(sim.state.ships[3]!.hull).toBe(sim.state.ships[3]!.hullMax);
    expect(gens.filter((g) => g.alive && g.hp === g.hpMax)).toHaveLength(1);
    expect(cap.shielded).toBe(true);
    expect(cap.hull).toBe(1000 + cap.hullMax * LAST_LIGHT.repairHull);
    run(sim, sec(LAST_LIGHT.pauseSec) - 2);
    expect(up(enemies(sim))).toBe(0);
    expect(run(sim, 4)).toContainEqual({ type: 'wave', n: 2, cleared: false });
    expect(sim.state.wave).toMatchObject({ n: 2, left: waveSize(2, 1), pause: 0 });
  });

  test('waves 5 and 10 bring one boss, as large for a shot as it is drawn', () => {
    expect(Array.from({ length: LAST_LIGHT.waves }, (_, i) => i + 1).filter(isBossWave)).toEqual([5, 10]);
    const sim = start();
    for (const n of [5, 10]) {
      toWave(sim, n);
      const bosses = sim.state.ships.filter((s) => s.scale);
      expect(bosses).toHaveLength(1);
      const boss = bosses[0]!;
      expect(boss).toMatchObject({ team: 1, alive: true, hull: LAST_LIGHT.boss.hull, shield: LAST_LIGHT.boss.shield });
      const r = shipRadius(boss);
      expect(r).toBe(SHIP_STATS.bomber.radius * LAST_LIGHT.boss.scale);
      // A shot past the edge of an ordinary bomber, and only part of it counts.
      place(boss, [0, 2500, 0]);
      const shoot = (off: number): number => {
        const was = boss.shield;
        sim.state.projectiles.push({ id: 950, kind: 'laser', ownerId: 0, team: 0, pos: [boss.pos[0] + off, boss.pos[1], boss.pos[2] + 5], vel: [0, 0, -900], targetId: -1, life: 1, damage: 10, capitalDamage: 1 });
        sim.step(NO_INPUT);
        return was - boss.shield;
      };
      expect(shoot(r - 3)).toBeCloseTo(10 * LAST_LIGHT.boss.armour);
      sim.state.projectiles.length = 0;
      expect(shoot(r + 8)).toBe(0);
      destroy(sim, boss.id);
      run(sim, sec(RESPAWN_TIME) + 2);
      expect(sim.state.ships.filter((s) => s.scale && s.alive)).toEqual([]);
    }
  });
});

describe('lives', () => {
  test('a pilot comes back for a life; with none left he waits for the next wave and watches', () => {
    const sim = start();
    const before = sim.state.wave!.lives;
    expect(before).toBe(LAST_LIGHT.lives + LAST_LIGHT.livesPerPilot);
    destroy(sim, 0);
    expect(sim.state.wave!.lives).toBe(before);
    run(sim, sec(RESPAWN_TIME) + 2);
    expect(sim.state.ships[0]!.alive).toBe(true);
    expect(sim.state.wave!.lives).toBe(before - 1);

    const watcher = new Watcher();
    destroy(sim, 0);
    expect(watcher.update(sim.state, 0, false, 9)).toBeNull();
    sim.state.wave!.lives = 0;
    run(sim, sec(RESPAWN_TIME) + 2);
    expect(sim.state).toMatchObject({ phase: 'battle' });
    expect(sim.state.ships[0]!.alive).toBe(false);
    expect(watcher.update(sim.state, 0, false, 9)).toBe(wing(sim).find((s) => s.alive)!.id);
    clear(sim);
    expect(sim.state.ships[0]!.alive).toBe(true);
    expect(watcher.update(sim.state, 0, false, 9)).toBeNull();
  });
});

describe('the end', () => {
  test('the flagship falls: defeat', () => {
    const sim = start();
    sim.state.capitals[0]!.alive = false;
    sim.step(NO_INPUT);
    expect(sim.state).toMatchObject({ phase: 'ended', winner: 1, wave: { n: 1 } });
  });

  test('all down without lives: defeat; with one left the fight goes on', () => {
    const sim = start();
    sim.state.wave!.lives = 1;
    destroy(sim, 0, 1, 2, 3, 4);
    run(sim, 5);
    expect(sim.state.phase).toBe('battle');
    sim.state.wave!.lives = 0;
    sim.step(NO_INPUT);
    expect(sim.state).toMatchObject({ phase: 'ended', winner: 1 });
  });

  test('the last wave cleared: victory, and the clock has no say', () => {
    const sim = start();
    sim.state.timeLeft = 0;
    run(sim, 10);
    expect(sim.state.phase).toBe('battle');
    toWave(sim, LAST_LIGHT.waves);
    clear(sim);
    sim.step(NO_INPUT);
    expect(sim.state).toMatchObject({ phase: 'ended', winner: 0, wave: { n: LAST_LIGHT.waves } });
  });
});

test('only the flagship of the players can be hurt', () => {
  const sim = start([human('me', 1)]);
  expect(sim.state.wave!.side).toBe(1);
  expect(sim.shipIdForPilot('me')).toBe(5);
  for (const cap of sim.state.capitals) for (const h of cap.hardpoints) if (h.kind === 'turret') h.cooldown = 1e6;
  const hit = (team: 0 | 1): number => {
    const cap = sim.state.capitals[team]!;
    cap.shielded = false;
    sim.state.projectiles.push({ id: 960, kind: 'laser', ownerId: team ? 0 : 5, team: team ? 0 : 1, pos: [cap.pos[0], cap.pos[1] + 200, cap.pos[2]], vel: [0, -1150, 0], targetId: -1, life: 2, damage: 10, capitalDamage: 1 });
    const events = run(sim, 20).filter((e) => e.type === 'hit' && e.targetId >= 100 && e.byId === (team ? 0 : 5));
    expect(events.length).toBeGreaterThan(0);
    return events.reduce((n, e) => n + (e.type === 'hit' ? e.damage : 0), 0);
  };
  expect(hit(1)).toBeGreaterThan(0);
  expect(hit(0)).toBe(0);
});

test('five pilots get the five seats of one side, whatever side they came with', () => {
  const sim = start([human('a', 1), human('b', 0), human('c', 1), human('d', 0), human('e', 0)]);
  expect(['a', 'b', 'c', 'd', 'e'].map((p) => sim.shipIdForPilot(p))).toEqual([5, 6, 7, 8, 9]);
  expect(sim.state.wave!.left).toBe(waveSize(1, 5));
});

test('awards go to the side of the players', () => {
  const { state } = start();
  state.ships[7]!.kills = 9;
  state.ships[0]!.deaths = 2;
  const none = { shipDamage: 0, flagshipDamage: 0, generators: 0, missileHits: 0, bestStreak: 0, streak: 0 };
  state.stats = state.ships.map((s) => ({ ...none, generators: s.id === 7 ? 3 : 0, shipDamage: s.id === 7 ? 9000 : s.id === 2 ? 500 : 0 }));
  expect(awardsOf(state).map((a) => [a.kind, a.shipId])).toEqual([['damage', 2], ['losses', 1]]);
});

test('bots alone play to an end, the same each time, also from a snapshot inside a boss wave', { timeout: 120_000 }, () => {
  const config = { seed: 9, mode: 'lastlight' as const, players: [], durationSec: 1800, botSkill: 0.65 };
  const host = createSim(config);
  const twin = createSim(config);
  toFight(host);
  toFight(twin);
  for (const s of [host, twin]) toWave(s, 5);
  for (let i = 0; i < sec(10); i++) expect(twin.step(NO_INPUT)).toEqual(host.step(NO_INPUT));
  expect(host.state.ships.some((s) => s.scale && s.alive)).toBe(true);
  const next = createSim({ ...config, seed: 1 });
  next.restore(JSON.parse(JSON.stringify(host.snapshot())) as WorldState);
  for (let i = 0; i < sec(40); i++) expect(next.step(NO_INPUT)).toEqual(host.step(NO_INPUT));
  expect(next.snapshot()).toEqual(host.snapshot());
  for (let i = 0; i < sec(1500) && host.state.phase !== 'ended'; i++) host.step(NO_INPUT);
  expect(host.state.phase).toBe('ended');
  expect(host.state.winner).not.toBeNull();
});
function toFight(sim: Sim): void {
  while (sim.state.phase === 'warmup') sim.step(NO_INPUT);
}
