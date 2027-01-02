import { describe, expect, test } from 'vitest';
import { ARENA_RADIUS } from '../../src/shared/constants';
import { SHIP_STATS } from '../../src/shared/ships';
import type { GameMode, InputCmd, SimEvent, WorldState } from '../../src/shared/types';
import { createSim } from '../../src/sim';
import { NO_INPUT, findBadNumber, human, input, inputs, run } from './helpers';

/** A pilot who never flies straight, from the tick number alone. */
const wild = (t: number): InputCmd =>
  input({
    seq: t,
    pitch: Math.sin(t / 37),
    yaw: Math.cos(t / 53),
    roll: Math.sin(t / 91),
    throttle: 0.5 + 0.5 * Math.sin(t / 200),
    boost: t % 400 < 90,
    brake: t % 300 > 270,
    firePrimary: t % 120 < 80,
    fireSecondary: t % 60 === 0,
    evade: t % 350 === 0 ? 1 : 0,
    cycleTarget: t % 240 === 0,
  });

describe.each<GameMode>(['fleet', 'dogfight'])('%s', (mode) => {
  test('a bots-only match runs to its end with kills on both sides', { timeout: 60_000 }, () => {
    const sim = createSim({ seed: 11, mode, players: [], durationSec: 600, botSkill: 0.6 });
    const kills = [0, 0];
    const phases: string[] = [];
    let ticks = 0;
    while (sim.state.phase !== 'ended' && ticks++ < 40_000) {
      for (const e of sim.step(NO_INPUT)) {
        if (e.type === 'phase') phases.push(e.phase);
        if (e.type === 'kill') kills[e.victimId < 5 ? 1 : 0]!++;
      }
      if (ticks % 200 === 0) expect(findBadNumber(sim.state)).toBeNull();
    }
    const { state } = sim;
    expect(phases).toEqual(['battle', 'ended']);
    expect(kills[0]).toBeGreaterThan(5);
    expect(kills[1]).toBeGreaterThan(5);
    for (const s of state.ships) expect(Math.hypot(...s.pos)).toBeLessThan(ARENA_RADIUS * 1.03);
    if (mode === 'dogfight') {
      expect(state.capitals.every((c) => c.hull === c.hullMax && c.hardpoints.every((h) => h.alive))).toBe(true);
      expect(state.winner).toBe(state.score[0] === state.score[1] ? null : state.score[0] > state.score[1] ? 0 : 1);
    } else {
      expect(state.capitals.some((c) => !c.shielded)).toBe(true);
      const dead = state.capitals.find((c) => !c.alive);
      if (dead) expect(state.winner).toBe(1 - dead.team);
    }
  });

  test('the same seed and inputs give the same match', () => {
    const play = (seed: number): [WorldState, string] => {
      const sim = createSim({ seed, mode, players: [human('me', 0)], durationSec: 300, botSkill: 0.5 });
      const events: SimEvent[] = [];
      for (let t = 0; t < 2400; t++) events.push(...sim.step(inputs([0, wild(t)])));
      return [sim.snapshot(), JSON.stringify(events)];
    };
    const a = play(5);
    expect(play(5)).toEqual(a);
    expect(play(6)[1]).not.toEqual(a[1]);
  });

  test('a snapshot restored into a fresh sim plays on exactly alike', () => {
    const config = { seed: 9, mode, players: [human('me', 1, 'interceptor')], durationSec: 300, botSkill: 0.7 };
    const host = createSim(config);
    for (let t = 0; t < 1500; t++) host.step(inputs([5, wild(t)]));
    const snap = JSON.parse(JSON.stringify(host.snapshot())) as WorldState;
    const next = createSim({ ...config, seed: 1234 });
    next.restore(snap);
    for (let t = 1500; t < 2700; t++) {
      const cmd = inputs([5, wild(t)]);
      expect(next.step(cmd)).toEqual(host.step(cmd));
    }
    expect(next.snapshot()).toEqual(host.snapshot());
  });

  test('without the host-only fields a human ship still moves the same and bots carry on', () => {
    const config = { seed: 4, mode, players: [human('me', 0)], durationSec: 300, botSkill: 0.5 };
    const host = createSim(config);
    for (let t = 0; t < 1200; t++) host.step(inputs([0, wild(t)]));
    const { rng: _r, bots: _b, nextProjectileId: _n, ...snap } = host.snapshot();
    const client = createSim(config);
    client.restore(snap);
    // About the longest replay a client needs: a third of a second.
    for (let t = 1200; t < 1220; t++) {
      host.step(inputs([0, wild(t)]));
      client.step(inputs([0, wild(t)]));
      expect(client.state.ships[0]!.pos).toEqual(host.state.ships[0]!.pos);
      expect(client.state.ships[0]!.rot).toEqual(host.state.ships[0]!.rot);
    }
    run(client, 1200);
    expect(findBadNumber(client.state)).toBeNull();
  });
});

