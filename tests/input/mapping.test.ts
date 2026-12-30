import { describe, expect, test } from 'vitest';
import {
  hysteresis, NavRepeat, pitchFrom, PressLatch, responseCurve, shapeAxis, shapeMouse, shapeStick, stepMouseStick, stepThrottle, TUNING,
} from '../../src/input/mapping';

const len = (v: readonly [number, number]): number => Math.hypot(v[0], v[1]);

describe('stick shaping', () => {
  test('drift inside the deadzone is exactly zero', () => {
    expect(shapeStick(0.07, -0.07, TUNING.aim)).toEqual([0, 0]);
  });

  test('output rises from zero at the deadzone edge, without a jump', () => {
    expect(len(shapeStick(TUNING.aim.inner + 0.001, 0, TUNING.aim))).toBeLessThan(0.002);
  });

  test('direction survives, so diagonals do not snap to an axis', () => {
    const [x, y] = shapeStick(0.3, 0.52, TUNING.aim);
    expect(Math.atan2(y, x)).toBeCloseTo(Math.atan2(0.52, 0.3), 10);
  });

  test('full deflection is the full rate at every sensitivity', () => {
    for (const s of [0.5, 1, 2]) {
      expect(len(shapeStick(0.95, 0, TUNING.aim, s))).toBeCloseTo(1);
      expect(len(shapeStick(1, 1, TUNING.aim, s))).toBeCloseTo(1);
    }
  });

  test('half stick aims, and the edge is much steeper', () => {
    const half = shapeStick(0.5, 0, TUNING.aim)[0];
    expect(half).toBeGreaterThan(0.18);
    expect(half).toBeLessThan(0.3);
    const slope = (x: number): number => (responseCurve(x + 0.01, TUNING.aim.centre) - responseCurve(x, TUNING.aim.centre)) / 0.01;
    expect(slope(0.95)).toBeGreaterThan(6 * slope(0.02));
  });

  test('the curve never goes back and sensitivity raises the middle', () => {
    let last = -1;
    for (let x = 0; x <= 1; x += 0.02) {
      const v = responseCurve(x, TUNING.aim.centre);
      expect(v).toBeGreaterThan(last);
      last = v;
    }
    const at = (s: number): number => shapeStick(0.5, 0, TUNING.aim, s)[0];
    expect(at(0.5)).toBeLessThan(at(1));
    expect(at(1)).toBeLessThan(at(2));
  });

  test('broken drivers cannot send NaN into the sim', () => {
    expect(shapeStick(NaN, 0, TUNING.aim)).toEqual([0, 0]);
    expect(shapeAxis(Infinity, NaN, TUNING.lever, 0.2)).toBe(0);
  });

  test('a slightly crooked throttle push does not roll', () => {
    expect(shapeAxis(0.3, 0.95, TUNING.lever, TUNING.crossGate)).toBe(0);
    expect(shapeAxis(0.3, 0, TUNING.lever, TUNING.crossGate)).toBeGreaterThan(0);
  });
});

describe('triggers, throttle and presses', () => {
  test('a trigger near its threshold does not chatter', () => {
    let on = false;
    let changes = 0;
    for (const v of [0.1, 0.31, 0.28, 0.31, 0.25, 0.3, 0.1]) {
      const next = hysteresis(on, v, TUNING.fireOn, TUNING.fireOff);
      if (next !== on) changes++;
      on = next;
    }
    expect(changes).toBe(2);
  });

  test('the lever holds its place, stays in range and ignores the frame rate', () => {
    const run = (fps: number): number => {
      let t = 0.2;
      for (let i = 0; i < fps / 4; i++) t = stepThrottle(t, 1, 1 / fps, 'hold');
      return t;
    };
    expect(run(40)).toBeCloseTo(run(240));
    expect(stepThrottle(0.7, 0, 1, 'hold')).toBe(0.7);
    expect(stepThrottle(0.7, 1, 9, 'hold')).toBe(1);
    expect(stepThrottle(0.7, -1, 9, 'hold')).toBe(0);
  });

  test('the spring throttle covers idle, cruise and full', () => {
    expect(stepThrottle(0, -1, 0.1, 'spring')).toBe(0);
    expect(stepThrottle(0, 0, 0.1, 'spring')).toBe(TUNING.throttleCruise);
    expect(stepThrottle(0, 1, 0.1, 'spring')).toBe(1);
  });

  test('a tap between two frames lasts longer than a sim tick, then ends', () => {
    const latch = new PressLatch();
    latch.press();
    let ms = 0;
    while (latch.step(false, 0.007)) ms += 7;
    expect(ms).toBeGreaterThan(1000 / 60);
    expect(ms).toBeLessThan(60);
  });

  test('a held direction steps once, waits, then repeats', () => {
    const r = new NavRepeat();
    let steps = 0;
    for (let t = 0; t < 0.4; t += 0.02) if (r.step(true, 0.02)) steps++;
    expect(steps).toBe(1);
    for (let t = 0; t < 0.5; t += 0.02) if (r.step(true, 0.02)) steps++;
    expect(steps).toBeGreaterThanOrEqual(4);
    r.step(false, 0.02);
    expect(r.step(true, 0.02)).toBe(true);
  });
});

