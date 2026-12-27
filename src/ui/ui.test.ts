import { describe, expect, it } from 'vitest';
import type { Quat, Vec3 } from '../shared/types';
import { buildFont, outline } from './font/build';
import { GLYPHS } from './font/glyphs';
import { FONT_STYLES } from './font';
import { clock, leadPoint, metres, radarPoint, screenAngle, toLocal } from './hud/math';
import { cleanCode, CODE_CHARS, nameCase, showCode } from './menus';
import { createFramePacer } from './pacer';
import { familyFromName } from './labels';

const near = (a: readonly number[], b: readonly number[]): void => a.forEach((v, i) => expect(v).toBeCloseTo(b[i]!, 5));

describe('radar', () => {
  it('puts ahead in the centre, abeam halfway and astern on the rim', () => {
    near(radarPoint([0, 0, -500]), [0, 0]);
    near(radarPoint([300, 0, 0]), [0.5, 0]);
    near(radarPoint([0, 300, 0]), [0, -0.5]);
    expect(Math.hypot(...radarPoint([1, 0, 1000]))).toBeCloseTo(1, 2);
    near(radarPoint([0, 0, 500]), [0, 1]);
  });

  it('sees the world from the ship', () => {
    // Turned a quarter left: world -X is ahead.
    const left: Quat = [0, Math.SQRT1_2, 0, Math.SQRT1_2];
    near(toLocal([10, 0, 0], left, [-90, 0, 0]), [0, 0, -100]);
  });

  it('points arrows the way to steer', () => {
    expect(screenAngle([1, 0, 0])).toBeCloseTo(0);
    expect(screenAngle([0, 1, 0])).toBeCloseTo(-Math.PI / 2);
  });
});

describe('lead marker', () => {
  it('is where the shot and the target meet', () => {
    const pos: Vec3 = [0, 0, -800];
    const vel: Vec3 = [200, 0, 0];
    const p = leadPoint([0, 0, 0], pos, vel, 1150);
    const t = Math.hypot(...p) / 1150;
    expect(p[0]).toBeCloseTo(vel[0] * t, 0);
  });

  it('aims further ahead when the picture is late', () => {
    const at = (delay: number): number => leadPoint([0, 0, 0], [0, 0, -800], [200, 0, 0], 1150, delay)[0];
    expect(at(0.1) - at(0)).toBeGreaterThan(19.5);
    expect(at(0.1) - at(0)).toBeLessThan(21.5);
  });
});

describe('text', () => {
  it('formats clocks and distances', () => {
    expect([clock(600), clock(59.2), clock(0), clock(-1)]).toEqual(['10:00', '1:00', '0:00', '0:00']);
    expect([metres(843), metres(1240)]).toEqual(['840 m', '1.2 km']);
  });

  it('reads a room code however it is typed', () => {
    expect(cleanCode(' kx7-m2q\n')).toBe('KX7M2Q');
    expect(cleanCode('KX7-M2Q-EXTRA')).toHaveLength(6);
    expect(showCode('KX7M2Q')).toBe('KX7-M2Q');
    expect(CODE_CHARS).not.toMatch(/[01IO]/);
  });

  it('gives controller-typed names a capital', () => {
    expect(nameCase('RED KITE-9')).toBe('Red Kite-9');
  });

  it('knows the common pads', () => {
    expect(familyFromName('DualSense Wireless Controller')).toBe('playstation');
    expect(familyFromName('Xbox Wireless Controller (STANDARD GAMEPAD)')).toBe('xbox');
    expect(familyFromName('Pro Controller')).toBe('switch');
    expect(familyFromName(null)).toBe('generic');
  });
});

describe('typeface', () => {
  it('has every letter and figure, inside its line', () => {
    for (const ch of 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789') {
      for (const style of FONT_STYLES) {
        const o = outline(GLYPHS[ch]!, style);
        expect(o.contours.length, ch).toBeGreaterThan(0);
        for (const [x, y] of o.contours.flat()) {
          expect(Number.isFinite(x) && Number.isFinite(y), ch).toBe(true);
          expect(y, ch).toBeGreaterThan(-240);
          expect(y, ch).toBeLessThan(860);
        }
      }
    }
  });

  it('gives all figures one width, so clocks do not jitter', () => {
    for (const style of FONT_STYLES) expect(new Set([...'0123456789'].map((d) => outline(GLYPHS[d]!, style).advance)).size).toBe(1);
  });

  it('writes a TrueType file', () => {
    const v = new DataView(buildFont(FONT_STYLES[0]!).buffer);
    expect(v.getUint32(0)).toBe(0x00010000);
    expect(v.getUint16(4)).toBe(11);
  });
});

describe('frame pacer', () => {
  const simulate = (hz: number, cap: 60 | 120 | 0, seconds = 2, jitterMs = 0): number => {
    const pacer = createFramePacer(cap);
    const step = 1000 / hz;
    let ran = 0;
    const total = Math.round(hz * seconds);
    for (let i = 0; i < total; i++) {
      const j = jitterMs ? ((i % 3) - 1) * jitterMs : 0;
      if (pacer.shouldRun(1000 + i * step + j)) ran++;
    }
    return ran / seconds;
  };

  it('holds 60 fps without drift on 60, 120, 144, and 180 Hz displays', () => {
    expect(simulate(60, 60, 2, 0.5)).toBeCloseTo(60, 0);
    expect(simulate(120, 60, 2, 0.2)).toBeCloseTo(60, 0);
    expect(simulate(144, 60, 2, 0)).toBeCloseTo(60, 0);
    expect(simulate(180, 60, 2, 0.2)).toBeCloseTo(60, 0);
  });

  it('holds 120 fps on 120, 144, and 180 Hz displays and passes all frames when uncapped', () => {
    expect(simulate(120, 120, 2, 0.4)).toBeCloseTo(120, 0);
    expect(simulate(144, 120, 2, 0)).toBeCloseTo(120, 0);
    expect(simulate(180, 120, 2, 0.1)).toBeCloseTo(120, 0);
    expect(simulate(180, 0, 2, 0)).toBeCloseTo(180, 0);
  });

  it('re-anchors after a long stall without bursting back-to-back frames', () => {
    const pacer = createFramePacer(60);
    expect(pacer.shouldRun(1000)).toBe(true);
    // 250 ms stall
    expect(pacer.shouldRun(1250)).toBe(true);
    // Next 180 Hz callback 5.56 ms later must still be skipped
    expect(pacer.shouldRun(1255.56)).toBe(false);
    expect(pacer.shouldRun(1261.11)).toBe(false);
    expect(pacer.shouldRun(1266.67)).toBe(true);
  });

  it('keeps governor EMA below 17.2 ms on 60/120/144/180 Hz under a 60 fps cap', () => {
    for (const hz of [60, 120, 144, 180]) {
      const pacer = createFramePacer(60);
      const step = 1000 / hz;
      let last = 1000;
      let avg = 16;
      let maxAvg = 0;
      for (let i = 1; i <= hz * 3; i++) {
        const now = 1000 + i * step;
        if (!pacer.shouldRun(now)) continue;
        const dt = Math.min((now - last) / 1000, 0.1);
        last = now;
        avg += (Math.min(dt, 0.06) * 1000 - avg) * 0.05;
        if (i > hz / 2) maxAvg = Math.max(maxAvg, avg);
      }
      expect(maxAvg, `${hz} Hz`).toBeLessThan(17.2);
    }
  });
});
