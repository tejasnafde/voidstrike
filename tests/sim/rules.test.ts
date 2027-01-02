import { describe, expect, test } from 'vitest';
import { ASTEROIDS, CAPITALS } from '../../src/shared/map';
import { FEEL, SHIP_STATS } from '../../src/shared/ships';
import type { Sim, SimEvent, Vec3 } from '../../src/shared/types';
import { createSim } from '../../src/sim';
import { turnFactor } from '../../src/sim/flight';
import { dot, forward } from '../../src/sim/vec';
import { HARDPOINTS } from '../../src/sim/world';
import { attack, duel, human, input, inputs, place, run } from './helpers';

const fire = input({ firePrimary: true });
const hold = input();
const of = <T extends SimEvent['type']>(events: SimEvent[], type: T) => events.filter((e): e is Extract<SimEvent, { type: T }> => e.type === type);

describe('flight', () => {
  test('ships always move, faster with throttle and boost, and brake below the slowest cruise', () => {
    const { sim, a } = duel(3000);
    const st = SHIP_STATS.fighter;
    const settle = (patch: object): number => {
      place(a, [0, 2500, 2000]);
      run(sim, 150, inputs([0, input(patch)]));
      return Math.hypot(...a.vel);
    };
    expect(settle({ throttle: 0 })).toBeCloseTo(st.minSpeed, 0);
    expect(settle({ throttle: 1 })).toBeCloseTo(st.maxSpeed, 0);
    expect(settle({ throttle: 1, boost: true })).toBeCloseTo(st.boostSpeed, 0);
    expect(settle({ throttle: 0, brake: true })).toBeLessThan(st.minSpeed * 0.7);
  });

  test('stick directions match the contract', () => {
    const { sim, a } = duel(3000);
    const after = (patch: object): Vec3 => {
      place(a, [0, 2500, 2000]);
      run(sim, 40, inputs([0, input(patch)]));
      return [a.pos[0], a.pos[1] - 2500, a.rot[2]];
    };
    expect(after({ pitch: 1 })[1]).toBeGreaterThan(2);
    expect(after({ yaw: 1 })[0]).toBeGreaterThan(2);
    // Clockwise seen from behind is a negative turn about +Z.
    expect(after({ roll: 1 })[2]).toBeLessThan(-0.1);
  });

  test('turning is as quick at idle, flat out and in boost, and tighter on the brake', () => {
    const { sim, a } = duel(3000);
    const rate = (patch: object): number => {
      place(a, [0, 2500, 2000]);
      run(sim, 90, inputs([0, input({ pitch: 1, ...patch })]));
      return a.angVel![0];
    };
    for (const patch of [{ throttle: 0 }, { throttle: 1 }, { boost: true }]) expect(rate(patch)).toBeCloseTo(SHIP_STATS.fighter.pitchRate, 2);
    expect(rate({ throttle: 0, brake: true })).toBeGreaterThan(rate({ throttle: 0 }) * 1.1);
  });

  test('a pilot in a fighter turns right round in about a second, and flies the new way', () => {
    const { sim, a } = duel(3000);
    run(sim, 60, inputs([0, input({ pitch: 1 })]));
    run(sim, 12, inputs([0, hold]));
    // It set off along -Z.
    expect(a.vel[2] / Math.hypot(...a.vel)).toBeGreaterThan(0.85);
  });

  test('the turn rate drops off either side of mid throttle only when there is a floor', () => {
    for (const st of Object.values(SHIP_STATS)) {
      expect(turnFactor(st.boostSpeed, st.minSpeed, st.maxSpeed)).toBe(1);
      const at = (v: number): number => turnFactor(v, st.minSpeed, st.maxSpeed, 0.85);
      expect(at((st.minSpeed + st.maxSpeed) / 2)).toBe(1);
      for (const v of [0, st.minSpeed, st.maxSpeed, st.boostSpeed]) expect(at(v)).toBeCloseTo(0.85);
      expect(at(st.minSpeed + (st.maxSpeed - st.minSpeed) * 0.75)).toBeCloseTo(0.925);
      expect(st.yawRate / st.pitchRate).toBeCloseTo(0.9, 1);
    }
  });

  test('the ship reaches most of its turn rate in 0.1 s', () => {
    const { sim, a } = duel(3000);
    run(sim, 6, inputs([0, input({ yaw: 1 })]));
    expect(-a.angVel![1]).toBeGreaterThan(SHIP_STATS.fighter.yawRate * 0.85);
  });

  test('boost runs dry and stays off until the button is let go', () => {
    const { sim, a } = duel(3000);
    run(sim, 60 * 5, inputs([0, input({ boost: true })]));
    expect(a.boosting).toBe(false);
    run(sim, 1);
    run(sim, 1, inputs([0, hold]));
    run(sim, 1, inputs([0, input({ boost: true })]));
    expect(a.boosting).toBe(true);
  });

  test('evade dashes sideways, ends level, and needs its cooldown and a fresh press', () => {
    const { sim, a } = duel(3000);
    const roll = inputs([0, input({ evade: 1 })]);
    const events = run(sim, 60, roll);
    expect(of(events, 'evade')).toEqual([{ type: 'evade', shipId: 0, dir: 1 }]);
    expect(a.pos[0]).toBeGreaterThan(35);
    expect(Math.abs(a.rot[2])).toBeLessThan(0.01);
    run(sim, 1, inputs([0, hold]));
    expect(of(run(sim, 1, roll), 'evade')).toHaveLength(0);
    run(sim, 60 * 4, inputs([0, hold]));
    expect(of(run(sim, 1, roll), 'evade')).toHaveLength(1);
  });

  test('the edge of the arena turns a ship round', () => {
    const { sim, a } = duel(3000);
    place(a, [0, 2500, -4600]);
    let far = 0;
    for (let i = 0; i < 60 * 15; i++) {
      sim.step(inputs([0, input({ throttle: 1 })]));
      far = Math.max(far, Math.hypot(...a.pos));
    }
    expect(far).toBeGreaterThan(5400);
    expect(far).toBeLessThan(6050);
    expect(Math.hypot(...a.pos)).toBeLessThan(5300);
  });

  test('a glancing touch costs little and a head-on crash kills', () => {
    const skim = duel(3000);
    // Shallow, into the flat roof over the capital ship's hangar, bow to stern.
    place(skim.a, [100, 82, -2050]);
    skim.a.rot = [0, Math.SQRT1_2, 0, Math.SQRT1_2];
    skim.a.vel = [-100, -25, 0];
    const touch = run(skim.sim, 60, inputs([0, input({ pitch: -0.05 })]));
    expect(of(touch, 'scrape').length).toBeGreaterThan(0);
    expect(skim.a.alive).toBe(true);
    expect(skim.a.hull).toBe(skim.a.hullMax);

    const rock = duel(3000);
    // Straight down at the moon.
    place(rock.a, [0, -2300, 900]);
    rock.a.rot = [-Math.SQRT1_2, 0, 0, Math.SQRT1_2];
    rock.a.vel = [0, -300, 0];
    const events = run(rock.sim, 240, inputs([0, input({ boost: true })]));
    expect(of(events, 'kill')).toEqual([{ type: 'kill', killerId: 0, victimId: 0 }]);
    expect(rock.sim.state.score).toEqual([0, 0]);
  });
});

