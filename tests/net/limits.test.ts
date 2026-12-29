import { describe, expect, test } from 'vitest';
import { FloodGuard } from '../../src/net/limits';
import { KIND, control, packet, readControl } from '../../src/net/protocol';
import { type Player, World } from './harness';

const junk = packet(KIND.ping, (o) => o.uint(0, 4));

describe('flood guard', () => {
  test('300 packets a second pass for as long as they like, 400 do not', () => {
    const passes = (perSec: number): boolean => {
      const g = new FloodGuard(0);
      for (let n = 0; n < perSec * 10; n++) if (!g.allow('a', (n * 1000) / perSec)) return false;
      return true;
    };
    expect(passes(62)).toBe(true);
    expect(passes(300)).toBe(true);
    expect(passes(400)).toBe(false);
  });

  test('one peer does not use up what another may send', () => {
    const g = new FloodGuard(0);
    for (let n = 0; n < 301; n++) g.allow('a', 0);
    expect(g.allow('a', 0)).toBe(false);
    expect(g.allow('b', 0)).toBe(true);
  });

  test('what queued up while this program stood still is forgiven, unless told otherwise', () => {
    const burst = (g: FloodGuard): boolean => {
      g.allow('a', 0);
      let ok = true;
      for (let n = 0; n < 750; n++) ok = g.allow('a', 12_000) && g.allow('new', 12_000) && ok;
      return ok;
    };
    expect(burst(new FloodGuard(0))).toBe(true);
    expect(burst(new FloodGuard(0, false))).toBe(false);
  });
});

describe('a peer that floods', () => {
  test('is dropped from a running match and cannot get back in; the others play on', async () => {
    const w = new World({ latency: 30 });
    await w.start(2);
    const [host, a, b] = w.players as [Player, Player, Player];
    await w.run(1);
    const pest = w.net.peer(b.id)!;
    await w.run(3, () => {
      for (let n = 0; n < 20; n++) pest.send(host.id, junk, false);
    });
    expect(w.log).toContain(`peer ${b.id} sends far too much and is shut out`);
    await w.run(20);
    expect(host.frame.state.ships[2]!.pilotId).not.toBe(b.id);
    expect(host.frame.state.ships.filter((s) => s.pilotId !== null).map((s) => s.pilotId).sort()).toEqual([host.id, a.id]);
    expect([host, a].map((p) => p.session.notice)).toEqual([null, null]);
    expect(b.session.notice?.fatal).toBe(true);
  });

  test('is removed from the lobby', async () => {
    const w = new World({ latency: 30 });
    const host = await w.host();
    const a = await w.join(host.code, 'Bo');
    const pest = w.net.peer(a.selfId)!;
    for (let n = 0; n < 400; n++) pest.send(host.selfId, junk, true);
    await w.net.advance(2000);
    expect(host.players).toHaveLength(1);
    expect(pest.linked(host.selfId)).toBe(false);
  });
});

test('however often a player changes its seat, the others hear of it a few times a second, and always the last word', async () => {
  const w = new World({ latency: 30 });
  const host = await w.host();
  const a = await w.join(host.code, 'Bo');
  const b = await w.join(host.code, 'Cy');
  await w.net.advance(1000);
  let heard = 0;
  let told = 0;
  b.onChange(() => heard++);
  host.onChange(() => told++);
  const classes = ['interceptor', 'fighter', 'bomber'] as const;
  for (let n = 0; n < 200; n++) {
    a.setSelf({ cls: classes[n % 3], ready: n % 2 === 0 });
    await w.net.advance(10);
  }
  a.setSelf({ cls: 'bomber', ready: true });
  await w.net.advance(400);
  expect(heard).toBeGreaterThan(5);
  expect(heard).toBeLessThan(12);
  expect(told).toBe(heard);
  expect(b.players[1]).toMatchObject({ cls: 'bomber', ready: true });

  // The host's own menu does not wait.
  host.setSelf({ cls: 'bomber' });
  host.setSelf({ cls: 'fighter' });
  expect(told).toBe(heard + 2);
});

test('a guest who joins right before the start still gets into the match', async () => {
  const w = new World({ latency: 30 });
  const host = await w.host();
  await w.join(host.code, 'Bo');
  const late = w.join(host.code, 'Cy');
  for (let n = 0; n < 50 && host.players.length < 3; n++) await w.net.advance(2);
  host.start({ durationSec: 60, botSkill: 0 });
  const lobby = await late;
  let started = false;
  lobby.onStart(() => (started = true));
  expect(started).toBe(true);
});

describe('removing a player', () => {
  test('the player reads why, its place is free, and it is not in the match', async () => {
    const w = new World({ latency: 30 });
    const host = await w.host();
    const pest = await w.join(host.code, 'Pest');
    const a = await w.join(host.code, 'Bo');
    const said: string[] = [];
    pest.onError((m) => said.push(m));
    // Only the host can, and not itself.
    a.kick!(pest.selfId);
    host.kick!(host.selfId);
    await w.net.advance(500);
    expect(host.players).toHaveLength(3);

    host.kick!(pest.selfId);
    expect(host.players.map((p) => p.name)).toEqual(['Host', 'Bo']);
    await w.net.advance(1500);
    expect(said).toEqual(['The host removed you from that room.']);
    expect(a.players.map((p) => p.name)).toEqual(['Host', 'Bo']);
  });

  test('one that ignores it is cut off and not let back in', async () => {
    const w = new World({ latency: 30 });
    const host = await w.host();
    const { transport } = await w.net.join(host.code);
    const got: (string | undefined)[] = [];
    transport.listen({ onJoin() {}, onLeave() {}, onMessage: (_, d) => got.push(readControl(d)?.t) });
    void transport.connect(host.selfId);
    await w.net.advance(100);
    const hello = control({ t: 'hello', protocol: 8, name: 'Pest' });
    transport.send(host.selfId, hello, true);
    await w.net.advance(100);
    host.kick!(transport.selfId);
    transport.send(host.selfId, hello, true);
    await w.net.advance(1200);
    expect(got).toContain('reject');
    expect(transport.linked(host.selfId)).toBe(false);
    void transport.connect(host.selfId);
    await w.net.advance(200);
    transport.send(host.selfId, hello, true);
    await w.net.advance(200);
    expect(host.players).toHaveLength(1);
    expect(transport.linked(host.selfId)).toBe(false);
  });
});
