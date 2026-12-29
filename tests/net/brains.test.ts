import { describe, expect, test } from 'vitest';
import type { MatchConfig, Sim } from '../../src/shared/types';
import { createSim } from '../../src/sim';
import type { BotBrain } from '../../src/sim/bots';
import { ROUTE_POINTS, checkedBrains } from '../../src/net/brains';
import { control, minds, readControl } from '../../src/net/protocol';
import { type Player, World } from './harness';

// Required: a field added to BotBrain does not compile here until it is listed, and checked below.
const brain: Required<BotBrain> = {
  mode: 'hunt',
  modeLeft: 1,
  target: 7,
  rethink: 1,
  goal: [1, 2, 3],
  route: [0, 0, 1],
  detour: null,
  probe: 0,
  boxed: 0,
  room: 400,
  err: [0, 0],
  errGoal: [0, 0],
  errLeft: 0,
  settled: 0,
  seenVel: [0, 0, 0],
  seenLeft: 0,
  sight: false,
  trigger: 0,
  missileWait: 2,
  missileId: -1,
  dodgeAt: 0,
  nerve: 0.5,
  calm: 0,
};
const crew = (first: unknown = brain): unknown[] => [first, ...Array.from({ length: 9 }, () => null)];
const config: MatchConfig = { seed: 5, durationSec: 600, botSkill: 0.7, players: [] };

describe('brains from another machine', () => {
  test('good ones pass, damaged ones do not', () => {
    const good = crew();
    expect(checkedBrains(good)).toBe(good);
    expect(checkedBrains(crew({ ...brain, detour: [1, 2, 3] }))).toBeDefined();
    for (const bad of [undefined, null, 5, 'x', {}, [], crew().slice(1), [...crew(), null], crew(5), crew([]), crew({})]) {
      expect(checkedBrains(bad)).toBeUndefined();
    }
    for (const key of Object.keys(brain)) {
      const { [key as keyof BotBrain]: _, ...without } = brain;
      expect(checkedBrains(crew(without)), `without ${key}`).toBeUndefined();
      expect(checkedBrains(crew({ ...brain, [key]: 'x' })), `${key} is text`).toBeUndefined();
    }
    for (const patch of [{ mode: 'nap' }, { goal: [1, 2] }, { goal: [1, 2, null] }, { target: 1.5 }, { target: -2 }, { modeLeft: NaN }, { nerve: Infinity }]) {
      expect(checkedBrains(crew({ ...brain, ...patch })), JSON.stringify(patch)).toBeUndefined();
    }
  });

  /** A sim whose bot 0 is on this route: does a step work? */
  const flies = (route: number[]): boolean => {
    const sim = createSim(config);
    while (sim.state.phase === 'warmup') sim.step(new Map());
    sim.restore({ ...sim.snapshot(), bots: crew({ ...brain, mode: 'run', modeLeft: 9, route }) });
    try {
      sim.step(new Map());
      return true;
    } catch {
      return false;
    }
  };

  test('route indexes that pass are exactly those the sim can fly', () => {
    const passes = (route: number[]): boolean => checkedBrains(crew({ ...brain, mode: 'run', route })) !== undefined;
    ROUTE_POINTS.forEach((points, line) => {
      for (const point of [0, points - 1]) expect([passes([line, point, 1]), flies([line, point, 1])], `${line}/${point}`).toEqual([true, true]);
      for (const point of [-1, points]) expect([passes([line, point, 1]), flies([line, point, 1])], `${line}/${point}`).toEqual([false, false]);
    });
    expect([passes([ROUTE_POINTS.length, 0, 1]), flies([ROUTE_POINTS.length, 0, 1])]).toEqual([false, false]);
    for (const route of [[0, 0, 0], [0, 0, 7], [0.5, 0, 1], [0, 0.5, 1]]) expect(passes(route)).toBe(false);
  });

  test('everything a real match sends passes', () => {
    const sim: Sim = createSim(config);
    const seen = new Set<string>();
    for (let tick = 1; tick <= 60 * 240; tick++) {
      sim.step(new Map());
      // No brains yet during the warmup, and then none are sent.
      if (tick % 30 || sim.state.bots === undefined) continue;
      const msg = readControl(minds(sim.state.bots));
      if (msg?.t !== 'minds') throw new Error('not a minds message');
      expect(checkedBrains(msg.bots)).toBeDefined();
      for (const b of msg.bots as (BotBrain | null)[]) if (b) seen.add(b.mode);
    }
    expect(seen).toContain('run');
    expect(seen.size).toBeGreaterThanOrEqual(6);
  }, 60_000);

  test.each([
    ['a number', 5],
    ['a route that does not exist', Array.from({ length: 10 }, () => ({ ...brain, mode: 'run', modeLeft: 9, route: [99, 0, 1] }))],
  ])('a host that sends %s and leaves does not freeze the next one', async (_, bots) => {
    const w = new World({ latency: 40 }, 3, createSim);
    await w.start(1);
    const [host, a] = w.players as [Player, Player];
    await w.run(3);
    w.net.peer(host.id)!.send(a.id, control({ t: 'minds', bots }), true);
    await w.net.advance(60);
    w.kill(host);
    await w.run(4);
    expect(a.session.role).toBe('host');
    expect(w.log).toContain('bot brains from the old host are damaged, bots start afresh');
    const { tick } = a.frame.state;
    await w.run(1);
    expect(a.frame.state.tick - tick).toBeGreaterThan(50);
  }, 60_000);
});
