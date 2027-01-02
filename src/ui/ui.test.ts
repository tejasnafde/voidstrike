import { describe, expect, it } from 'vitest';
import { ASTEROIDS, CAPITALS, MOON, STATION } from '../shared/map';
import type { Quat, Vec3 } from '../shared/types';
import { buildFont, outline } from './font/build';
import { GLYPHS } from './font/glyphs';
import { FONT_STYLES, STRONG, TEXT } from './font';
import { captionSide, clock, HIT_RING, hitWidth, leadPoint, metres, MISSILE_RING, missileRefusal, overlaps, radarPoint, RING, rotate, screenAngle, toLocal } from './hud/math';
import { isOccluded } from './hud/occlusion';
import { Pen } from './hud/pen';
import { fitSize, nameWidth } from './fit';
import { cleanCode, CODE_CHARS, nameCase, plateEdge, showCode } from './menus';
import { createFramePacer } from './pacer';
import { inspectShaderErrors, type ShaderCheckGL } from './shader-errors';
import { familyFromName } from './labels';
import { launchLine } from './loading';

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

describe('missile hint', () => {
  const ship = { missiles: 2, missileCooldown: 0, lockTargetId: 5, lockProgress: 1 };

  it('says why a press cannot launch', () => {
    expect(missileRefusal(ship)).toBeNull();
    expect(missileRefusal({ ...ship, lockProgress: 0.99 })).toBe('NO LOCK');
    expect(missileRefusal({ ...ship, lockTargetId: -1, lockProgress: 0 })).toBe('NO LOCK');
    expect(missileRefusal({ ...ship, missiles: 0 })).toBe('NO MISSILES');
  });

  it('stays quiet right after a launch, even of the last missile', () => {
    expect(missileRefusal({ ...ship, missileCooldown: 0.7, lockProgress: 0.3 })).toBeNull();
    expect(missileRefusal({ ...ship, missileCooldown: 0.7, missiles: 0, lockProgress: 0.3 })).toBeNull();
  });
});

