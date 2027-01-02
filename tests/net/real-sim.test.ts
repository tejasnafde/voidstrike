import { expect, test } from 'vitest';
import { LAST_LIGHT } from '../../src/shared/constants';
import type { ShipState, Vec3, WorldState } from '../../src/shared/types';
import { createSim } from '../../src/sim';
import type { BotBrain } from '../../src/sim/bots';
import { minds, readControl } from '../../src/net/protocol';
import { SnapshotDecoder, SnapshotEncoder } from '../../src/net/snapshot';
import { type Player, World, input } from './harness';

// The same netcode on the real sim: what the fake one cannot show.

const dist = (a: Vec3, b: Vec3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** Distance from p to the line between a and b. */
function offPath(p: Vec3, a: Vec3, b: Vec3): number {
  const ab: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const l2 = ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2;
  const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * ab[0] + (p[1] - a[1]) * ab[1] + (p[2] - a[2]) * ab[2]) / l2));
  return dist(p, [a[0] + ab[0] * t, a[1] + ab[1] * t, a[2] + ab[2] * t]);
}

const dogfighter = (phase: number) => (t: number) =>
  input({
    pitch: Math.sin(t * 0.7 + phase) * 0.6,
    yaw: Math.sin(t * 1.3 + phase) * 0.7,
    roll: Math.sin(t * 0.9) * 0.5,
    throttle: 0.7 + 0.3 * Math.sin(t * 0.5),
    boost: Math.sin(t + phase) > 0.6,
    brake: Math.sin(t + phase) < -0.9,
    firePrimary: Math.sin(t * 2) > 0,
    evade: Math.sin(t * 1.1 + phase) > 0.97 ? 1 : 0,
  });

test('prediction on the real sim stays close to the host under latency, jitter and loss', async () => {
  const w = new World({ latency: 60, jitter: 40, loss: 0.1, repeat: 0.05 }, 3, createSim);
  await w.start(2);
  const client = w.players[1]!;
  w.players.forEach((p, n) => (p.steer = dogfighter(n)));
  const id = client.session.localShipId!;
  /** Where the host really had the ship after each of the client's inputs. */
  const truth = new Map<number, ShipState>();
  const shown: ShipState[] = [];
  await w.run(6);
  await w.run(25, () => {
    const real = w.sims[0]!.state.ships[id]!;
    if (real.lastInput) truth.set(real.lastInput.seq, structuredClone(real));
    shown.push(structuredClone(client.frame.state.ships[id]!));
  });
  const errors: number[] = [];
  for (const s of shown) {
    const seq = s.lastInput?.seq ?? -1;
    const a = truth.get(seq - 1);
    const b = truth.get(seq);
    if (a?.alive && b?.alive && s.alive && dist(a.pos, b.pos) < 20) errors.push(offPath(s.pos, a.pos, b.pos));
  }
  errors.sort((x, y) => x - y);
  const at = (q: number): number => errors[Math.floor((errors.length - 1) * q)]!;
  console.log(`prediction error in m over ${errors.length} frames: median ${at(0.5).toFixed(3)}, p99 ${at(0.99).toFixed(2)}, max ${at(1).toFixed(2)}`);
  expect(errors.length).toBeGreaterThan(600);
  expect(at(0.5)).toBeLessThan(0.5);
  expect(at(0.99)).toBeLessThan(8);
}, 60_000);