test('snapshots share nothing with the live state', () => {
  const sim = createSim({ seed: 1, players: [], durationSec: 60, botSkill: 0.5 });
  run(sim, 400);
  const snap = sim.snapshot();
  const before = JSON.stringify(snap);
  run(sim, 60);
  expect(JSON.stringify(snap)).toBe(before);
});

test('seats: humans first, bots fill, and a seat can change hands mid-match', () => {
  const sim = createSim({ seed: 1, players: [human('ann', 1, 'bomber')], durationSec: 60, botSkill: 0.5 });
  expect(sim.state.ships).toHaveLength(10);
  expect(sim.shipIdForPilot('ann')).toBe(5);
  expect(sim.state.ships[5]!.cls).toBe('bomber');
  expect(sim.shipIdForPilot('nobody')).toBeNull();
  expect(new Set(sim.state.ships.map((s) => s.name)).size).toBe(10);

  run(sim, 600);
  sim.setPilot(5, null);
  expect(sim.shipIdForPilot('ann')).toBeNull();
  const from = [...sim.state.ships[5]!.pos];
  run(sim, 120);
  expect(sim.state.ships[5]!.pos).not.toEqual(from);

  sim.setPilot(2, human('bo', 0, 'interceptor'));
  expect(sim.shipIdForPilot('bo')).toBe(2);
  // The class changes at the next launch, not in mid-air.
  expect(sim.state.ships[2]!.nextCls).toBe('interceptor');
});

test('garbage input from the network does no harm', () => {
  const sim = createSim({ seed: 1, players: [human('me', 0)], durationSec: 60, botSkill: 0.5 });
  run(sim, 900, inputs([0, input({ pitch: NaN, yaw: 1e9, roll: -Infinity, throttle: NaN })]));
  expect(findBadNumber(sim.state)).toBeNull();
});

test('one step stays far under the 0.5 ms budget with 10 ships and 300 projectiles', () => {
  const sim = createSim({ seed: 2, players: [], durationSec: 600, botSkill: 0.8 });
  run(sim, 1200);
  const fill = (): void => {
    const list = sim.state.projectiles;
    for (let i = list.length; i < 300; i++) {
      const a = i * 2.4;
      list.push({
        id: 1000 + i, kind: i % 10 ? 'laser' : 'missile', ownerId: i % 10, team: i % 10 < 5 ? 0 : 1,
        pos: [Math.cos(a) * i * 8, Math.sin(a * 1.7) * 900, Math.sin(a) * i * 8],
        vel: i % 10 ? [1150, 0, 0] : [0, 0, 430], targetId: i % 10 ? -1 : (i / 10) % 10, life: 1, damage: 1, capitalDamage: 1,
      });
    }
  };
  const times: number[] = [];
  const n = 2000;
  for (let i = 0; i < n; i++) {
    fill();
    const t = performance.now();
    sim.step(NO_INPUT);
    times.push(performance.now() - t);
  }
  // The median: other jobs on a busy machine stretch the mean, not the code.
  const median = times.sort((a, b) => a - b)[n / 2]!;
  const mean = times.reduce((a, b) => a + b, 0) / n;
  console.log(`step with 300 projectiles: median ${median.toFixed(4)} ms, mean ${mean.toFixed(4)} ms`);
  expect(median).toBeLessThan(0.5);
});

