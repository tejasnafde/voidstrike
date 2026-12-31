import { describe, expect, test } from 'vitest';
import { CAPITALS, CAPITAL_HARDPOINTS, CAPITAL_HULL } from '../../src/shared/map';
import { SHIP_STATS } from '../../src/shared/ships';
import type { HardpointKind, Vec3 } from '../../src/shared/types';
import { sightTo } from '../../src/sim/combat';
import { capitalAt, capitalPoint, clearSight, segmentHit, worldDistance } from '../../src/sim/terrain';
import { lookAlong } from '../../src/sim/vec';
import { duel, input, inputs, place, run } from './helpers';

const BIGGEST = Math.max(...Object.values(SHIP_STATS).map((s) => s.radius));

/** Is this local point inside the plain boxes the sim used before? */
const inOldBox = (p: Vec3): boolean =>
  CAPITAL_HULL.some(({ collider: c }) => c.shape === 'box' && p.every((v, i) => Math.abs(v - c.pos[i]!) <= c.half[i]!));

// Corners of the old wing boxes that the drawn wings never reach. Umbra's starboard wing is full at the back.
const EMPTY: Record<0 | 1, Vec3[]> = {
  0: [[-205, -8, 128], [205, -8, 128], [-205, -8, 292], [205, -8, 292]],
  1: [[-205, -8, 128], [205, -8, 128], [-205, -8, 292]],
};
const WING_TIPS: Record<0 | 1, Vec3[]> = {
  0: [[-206, -8, 220], [206, -8, 220]],
  1: [[-206, -8, 215], [205, -8, 230]],
};
const SOLID: Record<0 | 1, Vec3[]> = {
  0: [[0, -4, -390], [0, 0, -300], [0, 0, -200], [0, 54, -40], [0, -54, -40], [97, 0, -136], [-97, 0, 57], [0, 0, 190], [85, 0, 300], [150, -8, 210], [-150, -8, 210], [30, 80, 225], [0, 120, 170], [48, 168, 160], [62, 0, 350]],
  1: [[-21, -4, -395], [24, -4, -365], [0, 0, -300], [0, 0, -200], [0, 54, -40], [0, -54, -40], [97, 0, -136], [-97, 0, 57], [0, 0, 190], [80, 0, 320], [160, -8, 210], [-160, -8, 210], [30, 83, 225], [0, 120, 170], [-48, 168, 160], [46, 170, 160], [62, 0, 350]],
};

