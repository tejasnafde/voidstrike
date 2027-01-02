import { describe, expect, test } from 'vitest';
import { SNAPSHOT_RATE } from '../../src/shared/constants';
import type { MatchConfig, Quat, ShipState, SimEvent, WorldState } from '../../src/shared/types';
import { readEvents, writeEvents } from '../../src/net/events';
import { MAX_SHOTS, SnapshotDecoder, SnapshotEncoder, seatsOf } from '../../src/net/snapshot';
import { InputLatch, Smoother } from '../../src/net/view';
import { INPUT, ROT, Reader, Writer, asSent } from '../../src/net/wire';
import { createFakeSim } from './fake-sim';
import { input } from './harness';

const config = (humans: number): MatchConfig => ({
  seed: 1,
  durationSec: 300,
  botSkill: 0.5,
  players: Array.from({ length: humans }, (_, n) => ({ pilotId: `p${n}`, name: `Pilot ${n}`, team: (n % 2) as 0 | 1, cls: 'bomber' as const })),
});

/** Every field of ShipState set to something that is not its rest value. */
const full: Required<ShipState> = {
  id: 0,
  pilotId: 'p0',
  name: 'Pilot 0',
  team: 0,
  cls: 'interceptor',
  pos: [-5999.123, 12.345, 4200.001],
  rot: [0.5, -0.5, 0.5, -0.5],
  vel: [390, -120.5, 0.25],
  throttle: 0.6,
  boosting: true,
  hull: 74.25,
  hullMax: 75,
  shield: 12.34,
  shieldMax: 65,
  energy: 0.5,
  heat: 1,
  missiles: 2,
  lockTargetId: 214,
  lockProgress: 1,
  alive: true,
  respawnIn: 0,
  kills: 11,
  deaths: 300,
  angVel: [6.3, -5.7, 3.6],
  evadeTime: 0.4,
  evadeDir: -1,
  evadeCooldown: 3.5,
  boostLock: true,
  fireCooldown: 0.115,
  muzzle: 1,
  coolDelay: 0.3,
  overheated: true,
  missileCooldown: 0.7,
  missileReload: 11,
  flares: 1,
  flareReload: 17.5,
  flareCooldown: 0.9,
  shieldDelay: 4,
  spawnProtect: 2.5,
  lastInput: input({ seq: 40_000, pitch: -1, yaw: 0.25, roll: 1, throttle: 1, boost: true, fireSecondary: true, evade: -1, flare: true }),
  nextCls: 'bomber',
  lastHitBy: 0,
  lastHitAge: 5,
  scale: 2.5,
};

function near(got: unknown, want: unknown, path = ''): void {
  if (typeof want === 'number') {
    expect(Math.abs((got as number) - want), `${path}: ${String(got)} vs ${want}`).toBeLessThan(0.02);
  } else if (typeof want === 'object' && want !== null) {
    for (const [k, v] of Object.entries(want)) near((got as Record<string, unknown>)?.[k], v, `${path}.${k}`);
  } else {
    expect(got, path).toBe(want);
  }
}

const sameTurn = (a: Quat, b: Quat): number => Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]);