describe('aim assist', () => {
  /** Yaw rate one tick into a light touch, before the pull has anything to do, starting with the nose `off` radians above the locked target. */
  const turn = (cmd: object, off: number, gap = 600, prepare?: (d: ReturnType<typeof duel>) => void): number => {
    const d = duel(gap);
    d.a.lockTargetId = 5;
    d.a.rot = [Math.sin(off / 2), 0, 0, Math.cos(off / 2)];
    prepare?.(d);
    run(d.sim, 1, inputs([0, input({ yaw: 0.2, ...cmd })], [5, hold]));
    return -d.a.angVel![1];
  };

  test('a controller pilot turns slower near a locked target, a mouse pilot does not', () => {
    const mouse = turn({}, 0);
    const pad = turn({ assist: 1 }, 0);
    expect(pad).toBeLessThan(mouse * 0.5);
    expect(pad).toBeGreaterThan(mouse * 0.35);
    const low = turn({ assist: 0.5 }, 0);
    expect(low).toBeGreaterThan(pad);
    expect(low).toBeLessThan(mouse);
    expect(turn({ assist: 0 }, 0)).toBe(mouse);
  });

  test('no slowdown off target, out of range, or behind cover', () => {
    expect(turn({ assist: 1 }, 0.3)).toBe(turn({}, 0.3));
    expect(turn({ assist: 1 }, 0, 1800)).toBe(turn({}, 0, 1800));
    // A rock between them.
    const hidden = (d: ReturnType<typeof duel>): void => {
      const rock = ASTEROIDS.find((r) => r.radius > 60 && r.radius < 200)!;
      place(d.a, [rock.pos[0], rock.pos[1], rock.pos[2] + rock.radius + 300]);
      place(d.b, [rock.pos[0], rock.pos[1], rock.pos[2] - rock.radius - 300]);
    };
    expect(turn({ assist: 1 }, 0, 600, hidden)).toBe(turn({}, 0, 600, hidden));
  });

  /** Radians between the nose and the target after `ticks`, starting `off` above it. */
  const offAfter = (cmd: object, off: number, ticks: number): number => {
    const { sim, a, b } = duel(600);
    a.lockTargetId = 5;
    a.rot = [Math.sin(off / 2), 0, 0, Math.cos(off / 2)];
    run(sim, ticks, inputs([0, input(cmd)], [5, hold]));
    const to = [b.pos[0] - a.pos[0], b.pos[1] - a.pos[1], b.pos[2] - a.pos[2]] as const;
    const nose = forward(a.rot, [0, 0, 0]);
    return Math.acos(Math.min(1, dot(nose, [...to]) / Math.hypot(...to)));
  };

  test('the nose settles on a target in the cone, for a controller pilot only', () => {
    expect(offAfter({ assist: 1 }, 0.15, 60)).toBeLessThan(0.02);
    expect(offAfter({}, 0.15, 60)).toBeGreaterThan(0.1);
    // Low is weaker, and outside the cone nothing happens.
    expect(offAfter({ assist: 0.5 }, 0.15, 12)).toBeGreaterThan(offAfter({ assist: 1 }, 0.15, 12));
    expect(offAfter({ assist: 1 }, 0.3, 60)).toBe(offAfter({}, 0.3, 60));
  });

  test('the pull never holds back a full stick', () => {
    const rate = (pull: number): number => {
      const before = FEEL.assistPull;
      FEEL.assistPull = pull;
      try {
        return offAfter({ assist: 1, pitch: 1 }, 0.1, 6);
      } finally {
        FEEL.assistPull = before;
      }
    };
    expect(rate(0.9)).toBe(rate(0));
    // And most of the stick is enough to leave the target quickly.
    expect(offAfter({ assist: 1, pitch: 0.6 }, 0, 30)).toBeGreaterThan(FEEL.assistCone);
  });

  test('bots turn no faster than before the ships got quicker', () => {
    const sim = createSim({ seed: 7, mode: 'dogfight', players: [], durationSec: 600, botSkill: 1 });
    let top = 0;
    for (let i = 0; i < 60 * 60; i++) {
      sim.step(new Map());
      for (const s of sim.state.ships) {
        // No input yet while the countdown runs.
        if (s.alive && s.lastInput) top = Math.max(top, Math.abs(s.lastInput.pitch), Math.abs(s.lastInput.yaw));
      }
    }
    expect(top).toBeGreaterThan(0.5);
    expect(top).toBeLessThanOrEqual(1 / 1.75 + 1e-9);
  });

  test('the guns bend from further out for a controller pilot only', () => {
    // 0.1 rad off the nose: outside the bend every ship has, inside the assisted one.
    const shot = (cmd: object): number => {
      const { sim, a } = duel(600);
      a.lockTargetId = 5;
      a.rot = [Math.sin(0.05), 0, 0, Math.cos(0.05)];
      const e = of(run(sim, 1, inputs([0, input({ firePrimary: true, ...cmd })], [5, hold])), 'fire')[0]!;
      return Math.asin(e.dir[1]);
    };
    expect(shot({})).toBeGreaterThan(0.09);
    expect(shot({ assist: 1 })).toBeLessThan(0.07);
  });

  test('a bot that takes over a controller pilot flies without it', () => {
    const { sim, a } = duel(600);
    run(sim, 3, inputs([0, input({ assist: 1 })], [5, hold]));
    expect(a.lastInput!.assist).toBe(1);
    sim.setPilot(0, null);
    for (let i = 0; i < 4; i++) {
      run(sim, 1, inputs([5, hold]));
      expect(sim.state.ships[0]!.lastInput!.assist).toBeUndefined();
    }
  });
});

