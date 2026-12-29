import { describe, expect, test, vi } from 'vitest';
import { forgetMatch, saveMatch, savedMatch } from '../../src/shared/saved-match';
import { PROTOCOL, control } from '../../src/net/protocol';
import { createSim } from '../../src/sim';
import { type Player, World, input } from './harness';

const RESTARTING = { t: 'back', protocol: PROTOCOL } as const;

/** Everyone given flies in one match, hosted by the first, each in a seat the others see too. */
async function together(w: World, players: Player[]): Promise<void> {
  expect(players.map((p) => p.session.role)).toEqual(players.map((_, n) => (n === 0 ? 'host' : 'client')));
  const from = players.map((p) => p.frame.state.tick);
  await w.run(1);
  players.forEach((p, n) => {
    expect(p.session.notice).toBeNull();
    expect(p.frame.state.tick - from[n]!).toBeGreaterThan(50);
    expect(Math.abs(p.frame.state.tick - players[0]!.frame.state.tick)).toBeLessThan(30);
    for (const q of players) expect(p.frame.state.ships[q.session.localShipId!]!.pilotId).toBe(q.id);
  });
}

describe('a player whose game restarts', () => {
  test.each([
    ['its links closed', {}],
    ['nobody noticed yet', { silent: true }],
  ])('gets its seat back from the bot with only what was saved, when %s', async (_, how) => {
    const w = new World({ latency: 40, jitter: 20, loss: 0.05 });
    await w.start(2);
    const [host, a, b] = w.players as [Player, Player, Player];
    await w.run(3);
    const ship = b.session.localShipId!;
    const { name } = host.frame.state.ships[ship]!;
    w.kill(b, how);
    if (!('silent' in how)) {
      await w.run(2);
      expect(host.frame.state.ships[ship]!.pilotId).toBeNull();
    }
    const back = await w.rejoin(w.saved.get(b.id)!);
    expect(back.id).toBe(b.id);
    expect(back.session.localShipId).toBe(ship);
    await w.run(1);
    await together(w, [host, a, back]);
    expect(host.frame.state.ships[ship]!.name).toBe(name);
    expect(back.frame.state.score).toEqual(host.frame.state.score);

    // It really flies: the host sees it turn.
    const was = host.frame.state.ships[ship]!.rot[1];
    back.steer = () => input({ yaw: 1 });
    await w.run(1);
    expect(host.frame.state.ships[ship]!.rot[1]).not.toBeCloseTo(was, 1);
    expect(w.log.join('\n')).not.toContain('token');
  });

  test('works with the real sim, and it can still host later', async () => {
    const w = new World({ latency: 40 }, 3, createSim);
    await w.start(1);
    const [host, a] = w.players as [Player, Player];
    await w.run(8);
    w.kill(a);
    await w.run(1);
    const back = await w.rejoin(w.saved.get(a.id)!);
    await w.run(3);
    await together(w, [host, back]);
    w.kill(host);
    await w.run(3);
    await together(w, [back]);
  }, 60_000);

  test('finds the one who hosts now, not who opened the room', async () => {
    const w = new World({ latency: 40 });
    await w.start(3);
    const [host, a, b, c] = w.players as [Player, Player, Player, Player];
    await w.run(2);
    w.kill(host);
    await w.run(3);
    w.kill(c);
    await w.run(1);
    // b answers too, but only points at a.
    w.net.pause(a.id, c.id, 1000);
    const back = await w.rejoin(w.saved.get(c.id)!);
    await w.run(1);
    await together(w, [a, b, back]);
  });

  test.each([0, 1, 4])('the host itself comes back as a client when it restarts within %i s', async (sec) => {
    const w = new World({ latency: 40 });
    await w.start(2);
    const [host, a, b] = w.players as [Player, Player, Player];
    await w.run(4);
    const ship = host.session.localShipId!;
    const { tick } = host.frame.state;
    w.kill(host, { silent: true });
    await w.run(sec);
    const back = await w.rejoin(w.saved.get(host.id)!);
    await w.run(1);
    expect(back.session.localShipId).toBe(ship);
    expect(a.frame.state.tick).toBeGreaterThan(tick);
    await together(w, [a, b, back]);
  });

  test('two players: the host restarts at once and the guest does not give up', async () => {
    const w = new World({ latency: 40 });
    await w.start(1);
    const [host, a] = w.players as [Player, Player];
    await w.run(3);
    w.kill(host, { silent: true });
    const back = await w.rejoin(w.saved.get(host.id)!);
    await w.run(1);
    await together(w, [a, back]);
  });

  test('a player who lost the connection can come back from the menu', async () => {
    const w = new World({ latency: 40 });
    await w.start(1);
    const [host, a] = w.players as [Player, Player];
    await w.run(2);
    w.net.pause(host.id, a.id, 12_000);
    await w.run(12);
    expect(a.session.notice).toEqual({ text: 'Connection lost', fatal: true });
    a.asleep = true;
    a.session.dispose();
    expect(w.saved.get(a.id)).toBeTruthy();
    const back = await w.rejoin(w.saved.get(a.id)!);
    await w.run(1);
    await together(w, [host, back]);
  });

  test('another version of the game is told so, and a wrong token gets nowhere', async () => {
    const w = new World({ latency: 40 });
    await w.start(1);
    const [host, a] = w.players as [Player, Player];
    const saved = w.saved.get(a.id)!;
    await expect(w.rejoin({ ...saved, token: 'guess' })).rejects.toThrow('That match is over.');
    expect(savedMatch()).toBeNull();
    w.kill(a);
    const { transport } = await w.net.rejoin(saved);
    const got: string[] = [];
    transport.listen({ onJoin() {}, onLeave() {}, onMessage: (_, d) => got.push(new TextDecoder().decode(d)) });
    void transport.connect(host.id);
    await w.run(0.5);
    transport.send(host.id, control({ ...RESTARTING, protocol: PROTOCOL + 1 }), true);
    await w.run(0.5);
    expect(got.join()).toContain('different versions');
    expect(host.frame.state.ships[a.session.localShipId!]!.pilotId).toBeNull();
  });

  test('with nobody left in the room it says so', async () => {
    const w = new World({ latency: 40 });
    await w.start(1);
    const [host, a] = w.players as [Player, Player];
    w.kill(host);
    w.kill(a);
    await expect(w.rejoin(w.saved.get(a.id)!)).rejects.toThrow('Nobody else is in that match now.');
  });
});

