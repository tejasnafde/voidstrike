import { describe, expect, test } from 'vitest';
import { type Control, KIND, control, packet, readControl } from '../../src/net/protocol';
import { type Player, World } from './harness';

const seat = { shipId: 0, pilotId: 'p1', name: 'Ada' };
const player = { pilotId: 'p1', name: 'Ada', team: 0, cls: 'fighter' } as const;
const lobbyPlayer = { ...player, isHost: true, ready: false };
const options = { mode: 'fleet', durationSec: 300, botSkill: 0.5 } as const;
const config = { seed: 1, durationSec: 300, botSkill: 0.5, players: [player] };

const GOOD: { [T in Control['t']]: Extract<Control, { t: T }>[] } = {
  hello: [{ t: 'hello', protocol: 1, name: 'Ada' }],
  set: [{ t: 'set', patch: {} }, { t: 'set', patch: { ready: true } }],
  reject: [{ t: 'reject', reason: 'full' }],
  lobby: [{ t: 'lobby', players: [lobbyPlayer] }, { t: 'lobby', players: [], options: { ...options, killLimit: 20 } }],
  start: [{ t: 'start', config, order: ['p1'] }, { t: 'start', config: { ...config, mode: 'dogfight', killLimit: 5 }, order: ['p1', 'p2'] }],
  roster: [{ t: 'roster', order: ['p1'], seats: [seat, { ...seat, shipId: 9, pilotId: null }] }],
  resume: [{ t: 'resume', tick: 7, order: ['p1'], seats: [seat] }],
  minds: [{ t: 'minds', bots: [] }, { t: 'minds', bots: [], stats: Array.from({ length: 10 }, () => ({ shipDamage: 1.5, flagshipDamage: 0, generators: 0, missileHits: 0, bestStreak: 0, streak: 0 })) }],
  'host-alive': [{ t: 'host-alive' }],
  rejoin: [{ t: 'rejoin' }],
  match: [{ t: 'match', config, order: ['p1'], seats: [seat] }],
  moved: [{ t: 'moved' }],
  loading: [{ t: 'loading', ready: [] }, { t: 'loading', ready: ['p1', 'p2'] }],
  ready: [{ t: 'ready' }],
  back: [{ t: 'back', protocol: 8 }],
  host: [{ t: 'host', id: 'p1' }],
};

const BAD: object[] = [
  {}, { t: 5 }, { t: 'nonsense' }, { t: 'constructor' }, { t: '__proto__' },
  { t: 'hello', name: 'Ada' }, { t: 'hello', protocol: '6', name: 'Ada' }, { t: 'hello', protocol: 6 },
  { t: 'hello', protocol: 6, name: 'Ada', patch: 5 }, { t: 'minds', bots: [], stats: [] }, { t: 'minds', bots: [], stats: Array.from({ length: 10 }, () => ({ shipDamage: 'x' })) },
  { t: 'set' }, { t: 'set', patch: null }, { t: 'set', patch: 5 }, { t: 'set', patch: [] },
  { t: 'reject' }, { t: 'reject', reason: {} },
  { t: 'lobby' }, { t: 'lobby', players: 5 }, { t: 'lobby', players: [null] }, { t: 'lobby', players: [{ ...lobbyPlayer, cls: 'deathstar' }] },
  { t: 'lobby', players: Array.from({ length: 11 }, () => lobbyPlayer) }, { t: 'lobby', players: [], options: { ...options, mode: 'x' } }, { t: 'lobby', players: [], options: null },
  { t: 'start', order: ['p1'] }, { t: 'start', config }, { t: 'start', config, order: [] }, { t: 'start', config, order: ['p1', 'p1'] },
  { t: 'start', config: { ...config, players: [] }, order: ['p1'] }, { t: 'start', config: { ...config, durationSec: null }, order: ['p1'] }, { t: 'start', config: { ...config, players: [{ ...player, team: 2 }] }, order: ['p1'] },
  { t: 'roster', seats: [seat] }, { t: 'roster', order: 'p1', seats: [seat] }, { t: 'roster', order: [1], seats: [seat] }, { t: 'roster', order: ['p1'] },
  { t: 'roster', order: ['p1'], seats: [{ ...seat, shipId: 10 }] }, { t: 'roster', order: ['p1'], seats: [{ ...seat, pilotId: 5 }] }, { t: 'roster', order: ['p1'], seats: [null] },
  { t: 'resume', order: ['p1'], seats: [seat] }, { t: 'resume', tick: -1, order: ['p1'], seats: [seat] }, { t: 'resume', tick: 7, seats: [seat] },
  { t: 'match', order: ['p1'], seats: [seat] }, { t: 'match', config, seats: [seat] }, { t: 'match', config, order: ['p1'] }, { t: 'match', config: { ...config, players: [] }, order: ['p1'], seats: [seat] },
  { t: 'loading' }, { t: 'loading', ready: 'p1' }, { t: 'loading', ready: [1] },
  { t: 'back' }, { t: 'back', protocol: '8' }, { t: 'host' }, { t: 'host', id: 5 },
];

describe('control messages', () => {
  test('every good one is read as sent', () => {
    for (const msg of Object.values(GOOD).flat()) expect(readControl(control(msg))).toEqual(msg);
  });

  test('damaged ones are dropped', () => {
    for (const msg of BAD) expect(readControl(control(msg as Control)), JSON.stringify(msg)).toBeNull();
    for (const text of ['', '{', 'null', '5', '[]', '"roster"']) expect(readControl(packet(KIND.control, (o) => o.text(text))), text).toBeNull();
  });

  test('a host that sends damaged messages and leaves is still replaced', async () => {
    const w = new World({ latency: 40 });
    await w.start(2);
    const [host, a, b] = w.players as [Player, Player, Player];
    await w.run(1);
    for (const bad of BAD) w.net.peer(host.id)!.send(null, control(bad as Control), true);
    await w.run(1);
    expect(w.log.filter((l) => l.includes('damaged control message'))).toEqual(['damaged control message from p1 dropped', 'damaged control message from p1 dropped']);
    w.kill(host);
    await w.run(5);
    expect([a, b].map((p) => p.session.role)).toEqual(['host', 'client']);
    expect([a, b].map((p) => p.session.notice)).toEqual([null, null]);
  });

  test('a start that names someone else as host is not followed', async () => {
    const w = new World();
    const host = await w.host();
    const a = await w.join(host.code, 'Bo');
    let started = false;
    a.onStart(() => (started = true));
    w.net.peer(host.selfId)!.send(a.selfId, control({ t: 'start', config, order: [a.selfId, host.selfId] }), true);
    await w.net.advance(10);
    expect(started).toBe(false);
  });
});