describe('guns, shields, missiles', () => {
  test('lasers take the shield first, then the hull, then score a kill', () => {
    const { sim, a, b } = duel(300);
    const events = run(sim, 60 * 6, inputs([0, fire], [5, hold]));
    const hits = of(events, 'hit').filter((h) => h.targetId === 5);
    expect(hits[0]!.onShield).toBe(true);
    expect(hits.some((h) => !h.onShield)).toBe(true);
    expect(of(events, 'kill')[0]).toEqual({ type: 'kill', killerId: 0, victimId: 5 });
    expect(b.alive).toBe(false);
    expect(a.kills).toBe(1);
    expect(b.deaths).toBe(1);
    expect(sim.state.score).toEqual([1, 0]);
  });

  test('the shield comes back after its delay; the hull does not', () => {
    const { sim, b } = duel(3000);
    b.shield = 0;
    b.hull = 50;
    b.shieldDelay = SHIP_STATS.fighter.shieldDelay;
    run(sim, Math.floor(60 * SHIP_STATS.fighter.shieldDelay) - 2);
    expect(b.shield).toBe(0);
    run(sim, 60 * 8);
    expect(b.shield).toBe(b.shieldMax);
    expect(b.hull).toBe(50);
  });

  test('holding the trigger overheats the guns until they cool', () => {
    const { sim, a } = duel(3000);
    let ticks = 0;
    while (!a.overheated && ticks++ < 60 * 10) sim.step(inputs([0, fire]));
    expect(ticks / 60).toBeGreaterThan(2);
    expect(ticks / 60).toBeLessThan(5);
    expect(of(run(sim, 30, inputs([0, fire])), 'fire')).toHaveLength(0);
    expect(of(run(sim, 120, inputs([0, fire])), 'fire').length).toBeGreaterThan(0);
  });

  test('a missile needs a full lock, homes in, and is restocked slowly', () => {
    const { sim, a, b } = duel(700);
    const trigger = inputs([0, input({ fireSecondary: true })], [5, input({ yaw: 0.25 })]);
    expect(of(run(sim, 30, trigger), 'fire')).toHaveLength(0);
    const events = run(sim, 60, trigger);
    expect(of(events, 'lock')[0]).toEqual({ type: 'lock', shipId: 0, targetId: 5 });
    expect(of(events, 'fire')[0]!.kind).toBe('missile');
    expect(a.missiles).toBe(3);
    run(sim, 240, inputs([0, hold], [5, input({ yaw: 0.25 })]));
    expect(b.hull + b.shield).toBeLessThan(b.hullMax + b.shieldMax);
    run(sim, 60 * 15, inputs([0, hold]));
    expect(a.missiles).toBe(4);
  });

  test('a lock builds on a target well off the nose, and fades slower than it built', () => {
    const { sim, a, b } = duel(700);
    const swing = (rad: number): void => {
      a.pos = [0, 2500, 0];
      b.pos = [Math.sin(rad) * 700, 2500, -Math.cos(rad) * 700];
    };
    const fly = (rad: number, ticks: number): void => {
      for (let i = 0; i < ticks; i++) {
        swing(rad);
        run(sim, 1, inputs([0, hold], [5, hold]));
      }
    };
    fly(0.37, 60);
    expect(a.lockProgress).toBe(1);
    fly(0.43, 30);
    expect(a.lockProgress).toBeCloseTo(0.5, 1);
  });

  test('an evade shakes off a close missile and clears the lock', () => {
    const { sim, a, b } = duel(700);
    run(sim, 85, inputs([0, input({ fireSecondary: true })], [5, hold]));
    const missile = sim.state.projectiles.find((p) => p.kind === 'missile')!;
    expect(missile.targetId).toBe(5);
    run(sim, 40, inputs([0, hold], [5, hold]));
    a.lockProgress = 1;
    run(sim, 1, inputs([0, hold], [5, input({ evade: -1 })]));
    expect(missile.targetId).toBe(-1);
    expect(a.lockProgress).toBeLessThan(0.1);
    run(sim, 300, inputs([0, hold], [5, hold]));
    expect(b.shield).toBe(b.shieldMax);
  });

  test('cycle target walks through enemies on each press', () => {
    const { sim, a } = duel(500);
    const other = sim.state.ships[6]!;
    other.alive = true;
    place(other, [200, 2500, -900]);
    run(sim, 1, inputs([0, hold]));
    expect(a.lockTargetId).toBe(5);
    run(sim, 5, inputs([0, input({ cycleTarget: true })]));
    expect(a.lockTargetId).toBe(6);
    run(sim, 1, inputs([0, hold]));
    run(sim, 1, inputs([0, input({ cycleTarget: true })]));
    expect(a.lockTargetId).toBe(5);
  });

  test('a dead pilot launches again from the home hangar after about five seconds', () => {
    const { sim, b } = duel(300);
    b.hull = 1;
    b.shield = 0;
    run(sim, 60, inputs([0, fire], [5, hold]));
    expect(b.alive).toBe(false);
    expect(b.respawnIn).toBeGreaterThan(3.5);
    const events = run(sim, 300);
    expect(of(events, 'spawn').map((e) => e.shipId)).toEqual([5]);
    expect(b.hull).toBe(b.hullMax);
    expect(Math.abs(b.pos[2])).toBeGreaterThan(1200);
  });
});