describe.each([0, 1] as const)('carrier of team %i', (team) => {
  const cap = CAPITALS[team];
  const world = (p: Vec3): Vec3 => capitalPoint(cap.pos, cap.rot, p, [0, 0, 0]);
  const at = (p: Vec3): number => worldDistance(...world(p));
  const hit = (from: Vec3, to: Vec3): number => {
    const a = world(from);
    const b = world(to);
    return segmentHit(...a, b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  };

  test('the empty corners beside the wing tips have room for the biggest ship', () => {
    for (const p of EMPTY[team]) {
      expect(inOldBox(p), `${p}`).toBe(true);
      expect(at(p), `${p}`).toBeGreaterThan(BIGGEST);
    }
  });

  test('the wings end where the drawn wings end', () => {
    for (const p of WING_TIPS[team]) {
      expect(at(p), `${p}`).toBeLessThan(0);
      const out = (d: number): number => at([p[0] + Math.sign(p[0]) * d, p[1], p[2]]);
      expect(out(4)).toBeGreaterThan(0);
      expect(out(20)).toBeGreaterThan(BIGGEST);
    }
  });

  test('the hull is solid from prow to engines', () => {
    for (const p of SOLID[team]) {
      expect(at(p), `${p}`).toBeLessThan(0);
      expect(capitalAt(...world(p))).toBe(cap.id);
    }
  });

  test('shots and sight pass through the empty corners and stop at the wing', () => {
    for (const [x, , z] of EMPTY[team]) {
      expect(hit([x, 80, z], [x, -80, z])).toBe(-1);
      expect(clearSight(world([x, 80, z]), world([x, -80, z]))).toBe(true);
    }
    for (const x of [-150, 150]) {
      // The top of the wing is within 3 m of y = 2.
      expect(80 - 160 * hit([x, 80, 210], [x, -80, 210])).toBeCloseTo(2, -1);
      expect(clearSight(world([x, 80, 210]), world([x, -80, 210]))).toBe(false);
    }
  });

  test('every hardpoint can be seen and shot, and none is buried', () => {
    for (const h of CAPITAL_HARDPOINTS) {
      const off = (d: number): Vec3 => [0, 1, 2].map((i) => h.localPos[i]! + h.up[i]! * d) as Vec3;
      const name = `${h.kind} ${h.localPos}`;
      expect(at(h.localPos), name).toBeGreaterThan(0);
      expect(sightTo(world(off(300)), world(h.localPos)), name).toBe(true);
      expect(hit(off(300), off(h.radius)), name).toBe(-1);
    }
  });

  test('distances grow smoothly, so a ship slides along the hull and is not thrown off', () => {
    let s = 11;
    const r = (): number => ((s = (s * 48271) % 2147483647) / 2147483647) * 2 - 1;
    for (let i = 0; i < 20000; i++) {
      const p: Vec3 = [r() * 230, r() * 200, r() * 420];
      const d = at(p);
      if (d > 25) continue;
      const step = Math.abs(at([p[0] + r() * 0.5, p[1] + r() * 0.5, p[2] + r() * 0.5]) - d);
      expect(step, `${p}`).toBeLessThan(0.9);
    }
  });

  test.each<HardpointKind>(['shieldgen', 'turret', 'engine', 'bridge'])('ships collide with alive %s hardpoints and pass through destroyed ones', (kind) => {
    const idx = CAPITAL_HARDPOINTS.findIndex((h) => h.kind === kind);
    const spec = CAPITAL_HARDPOINTS[idx]!;
    const center = world(spec.localPos);
    const up = capitalPoint([0, 0, 0], cap.rot, spec.up, [0, 0, 0]);
    const shipRadius = SHIP_STATS.fighter.radius;
    const { sim, a } = duel(3000, { mode: 'fleet' });
    // Approach straight along -up from outside the hardpoint sphere.
    const approach: Vec3 = [-up[0], -up[1], -up[2]];
    const start: Vec3 = [center[0] + up[0] * (spec.radius + shipRadius + 25), center[1] + up[1] * (spec.radius + shipRadius + 25), center[2] + up[2] * (spec.radius + shipRadius + 25)];
    place(a, start);
    a.rot = lookAlong(approach);
    a.vel = [approach[0] * 180, approach[1] * 180, approach[2] * 180];
    let minD = Infinity;
    let scraped = false;
    for (let i = 0; i < 30; i++) {
      const evs = run(sim, 1, inputs([0, input({ throttle: 1 })]));
      if (evs.some((e) => e.type === 'scrape' && e.shipId === 0)) scraped = true;
      const d = Math.hypot(a.pos[0] - center[0], a.pos[1] - center[1], a.pos[2] - center[2]);
      if (d < minD) minD = d;
    }
    expect(scraped, kind).toBe(true);
    expect(minD, kind).toBeGreaterThanOrEqual(spec.radius + shipRadius - 0.5);

    // Once destroyed, the hardpoint no longer blocks a ship at its centre.
    const deadSim = duel(3000, { mode: 'fleet' });
    deadSim.sim.state.capitals[team]!.hardpoints[idx]!.alive = false;
    place(deadSim.a, start);
    deadSim.a.rot = lookAlong(approach);
    deadSim.a.vel = [approach[0] * 180, approach[1] * 180, approach[2] * 180];
    let deadMinD = Infinity;
    for (let i = 0; i < 20; i++) {
      run(deadSim.sim, 1, inputs([0, input({ throttle: 1 })]));
      const d = Math.hypot(deadSim.a.pos[0] - center[0], deadSim.a.pos[1] - center[1], deadSim.a.pos[2] - center[2]);
      if (d < deadMinD) deadMinD = d;
    }
    expect(deadMinD, `destroyed ${kind}`).toBeLessThan(spec.radius + shipRadius - 5);
  });
});
