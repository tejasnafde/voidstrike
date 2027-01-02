import { test } from 'vitest';
import { FLARE, SHIP_STATS } from '../../src/shared/ships';
import type { GameMode, InputCmd, Team } from '../../src/shared/types';
import { createSim } from '../../src/sim';

// Not a test: plays bots-only matches with and without flares and prints what they do to missiles.
//   BALANCE=1 npx vitest run tests/sim/flares.balance.test.ts
// Options: MODE=fleet  SKILLS=0.3,0.7  SEEDS=60  FLARES=0 (nobody has any: flies as before there were flares)
//   TUNE='{"bomber":{"flares":2}}' tries other numbers of SHIP_STATS, FLARE='{"tooClose":140}' of FLARE

const env = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env;
for (const [cls, patch] of Object.entries(JSON.parse(env.TUNE ?? '{}') as Record<string, object>)) Object.assign(SHIP_STATS[cls as 'fighter'], patch);
if (env.FLARES === '0') for (const st of Object.values(SHIP_STATS)) Object.assign(st, { flares: 0 });
Object.assign(FLARE, JSON.parse(env.FLARE ?? '{}'));
const NONE = new Map<number, InputCmd>();

const sum = { missiles: 0, hits: 0, atFlagship: 0, fooled: 0, kills: 0, byMissile: 0, bursts: 0, wasted: 0, evades: 0 };
type Sum = typeof sum;

test.skipIf(!env.BALANCE)('what flares do to missiles', { timeout: 7_000_000 }, () => {
  const mode = (env.MODE ?? 'dogfight') as GameMode;
  for (const skill of (env.SKILLS ?? '0.3,0.7').split(',').map(Number)) {
    const all: Sum = { ...sum };
    const wins = [0, 0, 0];
    const length: number[] = [];
    const n = Number(env.SEEDS ?? 60);
    for (let seed = 1; seed <= n; seed++) {
      const g = play(mode, skill, seed, all);
      wins[g.winner ?? 2]!++;
      length.push(g.sec);
    }
    length.sort((a, b) => a - b);
    const share = (a: number, b: number): string => `${((100 * a) / Math.max(1, b)).toFixed(1)}%`;
    const each = (v: number): number => +(v / n).toFixed(1);
    console.log('FLARES ' + JSON.stringify({
      mode, skill, flares: env.FLARES !== '0', tune: env.TUNE, flare: env.FLARE, matches: n,
      missilesAtShips: each(all.missiles), hit: share(all.hits, all.missiles), atFlagship: each(all.atFlagship),
      kills: each(all.kills), byMissile: share(all.byMissile, all.kills),
      helios: wins[0], umbra: wins[1], draw: wins[2],
      lengthSec: [0.1, 0.5, 0.9].map((at) => length[Math.floor((n - 1) * at)]),
      bursts: each(all.bursts), fooledNobody: share(all.wasted, all.bursts), missilesFooled: share(all.fooled, all.missiles), evades: each(all.evades),
    }));
  }
});

function play(mode: GameMode, skill: number, seed: number, all: Sum): { winner: Team | null; sec: number } {
  const sim = createSim({ seed, mode, players: [], durationSec: 600, botSkill: skill });
  const inAir = new Map<number, { atShip: boolean; fooled: boolean }>();
  while (sim.state.phase !== 'ended') {
    const events = sim.step(NONE);
    const fooledNow = new Set<number>();
    for (const p of sim.state.projectiles) {
      if (p.kind !== 'missile') continue;
      let m = inAir.get(p.id);
      if (!m) {
        m = { atShip: p.targetId < 10, fooled: false };
        inAir.set(p.id, m);
        if (m.atShip) all.missiles++;
        else all.atFlagship++;
      }
      if (p.targetId >= 1000 && !m.fooled) {
        m.fooled = true;
        all.fooled++;
        fooledNow.add(sim.state.projectiles.find((f) => f.id === p.targetId)?.ownerId ?? -1);
      }
    }
    events.forEach((e, i) => {
      // One blow is told in this order: the missile goes off, the hit, the ship goes off, the kill.
      const before = events[i - 1];
      if (e.type === 'hit' && e.targetId < 10 && before?.type === 'explode' && before.what === 'missile' && inAir.get(before.id)?.atShip) all.hits++;
      if (e.type === 'kill') {
        all.kills++;
        const first = events[i - 3];
        if (first?.type === 'explode' && first.what === 'missile' && events[i - 2]?.type === 'hit') all.byMissile++;
      }
      if (e.type === 'evade') all.evades++;
      if (e.type === 'flare') {
        all.bursts++;
        if (!fooledNow.has(e.shipId)) all.wasted++;
      }
    });
    for (const e of events) if (e.type === 'explode' && e.what === 'missile') inAir.delete(e.id);
  }
  return { winner: sim.state.winner, sec: Math.round(sim.state.tick / 60 - 5) };
}