test('a takeover on the real sim goes on from the state the old host had', async () => {
  const w = new World({ latency: 40, jitter: 20, loss: 0.05 }, 3, createSim);
  await w.start(2);
  const [host, a, b] = w.players as [Player, Player, Player];
  w.players.forEach((p, n) => (p.steer = dogfighter(n)));
  const old = w.sims[0]!;
  const past = new Map<number, WorldState>();
  const record = (): void => void past.set(old.state.tick, old.snapshot());
  for (let n = 0; n < 90 && old.state.score[0] + old.state.score[1] === 0; n++) await w.run(1, record);
  await w.run(1, record);
  expect(old.state.score[0] + old.state.score[1]).toBeGreaterThan(0);
  const hostShip = host.session.localShipId!;
  w.kill(host);

  let taken: WorldState | null = null;
  await w.run(4, () => {
    if (!taken && a.session.role === 'host') taken = w.sims.at(-1)!.snapshot();
  });
  const got = taken as WorldState | null;
  if (!got) throw new Error('nobody took over');
  const want = past.get(got.tick)!;
  expect(old.state.tick - got.tick).toBeLessThan(15);
  expect(got.score).toEqual(want.score);
  expect(got.rng).toBe(want.rng);
  expect(got.nextProjectileId).toBe(want.nextProjectileId);
  expect(got.projectiles.map((p) => p.id).sort()).toEqual(want.projectiles.map((p) => p.id).sort());
  for (const s of want.ships) {
    const g = got.ships[s.id]!;
    expect(dist(g.pos, s.pos)).toBeLessThan(0.01);
    expect(dist(g.vel, s.vel)).toBeLessThan(0.05);
    expect(g).toMatchObject({ kills: s.kills, deaths: s.deaths, alive: s.alive, cls: s.cls, missiles: s.missiles });
  }
  want.capitals.forEach((c, n) => expect(Math.abs(c.hull - got.capitals[n]!.hull)).toBeLessThan(0.01));

  // Brains are the ones the old host had at most 2 seconds before, each still in its own life.
  const brains = got.bots as (BotBrain | null)[];
  const now = want.bots as (BotBrain | null)[];
  expect(brains[hostShip]).toBeNull();
  expect(brains.filter(Boolean).length).toBeGreaterThan(5);
  brains.forEach((m, id) => {
    if (m) expect(m.nerve, `nerve of bot ${id}`).toBeCloseTo(now[id]!.nerve, 3);
  });

  expect([a, b].map((p) => p.session.role)).toEqual(['host', 'client']);
  expect(b.session.notice).toBeNull();
  expect(b.frame.state.tick).toBeGreaterThan(got.tick + 60);
  for (const k of [0, 1] as const) expect(b.frame.state.score[k]).toBeGreaterThanOrEqual(want.score[k]);
}, 60_000);

test('a respawned bot does not get the brain of its last life', async () => {
  const w = new World({ latency: 40 }, 3, createSim);
  await w.start(1);
  const [host, a] = w.players as [Player, Player];
  const old = w.sims[0]!;
  await w.run(9);
  // Just after the periodic message, so the next one is almost 2 seconds away.
  while (old.state.tick % 120 !== 10) await w.run(1 / 60);
  const bot = old.state.ships.find((s) => s.pilotId === null && s.alive)!;
  const before = (old.state.bots as BotBrain[])[bot.id]!.nerve;
  Object.assign(bot, { alive: false, respawnIn: 0.1 });
  await w.run(0.5);
  const after = (old.state.bots as BotBrain[])[bot.id]!.nerve;
  expect(after).not.toBeCloseTo(before, 3);
  w.kill(host);
  while (a.session.role !== 'host') await w.run(1 / 60);
  const brain = (w.sims.at(-1)!.state.bots as (BotBrain | null)[])[bot.id];
  expect(brain?.nerve ?? null).not.toBeCloseTo(before, 3);
}, 60_000);

