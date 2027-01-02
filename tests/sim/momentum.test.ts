import { describe, expect, test } from 'vitest';
import { CAPITALS, HANGAR } from '../../src/shared/map';
import type { InputCmd, Sim, SimEvent, Team, Vec3, WorldState } from '../../src/shared/types';
import { createSim } from '../../src/sim';
import { MOMENTUM, clockWinner } from '../../src/sim/momentum';
import { lookAlong } from '../../src/sim/vec';
import { HARDPOINTS, REACTOR_POS } from '../../src/sim/world';
import { NO_INPUT, attack, duel, human, input, inputs, place, run } from './helpers';

const cap = CAPITALS[1];
const gens = [1, 2, 3].map((n) => cap.id + n);

/** Ship `victim` is shot down by `killer`. */
function kill(sim: Sim, killer: number, victim: number): SimEvent[] {
  const s = sim.state.ships[victim]!;
  place(s, [0, 2500, -3000]);
  Object.assign(s, { alive: true, hull: 1, shield: 0, respawnIn: 0 });
  shot(sim, [0, 2500, -3060], [0, 0, 1150], killer, 50);
  const events = run(sim, 12);
  expect(s.alive).toBe(false);
  s.respawnIn = 1e6;
  return events;
}

function shot(sim: Sim, pos: Vec3, vel: Vec3, ownerId: number, damage: number): void {
  sim.state.projectiles.push({ id: 7, kind: 'laser', ownerId, team: ownerId < 5 ? 0 : 1, pos, vel, targetId: -1, life: 1, damage, capitalDamage: 1 });
}

const hitDeck = (sim: Sim, damage: number): void => {
  shot(sim, [cap.pos[0] + 200, 108, cap.pos[2]], [0, -1150, 0], 0, damage);
  run(sim, 8);
};
const hitGenerator = (sim: Sim, damage: number): void => {
  const p = HARDPOINTS.get(gens[0]!)!.pos;
  shot(sim, [p[0], p[1] + 60, p[2]], [0, -1150, 0], 0, damage);
  run(sim, 8);
};
/** Generators gone, hull just under the level that opens the reactor. */
function openReactor(sim: Sim): void {
  const c = sim.state.capitals[1]!;
  for (const h of c.hardpoints) if (h.kind === 'shieldgen') Object.assign(h, { hp: 0, alive: false });
  c.shielded = false;
  c.hull = c.hullMax * MOMENTUM.reactorHull - 1;
}
const phases = (events: readonly SimEvent[]): [Team | null, boolean][] => events.flatMap((e) => (e.type === 'momentum' ? [[e.attacker, e.finale] as [Team | null, boolean]] : []));

describe('contest', () => {
  test('kills push the bar both ways, and the side that fills its end attacks', () => {
    const { sim } = duel(3000, { mode: 'fleet' });
    const m = sim.state.momentum!;
    expect(m).toEqual({ bar: 0, attacker: null, strength: 0, finale: false });
    kill(sim, 0, 5);
    expect(m.bar).toBeCloseTo(MOMENTUM.kill);
    kill(sim, 5, 0);
    expect(m.bar).toBeCloseTo(0);
    const need = Math.ceil(1 / MOMENTUM.kill - 1e-6);
    const events: SimEvent[] = [];
    for (let i = 0; i < need; i++) events.push(...kill(sim, 5, 0));
    expect(phases(events)).toEqual([[1, false]]);
    expect(m.attacker).toBe(1);
  });

  test('a plain crash moves nothing', () => {
    const { sim, b } = duel(3000, { mode: 'fleet' });
    Object.assign(b, { hull: 1, shield: 0, lastHitBy: -1 });
    place(b, [0, 0, 2040]);
    b.pos[1] = 60;
    b.vel = [0, -300, 0];
    run(sim, 30);
    expect(b.alive).toBe(false);
    expect(sim.state.momentum!.bar).toBe(0);
  });

  test('the flagship takes no damage, hull open or not', () => {
    const { sim } = duel(3000, { mode: 'fleet' });
    hitGenerator(sim, 1e5);
    const c = sim.state.capitals[1]!;
    expect(c.hardpoints.every((h) => h.hp === h.hpMax)).toBe(true);
    openReactor(sim);
    const { hull } = c;
    hitDeck(sim, 1e5);
    expect(c.hull).toBe(hull);
    expect(sim.state.momentum!.finale).toBe(false);
  });
});

describe('attack', () => {
  test('only the defender is open, and its damage is still there in the next attack', () => {
    const { sim } = duel(3000, { mode: 'fleet' });
    const gen = sim.state.capitals[1]!.hardpoints[0]!;
    attack(sim, 1);
    hitGenerator(sim, 100);
    expect(gen.hp).toBe(gen.hpMax);
    attack(sim, 0);
    hitGenerator(sim, 100);
    expect(gen.hp).toBe(gen.hpMax - 100);
    sim.state.momentum!.strength = 0.001;
    run(sim, 30);
    expect(sim.state.momentum!.attacker).toBeNull();
    hitGenerator(sim, 100);
    expect(gen.hp).toBe(gen.hpMax - 100);
    attack(sim, 0);
    hitGenerator(sim, 100);
    expect(gen.hp).toBe(gen.hpMax - 200);
  });

  test('time and defender kills drain it, attacker kills do not, and the defender starts the next contest ahead', () => {
    const { sim } = duel(3000, { mode: 'fleet' });
    const m = sim.state.momentum!;
    attack(sim, 0);
    run(sim, 600);
    expect(m.strength).toBeCloseTo(1 - 10 / MOMENTUM.attackSec, 3);
    const before = m.strength;
    kill(sim, 0, 5);
    expect(before - m.strength).toBeCloseTo(0.2 / MOMENTUM.attackSec, 3);
    const then = m.strength;
    kill(sim, 5, 0);
    expect(then - m.strength).toBeCloseTo(MOMENTUM.defendKill + 0.2 / MOMENTUM.attackSec, 3);
    m.strength = 0.01;
    expect(phases(run(sim, 120))).toEqual([[null, false]]);
    expect(m).toEqual({ bar: -MOMENTUM.rebound, attacker: null, strength: 0, finale: false });
  });
});

