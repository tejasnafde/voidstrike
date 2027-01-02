import { describe, expect, test } from 'vitest';
import { LAST_WING, TICK_RATE } from '../../src/shared/constants';
import type { Sim, SimEvent, Team, WorldState } from '../../src/shared/types';
import { Watcher } from '../../src/shared/watch';
import { createSim } from '../../src/sim';
import { RESPAWN_TIME } from '../../src/sim/combat';
import { NO_INPUT, human, run } from './helpers';

const sec = (n: number): number => Math.round(n * TICK_RATE);

/** Ten humans who touch nothing, at the first tick of round one. */
function idle(): Sim {
  const sim = createSim({ seed: 3, mode: 'lastwing', players: Array.from({ length: 10 }, (_, i) => human(`p${i}`, i < 5 ? 0 : 1)), durationSec: 1, botSkill: 0.5 });
  until(sim, 'battle');
  return sim;
}
function until(sim: Sim, phase: WorldState['phase'], limit = 60): SimEvent[] {
  const all: SimEvent[] = [];
  for (let n = sec(limit); sim.state.phase !== phase && n > 0; n--) all.push(...sim.step(NO_INPUT));
  expect(sim.state.phase).toBe(phase);
  return all;
}
/** All but `left` ships of a side are gone. */
function down(sim: Sim, team: Team, left = 0): void {
  sim.state.ships.filter((s) => s.team === team).forEach((s, i) => (s.alive = i < left));
}
/** To the next round, which this side wins (null: both sides fall together). */
function round(sim: Sim, winner: Team | null): void {
  until(sim, 'battle');
  if (winner !== 0) down(sim, 0);
  if (winner !== 1) down(sim, 1);
  sim.step(NO_INPUT);
}

describe('last wing', () => {
  test('a round ends with the last ship of a side, then everybody launches again whole', () => {
    const sim = idle();
    expect(sim.state.timeLeft).toBeCloseTo(LAST_WING.roundSec);
    const ship = sim.state.ships[0]!;
    Object.assign(ship, { hull: 1, shield: 0, missiles: 0 });
    sim.state.ships[1]!.alive = false;
    down(sim, 1);
    sim.step(NO_INPUT);
    expect(sim.state).toMatchObject({ phase: 'roundover', score: [1, 0], round: { n: 1, winner: 0 }, winner: null });
    // Long enough to fly into something, and nothing can be hurt.
    const between = until(sim, 'warmup');
    expect(between.filter((e) => e.type === 'hit' || e.type === 'kill')).toEqual([]);
    expect(sim.state).toMatchObject({ round: { n: 2 }, projectiles: [] });
    for (const s of sim.state.ships) expect(s).toMatchObject({ alive: true, hull: s.hullMax, shield: s.shieldMax });
    expect(Math.hypot(...ship.vel)).toBe(0);
    expect(ship.missiles).toBeGreaterThan(0);
    const launch = until(sim, 'battle');
    expect(launch.filter((e) => e.type === 'spawn')).toHaveLength(10);
  });

  test('nobody respawns in a round', () => {
    const sim = idle();
    sim.state.ships[2]!.alive = false;
    const events = run(sim, sec(RESPAWN_TIME + 3));
    expect(sim.state.phase).toBe('battle');
    expect(sim.state.ships[2]!.alive).toBe(false);
    expect(events.some((e) => e.type === 'spawn')).toBe(false);
  });

  test.each<[string, (s: Sim) => void, Team | null]>([
    ['more ships', (s) => down(s, 0, 4), 1],
    ['more hull and shield on even ships', (s) => (s.state.ships[7]!.hull -= 5), 0],
    ['nothing, when both are even', () => {}, null],
  ])('at the end of the clock %s decides', (_, set, winner) => {
    const sim = idle();
    set(sim);
    sim.state.timeLeft = 0;
    sim.step(NO_INPUT);
    expect(sim.state).toMatchObject({ phase: 'roundover', round: { n: 1, winner }, score: [winner === 0 ? 1 : 0, winner === 1 ? 1 : 0] });
  });

  test('three rounds win the match', () => {
    const sim = idle();
    for (const w of [1, 0, 1, null] as const) round(sim, w);
    expect(sim.state).toMatchObject({ phase: 'roundover', score: [1, 2], winner: null });
    round(sim, 1);
    expect(sim.state).toMatchObject({ phase: 'ended', score: [1, 3], winner: 1 });
  });

  test.each<[(Team | null)[], Team | null]>([
    [[null, null, null, null, null, null, null], null],
    [[0, null, 1, null, null, null, 0], 0],
  ])('the match ends after the last round it may have: %j', (rounds, winner) => {
    const sim = idle();
    for (const w of rounds) {
      expect(sim.state.phase).not.toBe('ended');
      round(sim, w);
    }
    expect(rounds).toHaveLength(LAST_WING.maxRounds);
    expect(sim.state).toMatchObject({ phase: 'ended', winner });
  });

  test('a player who comes back to a lost ship waits for the next round', () => {
    const sim = idle();
    sim.setPilot(2, null);
    sim.state.ships[2]!.alive = false;
    sim.setPilot(2, human('p2', 0, 'bomber'));
    run(sim, sec(RESPAWN_TIME + 1));
    expect(sim.state.ships[2]).toMatchObject({ alive: false, pilotId: 'p2' });
    down(sim, 1);
    until(sim, 'warmup');
    expect(sim.state.ships[2]).toMatchObject({ alive: true, pilotId: 'p2', cls: 'bomber' });
  });

  test('a snapshot plays on alike through the end of a round', () => {
    const config = { seed: 9, mode: 'lastwing' as const, players: [], durationSec: 1, botSkill: 0.7 };
    const host = createSim(config);
    run(host, sec(20));
    const next = createSim({ ...config, seed: 1 });
    next.restore(JSON.parse(JSON.stringify(host.snapshot())) as WorldState);
    for (let n = sec(200); host.state.round!.n === 1 && n > 0; n--) expect(next.step(NO_INPUT)).toEqual(host.step(NO_INPUT));
    expect(host.state.round!.n).toBe(2);
    run(host, sec(6));
    run(next, sec(6));
    expect(next.snapshot()).toEqual(host.snapshot());
  });
});

