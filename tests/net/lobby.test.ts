import { describe, expect, test } from 'vitest';
import { PROTOCOL, control } from '../../src/net/protocol';
import { newCode, parseCode, showCode } from '../../src/net/signaling';
import { CODE_PATTERN } from '../../src/net/signal-protocol';
import type { GameMode } from '../../src/shared/types';
import { World } from './harness';

describe('lobby', () => {
  test('players see each other, join the smaller team and change their own seat', async () => {
    const w = new World({ latency: 30, loss: 0.1 });
    const host = await w.host('  Ada\n ');
    const a = await w.join(host.code, 'Bo');
    const b = await w.join(host.code, 'A name that is far too long');
    await w.net.advance(300);
    for (const l of [host, a, b]) expect(l.players.map((p) => [p.name, p.team])).toEqual([['Ada', 0], ['Bo', 1], ['A name that is f', 0]]);
    expect([host.isHost, a.isHost]).toEqual([true, false]);
    expect(host.players[0]!.isHost).toBe(true);

    let changes = 0;
    host.onChange(() => changes++);
    a.setSelf({ cls: 'bomber', team: 0, ready: true });
    await w.net.advance(300);
    expect(changes).toBe(1);
    expect(b.players[1]).toMatchObject({ cls: 'bomber', team: 0, ready: true });
    expect(host.allReady).toBe(false);
    b.setSelf({ ready: true });
    await w.net.advance(300);
    expect(host.allReady).toBe(true);
  });

  test('guests see what the host has picked, and only the host can pick', async () => {
    const w = new World({ latency: 30 });
    const host = await w.host('Ada');
    const a = await w.join(host.code, 'Bo');
    await w.net.advance(300);
    expect(a.options).toBeUndefined();
    const picked = { mode: 'dogfight' as const, durationSec: 600, botSkill: 0.5, killLimit: 20 };
    host.setOptions?.(picked);
    await w.net.advance(300);
    expect(a.options).toEqual(picked);
    a.setOptions?.({ ...picked, killLimit: 5 });
    await w.net.advance(300);
    expect(host.options).toEqual(picked);
    // A player who joins later is told too.
    const b = await w.join(host.code, 'Cy');
    await w.net.advance(300);
    expect(b.options).toEqual(picked);
  });

  test('at most 10 humans and 5 a team', async () => {
    const w = new World();
    const host = await w.host();
    const others = [];
    for (let n = 0; n < 9; n++) others.push(await w.join(host.code, `P${n}`));
    await w.net.advance(10);
    expect(host.players.filter((p) => p.team === 0)).toHaveLength(5);
    const team = others[0]!.players[1]!.team;
    others[0]!.setSelf({ team: team ? 0 : 1 });
    await w.net.advance(10);
    expect(host.players[1]!.team).toBe(team);
    await expect(w.join(host.code, 'One too many')).rejects.toThrow('full');
    expect(host.players).toHaveLength(10);
  });

  test('Last Light puts everybody on the side of the host, and other modes give the sides back', async () => {
    const w = new World({ latency: 30 });
    const host = await w.host('Ada');
    const a = await w.join(host.code, 'Bo');
    const b = await w.join(host.code, 'Cy');
    const pick = (mode: GameMode): void => host.setOptions!({ mode, durationSec: 1800, botSkill: 0.5 });
    const teams = (): number[] => b.players.map((p) => p.team);
    await w.net.advance(300);
    expect(teams()).toEqual([0, 1, 0]);
    pick('lastlight');
    await w.net.advance(300);
    expect(teams()).toEqual([0, 0, 0]);
    // A guest has no say in it; the host takes everybody along.
    a.setSelf({ team: 1 });
    await w.net.advance(300);
    expect(teams()).toEqual([0, 0, 0]);
    host.setSelf({ team: 1 });
    await w.net.advance(300);
    expect(teams()).toEqual([1, 1, 1]);
    await w.join(host.code, 'Di');
    await w.net.advance(300);
    expect(teams()).toEqual([1, 1, 1, 1]);
    pick('fleet');
    await w.net.advance(300);
    expect(teams()).toEqual([0, 1, 0, 1]);
  });

  test('Last Light has five seats: a sixth is turned away with the reason', async () => {
    const w = new World();
    const host = await w.host();
    host.setOptions!({ mode: 'lastlight', durationSec: 1800, botSkill: 0.5 });
    for (let n = 0; n < 4; n++) await w.join(host.code, `P${n}`);
    await expect(w.join(host.code, 'One too many')).rejects.toThrow('Last Light');
    expect(host.players).toHaveLength(5);
  });

  test('with six in the room nobody is moved or dropped, and the match waits until one leaves', async () => {
    const w = new World();
    const host = await w.host();
    const guests = [];
    for (let n = 0; n < 5; n++) guests.push(await w.join(host.code, `P${n}`));
    await w.net.advance(300);
    const before = host.players.map((p) => p.team);
    const rules = { mode: 'lastlight' as const, durationSec: 1800, botSkill: 0.5 };
    for (const l of [host, ...guests]) w.seat(l);
    host.setOptions!(rules);
    host.start(rules);
    await w.net.advance(500);
    expect(host.players.map((p) => p.team)).toEqual(before);
    expect(w.players).toHaveLength(0);
    guests[4]!.leave();
    await w.net.advance(500);
    expect(host.players.map((p) => p.team)).toEqual([0, 0, 0, 0, 0]);
    host.start(rules);
    await w.net.advance(500);
    expect(w.players).toHaveLength(5);
  });

  test('nonsense from another machine changes nothing', async () => {
    const w = new World();
    const host = await w.host();
    const a = await w.join(host.code, 'Bo');
    const before = structuredClone(host.players);
    a.setSelf({ team: 7, cls: 'deathstar', ready: 'yes', isHost: true, pilotId: host.selfId } as never);
    w.net.peer(a.selfId)!.send(host.selfId, new Uint8Array([0, 200, 1, 2]), true);
    w.net.peer(a.selfId)!.send(host.selfId, control({ t: 'start', config: {} as never, order: [] }), true);
    await w.net.advance(10);
    expect(host.players).toEqual(before);
  });

  test('another game version is turned away', async () => {
    expect(PROTOCOL).toBe(13);
    for (const bad of [4, PROTOCOL + 1]) {
      const w = new World();
      const host = await w.host();
      const { transport } = await w.net.join(host.code);
      const got: string[] = [];
      transport.listen({ onJoin() {}, onLeave() {}, onMessage: (_, d) => got.push(new TextDecoder().decode(d)) });
      void transport.connect(host.selfId);
      await w.net.advance(10);
      transport.send(host.selfId, control({ t: 'hello', protocol: bad, name: 'Peer' }), true);
      await w.net.advance(10);
      expect(got.join()).toContain('different versions');
      expect(host.players).toHaveLength(1);
    }
  });

  test('another build of the same version may play, and the host logs it', async () => {
    const warned: string[] = [];
    const w = new World();
    w.deps.log = (text, warn) => warn && warned.push(text);
    w.deps.build = 'a21eff7';
    const host = await w.host();
    const join = async (name: string, build: string): Promise<void> => {
      const { transport } = await w.net.join(host.code);
      void transport.connect(host.selfId);
      await w.net.advance(10);
      transport.send(host.selfId, control({ t: 'hello', protocol: PROTOCOL, name, build }), true);
      await w.net.advance(10);
    };
    // The same commit, shortened less by a larger clone.
    await join('Bo', 'a21eff7d0');
    expect(warned).toEqual([]);
    await join('Cy', '61acd47');
    expect(warned).toEqual(['build mismatch: player p3 has 61acd47, this game is a21eff7']);
    expect(host.players.map((p) => p.name)).toEqual(['Host', 'Bo', 'Cy']);
  });

  test('only the host starts; everyone gets the same match; nobody joins late', async () => {
    const w = new World({ latency: 20 });
    const host = await w.host();
    const a = await w.join(host.code, 'Bo');
    const roles: string[] = [];
    for (const l of [host, a]) l.onStart((s) => roles.push(s.role));
    a.start({ durationSec: 60, botSkill: 0 });
    await w.net.advance(200);
    expect(roles).toEqual([]);
    host.start({ durationSec: 60, botSkill: 0, mode: 'dogfight' });
    await w.net.advance(200);
    expect(roles).toEqual(['host', 'client']);
    await expect(w.join(host.code, 'Late')).rejects.toThrow('already started');
  });

  test('a guest is told when the host is not in the room, before or during the call', async () => {
    const w = new World({ latency: 100 });
    const host = await w.host();
    const during = w.join(host.code, 'Bo');
    during.catch(() => {});
    w.net.kill(host.selfId, { signalLag: 50 });
    await expect(during).rejects.toThrow('host is not in that room');
    await expect(w.join(host.code, 'Cy')).rejects.toThrow('host is not in that room');
  });

  test('a host that is there but out of reach gives the network message', async () => {
    const w = new World({ latency: 30 });
    const host = await w.host();
    w.net.pause('p1', 'p2', Infinity);
    const joining = w.join(host.code, 'Bo');
    joining.catch(() => {});
    await w.net.advance(16_000);
    await expect(joining).rejects.toThrow('Cannot connect to that player');
  });

  test('a client hears when the host closes the room; the host just loses a player', async () => {
    const w = new World();
    const host = await w.host();
    const a = await w.join(host.code, 'Bo');
    const b = await w.join(host.code, 'Cy');
    b.leave();
    await w.net.advance(10);
    expect(host.players.map((p) => p.name)).toEqual(['Host', 'Bo']);
    const errors: string[] = [];
    a.onError((m) => errors.push(m));
    host.leave();
    await w.net.advance(10);
    expect(errors).toEqual(['The host closed the room.']);
  });
});

test('room codes', () => {
  for (let n = 0; n < 100; n++) expect(newCode()).toMatch(CODE_PATTERN);
  expect(parseCode(' kx7 m2q ')).toBe('KX7M2Q');
  expect(parseCode(showCode('KX7M2Q'))).toBe('KX7M2Q');
  for (const bad of ['', 'KX7', 'KX7-M2Q9', 'KX7-M20']) expect(() => parseCode(bad)).toThrow('room code');
});