describe('snapshot codec', () => {
  test('every ship field survives, and fields at rest cost nothing', () => {
    const template = createFakeSim(config(1)).snapshot();
    const state: WorldState = structuredClone(template);
    state.tick = 100_000;
    state.phase = 'ended';
    state.winner = 1;
    state.score = [12, 345];
    state.ships[0] = structuredClone(full);
    const got = new SnapshotDecoder(template).decode(new SnapshotEncoder(template).encode(state))!;
    const { rot, ...rest } = full;
    near(got.ships[0], rest, 'ship');
    expect(sameTurn(got.ships[0]!.rot, rot)).toBeCloseTo(1, 7);
    expect(got).toMatchObject({ tick: 100_000, phase: 'ended', winner: 1, score: [12, 345] });
    expect(got.ships[1]!.evadeTime).toBeUndefined();

    const plain = structuredClone(state);
    plain.ships[0] = { ...structuredClone(template.ships[0]!) };
    const bigger = new SnapshotEncoder(template).encode(state).length - new SnapshotEncoder(template).encode(plain).length;
    expect(bigger).toBeGreaterThan(40);
  });

  test('damage to capital ships survives', () => {
    const template = createFakeSim(config(1)).snapshot();
    const state = structuredClone(template);
    Object.assign(state.capitals[1]!, { hull: 4321.5, shielded: false });
    Object.assign(state.capitals[1]!.hardpoints[14]!, { hp: 0, alive: false });
    Object.assign(state.capitals[1]!.hardpoints[3]!, { hp: 20.5 });
    const got = new SnapshotDecoder(template).decode(new SnapshotEncoder(template).encode(state))!;
    near(got.capitals, state.capitals);
  });

  test('the round of a Last Wing match arrives, and other modes carry none', () => {
    const template = createFakeSim(config(2)).state;
    const code = (patch: Partial<WorldState>): WorldState | null => new SnapshotDecoder(template).decode(new SnapshotEncoder(template).encode({ ...template, tick: 1, ...patch }));
    for (const winner of [null, 0, 1] as const) expect(code({ phase: 'roundover', round: { n: 7, winner } })).toMatchObject({ phase: 'roundover', round: { n: 7, winner } });
    expect(code({})).not.toHaveProperty('round');
    expect(() => code({ round: { n: 0, winner: null } })).toThrow(RangeError);
    expect(() => code({ round: { n: 1, winner: 2 as never } })).toThrow(RangeError);
  });

  test('rotations keep their accuracy whichever part is largest', () => {
    for (let n = 0; n < 200; n++) {
      const raw = [Math.sin(n * 1.3), Math.cos(n * 2.1), Math.sin(n * 0.7 + 1), Math.cos(n * 3.3 + 2)];
      const l = Math.hypot(...raw);
      const q = raw.map((v) => v / l) as Quat;
      const o = new Writer();
      ROT.write(o, q);
      expect(o.done().length).toBe(6);
      expect(1 - sameTurn(ROT.read(new Reader(o.done())), q)).toBeLessThan(1e-8);
    }
  });

  test('shots arrive, move, and vanish on time although 1 snapshot in 4 is lost', () => {
    const sim = createFakeSim(config(2));
    const template = sim.snapshot();
    const enc = new SnapshotEncoder(template);
    const dec = new SnapshotDecoder(template);
    let compared = 0;
    let sent = 0;
    for (let tick = 1; tick <= 1200; tick++) {
      sim.step(new Map([[0, input({ firePrimary: true, yaw: 0.4 })], [5, input()]]));
      enc.observe(sim.state);
      if (tick % 3) continue;
      const bytes = enc.encode(sim.state);
      if (++sent % 4 === 0) continue;
      const got = dec.decode(bytes)!;
      const want = new Map(sim.state.projectiles.map((p) => [p.id, p]));
      expect(got.projectiles.map((p) => p.id).sort()).toEqual([...want.keys()].sort());
      for (const p of got.projectiles) {
        near(p.pos.map((v) => v / 10), want.get(p.id)!.pos.map((v) => v / 10), `shot ${p.id}`);
        compared++;
      }
    }
    expect(compared).toBeGreaterThan(5000);
  });

  test('old and broken packets are refused', () => {
    const sim = createFakeSim(config(1));
    const template = sim.snapshot();
    const enc = new SnapshotEncoder(template);
    const dec = new SnapshotDecoder(template);
    sim.step(new Map());
    const first = enc.encode(sim.state);
    sim.step(new Map());
    const second = enc.encode(sim.state);
    expect(() => dec.decode(second.subarray(0, 60))).toThrow(RangeError);
    expect(dec.decode(second)?.tick).toBe(2);
    expect(dec.decode(first)).toBeNull();
  });

  test('counts and ids that cannot be true are refused before anything is reserved for them', () => {
    const sim = createFakeSim(config(1));
    const template = sim.snapshot();
    const dec = new SnapshotDecoder(template);
    const claim = (body: (o: Writer) => void): Uint8Array => {
      const o = new Writer();
      body(o);
      return o.done();
    };
    const ships = (count: number): Uint8Array =>
      claim((o) => {
        o.uint(5, 4);
        o.u8(1);
        o.f32(100);
        o.varint(0);
        o.varint(0);
        o.varint(count);
      });
    for (const count of [0, 9, 11, 30_000_000]) expect(() => dec.decode(ships(count))).toThrow('wrong number of ships');

    const state = { ...template, tick: 5, projectiles: [] };
    const good = new SnapshotEncoder(template).encode(state);
    // Without shots a snapshot ends in two zero counts: new shots, ended shots.
    expect([...good.subarray(-2)]).toEqual([0, 0]);
    const ending = (...counts: number[]): Uint8Array => new Uint8Array([...good.subarray(0, -2), ...claim((o) => counts.forEach((c) => o.varint(c)))]);
    expect(() => dec.decode(ending(30_000_000))).toThrow('too many shots');
    expect(() => dec.decode(ending(0, 30_000_000))).toThrow('too many ended shots');
    expect(() => dec.decode(ending(MAX_SHOTS))).toThrow('packet too short');

    const swapped = { ...state, ships: [template.ships[1]!, template.ships[0]!, ...template.ships.slice(2)] };
    expect(() => dec.decode(new SnapshotEncoder(template).encode(swapped))).toThrow('out of order');
    // None of them counted: the good one still does.
    expect(dec.decode(good)?.tick).toBe(5);
  });

  test('ten human ships in a firefight stay small', () => {
    const sim = createFakeSim(config(10));
    const template = sim.snapshot();
    const enc = new SnapshotEncoder(template);
    const sizes: number[] = [];
    const cmds = new Map(sim.state.ships.map((s) => [s.id, input({ seq: 20_000, firePrimary: true, yaw: 0.3 })]));
    // Worst case: every optional field away from rest on every ship.
    const { id: _i, pilotId: _p, name: _n, team: _t, pos: _o, rot: _r, vel: _v, ...busy } = full;
    for (let tick = 1; tick <= 600; tick++) {
      sim.step(cmds);
      enc.observe(sim.state);
      const state = { ...sim.state, ships: sim.state.ships.map((s) => ({ ...busy, ...s, ...{ evadeTime: 0.3 } })) };
      if (tick % 3 === 0) sizes.push(enc.encode(state).length);
    }
    const mean = sizes.reduce((a, b) => a + b) / sizes.length;
    console.log(`snapshot, 10 humans all firing: mean ${Math.round(mean)} B, max ${Math.max(...sizes)} B, ${((mean * SNAPSHOT_RATE) / 1000).toFixed(1)} kB/s per client`);
    expect(mean).toBeLessThan(1600);
  });

  test('seats carry names and pilots', () => {
    const sim = createFakeSim(config(2));
    const template = sim.snapshot();
    const dec = new SnapshotDecoder(template);
    sim.setPilot(0, null);
    dec.setRoster(seatsOf(sim.state));
    sim.step(new Map());
    expect(dec.decode(new SnapshotEncoder(template).encode(sim.state))!.ships[0]).toMatchObject({ pilotId: null, name: 'Bot 0' });
  });

  test('dead ships preserve velocity for death camera drift and explosions', () => {
    const template = createFakeSim(config(1)).snapshot();
    const state = structuredClone(template);
    state.tick = 10;
    state.ships[0] = { ...structuredClone(full), alive: false, respawnIn: 4.5, vel: [185.5, -42.25, 96.75] };
    const got = new SnapshotDecoder(template).decode(new SnapshotEncoder(template).encode(state))!;
    expect(got.ships[0]!.alive).toBe(false);
    near(got.ships[0]!.vel, [185.5, -42.25, 96.75], 'dead.vel');
  });

  test('human ship energy and heat keep full UNIT precision near limits', () => {
    const template = createFakeSim(config(1)).snapshot();
    const state = structuredClone(template);
    state.tick = 10;
    state.ships[0] = { ...structuredClone(full), pilotId: 'p0', energy: 0.002, heat: 0.998 };
    const got = new SnapshotDecoder(template).decode(new SnapshotEncoder(template).encode(state))!;
    expect(Math.abs(got.ships[0]!.energy - 0.002)).toBeLessThan(0.0001);
    expect(Math.abs(got.ships[0]!.heat - 0.998)).toBeLessThan(0.0001);
  });

  test('Smoother.world clears deleted optional ship fields on pooled reuse', () => {
    const template = createFakeSim(config(1)).snapshot();
    const smoother = new Smoother();
    const first = structuredClone(template);
    first.ships[0] = { ...structuredClone(full), nextCls: 'bomber', evadeTime: 0.3 };
    smoother.capture(first);
    const w1 = smoother.world(first, 0.5);
    expect(w1.ships[0]!.nextCls).toBe('bomber');
    expect(w1.ships[0]!.evadeTime).toBe(0.3);

    const second = structuredClone(template);
    second.ships[0] = { ...structuredClone(template.ships[0]!) };
    delete second.ships[0]!.nextCls;
    delete second.ships[0]!.evadeTime;
    const w2 = smoother.world(second, 0.5);
    expect(w2.ships[0]!.nextCls).toBeUndefined();
    expect(w2.ships[0]!.evadeTime).toBeUndefined();
  });

  test('Smoother.world shows the momentum of the state it is given, not of the first one', () => {
    const state = createFakeSim(config(1)).snapshot();
    const smoother = new Smoother();
    const show = (momentum: WorldState['momentum']): WorldState['momentum'] => smoother.world({ ...state, momentum }, 0.5).momentum;
    show({ bar: 0.2, attacker: null, strength: 0, finale: false });
    const attack = { bar: 1, attacker: 0, strength: 0.8, finale: true } as const;
    expect(show(attack)).toEqual(attack);
  });
});