test('real snapshot size with bots', () => {
  const sim = createSim({ seed: 5, durationSec: 300, botSkill: 0.7, players: [0, 1].map((n) => ({ pilotId: `p${n}`, name: 'P', team: n as 0 | 1, cls: 'fighter' as const })) });
  const template = sim.snapshot();
  const enc = new SnapshotEncoder(template);
  const dec = new SnapshotDecoder(template);
  const sizes: number[] = [];
  const mindSizes: number[] = [];
  let added = 0;
  let spawns = 0;
  for (let tick = 1; tick <= 3600; tick++) {
    const spawned = sim.step(new Map()).some((e) => e.type === 'spawn');
    enc.observe(sim.state);
    if (tick > 600 && (spawned || tick % 120 === 0)) {
      if (spawned) spawns++;
      const bytes = minds(sim.state.bots);
      mindSizes.push(bytes.length);
      expect(readControl(bytes)).toMatchObject({ t: 'minds' });
    }
    if (tick % 3) continue;
    const bytes = enc.encode(sim.state);
    if (tick > 600) {
      sizes.push(bytes.length);
      const { rng: _r, nextProjectileId: _n, ...without } = sim.state;
      const fresh = (s: WorldState): number => new SnapshotEncoder(template).encode(s).length;
      added += fresh(sim.state) - fresh(without);
    }
    const got = dec.decode(bytes)!;
    expect(got.projectiles.length).toBe(sim.state.projectiles.length);
    expect(got).toMatchObject({ rng: sim.state.rng, nextProjectileId: sim.state.nextProjectileId });
  }
  const sum = (list: number[]): number => list.reduce((x, y) => x + y, 0);
  const mean = sum(sizes) / sizes.length;
  console.log(
    `real sim snapshot: mean ${Math.round(mean)} B, max ${Math.max(...sizes)} B; rng and projectile id add ${(added / sizes.length).toFixed(1)} B each, ${Math.round(added / 50)} B/s; ` +
      `minds: mean ${Math.round(sum(mindSizes) / mindSizes.length)} B, ${Math.round(sum(mindSizes) / 50)} B/s per client, ${spawns} of ${mindSizes.length} for a spawn; raw ${JSON.stringify(sim.state.bots).length} B`,
  );
  expect(mean).toBeLessThan(1400);
});

test('Last Wing: who comes back to a lost ship in a round waits, sees the round, and flies in the next', async () => {
  const w = new World({ latency: 40, jitter: 10 }, 3, createSim);
  await w.start(1, 300, true, 'lastwing');
  const guest = w.players[1]!;
  await w.run(6);
  const sim = w.sims[0]!;
  const id = guest.session.localShipId!;
  expect(guest.frame.state).toMatchObject({ phase: 'battle', round: { n: 1, winner: null } });
  sim.state.ships[id]!.alive = false;
  w.kill(guest);
  await w.run(1);
  const back = await w.rejoin(w.saved.get(guest.id)!);
  await w.run(7);
  expect(back.session.localShipId).toBe(id);
  expect(back.frame.state.ships[id]).toMatchObject({ alive: false, pilotId: guest.id });
  for (const s of sim.state.ships) if (s.team === 0) s.alive = false;
  await w.run(1);
  expect(back.frame.state).toMatchObject({ phase: 'roundover', score: [0, 1], round: { n: 1, winner: 1 } });
  await w.run(8);
  expect(back.frame.state).toMatchObject({ phase: 'battle', round: { n: 2 } });
  expect(back.frame.state.ships[id]).toMatchObject({ alive: true, pilotId: guest.id });
}, 60_000);

test('an attack reaches clients, a player who comes back in the middle of it, and the next host', async () => {
  const w = new World({ latency: 40, jitter: 10 }, 3, createSim);
  await w.start(2);
  await w.run(6);
  const guest = w.players[2]!;
  expect(guest.frame.state.momentum!.attacker).toBeNull();
  const { state } = w.sims[0]!;
  Object.assign(state.momentum!, { bar: -1, attacker: 1, strength: 1 });
  await w.run(1);
  expect(guest.frame.state.momentum!.attacker).toBe(1);
  expect(guest.frame.state.momentum!.strength).toBeGreaterThan(0.9);

  w.kill(guest);
  await w.run(1);
  const back = await w.rejoin(w.saved.get(guest.id)!);
  await w.run(5);
  const before = state.momentum!.strength;
  expect(back.frame.state.momentum!.attacker).toBe(1);
  expect(Math.abs(back.frame.state.momentum!.strength - before)).toBeLessThan(0.1);

  w.kill(w.players[0]!);
  await w.run(12);
  const next = w.players[1]!;
  expect(next.session.role).toBe('host');
  for (const p of [next, back]) {
    expect(p.frame.state.momentum!.attacker).toBe(1);
    expect(p.frame.state.momentum!.strength).toBeLessThan(before);
    expect(p.frame.state.momentum!.strength).toBeGreaterThan(before - 0.5);
  }
}, 60_000);

