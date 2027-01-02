import { test } from 'vitest';
import type { GameMode, InputCmd } from '../../src/shared/types';
import { createSim } from '../../src/sim';
import type { BotBrain } from '../../src/sim/bots';
import { dist } from '../../src/sim/vec';

// Not a test: plays bots-only matches and prints what happened, for tuning.
//   LAB=1 npx vitest run tests/sim/lab.test.ts
// Options: SKILLS=0.2,0.9  SEEDS=3  SEC=600  MODES=fleet,dogfight

const env = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env;
const NONE = new Map<number, InputCmd>();

test.skipIf(!env.LAB)('lab', { timeout: 600_000 }, () => {
  const rows: Record<string, string | number>[] = [];
  for (const mode of (env.MODES ?? 'fleet,dogfight').split(',') as GameMode[]) {
    for (const skill of (env.SKILLS ?? '0.2,0.5,0.9').split(',').map(Number)) {
      for (let seed = 1; seed <= Number(env.SEEDS ?? 2); seed++) rows.push(play(mode, skill, seed));
    }
  }
  console.table(rows);
});

function play(mode: GameMode, skill: number, seed: number): Record<string, string | number> {
  const sim = createSim({ seed, mode, players: [], durationSec: Number(env.SEC ?? 600), botSkill: skill });
  const shots = { laser: 0, missile: 0, flak: 0, flare: 0 };
  const cause = { laser: 0, missile: 0, crash: 0, creditedCrash: 0, turret: 0, bump: 0 };
  let laserHits = 0;
  let missileHits = 0;
  const firstHit = new Map<number, number>();
  const ttk: number[] = [];
  const modes: Record<string, number> = {};
  let spread = 0;
  let samples = 0;
  let low = 0;
  let scrapes = 0;
  let evades = 0;
  const fallen: string[] = [];
  const start = performance.now();
  let worst = 0;
  while (sim.state.phase !== 'ended') {
    const t0 = performance.now();
    const events = sim.step(NONE);
    worst = Math.max(worst, performance.now() - t0);
    const now = sim.state.tick / 60;
    let last: 'laser' | 'missile' | 'crash' | 'turret' | 'bump' = 'laser';
    for (const e of events) {
      if (e.type === 'fire') shots[e.kind]++;
      if (e.type === 'scrape') scrapes++;
      if (e.type === 'evade') evades++;
      if (e.type === 'spawn') firstHit.delete(e.shipId);
      if (e.type === 'hit' && e.targetId < 10) {
        if (!firstHit.has(e.targetId)) firstHit.set(e.targetId, now);
        const laser = [7, 9, 13].includes(e.damage);
        last = e.byId === e.targetId ? 'crash' : e.byId >= 100 ? 'turret' : laser ? 'laser' : [60, 70, 85].includes(e.damage) ? 'missile' : 'bump';
        if (last === 'laser') laserHits++;
        if (last === 'missile') missileHits++;
      }
      if (e.type === 'kill') {
        if (last === 'crash' && e.killerId !== e.victimId) cause.creditedCrash++;
        else cause[last]++;
        ttk.push(now - (firstHit.get(e.victimId) ?? now));
      }
      if (e.type === 'explode' && (e.what === 'hardpoint' || e.what === 'capital') && (e.id - 1) % 100 < 3) fallen.push(`${e.id}@${Math.round(now)}`);
    }
    if (sim.state.tick % 30 === 0 && sim.state.phase === 'battle') {
      const live = sim.state.ships.filter((s) => s.alive);
      for (const s of live) {
        const m = (sim.state.bots as (BotBrain | null)[])[s.id]?.mode ?? 'none';
        modes[m] = (modes[m] ?? 0) + 1;
        if (s.pos[1] < -2000) low++;
        const foes = live.filter((o) => o.team !== s.team).map((o) => dist(o.pos, s.pos));
        if (foes.length) {
          spread += Math.min(...foes);
          samples++;
        }
      }
    }
  }
  const { state } = sim;
  const total = Object.values(modes).reduce((a, b) => a + b, 0);
  ttk.sort((a, b) => a - b);
  return {
    game: `${mode[0]} ${skill} #${seed}`,
    sec: Math.round(state.tick / 60),
    score: state.score.join('-'),
    win: String(state.winner),
    hulls: state.capitals.map((c) => Math.round((c.hull / c.hullMax) * 100)).join('/'),
    kills: state.ships.reduce((n, s) => n + s.deaths, 0),
    cause: Object.values(cause).join(' '),
    ttk: `${ttk[Math.floor(ttk.length / 2)]?.toFixed(1)}/${ttk[Math.floor(ttk.length * 0.9)]?.toFixed(1)}`,
    acc: (laserHits / shots.laser).toFixed(2),
    msl: `${missileHits}/${shots.missile}`,
    near: Math.round(spread / samples),
    low: (low / samples).toFixed(2),
    scrape: scrapes,
    evade: evades,
    modes: Object.entries(modes)
      .map(([k, v]) => `${k.slice(0, 3)}${Math.round((v / total) * 100)}`)
      .join(' '),
    gens: fallen.length > 6 ? `${fallen.length}` : fallen.join(' '),
    ms: `${((performance.now() - start) / state.tick).toFixed(3)}/${worst.toFixed(1)}`,
  };
}

