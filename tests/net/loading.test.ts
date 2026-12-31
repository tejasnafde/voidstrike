import { describe, expect, test } from 'vitest';
import { LOADING_MS, shouldStart } from '../../src/net/loading';
import { type Player, World } from './harness';

const tick = (p: Player): number => p.frame.state.tick;
const flies = (at: Player, p: Player): boolean => at.frame.state.ships.some((s) => s.pilotId === p.id);
const marks = (p: Player): unknown[] => p.session.loading!.crew.filter((c) => c.name !== null).map((c) => [c.name, c.ready]);

test('the start decision', () => {
  expect(shouldStart(['a', 'b'], new Set(['a']), 1)).toBe(false);
  expect(shouldStart(['a', 'b'], new Set(['a', 'b']), 1)).toBe(true);
  expect(shouldStart(['a', 'b'], new Set(), 0)).toBe(true);
  // b dropped.
  expect(shouldStart(['a'], new Set(['a']), 1)).toBe(true);
});

describe('a match that loads', () => {
  test('stands still until every human is ready, then starts for all together', async () => {
    const w = new World({ latency: 40 });
    await w.start(2, 300, false);
    const [host, a, b] = w.players as [Player, Player, Player];
    host.session.markReady!();
    a.session.markReady!();
    await w.run(5);
    for (const p of w.players) {
      expect(tick(p)).toBe(0);
      expect(marks(p)).toEqual([['Host', true], ['Client 2', false], ['Client 1', true]]);
      expect(p.session.loading).toMatchObject({ rejoin: false, mode: 'fleet' });
      expect(p.session.loading!.left).toBeCloseTo(14.5, 0);
      expect(p.session.loading!.crew).toHaveLength(10);
    }
    b.session.markReady!();
    await w.run(1);
    for (const p of w.players) {
      expect(p.session.loading).toBeNull();
      expect(tick(p)).toBeGreaterThan(40);
      for (const q of w.players) expect(flies(p, q)).toBe(true);
    }
  });

  test('starts without a slow player after the timeout; a bot flies until that player is ready', async () => {
    const w = new World({ latency: 40 });
    await w.start(1, 300, false);
    const [host, a] = w.players as [Player, Player];
    host.session.markReady!();
    await w.run(LOADING_MS / 1000 - 1);
    expect(tick(host)).toBe(0);
    await w.run(2);
    expect(tick(host)).toBeGreaterThan(20);
    expect(host.session.loading).toBeNull();
    expect(flies(host, a)).toBe(false);
    expect(a.session.loading).toMatchObject({ rejoin: false, left: null });
    a.session.markReady!();
    await w.run(1);
    expect(a.session.loading).toBeNull();
    expect(flies(host, a) && flies(a, a)).toBe(true);
  });

  test('a player who drops while loading does not block the start', async () => {
    const w = new World({ latency: 40 });
    await w.start(2, 300, false);
    const [host, a, b] = w.players as [Player, Player, Player];
    host.session.markReady!();
    a.session.markReady!();
    await w.run(2);
    expect(tick(host)).toBe(0);
    w.kill(b);
    await w.run(1);
    expect(tick(host)).toBeGreaterThan(20);
    expect(a.session.loading).toBeNull();
    expect(flies(host, b)).toBe(false);
  });

  test('a host window that is hidden still starts the match', async () => {
    const w = new World({ latency: 40 });
    await w.start(1, 300, false);
    const [host, a] = w.players as [Player, Player];
    host.asleep = true;
    a.session.markReady!();
    await w.run(LOADING_MS / 1000 + 2);
    expect(host.session.role).toBe('host');
    expect(tick(a)).toBeGreaterThan(60);
  });

  test('goes on loading at the next host when the first one is lost', async () => {
    const w = new World({ latency: 40 });
    await w.start(2, 300, false);
    const [host, a, b] = w.players as [Player, Player, Player];
    host.session.markReady!();
    b.session.markReady!();
    await w.run(1);
    w.kill(host);
    await w.run(3);
    expect([a, b].map((p) => p.session.role)).toEqual(['host', 'client']);
    expect([tick(a), tick(b)]).toEqual([0, 0]);
    a.session.markReady!();
    await w.run(1);
    for (const p of [a, b]) {
      expect(p.session.loading).toBeNull();
      expect(tick(p)).toBeGreaterThan(20);
      expect(flies(p, a) && flies(p, b)).toBe(true);
    }
  });

  test('a player who rejoins enters the running match when ready, and a bot flies until then', async () => {
    const w = new World({ latency: 40 });
    await w.start(1);
    const [host, a] = w.players as [Player, Player];
    await w.run(2);
    w.kill(a);
    const back = await w.rejoin(w.saved.get(a.id)!, false);
    const from = tick(host);
    await w.run(3);
    expect(back.session.loading).toMatchObject({ rejoin: true, left: null });
    expect(marks(back)).toEqual([['Host', true], ['Client 1', false]]);
    expect(tick(host)).toBeGreaterThan(from + 170);
    expect(flies(host, back)).toBe(false);
    back.session.markReady!();
    await w.run(1);
    expect(back.session.loading).toBeNull();
    expect(flies(host, back) && flies(back, back)).toBe(true);
  });
});