describe('capital ships', () => {
  /** Drop a shot right onto a point of team 1's capital ship. */
  function strike(sim: Sim, at: Vec3, damage: number): void {
    sim.state.projectiles.push({ id: 7, kind: 'laser', ownerId: 0, team: 0, pos: [at[0], at[1] + 60, at[2]], vel: [0, -1150, 0], targetId: -1, life: 1, damage, capitalDamage: 1 });
    run(sim, 8);
  }
  const cap = CAPITALS[1];
  const deck: Vec3 = [cap.pos[0] + 200, 48, cap.pos[2]];
  const generators = [...HARDPOINTS].filter(([id]) => id > cap.id && id <= cap.id + 3);

  test('the hull is immune until the last generator falls, and its loss ends the match', () => {
    const { sim } = duel(3000, { mode: 'fleet' });
    attack(sim, 0);
    const target = sim.state.capitals[1]!;
    const engine = target.hardpoints.find((h) => h.kind === 'engine')!;
    strike(sim, deck, 5000);
    expect(target.hull).toBe(target.hullMax);
    generators.forEach(([id], i) => {
      expect(target.shielded).toBe(true);
      const h = target.hardpoints[id - cap.id - 1]!;
      if (i < 2) strike(sim, HARDPOINTS.get(id)!.pos, 1e5);
      else {
        // The third hangs under the hull: shoot it from below.
        const p = HARDPOINTS.get(id)!.pos;
        sim.state.projectiles.push({ id: 8, kind: 'laser', ownerId: 0, team: 0, pos: [p[0], p[1] - 60, p[2]], vel: [0, 1150, 0], targetId: -1, life: 1, damage: 1e5, capitalDamage: 1 });
        run(sim, 8);
      }
      expect(h.alive).toBe(false);
    });
    expect(target.shielded).toBe(false);
    expect(engine.hp).toBe(engine.hpMax);
    strike(sim, deck, 100);
    expect(target.hull).toBe(target.hullMax - 100);
    strike(sim, deck, 1e6);
    expect(target.alive).toBe(false);
    expect(sim.state.phase).toBe('ended');
    expect(sim.state.winner).toBe(0);
  });

  test('nothing hurts them in Dogfight', () => {
    const { sim } = duel(3000, { mode: 'dogfight' });
    strike(sim, HARDPOINTS.get(cap.id + 1)!.pos, 1e6);
    strike(sim, deck, 1e6);
    const c = sim.state.capitals[1]!;
    expect(c.hull).toBe(c.hullMax);
    expect(c.hardpoints.every((h) => h.hp === h.hpMax)).toBe(true);
  });

  test('flak opens up on an enemy that comes close, never on a friend', () => {
    const { sim, a, b } = duel(3000);
    place(a, [0, 300, 2700]);
    place(b, [300, 300, 2700]);
    const events = run(sim, 300, inputs([0, hold], [5, hold]));
    const flak = of(events, 'fire').filter((e) => e.kind === 'flak');
    expect(flak.length).toBeGreaterThan(5);
    expect(flak.every((e) => e.team === 1)).toBe(true);
    expect(of(events, 'hit').some((h) => h.targetId === 5)).toBe(false);
  });
});

test('dogfight ends at the kill limit', () => {
  const players = [human('a', 0)];
  const sim = createSim({ seed: 1, mode: 'dogfight', killLimit: 2, players, durationSec: 600, botSkill: 1 });
  let guard = 0;
  while (sim.state.phase !== 'ended' && guard++ < 40_000) sim.step(new Map());
  expect(Math.max(...sim.state.score)).toBeGreaterThanOrEqual(2);
  expect(sim.state.timeLeft).toBeGreaterThan(0);
  expect(sim.state.winner).not.toBeNull();
});