// Seed 42, 3600 ticks, botSkill 0.6. Recorded again on 2026-12-28 and 2026-12-29 for faster handling numbers;
// with the numbers before those, the same code still gave the hashes from before the CPU optimization pass.
// Recorded once more on 2026-12-29 when the sim got its own sin, cos and friends (src/shared/dmath.ts):
// since then one baseline must hold on every machine. Then again for easier missile locks,
// and for carriers that are solid where their drawn hull is. And on 2027-01-02 for the momentum rules of
// Fleet Assault: in Dogfight and Last Wing only the hit points stored for the carriers changed.
// Last Light was recorded when it was added, on 2027-01-02; the others did not change.
// Bots got flares on 2027-01-02. The old values stay below, for the proof that a match without flares did not change.
const BASELINE_HASH: Record<GameMode, { state: string; events: string }> = {
  fleet: {
    state: '2c33710c7ad42003de1f023c736476c82ac2336efac351a90267e155ff21718d',
    events: 'a42f052e48f45ceec64f27a813df61bfb128b24194760453dc155f6843360ed9',
  },
  dogfight: {
    state: '9b364024c50af1351ffd9a4fa1a1f9157530c923ba8b67d29fb0145c53f5cf55',
    events: 'ae3c4a74f596e7e60af7c370f7eb46faa7f6a7ee25deaa142d1ecd1160e5d63b',
  },
  lastwing: {
    state: '33aca1fab51bfddcbe0c6144d70433c586f0ba5b7c9f669d06d18dd67e83f992',
    events: '6ce62ca3e74117682b529ee6211c246b24cbeed7e5225030deaa3f2dfe64719b',
  },
  lastlight: {
    state: '0aa9abf1b7f0b0f66253d9ad22543f87ae7ac75a210a1ef1aac70930dc13270a',
    events: 'fd123dc32ec1b0953c88baeaa134fe7f27cefd009ec57c00d5f94c3bd661720f',
  },
};

/** The same match from before there were flares. */
const NO_FLARES_HASH: Record<GameMode, { state: string; events: string }> = {
  fleet: {
    state: '2c33710c7ad42003de1f023c736476c82ac2336efac351a90267e155ff21718d',
    events: 'a42f052e48f45ceec64f27a813df61bfb128b24194760453dc155f6843360ed9',
  },
  dogfight: {
    state: '9b364024c50af1351ffd9a4fa1a1f9157530c923ba8b67d29fb0145c53f5cf55',
    events: 'ae3c4a74f596e7e60af7c370f7eb46faa7f6a7ee25deaa142d1ecd1160e5d63b',
  },
  lastwing: {
    state: '33aca1fab51bfddcbe0c6144d70433c586f0ba5b7c9f669d06d18dd67e83f992',
    events: '6ce62ca3e74117682b529ee6211c246b24cbeed7e5225030deaa3f2dfe64719b',
  },
  lastlight: {
    state: '0aa9abf1b7f0b0f66253d9ad22543f87ae7ac75a210a1ef1aac70930dc13270a',
    events: 'fd123dc32ec1b0953c88baeaa134fe7f27cefd009ec57c00d5f94c3bd661720f',
  },
};

async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
}

async function playHash(mode: GameMode): Promise<{ state: string; events: string; flares: number }> {
  const sim = createSim({ seed: 42, mode, players: [], durationSec: 600, botSkill: 0.6 });
  const evParts: string[] = [];
  let flares = 0;
  for (let t = 0; t < 3600; t++) {
    const evs = sim.step(NO_INPUT);
    flares += evs.filter((e) => e.type === 'flare').length;
    if (evs.length) evParts.push(JSON.stringify(evs));
  }
  // Stats only count what happened: they came later than the baselines and have tests of their own.
  const { stats: _, ...state } = sim.snapshot();
  // So did the supply of flares, which says nothing about how a ship flew.
  if (flares === 0) for (const s of state.ships) for (const k of ['flares', 'flareReload', 'flareCooldown'] as const) delete s[k];
  return { state: await sha256Hex(JSON.stringify(state)), events: await sha256Hex(evParts.join('')), flares };
}

const ALL_MODES: GameMode[] = ['fleet', 'dogfight', 'lastwing', 'lastlight'];
test.each(ALL_MODES)('fixed-seed 3600-tick bots match (%s) stays bit-identical to baseline hash', { timeout: 30_000 }, async (mode) => {
  const { state, events } = await playHash(mode);
  expect({ state, events }).toEqual(BASELINE_HASH[mode]);
});

test.each(ALL_MODES)('a %s match in which nobody has flares flies exactly as before there were any', { timeout: 30_000 }, async (mode) => {
  const had = Object.values(SHIP_STATS).map((st) => [st, st.flares] as const);
  for (const [st] of had) Object.assign(st, { flares: 0 });
  try {
    expect(await playHash(mode)).toEqual({ ...NO_FLARES_HASH[mode], flares: 0 });
  } finally {
    for (const [st, flares] of had) Object.assign(st, { flares });
  }
});