describe('finale', () => {
  const begin = (): ReturnType<typeof duel> & { c: WorldState['capitals'][number] } => {
    const d = duel(3000, { mode: 'fleet' });
    attack(d.sim, 0);
    openReactor(d.sim);
    d.sim.state.momentum!.strength = 0.1;
    expect(phases(run(d.sim, 1))).toEqual([[0, true]]);
    expect(d.sim.state.momentum!.strength).toBe(MOMENTUM.finaleLeft);
    return { ...d, c: d.sim.state.capitals[1]! };
  };
  const core = REACTOR_POS[1];
  const fire = input({ firePrimary: true, throttle: 0.6 });

  test('a pilot who flies through the hangar and hits the reactor wins, and comes out whole', () => {
    const { sim, a, c } = begin();
    place(a, [core[0], core[1], core[2] - 500]);
    a.rot = lookAlong([0, 0, 1]);
    a.vel = [0, 0, 140];
    run(sim, 120, inputs([0, fire]));
    expect(c.alive).toBe(true);
    run(sim, 240, inputs([0, fire]));
    expect(c.alive).toBe(false);
    expect(sim.state.winner).toBe(0);
    // All that was left of the hull counts for the pilot.
    expect(sim.state.stats![0]!.flagshipDamage).toBe(c.hullMax * MOMENTUM.reactorHull - 1);
    expect(a.hull).toBe(a.hullMax);
    expect(a.pos[2]).toBeGreaterThan(core[2] + HANGAR.half[0]);
  });

  test('a shot at the reactor from outside does nothing', () => {
    const { sim, a, c } = begin();
    place(a, [core[0], core[1], core[2] - 600]);
    const { hull } = c;
    shot(sim, [core[0], core[1], core[2] - 60], [0, 0, 1150], 0, 500);
    run(sim, 8);
    expect(c.hull).toBe(hull);
  });

  test('fire on the hull from outside still wins', () => {
    const { sim, c } = begin();
    hitDeck(sim, c.hull + 1);
    expect(c.alive).toBe(false);
    expect(sim.state.winner).toBe(0);
  });

  test('an attack that starts with everything already open starts with the reactor open', () => {
    const { sim } = duel(3000, { mode: 'fleet' });
    openReactor(sim);
    attack(sim, 0);
    run(sim, 1);
    expect(sim.state.momentum!.finale).toBe(true);
  });
});

test('the clock goes to the side that did more damage, then to the higher score, else a draw', () => {
  const { sim } = duel(3000, { mode: 'fleet' });
  const { state } = sim;
  expect(clockWinner(state)).toBeNull();
  state.score = [10, 50];
  expect(clockWinner(state)).toBe(1);
  state.capitals[1]!.hardpoints[0]!.hp -= 5;
  expect(clockWinner(state)).toBe(0);
  state.timeLeft = 0.01;
  run(sim, 1);
  expect([state.phase, state.winner]).toEqual(['ended', 0]);
});

test('a snapshot taken in the middle of an attack plays on exactly alike', () => {
  const config = { seed: 9, mode: 'fleet' as const, players: [human('me', 1)], durationSec: 600, botSkill: 0.7 };
  const host = createSim(config);
  run(host, 1500);
  attack(host, 0);
  openReactor(host);
  run(host, 300);
  expect(host.state.momentum).toMatchObject({ attacker: 0, finale: true });
  const next = createSim({ ...config, seed: 77 });
  next.restore(JSON.parse(JSON.stringify(host.snapshot())) as WorldState);
  const cmds: ReadonlyMap<number, InputCmd> = NO_INPUT;
  for (let t = 0; t < 1200; t++) expect(next.step(cmds)).toEqual(host.step(cmds));
  expect(next.snapshot()).toEqual(host.snapshot());
});

test('bots fly the hangar run through to the reactor at any skill', () => {
  let won = 0;
  const skills = [0.2, 0.5, 0.9];
  for (const botSkill of skills) {
    const sim = createSim({ seed: 5, mode: 'fleet', players: [], durationSec: 600, botSkill });
    run(sim, 400);
    attack(sim, 0);
    openReactor(sim);
    // Only the run can end it: the hull itself outlasts the attack.
    Object.assign(sim.state.capitals[1]!, { hull: 3e5, hullMax: 1e6 });
    for (let t = 0; t < 60 * MOMENTUM.attackSec && sim.state.phase === 'battle'; t++) sim.step(NO_INPUT);
    if (sim.state.winner === 0) won++;
  }
  expect(won).toBeGreaterThanOrEqual(2);
});
