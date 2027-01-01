import { describe, expect, test } from 'vitest';
import type { ShipState, SimEvent, Vec3 } from '../../src/shared/types';
import { InputQueue } from '../../src/net/host';
import { createOfflineSession } from '../../src/net/session';
import { SCORE_EVERY, createFakeSim } from './fake-sim';
import { type Player, World, input } from './harness';

const dist = (a: Vec3, b: Vec3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const own = (p: Player): ShipState => p.frame.state.ships.find((s) => s.id === p.session.localShipId)!;
const BAD = { latency: 60, jitter: 40, loss: 0.1, repeat: 0.05 };

describe('client and host', () => {
  test('a client converges to the host under latency, jitter and loss', async () => {
    const w = new World(BAD);
    await w.start(1);
    const [host, client] = w.players as [Player, Player];
    client.steer = (t) => input({ yaw: Math.sin(t * 2), throttle: 0.5 + 0.5 * Math.sin(t) });
    let worstStep = 0;
    let last: Vec3 | null = null;
    await w.run(1);
    await w.run(10, () => {
      const pos = own(client).pos;
      if (last) worstStep = Math.max(worstStep, dist(pos, last));
      last = [...pos];
    });
    expect(client.session.role).toBe('client');
    // Top speed is 190 m/s, 3.2 m a frame: corrections must not show as jumps.
    expect(worstStep).toBeLessThan(8);
    expect(client.session.pingMs).toBeGreaterThan(110);
    expect(client.session.pingMs).toBeLessThan(220);
    expect(client.session.remoteDelaySec).toBeGreaterThan(0.1);
    expect(client.session.remoteDelaySec).toBeLessThan(0.45);

    // Fly straight, so both sides settle on one line, then compare where the ship is.
    client.steer = () => input({ throttle: 0 });
    await w.run(3);
    const real = host.frame.state.ships.find((s) => s.id === client.session.localShipId)!;
    const ahead = dist(own(client).pos, real.pos);
    // The client is ahead by about half a round trip: at 60 m/s that is a few metres.
    expect(ahead).toBeLessThan(15);
    const dir = [real.vel[0] / 60, real.vel[1] / 60, real.vel[2] / 60] as Vec3;
    const d = [0, 1, 2].map((k) => own(client).pos[k]! - real.pos[k]!) as Vec3;
    const along = d[0] * dir[0] + d[1] * dir[1] + d[2] * dir[2];
    expect(along).toBeGreaterThan(0);
    expect(Math.hypot(d[0] - dir[0] * along, d[1] - dir[1] * along, d[2] - dir[2] * along)).toBeLessThan(0.1);
  });

  test('on a clean link prediction needs no correction', async () => {
    const w = new World({ latency: 50 });
    await w.start(1);
    const client = w.players[1]!;
    client.steer = (t) => input({ yaw: Math.sin(t * 2), throttle: 0.7 });
    await w.run(2);
    let worst = 0;
    let last: Vec3 | null = null;
    await w.run(4, () => {
      const s = own(client);
      if (last) worst = Math.max(worst, Math.abs(dist(s.pos, last) - (60 + 0.7 * 130) / 60));
      last = [...s.pos];
    });
    expect(worst).toBeLessThan(0.15);
  });

  test('other ships move smoothly, a little in the past', async () => {
    const w = new World(BAD);
    await w.start(1);
    const [host, client] = w.players as [Player, Player];
    const trail: Vec3[] = [];
    let worst = 0;
    let last: Vec3 | null = null;
    await w.run(1.5);
    await w.run(6, () => {
      trail.push([...host.frame.state.ships[3]!.pos]);
      const seen = client.frame.state.ships[3]!.pos;
      expect(Math.min(...trail.map((p) => dist(p, seen))) < 3 || trail.length < 30).toBe(true);
      if (last) worst = Math.max(worst, dist(seen, last));
      last = [...seen];
    });
    expect(worst).toBeLessThan(6);
  });

  test('own shots show at once and keep one id', async () => {
    const w = new World({ latency: 80 });
    await w.start(1);
    const client = w.players[1]!;
    await w.run(1);
    client.events.length = 0;
    client.steer = () => input({ firePrimary: true });
    await w.run(3 / 60);
    const me = client.session.localShipId;
    expect(client.events.filter((e) => e.type === 'fire' && e.ownerId === me)).toHaveLength(1);
    const mine = (): number[] => client.frame.state.projectiles.filter((p) => p.ownerId === me).map((p) => p.id);
    const [id] = mine();
    expect(id).toBeDefined();
    client.steer = () => input();
    await w.run(0.5);
    expect(mine()).toEqual([id]);
    await w.run(1.5);
    expect(mine()).toEqual([]);
    expect(client.events.filter((e) => e.type === 'fire' && e.ownerId === me)).toHaveLength(1);
  });

  test('events are neither lost nor doubled', async () => {
    const w = new World({ latency: 60, jitter: 60, loss: 0.2, repeat: 0.2 });
    await w.start(2);
    const [host, a, b] = w.players as [Player, Player, Player];
    for (const p of w.players) p.steer = (t) => input({ firePrimary: Math.sin(t * 3) > 0, evade: Math.sin(t) > 0.9 ? 1 : 0 });
    await w.run(8);
    // Nothing more from the host, but what it already sent still lands.
    w.kill(host, { silent: true });
    for (let n = 0; n < 40; n++) {
      await w.net.advance(16);
      for (const p of [a, b]) p.events.push(...p.session.update(0.016, input()).events);
    }
    for (const p of [a, b]) {
      const me = p.session.localShipId;
      // Own lasers and rolls are predicted; everything else must match the host exactly.
      const others = (list: SimEvent[]): string[] =>
        list
          .filter((e) => !(e.type === 'fire' && e.kind === 'laser' && e.ownerId === me) && !(e.type === 'evade' && e.shipId === me))
          .map((e) => ('ownerId' in e ? `${e.type} ${e.ownerId} ${e.kind} ${e.pos.map(Math.round).join()}` : e.type === 'kill' ? `kill ${e.victimId}` : e.type))
          .sort();
      const want = others(host.events);
      const got = others(p.events);
      expect(want.length).toBeGreaterThan(200);
      expect(got.length).toBe(want.length);
      expect(got.filter((e) => e.startsWith('kill'))).toEqual(want.filter((e) => e.startsWith('kill')));
    }
  });

  test('a player who leaves is replaced by a bot', async () => {
    const w = new World({ latency: 30 });
    await w.start(2);
    const [host, a, b] = w.players as [Player, Player, Player];
    await w.run(1);
    const ship = b.session.localShipId!;
    b.asleep = true;
    b.session.dispose();
    await w.run(1);
    for (const p of [host, a]) expect(p.frame.state.ships[ship]).toMatchObject({ pilotId: null, name: `Bot ${ship}` });
    expect(host.session.role).toBe('host');
    expect(a.session.notice).toBeNull();
  });

  test('a hidden host window keeps the match running', async () => {
    const w = new World({ latency: 30 });
    await w.start(1);
    const [host, client] = w.players as [Player, Player];
    await w.run(1);
    const before = client.frame.state.tick;
    host.asleep = true;
    await w.run(5);
    expect(client.session.role).toBe('client');
    expect(client.frame.state.tick - before).toBeGreaterThan(280);
    host.asleep = false;
    await w.run(1);
    const t = client.frame.state.tick;
    await w.run(1);
    expect(Math.abs(client.frame.state.tick - t - 60)).toBeLessThan(6);
  });
});

describe('host migration', () => {
  test.each([
    ['its links close', { latency: 40, jitter: 20, loss: 0.05 }, {}],
    ['it goes silent', { latency: 40, jitter: 20, loss: 0.05 }, { silent: true }],
  ])('the match resumes with its scores when the host is killed and %s', async (_, quality, how) => {
    const w = new World(quality);
    await w.start(3);
    const [host, a, b, c] = w.players as [Player, Player, Player, Player];
    await w.run(8);
    const before = structuredClone(host.frame.state);
    const ids = [a, b, c].map((p) => p.session.localShipId);
    expect(before.score[0]).toBe(Math.floor(before.tick / SCORE_EVERY));
    expect(before.score[0]).toBeGreaterThan(3);
    w.kill(host, how);

    let sawNotice = false;
    // A silent host still looks signed in, so everyone first tries for 5 s to get back to it.
    await w.run('silent' in how ? 12 : 6, () => {
      if (b.session.notice?.text === 'Host left, resuming') sawNotice = true;
    });
    expect(sawNotice).toBe(true);
    expect([a, b, c].map((p) => p.session.role)).toEqual(['host', 'client', 'client']);
    expect([a, b, c].map((p) => p.session.localShipId)).toEqual(ids);
    await w.run(2);
    for (const p of [a, b, c]) {
      const s = p.frame.state;
      expect(p.session.notice).toBeNull();
      expect(s.tick).toBeGreaterThan(before.tick);
      // No kill was lost or counted twice: the fake sim scores exactly once per SCORE_EVERY ticks.
      expect(Math.abs(s.score[0] - s.tick / SCORE_EVERY)).toBeLessThanOrEqual(1.1);
      expect(s.score[0]).toBeGreaterThanOrEqual(before.score[0]);
      expect(s.ships[0]).toMatchObject({ pilotId: null, kills: s.score[0] });
    }
    // The new host really flies the others: steer one and see it turn there.
    const ship = b.session.localShipId!;
    const was = [...a.frame.state.ships[ship]!.rot];
    b.steer = () => input({ yaw: 1 });
    await w.run(1);
    expect(a.frame.state.ships[ship]!.rot[1]).not.toBeCloseTo(was[1]!, 1);
    expect(dist(own(b).pos, a.frame.state.ships[ship]!.pos)).toBeLessThan(40);
  });

  test('when the next in line died too, the one after takes over', async () => {
    const w = new World({ latency: 30 });
    await w.start(3);
    const [host, a, b, c] = w.players as [Player, Player, Player, Player];
    await w.run(3);
    w.kill(host);
    w.kill(a);
    await w.run(10);
    expect(b.session.role).toBe('host');
    expect(c.session.role).toBe('client');
    expect(c.session.notice).toBeNull();
    const t = c.frame.state.tick;
    await w.run(1);
    expect(c.frame.state.tick).toBeGreaterThan(t);
    expect(c.frame.state.ships.filter((s) => s.pilotId !== null)).toHaveLength(2);
  });

  test('two hosts lost one after the other', async () => {
    const w = new World({ latency: 30 });
    await w.start(2);
    const [host, a, b] = w.players as [Player, Player, Player];
    await w.run(3);
    w.kill(host);
    await w.run(5);
    w.kill(a);
    await w.run(5);
    expect(b.session.role).toBe('host');
    expect(b.session.notice).toBeNull();
    const s = b.frame.state;
    expect(s.score[0]).toBe(Math.floor(s.tick / SCORE_EVERY));
  });

  test('everyone sees a player who comes back during the change of host in its seat', async () => {
    const w = new World({ latency: 30 });
    await w.start(3);
    const [host, a, b, c] = w.players as [Player, Player, Player, Player];
    await w.run(2);
    const ship = c.session.localShipId!;
    // The old host gives c's ship to a bot, then dies while c is still trying to get back in.
    w.net.pause(c.id, host.id, Infinity);
    w.net.cut(c.id, host.id);
    await w.run(1);
    w.kill(host);
    await w.run(4);
    for (const p of [a, b, c]) expect(p.frame.state.ships[ship]).toMatchObject({ pilotId: c.id, name: 'Client 3' });
  });

  test('a client whose own link broke does not split the match', async () => {
    const w = new World({ latency: 30 });
    await w.start(3);
    const [host, a, b, c] = w.players as [Player, Player, Player, Player];
    await w.run(2);
    // Only the link between c and the host dies, for good.
    w.net.pause(c.id, host.id, Infinity);
    w.net.cut(c.id, host.id);
    await w.run(20);
    expect(c.session.notice).toEqual({ text: 'Connection lost', fatal: true });
    expect([host, a, b].map((p) => p.session.role)).toEqual(['host', 'client', 'client']);
    expect(host.frame.state.ships.filter((s) => s.pilotId !== null)).toHaveLength(3);
  });

  /** Both still fly in one match, each in the ship it started with. */
  const together = async (w: World, host: Player, others: Player[]): Promise<void> => {
    expect(host.session.role).toBe('host');
    const ids = new Set([host, ...others].map((p) => p.session.localShipId));
    expect(ids.size).toBe(others.length + 1);
    for (const p of [host, ...others]) {
      expect(p.session.notice).toBeNull();
      for (const q of [host, ...others]) expect(p.frame.state.ships[q.session.localShipId!]!.pilotId).toBe(q.id);
    }
    for (const p of others) expect(p.session.role).toBe('client');
    const from = others.map((p) => p.frame.state.tick);
    await w.run(1);
    others.forEach((p, n) => {
      expect(p.frame.state.tick - from[n]!).toBeGreaterThan(50);
      expect(Math.abs(p.frame.state.tick - host.frame.state.tick)).toBeLessThan(30);
    });
    // Nobody built a sim to take over with.
    expect(w.sims).toHaveLength(others.length + 1);
  };

  test.each([1, 4, 6])('two players: a link that breaks for %i s leaves both in one match', async (sec) => {
    const w = new World({ latency: 40, jitter: 20 });
    await w.start(1);
    const [host, a] = w.players as [Player, Player];
    await w.run(2);
    w.net.pause(host.id, a.id, sec * 1000);
    const notices = new Set<string>();
    await w.run(sec + 3, () => a.session.notice && notices.add(a.session.notice.text));
    expect([...notices]).toEqual(sec > 3 ? ['Connection interrupted, reconnecting'] : []);
    await together(w, host, [a]);
  });

  test('two players: a link that closes on both ends is opened again', async () => {
    const w = new World({ latency: 40 });
    await w.start(1);
    const [host, a] = w.players as [Player, Player];
    await w.run(2);
    w.net.cut(host.id, a.id);
    await w.run(3);
    await together(w, host, [a]);
  });

  test('two players: a link that stays broken ends in a clear message, not in a match against bots', async () => {
    const w = new World({ latency: 40 });
    await w.start(1);
    const [host, a] = w.players as [Player, Player];
    await w.run(2);
    w.net.pause(host.id, a.id, Infinity);
    await w.run(10);
    expect(a.session.notice).toEqual({ text: 'Connection lost', fatal: true });
    expect(host.session.role).toBe('host');
  });

  test.each([0, 1500])('two players: when the host really leaves, the guest takes over (room told %i ms later)', async (signalLag) => {
    const w = new World({ latency: 40 });
    await w.start(1);
    const [host, a] = w.players as [Player, Player];
    await w.run(3);
    const { tick } = host.frame.state;
    w.kill(host, { signalLag });
    await w.run(3);
    expect(a.session.role).toBe('host');
    expect(a.session.notice).toBeNull();
    expect(a.frame.state.tick).toBeGreaterThan(tick + 30);
    expect(a.frame.state.ships.filter((s) => s.pilotId !== null)).toHaveLength(1);
  });

  test.each([6, 12])('a host whose first match frame takes %i s keeps its guests', async (sec) => {
    const w = new World({ latency: 40 });
    await w.start(2);
    const [host, a, b] = w.players as [Player, Player, Player];
    w.net.freeze(host.id, sec * 1000);
    let noticed = false;
    await w.run(sec + 1, () => (noticed ||= !!a.session.notice || !!b.session.notice));
    expect(noticed).toBe(false);
    await together(w, host, [a, b]);
  });

  test('a host that never sends a snapshot is given up in the end', async () => {
    const w = new World({ latency: 40 });
    await w.start(1);
    const [host, a] = w.players as [Player, Player];
    w.kill(host, { silent: true });
    await w.run(14);
    expect(a.session.notice).toBeNull();
    await w.run(7);
    expect(a.session.notice).toEqual({ text: 'Connection lost', fatal: true });
  });

  test('a guest that hangs for 8 s does not blame the host', async () => {
    const w = new World({ latency: 40 });
    await w.start(1);
    const [host, a] = w.players as [Player, Player];
    await w.run(2);
    w.net.freeze(a.id, 8000);
    await w.run(7.9);
    // Its first frame runs before the packets that came meanwhile are read.
    expect(w.net.frozen(a.id)).toBe(true);
    a.session.update(8, input());
    expect(a.session.notice).toBeNull();
    let noticed = false;
    await w.run(2, () => (noticed ||= !!a.session.notice));
    expect(noticed).toBe(false);
    await together(w, host, [a]);
  });

  test('two guests who cannot reach each other do not end up in two matches', async () => {
    const w = new World({ latency: 40 });
    await w.start(2);
    const [host, a, b] = w.players as [Player, Player, Player];
    await w.run(2);
    w.net.pause(a.id, b.id, Infinity);
    w.kill(host);
    await w.run(20);
    expect(a.session.role).toBe('host');
    expect(a.session.notice).toBeNull();
    expect(b.session.notice).toEqual({ text: 'Connection lost', fatal: true });
  });

  test('on the end screen a lost host changes nothing', async () => {
    const w = new World({ latency: 40 });
    await w.start(1, 2);
    const [host, a] = w.players as [Player, Player];
    await w.run(4);
    expect(a.frame.state.phase).toBe('ended');
    w.kill(host, { silent: true });
    await w.run(5);
    expect(a.session.notice).toBeNull();
    expect(a.frame.state.phase).toBe('ended');
  });
});

describe('input queue', () => {
  const cmd = (seq: number, patch = {}) => input({ seq, ...patch });

  test('orders, drops repeats and never goes back', () => {
    const q = new InputQueue();
    q.push([cmd(2), cmd(1)]);
    q.push([cmd(1), cmd(2), cmd(3)]);
    expect([q.take()?.seq, q.take()?.seq, q.take()?.seq, q.take()]).toEqual([1, 2, 3, undefined]);
    q.push([cmd(2), cmd(4)]);
    expect(q.take()?.seq).toBe(4);
  });

  test('works off a backlog without losing a tap', () => {
    const q = new InputQueue();
    let evades = 0;
    q.push(Array.from({ length: 10 }, (_, n) => cmd(n + 1)));
    for (let seq = 11; seq < 1200; seq++) {
      q.push([cmd(seq, { evade: seq % 50 === 0 ? 1 : 0 })]);
      if (q.take()?.evade) evades++;
    }
    let left = 0;
    while (q.take()) left++;
    expect(left).toBeLessThanOrEqual(2);
    expect(evades).toBe(23);
  });
});

test('offline: motion is even between ticks and a tap between two ticks counts', () => {
  const s = createOfflineSession(
    { seed: 1, durationSec: 60, botSkill: 0.5, players: [{ pilotId: 'local', name: 'Me', team: 0, cls: 'fighter' }] },
    { createSim: createFakeSim },
  );
  expect(s.role).toBe('offline');
  expect(s.update(1, input()).state.tick).toBe(0);
  s.markReady?.();
  expect(s.loading).toBeNull();
  const events: SimEvent[] = [];
  const steps: number[] = [];
  let last: Vec3 | null = null;
  for (let n = 0; n < 144; n++) {
    const f = s.update(1 / 144, input({ evade: n === 70 ? 1 : 0 }));
    events.push(...f.events);
    const pos = f.state.ships[0]!.pos;
    if (last && n > 20) steps.push(dist(pos, last));
    last = [...pos];
  }
  expect(events.filter((e) => e.type === 'evade' && e.shipId === 0)).toHaveLength(1);
  expect(Math.max(...steps) / Math.min(...steps)).toBeLessThan(1.05);
});
