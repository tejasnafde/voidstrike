import type { GameMode, InputCmd, PlayerSlot, ShipClassId, ShipState, Sim, SimEvent, Vec3 } from '../../src/shared/types';
import { createSim } from '../../src/sim';

export const NO_INPUT: ReadonlyMap<number, InputCmd> = new Map();

export function input(patch: Partial<InputCmd> = {}): InputCmd {
  return {
    seq: 0, pitch: 0, yaw: 0, roll: 0, throttle: 0.5, boost: false, brake: false,
    firePrimary: false, fireSecondary: false, evade: 0, cycleTarget: false, ...patch,
  };
}

export function run(sim: Sim, ticks: number, inputs: ReadonlyMap<number, InputCmd> = NO_INPUT): SimEvent[] {
  const all: SimEvent[] = [];
  for (let i = 0; i < ticks; i++) all.push(...sim.step(inputs));
  return all;
}

export const human = (id: string, team: 0 | 1, cls: ShipClassId = 'fighter'): PlayerSlot => ({ pilotId: id, name: id, team, cls });

/**
 * A battle with ten idle humans, all out of play but ships 0 and 5, which face the
 * same way in open space with `gap` metres between them (0 behind 5).
 */
export function duel(gap: number, opts: { mode?: GameMode; a?: ShipClassId; b?: ShipClassId } = {}): { sim: Sim; a: ShipState; b: ShipState } {
  const players = Array.from({ length: 10 }, (_, i) => human(`p${i}`, i < 5 ? 0 : 1, i === 0 ? opts.a : i === 5 ? opts.b : undefined));
  const sim = createSim({ seed: 3, mode: opts.mode ?? 'dogfight', players, durationSec: 600, botSkill: 0.5 });
  run(sim, 5 * 60 + 1);
  for (const s of sim.state.ships) {
    if (s.id === 0 || s.id === 5) place(s, [0, 2500, s.id === 0 ? 0 : -gap]);
    else {
      s.alive = false;
      s.respawnIn = 1e6;
    }
  }
  return { sim, a: sim.state.ships[0]!, b: sim.state.ships[5]! };
}

/** Facing -Z in clear space, at the speed of throttle 0.5, with no launch protection. */
export function place(s: ShipState, pos: Vec3): void {
  s.pos = [...pos];
  s.rot = [0, 0, 0, 1];
  s.vel = [0, 0, -100];
  s.angVel = [0, 0, 0];
  s.spawnProtect = 0;
}

export const inputs = (...pairs: [number, InputCmd][]): Map<number, InputCmd> => new Map(pairs);

/** Fails on the first number that is not finite, wherever it hides. */
export function findBadNumber(v: unknown, path = ''): string | null {
  if (typeof v === 'number') return Number.isFinite(v) ? null : `${path} = ${v}`;
  if (typeof v !== 'object' || v === null) return null;
  for (const [k, x] of Object.entries(v)) {
    const bad = findBadNumber(x, `${path}.${k}`);
    if (bad) return bad;
  }
  return null;
}

/** Give a side its attack in Fleet Assault, without the kills. */
export function attack(sim: Sim, team: 0 | 1): void {
  Object.assign(sim.state.momentum!, { attacker: team, strength: 1, bar: team === 0 ? 1 : -1 });
}
