import { test } from 'vitest';
import { LAST_LIGHT, isBossWave } from '../../src/shared/constants';
import type { InputCmd, PlayerSlot } from '../../src/shared/types';
import { createSim } from '../../src/sim';

// Not a test: plays Last Light with bots in all five defender seats and prints how far they get.
//   BALANCE=1 npx vitest run tests/sim/lastlight.balance.test.ts
// Options: SKILLS=0.15,0.4  SEEDS=60  PILOTS=5 (size of the waves and the lives for that many, still flown by bots)
//  TUNE='{"perWave":1.2}' (any key of LAST_LIGHT but boss), BOSS='{"armour":0.5}'

const env = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env;
Object.assign(LAST_LIGHT, JSON.parse(env.TUNE ?? '{}'));
Object.assign(LAST_LIGHT.boss, JSON.parse(env.BOSS ?? '{}'));
const NONE = new Map<number, InputCmd>();
const MAX_SEC = 2400;
const seats = Array.from({ length: Number(env.PILOTS ?? 1) }, (_, i): PlayerSlot => ({ pilotId: `p${i}`, name: `p${i}`, team: 0, cls: 'fighter' }));

interface Game {
  won: boolean;
  by: 'held' | 'flagship' | 'wing' | 'time';
  wave: number;
  sec: number;
  /** Seconds each wave took, and from each launch to the first shot that hit a ship. */
  waves: number[];
  quiet: number[];
  /** Seconds each boss lived. */
  boss: number[];
  hull: number;
  lives: number;
  lost: number;
}

test.skipIf(!env.BALANCE)('balance of Last Light', { timeout: 7_000_000 }, () => {
  for (const skill of (env.SKILLS ?? '0.15,0.4,0.65,0.95').split(',').map(Number)) {
    const games = Array.from({ length: Number(env.SEEDS ?? 60) }, (_, i) => play(skill, i + 1));
    const mid = (list: number[], at = 0.5): number => Math.round([...list].sort((a, b) => a - b)[Math.floor((list.length - 1) * at)] ?? -1);
    const count = (ok: (g: Game) => boolean): number => games.filter(ok).length;
    console.log('LASTLIGHT ' + JSON.stringify({
      tune: env.TUNE, boss: env.BOSS, pilots: seats.length, skill, matches: games.length, won: count((g) => g.won),
      lostIn: Array.from({ length: LAST_LIGHT.waves }, (_, i) => count((g) => !g.won && g.wave === i + 1)),
      flagship: count((g) => g.by === 'flagship'), wing: count((g) => g.by === 'wing'), time: count((g) => g.by === 'time'),
      sec: [0.1, 0.5, 0.9].map((at) => mid(games.map((g) => g.sec), at)),
      wonSec: mid(games.filter((g) => g.won).map((g) => g.sec)),
      waveSec: Array.from({ length: LAST_LIGHT.waves }, (_, i) => mid(games.flatMap((g) => g.waves[i] ?? []))),
      quietSec: [mid(games.flatMap((g) => g.quiet)), mid(games.flatMap((g) => g.quiet), 0.9)],
      bossSec: [0.1, 0.5, 0.9].map((at) => mid(games.flatMap((g) => g.boss), at)),
      hullLeft: mid(games.filter((g) => g.won).map((g) => g.hull)), livesLeft: mid(games.filter((g) => g.won).map((g) => g.lives)),
      wingLost: mid(games.map((g) => g.lost)),
    }));
  }
});

function play(botSkill: number, seed: number): Game {
  const sim = createSim({ seed, mode: 'lastlight', players: seats, durationSec: 1800, botSkill });
  for (const s of sim.state.ships) sim.setPilot(s.id, null);
  const g: Game = { won: false, by: 'time', wave: 1, sec: 0, waves: [], quiet: [], boss: [], hull: 0, lives: 0, lost: 0 };
  let start = 0;
  let quiet = false;
  while (sim.state.phase !== 'ended' && sim.state.tick < MAX_SEC * 60) {
    for (const e of sim.step(NONE)) {
      const now = sim.state.tick / 60;
      if (e.type === 'wave' && !e.cleared) {
        start = now;
        quiet = true;
      } else if (e.type === 'wave') g.waves.push(now - start);
      else if (quiet && e.type === 'hit' && e.targetId < 10) {
        g.quiet.push(now - start);
        quiet = false;
      } else if (e.type === 'kill') {
        if (e.victimId < 5) g.lost++;
        else if (sim.state.ships[e.victimId]!.scale && isBossWave(sim.state.wave!.n)) g.boss.push(now - start);
      }
    }
  }
  const { state } = sim;
  g.won = state.winner === 0;
  g.by = g.won ? 'held' : state.phase !== 'ended' ? 'time' : state.capitals[0]!.alive ? 'wing' : 'flagship';
  g.wave = state.wave!.n;
  g.sec = state.tick / 60;
  g.hull = state.capitals[0]!.hull;
  g.lives = state.wave!.lives;
  return g;
}
