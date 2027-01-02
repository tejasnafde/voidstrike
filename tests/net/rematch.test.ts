import { describe, expect, test } from 'vitest';
import type { Lobby } from '../../src/shared/types';
import { type Player, World } from './harness';

/** A short match of this many clients, played to its end screen. */
async function ended(clients: number): Promise<World> {
  const w = new World({ latency: 30, jitter: 10, loss: 0.05 });
  await w.start(clients, 2);
  await w.run(3);
  for (const p of w.players) expect(p.frame.state.phase).toBe('ended');
  return w;
}
const back = (p: Player): Lobby => {
  p.asleep = true;
  return p.session.backToLobby!()!;
};
const ids = (l: Lobby): string[] => l.players.map((p) => p.pilotId).sort();

describe('rematch', () => {
  test('everyone goes back to the same room with side and ship kept, and the host launches again', async () => {
    const w = new World({ latency: 30 });
    const room = await w.host('Ada');
    const guests = [await w.join(room.code, 'Bo'), await w.join(room.code, 'Cy')];
    guests[0]!.setSelf({ cls: 'bomber', team: 0 });
    guests[1]!.setSelf({ cls: 'interceptor', team: 1 });
    for (const l of [room, ...guests]) w.seat(l);
    await w.run(0.5);
    room.start({ durationSec: 2, botSkill: 0.5 });
    await w.run(3.5);
    const first = [...w.players];
    const seats = room.players.map(({ pilotId, name, team, cls }) => ({ pilotId, name, team, cls }));

    // The guests are faster than the host.
    const [a, b] = [back(w.players[1]!), back(w.players[2]!)];
    expect([a.waitingFor, a.isHost, ids(a)]).toEqual(['Ada', false, ['p2']]);
    a.setSelf({ ready: true });
    await w.run(3);
    expect(a.waitingFor).toBe('Ada');
    const host = back(w.players[0]!);
    expect([host.isHost, host.code]).toEqual([true, room.code]);
    await w.run(2);
    for (const l of [host, a, b]) {
      expect(l.waitingFor).toBeNull();
      expect([...l.players].sort((x, y) => x.pilotId.localeCompare(y.pilotId))).toMatchObject(seats);
      expect(l.players.find((p) => p.pilotId === 'p2')!.ready).toBe(true);
      expect(l.players.filter((p) => p.isHost).map((p) => p.pilotId)).toEqual(['p1']);
    }

    for (const l of [host, a, b]) w.seat(l);
    host.start({ durationSec: 60, botSkill: 0.5 });
    await w.run(3);
    const second = w.players.slice(first.length);
    expect(second.map((p) => p.session.role).sort()).toEqual(['client', 'client', 'host']);
    for (const p of second) expect(p.frame.state).toMatchObject({ phase: 'battle' });
    // A seat to go back to is saved for this match too.
    expect(w.saved.get('p3')).not.toBeNull();
  });

  test('one guest leaves between the matches, and a new player comes in with the code', async () => {
    const w = await ended(2);
    const [h, a, b] = w.players as [Player, Player, Player];
    b.asleep = true;
    b.session.dispose();
    const host = back(h);
    const guest = back(a);
    await w.run(2);
    expect(ids(host)).toEqual(['p1', 'p2']);
    const late = await w.join(host.code, 'Late');
    await w.run(1);
    for (const l of [host, guest, late]) expect(ids(l)).toEqual(['p1', 'p2', 'p4']);
    for (const l of [host, guest, late]) w.seat(l);
    host.start({ durationSec: 60, botSkill: 0.5 });
    await w.run(3);
    expect(w.players.slice(3)).toHaveLength(3);
    for (const p of w.players.slice(3)) expect(p.frame.state.ships.filter((s) => s.pilotId !== null)).toHaveLength(3);
    await expect(w.join(host.code, 'Too late')).rejects.toThrow('already started');
  });

  test('the host leaves on the end screen: the next one hosts, and newcomers find the way there', async () => {
    const w = await ended(2);
    const [h, a, b] = w.players as [Player, Player, Player];
    h.asleep = true;
    h.session.dispose();
    await w.run(1);
    const second = back(b);
    expect(second.waitingFor).toBe('Client 1');
    await w.run(4);
    const first = back(a);
    expect(first.isHost).toBe(true);
    await w.run(2);
    for (const l of [first, second]) expect(ids(l)).toEqual(['p2', 'p3']);
    const late = await w.join(first.code, 'Late');
    await w.run(1);
    expect(ids(late)).toEqual(['p2', 'p3', 'p4']);
  });

  test('the host leaves while the others wait for it in the lobby', async () => {
    const w = await ended(2);
    const [h, a, b] = w.players as [Player, Player, Player];
    const lobbies = [back(a), back(b)];
    await w.run(2);
    h.asleep = true;
    h.session.dispose();
    await w.run(4);
    expect(lobbies.map((l) => [l.isHost, l.waitingFor, ids(l)])).toEqual([[true, null, ['p2', 'p3']], [false, null, ['p2', 'p3']]]);
  });

  test('who stays on the end screen is not pulled into the next match, and hears why when it comes back', async () => {
    const w = await ended(2);
    const [h, a, b] = w.players as [Player, Player, Player];
    const host = back(h);
    const guest = back(a);
    // At once, while the old links still carry everything.
    await w.run(1.2);
    for (const l of [host, guest]) w.seat(l);
    host.start({ durationSec: 60, botSkill: 0.5 });
    await w.run(6);
    expect(b.frame.state.phase).toBe('ended');
    expect(b.session.notice ?? null).toBeNull();
    expect(w.players.slice(3).map((p) => p.frame.state.phase)).toEqual(['battle', 'battle']);
    const errors: string[] = [];
    back(b).onError((m) => errors.push(m));
    await w.run(3);
    expect(errors).toEqual(['That match has already started.']);
  });

  test('a player who was thrown out of the match finds the lobby with the same code', async () => {
    const w = new World({ latency: 30 });
    await w.start(2, 4);
    const [h, a, b] = w.players as [Player, Player, Player];
    await w.run(1);
    const saved = w.saved.get(b.id)!;
    w.kill(b);
    await w.run(4);
    const host = back(h);
    back(a);
    await w.run(2);
    const lobby = await w.join(saved.code, 'Back', saved);
    expect(lobby.players.map((p) => p.name).sort()).toEqual(['Back', 'Client 1', 'Host']);
    expect(ids(host)).toHaveLength(3);
  });
});