test('flares: a pilot sees the own burst at once, everybody else sees it too, and the count holds through a rejoin and a new host', async () => {
  const w = new World({ latency: 60, jitter: 10 }, 3, createSim);
  await w.start(2, 300, true, 'dogfight');
  const [host, next, guest] = w.players as [Player, Player, Player];
  const whole = (): void => w.sims.forEach((s) => s.state.ships.forEach((x) => (x.spawnProtect = 1)));
  await w.run(7, whole);
  const { state } = w.sims[0]!;
  const id = guest.session.localShipId!;
  const most = state.ships[id]!.flares!;
  const burning = (p: Player) => p.frame.state.projectiles.filter((s) => s.kind === 'flare' && s.ownerId === id);
  const pops = (p: Player): number => p.events.filter((e) => e.type === 'flare' && e.shipId === id).length;
  const before = [pops(host), pops(next), pops(guest)];

  guest.steer = () => input({ flare: true });
  await w.run(0.05, whole);
  // The host has not heard of it yet.
  expect(state.ships[id]!.flares).toBe(most);
  expect(guest.frame.state.ships[id]!.flares).toBe(most - 1);
  expect(burning(guest)).toHaveLength(2);
  const names = burning(guest).map((s) => s.id).sort();
  await w.run(1, whole);
  expect(state.ships[id]!.flares).toBe(most - 1);
  for (const p of [host, next, guest]) expect(burning(p)).toHaveLength(2);
  expect(burning(guest).map((s) => s.id).sort()).toEqual(names);
  const real = state.projectiles.filter((s) => s.kind === 'flare' && s.ownerId === id);
  for (const f of burning(next)) expect(Math.min(...real.map((r) => dist(r.pos, f.pos)))).toBeLessThan(40);
  await w.run(3, whole);
  for (const p of [host, next, guest]) expect(burning(p)).toHaveLength(0);
  expect([pops(host), pops(next), pops(guest)]).toEqual(before.map((n) => n + 1));

  // A late joiner has the host's count and restock time.
  w.kill(guest);
  await w.run(0.5, whole);
  state.ships[id]!.flares = 0;
  const back = await w.rejoin(w.saved.get(guest.id)!);
  await w.run(1, whole);
  const mine = (p: Player): ShipState => p.frame.state.ships[id]!;
  expect(mine(back).flares ?? 0).toBe(0);
  expect(Math.abs(mine(back).flareReload! - state.ships[id]!.flareReload!)).toBeLessThan(0.5);

  // The next host goes on with a burst that still burns.
  state.ships[id]!.flares = 1;
  await w.run(0.5, whole);
  back.steer = () => input({ flare: true });
  await w.run(0.6, whole);
  expect(mine(back).flares ?? 0).toBe(0);
  w.kill(host);
  let taken: WorldState | null = null;
  await w.run(4, () => {
    if (!taken && next.session.role === 'host') taken = w.sims.at(-1)!.snapshot();
    whole();
  });
  const got = taken as WorldState | null;
  expect(got!.projectiles.filter((s) => s.kind === 'flare' && s.ownerId === id)).toHaveLength(2);
  expect(got!.ships[id]!.flares ?? 0).toBe(0);
  expect(mine(back).flares ?? 0).toBe(0);
  expect(mine(back).flareReload).toBeGreaterThan(0);
}, 60_000);