describe('an old host that was only cut off', () => {
  test('is told that the match went on, and joins it', async () => {
    const w = new World({ latency: 40 });
    await w.start(2);
    const [host, a, b] = w.players as [Player, Player, Player];
    await w.run(3);
    for (const p of [a, b]) w.net.pause(host.id, p.id, 14_000);
    await w.run(13);
    // Both sides play on, the old host with bots only.
    expect([host, a, b].map((p) => p.session.role)).toEqual(['host', 'host', 'client']);
    await w.run(16);
    await together(w, [a, b, host]);
    expect(w.log.join('\n')).toContain('the match went on at p2, going there');
  });

  test('a guest cannot talk a host out of a match that others play', async () => {
    const w = new World({ latency: 40 });
    await w.start(2);
    const [host, a, b] = w.players as [Player, Player, Player];
    await w.run(1);
    w.net.peer(a.id)!.send(host.id, control({ t: 'moved' }), true);
    await w.run(1);
    await together(w, [host, a, b]);
  });
});

describe('the saved match', () => {
  test('is there while the match runs, and gone when it ends or the player leaves', async () => {
    const w = new World({ latency: 40 });
    await w.start(1, 2);
    const [host, a] = w.players as [Player, Player];
    expect(w.saved.get(a.id)).toMatchObject({ code: 'AAA-AAA', id: a.id });
    const stored = (id: string): void => saveMatch(w.saved.get(id)!);
    stored(a.id);
    await w.run(4);
    expect(a.frame.state.phase).toBe('ended');
    expect(w.saved.get(a.id)).toBeNull();

    const v = new World({ latency: 40 });
    await v.start(1);
    saveMatch(v.saved.get('p1')!);
    v.players[0]!.session.dispose();
    expect(savedMatch()).toBeNull();
    expect(host.session.role).toBe('host');
  });

  test('expires, survives nonsense, and is only cleared by its owner', () => {
    let text: string | null = null;
    vi.stubGlobal('localStorage', { getItem: () => text, setItem: (_: string, v: string) => (text = v), removeItem: () => (text = null) });
    saveMatch({ code: 'KX7-M2Q', id: 'me', token: 't', until: 1000 });
    expect(savedMatch(999)?.id).toBe('me');
    expect(savedMatch(1000)).toBeNull();
    forgetMatch('other');
    expect(savedMatch(0)).not.toBeNull();
    forgetMatch('me');
    expect(text).toBeNull();
    for (text of ['{', 'null', '5', '{}', '{"code":5}']) expect(savedMatch(0)).toBeNull();
    vi.stubGlobal('localStorage', undefined);
    saveMatch({ code: 'KX7-M2Q', id: 'me', token: 't', until: 1000 });
    expect(savedMatch(0)).toBeNull();
  });
});