test('a dead pilot watches a living teammate, and the target button goes to the next', () => {
  const { state } = idle();
  const watcher = new Watcher();
  const look = (cycle = false, dt = 0.1): number | null => watcher.update(state, 1, cycle, dt);
  expect(look(true)).toBeNull();
  look();
  state.ships[1]!.alive = state.ships[2]!.alive = false;
  expect(look()).toBeNull();
  expect(look(false, 3)).toBe(0);
  expect(look(true)).toBe(3);
  // Held is one press.
  expect(look(true)).toBe(3);
  state.ships[3]!.alive = false;
  expect(look()).toBe(4);
  expect(look(true)).toBe(0);
  state.ships[1]!.alive = true;
  expect(look()).toBeNull();
});

// Bots only. GitHub plays 40 matches and prints the numbers; a few are enough on a busy machine.
test('bots fight their rounds out', { timeout: 900_000 }, () => {
  const seeds = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env.CI ? 200 : 4;
  const wins = { helios: 0, umbra: 0, draw: 0 };
  const won = [0, 0];
  const rounds: number[] = [];
  let onClock = 0;
  for (let seed = 1; seed <= seeds; seed++) {
    const sim = createSim({ seed, mode: 'lastwing', players: [], durationSec: 1, botSkill: [0.15, 0.4, 0.65, 0.95][seed % 4]! });
    let left = 0;
    while (sim.state.phase !== 'ended') {
      if (sim.state.phase === 'battle') left = sim.state.timeLeft;
      for (const e of sim.step(NO_INPUT)) {
        if (e.type !== 'phase' || (e.phase !== 'roundover' && e.phase !== 'ended')) continue;
        rounds.push(LAST_WING.roundSec - left);
        if (left < 0.02) onClock++;
      }
    }
    const { winner, score } = sim.state;
    won[0]! += score[0];
    won[1]! += score[1];
    wins[winner === null ? 'draw' : winner === 0 ? 'helios' : 'umbra']++;
  }
  const mean = rounds.reduce((a, b) => a + b, 0) / rounds.length;
  console.log(`last wing, ${seeds} matches: ${JSON.stringify(wins)}, ${rounds.length} rounds (${won.join(' to ')}), ${mean.toFixed(1)} s on average, ${onClock} ran to the clock`);
  expect(onClock / rounds.length).toBeLessThan(0.4);
});