describe('mouse', () => {
  test('the virtual stick is round, recentres, and does not depend on the frame rate', () => {
    expect(len(stepMouseStick([0, 0], 5000, 5000, 0.016, 1, 'spring'))).toBeCloseTo(1);
    const settle = (fps: number): number => {
      let s: [number, number] = [0.8, 0];
      for (let i = 0; i < fps; i++) s = stepMouseStick(s, 0, 0, 1 / fps, 1, 'spring');
      return s[0];
    };
    expect(settle(30)).toBeCloseTo(settle(144));
    expect(settle(60)).toBeLessThan(0.1);
  });

  test('sensitivity scales mouse travel', () => {
    const at = (s: number): number => shapeMouse(stepMouseStick([0, 0], 100, 0, 0, s, 'spring'), 'spring')[0];
    expect(at(2)).toBeGreaterThan(at(1) * 1.8);
  });

  test('spring keeps its numbers: 340 counts to the edge, a tenth left after a second', () => {
    expect(stepMouseStick([0, 0], 170, 0, 0, 1, 'spring')[0]).toBeCloseTo(0.5);
    expect(stepMouseStick([1, 0], 0, 0, 1, 1, 'spring')[0]).toBeCloseTo(Math.exp(-2.4));
    expect(shapeMouse([0.5, 0], 'spring')[0]).toBeCloseTo(responseCurve(0.47 / 0.97, 0.35));
  });

  test('hold keeps the turn without any motion, at any frame rate', () => {
    let s = stepMouseStick([0, 0], 200, -100, 0.016, 1, 'hold');
    const [yaw, pitch] = shapeMouse(s, 'hold');
    expect(yaw).toBeGreaterThan(0);
    for (let i = 0; i < 600; i++) s = stepMouseStick(s, 0, 0, i % 2 ? 1 / 30 : 1 / 240, 1, 'hold');
    expect(shapeMouse(s, 'hold')).toEqual([yaw, pitch]);
  });

  test('hold clamps at full deflection, and the way back starts at once', () => {
    let s = stepMouseStick([0, 0], 9000, 0, 0.016, 1, 'hold');
    expect(s).toEqual([1, 0]);
    expect(shapeMouse(s, 'hold')[0]).toBeCloseTo(1);
    s = stepMouseStick(s, -TUNING.mouse.hold.radius / 2, 0, 0.016, 1, 'hold');
    expect(s[0]).toBeCloseTo(0.5);
    expect(len(stepMouseStick([0, 0], 5000, 5000, 0.016, 1, 'hold'))).toBeCloseTo(1);
  });

  test('hold has a dead zone, without a jump at its edge, that slow motion still leaves', () => {
    const { inner, radius } = TUNING.mouse.hold;
    expect(shapeMouse([inner * 0.7, -inner * 0.7], 'hold')).toEqual([0, 0]);
    expect(len(shapeMouse([inner + 0.001, 0], 'hold'))).toBeLessThan(0.002);
    let s: [number, number] = [0, 0];
    for (let i = 0; i < radius / 5; i++) s = stepMouseStick(s, 1, 0, 1 / 240, 1, 'hold');
    expect(shapeMouse(s, 'hold')[0]).toBeGreaterThan(0.05);
  });

  test('near the centre one count turns as much in hold as in spring', () => {
    const perCount = (mode: 'hold' | 'spring', inner: number): number => {
      const at = (n: number): number => shapeMouse(stepMouseStick([inner, 0], n, 0, 0, 1, mode), mode)[0];
      return at(5) - at(0);
    };
    expect(perCount('hold', TUNING.mouse.hold.inner) / perCount('spring', TUNING.mouse.inner)).toBeCloseTo(1, 1);
  });

  test('up is nose up, and invert flips it', () => {
    expect(pitchFrom(-0.5, false)).toBe(0.5);
    expect(pitchFrom(-0.5, true)).toBe(-0.5);
  });
});