test('events round trip, including kinds the codec has no table for', () => {
  const list: { tick: number; event: SimEvent }[] = [
    { tick: 500, event: { type: 'fire', ownerId: 3, kind: 'laser', pos: [1, 2, 3], dir: [0, 0, -1], team: 1 } },
    { tick: 501, event: { type: 'hit', targetId: 104, byId: 3, pos: [-4000, 2, 3], onShield: true, damage: 9 } },
    { tick: 502, event: { type: 'kill', killerId: 3, victimId: 7 } },
    { tick: 502, event: { type: 'scrape', shipId: 2, pos: [0, 0, 0], speed: 31.5 } },
    { tick: 503, event: { type: 'later-addition', note: 'x' } as unknown as SimEvent },
  ];
  const o = new Writer();
  writeEvents(o, 9, list);
  expect(readEvents(new Reader(o.done()))).toEqual({ seq: 9, list });
});

test('aim assist reaches the host as the pilot predicts with it, and costs a mouse pilot nothing', () => {
  const bytes = (assist?: number): Uint8Array => {
    const o = new Writer();
    INPUT.write(o, input({ seq: 5, assist }));
    return o.done();
  };
  for (const assist of [0.01, 0.5, 1]) expect(INPUT.read(new Reader(bytes(assist))).assist).toBe(asSent(input({ assist })).assist);
  expect(INPUT.read(new Reader(bytes(1))).assist).toBe(1);
  expect(INPUT.read(new Reader(bytes())).assist).toBeUndefined();
  expect(bytes(0)).toEqual(bytes());
  expect(bytes(1)).toHaveLength(bytes().length + 1);

  const latch = new InputLatch();
  latch.frame(input({ assist: 1 }));
  expect(latch.tick().assist).toBe(1);
});