describe('HUD room', () => {
  it('hides a label only while it runs into the target caption', () => {
    const caption = new Float64Array([100, 100, 200, 140]);
    expect(overlaps(caption, 150, 120, 260, 135)).toBe(true);
    expect(overlaps(caption, 90, 90, 210, 150)).toBe(true);
    expect(overlaps(caption, 201, 120, 260, 135)).toBe(false);
    expect(overlaps(caption, 150, 141, 260, 155)).toBe(false);
    // No target on screen: nothing is hidden.
    expect(overlaps(new Float64Array(4), 150, 120, 260, 135)).toBe(false);
  });

  it('keeps the marks of a hit inside the gauges, clear of the numbers round them', () => {
    // Half the mark and its dark edge against half the widest gauge and its own.
    expect(HIT_RING + (hitWidth(1) + 2.4) / 2).toBeLessThan(RING - (5.5 + 2.4) / 2);
  });

  it('keeps the missile direction arrow inside the hit ring, clear of the Hull and corner numbers', () => {
    // Arrow tip (base + 13 + half of its 2.4 stroke) stays strictly inside the thickest hit arc.
    expect(MISSILE_RING + 13 + 1.2).toBeLessThan(HIT_RING - (hitWidth(1) + 2.4) / 2);
  });

  it('flips the target caption away from the right and left gauge flanks', () => {
    const cx = 720;
    const cy = 450;
    // Target inside the ring on the right side: right caption would cross the right gauge, so flip left.
    expect(captionSide(cx + 70, cy, 20, 120, cx + 60, cx, cy, 1440, 1)).toBe(-1);
    // Target inside the ring on the left side with lead to the right: left caption would cross the left gauge, so stay right.
    expect(captionSide(cx - 70, cy, 20, 120, cx - 40, cx, cy, 1440, 1)).toBe(1);
    // Target outside the right gauge: right side is clear, left would cross the right gauge.
    expect(captionSide(cx + 220, cy, 20, 120, cx + 260, cx, cy, 1440, 1)).toBe(1);
    // Target near the centre where both sides fit inside the ring: still dodges the lead marker.
    expect(captionSide(cx, cy, 20, 100, cx + 30, cx, cy, 1440, 1)).toBe(-1);
    expect(captionSide(cx, cy, 20, 100, cx - 30, cx, cy, 1440, 1)).toBe(1);
  });

  it('puts a dark edge under text that nearly keeps its strength when the text is faded', () => {
    const edges: [alpha: number, width: number][] = [];
    let fill = 0;
    const c = {
      globalAlpha: 1, lineWidth: 0, lineJoin: 'miter',
      strokeText: () => edges.push([c.globalAlpha, c.lineWidth]),
      fillText: () => { fill = c.globalAlpha; },
    };
    new Pen(c as unknown as CanvasRenderingContext2D).text('Hull', 0, 0, 14, '#eceee8', 'right', 'text', 0.8);
    expect(fill).toBeCloseTo(0.8);
    expect(edges.some(([alpha, width]) => alpha > 0.8 && width >= 3)).toBe(true);
    expect(c.lineJoin).toBe('miter');
  });

  it('promotes small HUD text labels to the heavier face with a readable size floor', () => {
    const seen: string[] = [];
    const c = {
      font: '',
      globalAlpha: 1, lineWidth: 0, lineJoin: 'miter',
      strokeText: () => {},
      fillText: () => seen.push(c.font),
    };
    const pen = new Pen(c as unknown as CanvasRenderingContext2D);
    pen.resetState(0.72);
    pen.text('Generator 620 m', 0, 0, 13, '#eceee8', 'left', 'text', 1);
    pen.resetState(1);
    pen.text('Hull', 0, 0, 14, '#eceee8', 'right', 'text', 1);
    pen.text('Heading', 0, 0, 20, '#eceee8', 'left', 'text', 1);
    expect(seen[0]).toContain('11.5px');
    expect(seen[0]).toContain(STRONG);
    expect(seen[1]).toContain('14.0px');
    expect(seen[1]).toContain(STRONG);
    expect(seen[2]).toContain('20.0px');
    expect(seen[2]).toContain(TEXT);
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

describe('loading screen', () => {
  const seat = { name: 'A', team: 0, cls: 'fighter', ready: false, self: true } as const;
  const state = { rejoin: false, mode: 'fleet', left: 13.2, crew: [seat] } as const;
  it('says what the start waits for', () => {
    expect(launchLine({ ...state, crew: [seat] }, false)).toBe('Host launches when all are ready, in 14 s at the latest');
    expect(launchLine({ ...state, left: null, crew: [seat] }, true)).toBe('Launches when you are ready');
    expect(launchLine({ ...state, left: null, rejoin: true, crew: [seat] }, false)).toBe('Launches when you are ready');
    expect(launchLine({ ...state, crew: [{ ...seat, ready: true }] }, false)).toBe('Launching');
  });
});

describe('menu slab', () => {
  it('ends where the style sheet draws it, at half height', () => {
    // 1280x720: a rem is 10 px, and half the height leans the edge back by 90 px.
    expect(plateEdge(47.6, 1280, 720)).toBeCloseTo((487 - 360 * 0.249) / 1280, 4);
    // Under the mode cards it starts further down, so it leans less.
    expect(plateEdge(59, 1280, 720, 28.6)).toBeCloseTo((601 - 217 * 0.249) / 1280, 4);
    expect(plateEdge(47.6, 2560, 1080)).toBeLessThan(plateEdge(47.6, 1920, 1080));
  });
});

describe('names', () => {
  it('get smaller only when they would not fit', () => {
    expect(fitSize('Tamsin', 1.8, 13.5)).toBe(1.8);
    const wide = 'WWWWWWWWWWWWWW';
    const size = fitSize(wide, 1.8, 13.5);
    expect(size * nameWidth(wide)).toBeCloseTo(13.5, 5);
    // 11 px at 1280x720.
    expect(size).toBeGreaterThan(1.1);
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
  const simulate = (hz: number, cap: 0 | 60 | 120 | 144 | 240, seconds = 2, jitterMs = 0): number => {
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

  it('defaults to Display (no cap) and holds 60/120/144/240 without drift', () => {
    expect(simulate(180, 0, 2, 0)).toBeCloseTo(180, 0);
    expect(simulate(60, 60, 2, 0.5)).toBeCloseTo(60, 0);
    expect(simulate(120, 60, 2, 0.2)).toBeCloseTo(60, 0);
    expect(simulate(144, 60, 2, 0)).toBeCloseTo(60, 0);
    expect(simulate(180, 60, 2, 0.2)).toBeCloseTo(60, 0);
    expect(simulate(120, 120, 2, 0.4)).toBeCloseTo(120, 0);
    expect(simulate(180, 120, 2, 0.1)).toBeCloseTo(120, 0);
    expect(simulate(180, 144, 2, 0)).toBeCloseTo(144, 0);
    expect(simulate(240, 240, 2, 0.1)).toBeCloseTo(240, 0);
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

describe('HUD marker occlusion', () => {
  it('stays clear in open space and through open station gaps and hub bore', () => {
    // Open space well above the station and away from asteroids.
    expect(isOccluded([0, 2200, -1000], [0, 2200, 1000])).toBe(false);
    // Straight through the hollow hub pipe (inner radius 55 m along Z).
    expect(isOccluded([0, 0, -500], [0, 0, 500])).toBe(false);
    // Through the gap between ring-broken (290..350 deg) and ring-east (20..95 deg) at 5 deg.
    const ang = (5 * Math.PI) / 180;
    const gx = Math.cos(ang) * STATION.ringRadius;
    const gy = Math.sin(ang) * STATION.ringRadius;
    expect(isOccluded([gx, gy, -400], [gx, gy, 400])).toBe(false);
  });

  it('blocks line of sight through the station ring, tunnel wall, hub wall, drum, spoke, and module', () => {
    // Across ring-east (20..95 deg, solid arc at radius 1400).
    const rad = (50 * Math.PI) / 180;
    const rx = Math.cos(rad) * STATION.ringRadius;
    const ry = Math.sin(rad) * STATION.ringRadius;
    expect(isOccluded([rx, ry, -400], [rx, ry, 400])).toBe(true);
    // Through the station tunnel wall (110..190 deg, outer 100, inner 66) vs clear along its open bore.
    const tun = (150 * Math.PI) / 180;
    const tx = Math.cos(tun) * STATION.ringRadius;
    const ty = Math.sin(tun) * STATION.ringRadius;
    expect(isOccluded([tx, ty, -300], [tx, ty, 300])).toBe(true);
    const t0 = (145 * Math.PI) / 180;
    const t1 = (155 * Math.PI) / 180;
    expect(isOccluded([Math.cos(t0) * STATION.ringRadius, Math.sin(t0) * STATION.ringRadius, 0], [Math.cos(t1) * STATION.ringRadius, Math.sin(t1) * STATION.ringRadius, 0])).toBe(false);
    // Through the solid hub wall (radius 55..150 m) and drum (radius 145..240 m).
    expect(isOccluded([100, 0, -500], [100, 0, 500])).toBe(true);
    expect(isOccluded([190, 0, -300], [190, 0, 300])).toBe(true);
    // Across spoke-ne (57 deg, from 230 to 1325 m, radius 20 m).
    const sp = (57 * Math.PI) / 180;
    expect(isOccluded([Math.cos(sp) * 700, Math.sin(sp) * 700, -200], [Math.cos(sp) * 700, Math.sin(sp) * 700, 200])).toBe(true);
    // Across module-a bolted outside the ring at 38 deg.
    const mod = (38 * Math.PI) / 180;
    expect(isOccluded([Math.cos(mod) * 1520, Math.sin(mod) * 1520, -200], [Math.cos(mod) * 1520, Math.sin(mod) * 1520, 200])).toBe(true);
  });

  it('blocks line of sight through asteroids and stays clear beside them', () => {
    const rock = ASTEROIDS[0]!;
    const [x, y, z] = rock.pos;
    const off = rock.radius + 80;
    expect(isOccluded([x - off, y, z], [x + off, y, z])).toBe(true);
    expect(isOccluded([x - off, y + rock.radius + 30, z], [x + off, y + rock.radius + 30, z])).toBe(false);
  });

  it('blocks line of sight through the moon and stays clear above the horizon', () => {
    // Chord cutting deep into the moon surface below y = -2300.
    expect(isOccluded([-1500, -2450, 0], [1500, -2450, 0])).toBe(true);
    // Well above the moon surface near the station.
    expect(isOccluded([-1500, -1000, 1200], [1500, -1000, 1200])).toBe(false);
    expect(MOON.radius).toBeGreaterThan(0);
  });

  it('blocks line of sight through a capital hull unless skipped for its own hardpoints', () => {
    const cap = CAPITALS[0];
    const z = cap.pos[2];
    // Segment cutting straight across the solid aft hull block (local z=+190 -> world x=-190).
    expect(isOccluded([-190, 0, z - 400], [-190, 0, z + 400])).toBe(true);
    expect(isOccluded([-190, 0, z - 400], [-190, 0, z + 400], cap.id)).toBe(false);
    // Straight through the open hangar passage (local z=-40 -> world x=+40).
    expect(isOccluded([40, 0, z - 400], [40, 0, z + 400])).toBe(false);
  });

  it('matches carrierHull wing shapes instead of the old rough wing boxes', () => {
    const worldOf = (team: 0 | 1, local: Vec3): Vec3 => {
      const cap = CAPITALS[team];
      const r = rotate(cap.rot, local);
      return [cap.pos[0] + r[0], cap.pos[1] + r[1], cap.pos[2] + r[2]];
    };
    // Empty corner beside Helios wing tip (inside old CAPITAL_HULL box, outside real swept wing).
    expect(isOccluded(worldOf(0, [-205, 80, 128]), worldOf(0, [-205, -80, 128]))).toBe(false);
    expect(isOccluded(worldOf(0, [205, 80, 292]), worldOf(0, [205, -80, 292]))).toBe(false);
    // Real Helios wing tip is solid.
    expect(isOccluded(worldOf(0, [-206, 80, 220]), worldOf(0, [-206, -80, 220]))).toBe(true);
    // Umbra port wing corner is empty, while its fuller starboard back corner is solid.
    expect(isOccluded(worldOf(1, [-205, 80, 128]), worldOf(1, [-205, -80, 128]))).toBe(false);
    expect(isOccluded(worldOf(1, [200, 80, 280]), worldOf(1, [200, -80, 280]))).toBe(true);
  });
});

describe('shader error inspection', () => {
  it('skips deleted shaders and programs without querying them and drops them from pending', () => {
    const COMPLETION = 0x91b1;
    const COMPILE = 0x8b81;
    const LINK = 0x8b82;
    const shDeleted = { id: 'sh-del' } as unknown as WebGLShader;
    const shPending = { id: 'sh-pend' } as unknown as WebGLShader;
    const shBad = { id: 'sh-bad' } as unknown as WebGLShader;
    const prDeleted = { id: 'pr-del' } as unknown as WebGLProgram;
    const prOk = { id: 'pr-ok' } as unknown as WebGLProgram;
    const prBad = { id: 'pr-bad' } as unknown as WebGLProgram;

    const liveShaders = new Set<WebGLShader>([shPending, shBad]);
    const livePrograms = new Set<WebGLProgram>([prOk, prBad]);
    const queried: unknown[] = [];

    const gl: ShaderCheckGL = {
      COMPILE_STATUS: COMPILE,
      LINK_STATUS: LINK,
      isContextLost: () => false,
      getExtension: (name) => (name === 'KHR_parallel_shader_compile' ? { COMPLETION_STATUS_KHR: COMPLETION } : null),
      isShader: (s) => s !== null && liveShaders.has(s),
      isProgram: (p) => p !== null && livePrograms.has(p),
      getShaderParameter(s, pname) {
        if (!liveShaders.has(s)) throw new Error('queried deleted shader');
        queried.push(s);
        if (pname === COMPLETION) return s !== shPending;
        return s !== shBad;
      },
      getShaderInfoLog: (s) => (s === shBad ? 'ERROR: 0:12: bad uniform' : ''),
      getProgramParameter(p, pname) {
        if (!livePrograms.has(p)) throw new Error('queried deleted program');
        queried.push(p);
        if (pname === COMPLETION) return true;
        return p !== prBad;
      },
      getProgramInfoLog: (p) => (p === prBad ? 'Link failed: missing varying' : ''),
    };

    const pendingShaders = [shDeleted, shPending, shBad];
    const pendingPrograms = [prDeleted, prOk, prBad];
    const errors: string[] = [];
    const logged: string[] = [];

    inspectShaderErrors(gl, pendingShaders, pendingPrograms, errors, false, (line) => logged.push(line));

    // Deleted objects were never queried and were dropped; only incomplete shPending stays queued.
    expect(queried).not.toContain(shDeleted);
    expect(queried).not.toContain(prDeleted);
    expect(pendingShaders).toEqual([shPending]);
    expect(pendingPrograms).toEqual([]);
    expect(errors).toEqual(['compile: ERROR: 0:12: bad uniform', 'link: Link failed: missing varying']);
    expect(logged).toHaveLength(2);

    // If shPending is deleted before the forced check, it is skipped and dropped cleanly too.
    liveShaders.delete(shPending);
    inspectShaderErrors(gl, pendingShaders, pendingPrograms, errors, true, (line) => logged.push(line));
    expect(pendingShaders).toEqual([]);
    expect(errors).toHaveLength(2);
  });
});
