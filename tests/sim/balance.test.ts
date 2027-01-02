import { test } from 'vitest';
import { damageTaken } from '../../src/shared/map';
import type { InputCmd, SimEvent, Team } from '../../src/shared/types';
import { createSim } from '../../src/sim';
import { MOMENTUM } from '../../src/sim/momentum';

// Not a test: plays bots-only Fleet Assault matches and prints how balanced they are.
//   BALANCE=1 npx vitest run tests/sim/balance.test.ts
// Options: SKILLS=0.3,0.7  SEEDS=30  SEC=600
//   TUNE='{"kill":0.3,"gen":1200,"hull":6000}' tries other numbers: any key of MOMENTUM, the
//   hit points of a generator (gen) and of the hull.

const env = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env;
const { gen, hull, ...rules } = JSON.parse(env.TUNE ?? '{}') as Record<string, number | undefined>;
Object.assign(MOMENTUM, rules);
const NONE = new Map<number, InputCmd>();

interface Game {
  winner: Team | null;
  /** How it ended. */
  by: 'reactor' | 'hull' | 'clock';
  sec: number;
  firstAttack: number;
  attacks: [number, number];
  /** The side that was behind in damage got an attack after that. */
  behindAttacked: boolean;
  wasBehind: boolean;
  finale: number;
  /** Done to both flagships together. */
  damage: number;
  kills: number;
  /** Plain crashes within 300 m of the flagship during a finale. */
  bayCrashes: number;
  ms: number;
}

test.skipIf(!env.BALANCE)('balance', { timeout: 1_800_000 }, () => {
  for (const skill of (env.SKILLS ?? '0.3,0.7').split(',').map(Number)) {
    const games: Game[] = [];
    for (let seed = 1; seed <= Number(env.SEEDS ?? 30); seed++) games.push(play(skill, seed));
    const n = games.length;
    const share = (ok: (g: Game) => boolean): string => `${Math.round((games.filter(ok).length / n) * 100)}%`;
    const mid = (of: (g: Game) => number, at = 0.5): number => games.map(of).sort((a, b) => a - b)[Math.floor((n - 1) * at)]!;
    const behind = games.filter((g) => g.wasBehind);
    console.log(JSON.stringify({
      tune: env.TUNE, skill, matches: n,
      helios: share((g) => g.winner === 0), umbra: share((g) => g.winner === 1), draw: share((g) => g.winner === null),
      reactor: share((g) => g.by === 'reactor'), hull: share((g) => g.by === 'hull'), clock: share((g) => g.by === 'clock'),
      lengthSec: [mid((g) => g.sec, 0.1), mid((g) => g.sec), mid((g) => g.sec, 0.9)],
      firstAttackSec: [mid((g) => g.firstAttack), mid((g) => g.firstAttack, 0.9)],
      firstWithin2min: share((g) => g.firstAttack <= 120),
      attacksPerMatch: +(games.reduce((s, g) => s + g.attacks[0] + g.attacks[1], 0) / n).toFixed(1),
      bothAttacked: share((g) => g.attacks[0] > 0 && g.attacks[1] > 0),
      behindGotAttack: `${behind.filter((g) => g.behindAttacked).length}/${behind.length}`,
      damagePerAttack: Math.round(games.reduce((s, g) => s + g.damage, 0) / Math.max(1, games.reduce((s, g) => s + g.attacks[0] + g.attacks[1], 0))),
      sawFinale: share((g) => g.finale >= 0),
      kills: mid((g) => g.kills), bayCrashes: games.reduce((s, g) => s + g.bayCrashes, 0),
      msPerStep: +(games.reduce((s, g) => s + g.ms, 0) / n).toFixed(4),
    }));
  }
});

function play(skill: number, seed: number): Game {
  const sim = createSim({ seed, mode: 'fleet', players: [], durationSec: Number(env.SEC ?? 600), botSkill: skill });
  for (const c of sim.state.capitals) {
    if (hull) c.hull = c.hullMax = hull;
    for (const h of c.hardpoints) if (gen && h.kind === 'shieldgen') h.hp = h.hpMax = gen;
  }
  const g: Game = { winner: null, by: 'clock', sec: 0, firstAttack: Infinity, attacks: [0, 0], behindAttacked: false, wasBehind: false, finale: -1, damage: 0, kills: 0, bayCrashes: 0, ms: 0 };
  let behind: Team | null = null;
  const t0 = performance.now();
  while (sim.state.phase !== 'ended') {
    const events: SimEvent[] = sim.step(NONE);
    const now = Math.round(sim.state.tick / 60 - 5);
    for (const e of events) {
      if (e.type === 'kill') {
        g.kills++;
        const s = sim.state.ships[e.victimId]!;
        const foe = sim.state.capitals[s.team === 0 ? 1 : 0]!;
        if (sim.state.momentum!.finale && e.killerId === e.victimId && Math.hypot(...s.pos.map((v, i) => v - foe.pos[i]!)) < 300) g.bayCrashes++;
      }
      // Only the reactor takes this much at once.
      if (e.type === 'hit' && e.targetId % 100 === 0 && e.targetId > 0 && e.damage > 400) g.by = 'reactor';
      if (e.type !== 'momentum') continue;
      if (e.finale) g.finale = now;
      else if (e.attacker !== null) {
        g.attacks[e.attacker]++;
        g.firstAttack = Math.min(g.firstAttack, now);
        if (e.attacker === behind) g.behindAttacked = true;
      } else {
        const [a, b] = sim.state.capitals.map(damageTaken) as [number, number];
        behind = a === b ? null : a > b ? 0 : 1;
        if (behind !== null) g.wasBehind = true;
      }
    }
  }
  g.ms = (performance.now() - t0) / sim.state.tick;
  g.damage = sim.state.capitals.reduce((n, c) => n + damageTaken(c), 0);
  g.winner = sim.state.winner;
  g.sec = Math.round(sim.state.tick / 60 - 5);
  if (g.by === 'clock' && sim.state.capitals.some((c) => !c.alive)) g.by = 'hull';
  return g;
}