test('the flare button crosses the wire with every other button, and costs a byte only while it is down', () => {
  const sent = (c: Parameters<typeof input>[0]): Uint8Array => {
    const o = new Writer();
    INPUT.write(o, input({ seq: 5, ...c }));
    return o.done();
  };
  for (const flare of [undefined, true]) {
    for (const evade of [-1, 0, 1] as const) {
      for (const assist of [undefined, 0.5, 1]) {
        for (const fireSecondary of [false, true]) {
          const c = { flare, evade, assist, fireSecondary };
          const got = INPUT.read(new Reader(sent(c)));
          expect(got).toMatchObject({ seq: 5, evade, fireSecondary, cycleTarget: false });
          expect(got.flare).toBe(flare);
          expect(got.assist).toBe(asSent(input(c)).assist);
          expect(asSent(input(c)).flare).toBe(flare);
        }
      }
    }
  }
  expect(sent({ flare: false })).toEqual(sent({}));
  expect(sent({ flare: true })).toHaveLength(sent({}).length + 1);
  expect(sent({ flare: true, assist: 1 })).toHaveLength(sent({ assist: 1 }).length);
  // No sender says "one more byte" and then nothing with it.
  const bad = sent({ flare: true });
  bad[bad.length - 1] = 0;
  expect(() => INPUT.read(new Reader(bad))).toThrow(RangeError);
  expect(() => INPUT.read(new Reader(bad.slice(0, -1)))).toThrow(RangeError);

  const latch = new InputLatch();
  latch.frame(input({ flare: true }));
  latch.frame(input());
  expect([latch.tick().flare, latch.tick().flare]).toEqual([true, undefined]);
});

