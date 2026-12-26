import { describe, expect, test } from 'vitest';
import { fft } from '../../src/audio/analysis';
import { closestApproach, CueTracker, type Cue } from '../../src/audio/cues';
import { IntensityMeter } from '../../src/audio/intensity';
import { Skirmish, SKIRMISH_SECONDS } from '../../src/audio/skirmish';
import { place, type Listener } from '../../src/audio/space';
import { VoicePool } from '../../src/audio/voices';
import type { FrameResult, ProjectileState, ShipState, SimEvent, WorldState } from '../../src/shared/types';

const DT = 1 / 60;
const here: Listener = { pos: [0, 0, 0], rot: [0, 0, 0, 1] };

const ship = (id: number, over: Partial<ShipState> = {}): ShipState => ({
  id, pilotId: null, name: '', team: id < 5 ? 0 : 1, cls: 'fighter', pos: [0, 0, 0], rot: [0, 0, 0, 1], vel: [0, 0, 0],
  throttle: 0.5, boosting: false, hull: 100, hullMax: 100, shield: 50, shieldMax: 50, energy: 1, heat: 0, missiles: 2,
  lockTargetId: -1, lockProgress: 0, alive: true, respawnIn: 0, kills: 0, deaths: 0, ...over,
});
const frame = (ships: ShipState[], events: SimEvent[] = [], projectiles: ProjectileState[] = [], over: Partial<WorldState> = {}): FrameResult => ({
  state: { tick: 1, phase: 'battle', timeLeft: 300, score: [0, 0], winner: null, ships, projectiles, capitals: [], ...over }, events,
});
const sounds = (c: Cue[]): string[] => c.map((x) => x.sound);

describe('placement', () => {
  test('left, right, near and far', () => {
    expect(place(here, [200, 0, 0], 100).pan).toBeGreaterThan(0.7);
    expect(place(here, [-200, 0, 0], 100).pan).toBeLessThan(-0.7);
    expect(place(here, [0, 0, -100], 100)).toMatchObject({ gain: 0.5, pan: 0 });
    expect(place(here, [0, 0, -900], 100).gain).toBeLessThan(place(here, [0, 0, -300], 100).gain);
    expect(place(here, [0, 0, 300], 100).cutoff).toBeLessThan(place(here, [0, 0, -300], 100).cutoff);
    expect(place(here, [0, 0, 0], 100)).toMatchObject({ gain: 1, pan: 0 });
  });

  test('turns with the ship', () => {
    // Nose turned 90 degrees left (yaw about +Y): what was ahead is now on the right.
    const turned: Listener = { pos: [0, 0, 0], rot: [0, Math.SQRT1_2, 0, Math.SQRT1_2] };
    expect(place(turned, [0, 0, -200], 100).pan).toBeGreaterThan(0.7);
  });
});

test('the voice cap holds, and important sounds push out unimportant ones', () => {
  const pool = new VoicePool(4);
  for (let i = 0; i < 4; i++) expect(pool.request(0, 1, 1)).toMatchObject({ steal: null });
  expect(pool.request(0, 1, 0.2)).toBe(null);
  expect(pool.request(0, 1, 5)!.steal).not.toBe(null);
  expect(pool.active).toBe(4);
  expect(pool.request(2, 1, 0.2)).toMatchObject({ steal: null });
});