test('a client that starts from nothing sees flares that already burn and the missile that chases them', () => {
  const players = [0, 1].map((n) => ({ pilotId: `p${n}`, name: 'P', team: n as 0 | 1, cls: 'fighter' as const }));
  const sim = createSim({ seed: 5, mode: 'dogfight', durationSec: 300, botSkill: 0.7, players });
  const enc = new SnapshotEncoder(sim.snapshot());
  const template = sim.snapshot();
  const tick = (flare = false): void => {
    sim.step(new Map([[5, input({ flare })]]));
    enc.observe(sim.state);
  };
  for (let t = 0; t < 400; t++) tick();
  const b = sim.state.ships[5]!;
  Object.assign(b, { pos: [0, 2500, 0], rot: [0, 0, 0, 1], vel: [0, 0, -120] });
  sim.state.projectiles.push({ id: 50_000, kind: 'missile', ownerId: 0, team: 0, pos: [0, 2500, 900], vel: [0, 0, -430], targetId: 5, life: 8, damage: 70, capitalDamage: 1 });
  tick(true);
  for (let t = 0; t < 30; t++) {
    tick();
    enc.encode(sim.state);
  }
  enc.resend();
  const got = new SnapshotDecoder(template).decode(enc.encode(sim.state))!;
  const real = sim.state.projectiles.filter((p) => p.kind === 'flare' && p.ownerId === 5);
  expect(real).toHaveLength(2);
  for (const r of real) {
    const f = got.projectiles.find((p) => p.id === r.id)!;
    expect(f).toMatchObject({ kind: 'flare', ownerId: 5, team: 1 });
    expect(dist(f.pos, r.pos)).toBeLessThan(0.1);
    expect(f.life).toBeCloseTo(r.life!, 2);
  }
  expect(real.map((r) => r.id)).toContain(got.projectiles.find((p) => p.id === 50_000)!.targetId);
  expect(got.ships[5]).toMatchObject({ flares: b.flares });
});

test('a boss wave reaches clients, a player who comes back in the middle of it, and the next host', async () => {
  const w = new World({ latency: 40, jitter: 10 }, 3, createSim);
  await w.start(2, 1800, true, 'lastlight');
  const [first, second, guest] = w.players as [Player, Player, Player];
  // Long enough in the hangar and out of it, and nobody is shot down.
  const whole = (): void => w.sims.forEach((s) => s.state.ships.forEach((x) => (x.spawnProtect = 1)));
  await w.run(6, whole);
  expect(w.players.map((p) => p.frame.state.ships[p.session.localShipId!]!.team)).toEqual([0, 0, 0]);
  const { state } = w.sims[0]!;
  Object.assign(state.wave!, { n: 4, left: 0, lives: 7 });
  await w.run(LAST_LIGHT.pauseSec + 1, whole);
  const look = (p: Player) => ({ wave: p.frame.state.wave, boss: p.frame.state.ships.filter((s) => s.scale && s.alive).map((s) => [s.id, s.scale, s.hullMax]) });
  const want = { wave: { n: 5, side: 0, left: state.wave!.left, lives: 8, pause: 0 }, boss: [[5, LAST_LIGHT.boss.scale, LAST_LIGHT.boss.hull]] };
  expect(look(second)).toEqual(want);
  expect(look(guest)).toEqual(want);

  w.kill(guest);
  await w.run(1, whole);
  const back = await w.rejoin(w.saved.get(guest.id)!);
  await w.run(5, whole);
  expect(look(back)).toEqual(want);

  w.kill(first);
  await w.run(12, whole);
  expect(second.session.role).toBe('host');
  for (const p of [second, back]) expect(look(p)).toEqual(want);
}, 60_000);

test('clients have the stats of the host when the match ends, and snapshots do not carry them', async () => {
  const w = new World({ latency: 40, jitter: 10 }, 3, createSim);
  await w.start(1, 40);
  await w.run(47);
  const host = w.sims[0]!.state;
  const { state } = w.players[1]!.frame;
  expect(state.phase).toBe('ended');
  expect(host.stats!.some((s) => s.shipDamage > 0)).toBe(true);
  state.stats!.forEach((s, id) => expect(s.shipDamage).toBeCloseTo(host.stats![id]!.shipDamage, 2));
  const size = (s: WorldState): number => new SnapshotEncoder(host).encode(s).length;
  expect(size(host)).toBe(size({ ...host, stats: undefined }));
}, 60_000);