test('an input survives being sent twice unchanged', () => {
  const once = asSent(input({ seq: 5, pitch: 0.123, yaw: -0.987, throttle: 0.6, evade: -1, cycleTarget: true }));
  expect(asSent(once)).toEqual(once);
  expect(once).toMatchObject({ seq: 5, evade: -1, cycleTarget: true, boost: false });
});

describe('momentum of a Fleet Assault', () => {
  const play = (momentum: unknown): WorldState => {
    const template = createFakeSim(config(2)).state;
    const state = { ...createFakeSim(config(2)).state, tick: 5, momentum } as WorldState;
    return new SnapshotDecoder(template).decode(new SnapshotEncoder(template).encode(state))!;
  };

  test('reaches a client that sees only this snapshot', () => {
    for (const m of [
      { bar: 0.5, attacker: null, strength: 0, finale: false },
      { bar: 1, attacker: 0, strength: 0.25, finale: false },
      { bar: -1, attacker: 1, strength: 0.75, finale: true },
    ]) expect(play(m).momentum).toEqual(m);
    expect(play(undefined)).not.toHaveProperty('momentum');
  });

  test('numbers that no host sends are refused', () => {
    const ok = { bar: 0, attacker: null, strength: 0, finale: false };
    for (const bad of [{ bar: NaN }, { bar: 1.5 }, { strength: Infinity }, { strength: -0.1 }, { attacker: 2 }]) {
      expect(() => play({ ...ok, ...bad })).toThrow(RangeError);
    }
  });
});

describe('wave of a Last Light', () => {
  const play = (wave: unknown, scale?: number): WorldState => {
    const template = createFakeSim(config(2)).state;
    const state = { ...createFakeSim(config(2)).state, tick: 5, wave } as WorldState;
    if (scale !== undefined) Object.assign(state.ships[5]!, { scale, hull: 412.5, hullMax: 600, shield: 0, shieldMax: 300 });
    return new SnapshotDecoder(template).decode(new SnapshotEncoder(template).encode(state))!;
  };
  const ok = { n: 5, side: 1, left: 9, lives: 3, pause: 2.5 };

  test('reaches a client that sees only this snapshot, its boss too', () => {
    const got = play(ok, 2.5);
    expect(got.wave).toEqual(ok);
    expect(got.ships[5]).toMatchObject({ scale: 2.5, hull: 412.5, hullMax: 600, shieldMax: 300 });
    expect(got.ships[4]).not.toHaveProperty('scale');
    expect(play(undefined)).not.toHaveProperty('wave');
  });

  test('numbers that no host sends are refused', () => {
    for (const bad of [{ n: 0 }, { n: 11 }, { side: 2 }, { pause: NaN }, { pause: -1 }, { pause: 99 }]) expect(() => play({ ...ok, ...bad })).toThrow(RangeError);
    for (const scale of [0, 0.5, 9]) expect(() => play(ok, scale)).toThrow(RangeError);
  });

  test('Smoother.world shows the wave it is given, and a boss seat is a plain ship again after', () => {
    const state = createFakeSim(config(1)).snapshot();
    const smoother = new Smoother();
    const show = (wave: WorldState['wave'], scale?: number): WorldState =>
      smoother.world({ ...state, wave, ships: state.ships.map((s) => (s.id === 5 && scale ? { ...s, scale } : { ...s })) }, 0.5);
    expect(show({ n: 5, side: 0, left: 3, lives: 1, pause: 0 }, 2.5).ships[5]!.scale).toBe(2.5);
    const later = show({ n: 6, side: 0, left: 7, lives: 2, pause: 0 });
    expect(later.wave).toMatchObject({ n: 6, left: 7 });
    expect(later.ships[5]!.scale).toBeUndefined();
  });
});