describe('cues', () => {
  test('own guns sit in the cockpit, others in the world, each team with its own voice', () => {
    const fire = (ownerId: number, team: 0 | 1): SimEvent => ({ type: 'fire', ownerId, kind: 'laser', pos: [50, 0, 0], dir: [0, 0, -1], team });
    const [own, foe, turret] = new CueTracker().step(frame([ship(0), ship(7)], [fire(0, 0), fire(7, 1), fire(900, 1)]), 0, DT);
    expect(own).toMatchObject({ sound: 'laserHelios' });
    expect(own!.pos).toBeUndefined();
    expect(foe).toMatchObject({ sound: 'laserUmbra', pos: [50, 0, 0] });
    expect(turret!.sound).toBe('turret');
  });

  test('a crash is not a kill, a kill is', () => {
    const t = new CueTracker();
    expect(sounds(t.step(frame([ship(0)], [{ type: 'kill', killerId: 0, victimId: 0 }]), 0, DT))).toEqual([]);
    expect(sounds(t.step(frame([ship(0)], [{ type: 'kill', killerId: 0, victimId: 7 }]), 0, DT))).toEqual(['killMarker']);
  });

  test('state changes are heard once', () => {
    const t = new CueTracker();
    t.step(frame([ship(0)]), 0, DT);
    const bad = ship(0, { shield: 0, overheated: true, boosting: true });
    expect(sounds(t.step(frame([bad]), 0, DT)).sort()).toEqual(['boostOn', 'overheat', 'shieldDown']);
    expect(t.step(frame([bad]), 0, DT)).toEqual([]);
  });

  test('works when the sim changes one ship object in place', () => {
    const t = new CueTracker();
    const me = ship(0);
    t.step(frame([me]), 0, DT);
    me.shield = 0;
    expect(sounds(t.step(frame([me]), 0, DT))).toEqual(['shieldDown']);
  });

  test('the missile warning speeds up as it closes in', () => {
    const count = (range: number): number => {
      const t = new CueTracker();
      const m: ProjectileState = { id: 1, kind: 'missile', ownerId: 7, team: 1, pos: [range, 0, 0], vel: [0, 0, 0], targetId: 0 };
      let n = 0;
      for (let i = 0; i < 180; i++) n += t.step(frame([ship(0)], [], [m]), 0, DT).length;
      return n;
    };
    expect(count(200)).toBeGreaterThan(count(1400) * 2);
  });

  test('a close fly-by is heard once', () => {
    const t = new CueTracker();
    const foe = ship(7, { vel: [0, 0, 300], pos: [40, 0, -400] });
    let n = 0;
    for (let i = 0; i < 160; i++) {
      n += t.step(frame([ship(0), foe]), 0, DT).filter((c) => c.sound === 'passby').length;
      foe.pos = [40, 0, foe.pos[2] + 300 * DT];
    }
    expect(n).toBe(1);
    expect(closestApproach([40, 0, -300], [0, 0, 300])).toEqual({ time: 1, distance: 40 });
  });

  test('a dead pilot hears no cockpit warnings, and no ship is fine', () => {
    const t = new CueTracker();
    expect(t.step(frame([ship(0, { alive: false, hull: 0, shield: 0 })]), 0, DT)).toEqual([]);
    expect(t.step(frame([]), null, DT)).toEqual([]);
  });
});

describe('combat intensity', () => {
  const run = (m: IntensityMeter, f: () => FrameResult, seconds: number): number => {
    for (let i = 0; i < seconds * 60; i++) m.step(f(), 0, DT);
    return m.value;
  };
  test('quiet cruise is low, a brawl is high, and it rises faster than it falls', () => {
    const m = new IntensityMeter();
    const calm = (): FrameResult => frame([ship(0), ship(7, { pos: [5000, 0, 0] })]);
    expect(run(m, calm, 10)).toBeLessThan(0.2);
    let n = 0;
    const brawl = (): FrameResult => frame(
      [ship(0), ship(6, { pos: [200, 0, 0] }), ship(7, { pos: [0, 300, 0] })],
      n++ % 10 ? [] : [{ type: 'hit', targetId: 0, byId: 6, pos: [0, 0, 0], onShield: true, damage: 9 }],
    );
    const hot = run(m, brawl, 4);
    expect(hot).toBeGreaterThan(0.7);
    expect(run(m, calm, 2)).toBeGreaterThan(hot * 0.6);
    expect(run(m, calm, 40)).toBeLessThan(0.25);
  });

  test('is silent outside the battle and lifted in the last minute', () => {
    expect(run(new IntensityMeter(), () => frame([ship(0)], [], [], { phase: 'warmup' }), 5)).toBe(0);
    expect(run(new IntensityMeter(), () => frame([ship(0)], [], [], { timeLeft: 30 }), 5)).toBeGreaterThan(0.3);
  });
});

test('the scripted dogfight reaches every kind of moment', () => {
  const sim = new Skirmish();
  const t = new CueTracker();
  const heard = new Set<string>();
  for (let i = 0; i < SKIRMISH_SECONDS * 60; i++) for (const c of t.step(sim.step(DT), 0, DT)) heard.add(c.sound);
  for (const s of ['laserHelios', 'laserUmbra', 'missileLaunch', 'lockTick', 'lockOn', 'missileWarn', 'shieldDown', 'hullHit', 'lowHull', 'boomShip', 'boomCapital', 'evade', 'boostOn', 'flak', 'turret', 'whizz']) {
    expect(heard, s).toContain(s);
  }
});

test('fft finds a tone', () => {
  const n = 256;
  const re = Float32Array.from({ length: n }, (_, i) => Math.sin((2 * Math.PI * 20 * i) / n));
  const im = new Float32Array(n);
  fft(re, im);
  const mag = Array.from({ length: n / 2 }, (_, i) => Math.hypot(re[i]!, im[i]!));
  expect(mag.indexOf(Math.max(...mag))).toBe(20);
});
