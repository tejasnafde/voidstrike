// A scripted 60 second dogfight for the soundboard: not the real sim, only frames
// with the right fields, so the whole mix can be judged without the rest of the game.

import { SHIP_STATS } from '../shared/ships';
import type { FrameResult, ProjectileState, ShipClassId, ShipState, SimEvent, Team, Vec3 } from '../shared/types';
import { makeRng } from './synth';

export const SKIRMISH_SECONDS = 60;
const CLASSES: readonly ShipClassId[] = ['fighter', 'interceptor', 'fighter', 'bomber', 'interceptor'];

const add = (a: Vec3, b: Vec3, k = 1): Vec3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const sub = (a: Vec3, b: Vec3): Vec3 => add(a, b, -1);
const unit = (v: Vec3): Vec3 => {
  const n = Math.hypot(...v) || 1;
  return [v[0] / n, v[1] / n, v[2] / n];
};

export class Skirmish {
  time = 0;
  readonly localId = 0;
  private readonly rng = makeRng(42);
  private readonly ships: ShipState[];
  private shots: ProjectileState[] = [];
  private nextShot = 1000;
  private readonly reload: number[];

  constructor() {
    this.ships = Array.from({ length: 10 }, (_, id) => {
      const cls = CLASSES[id % 5]!;
      const s = SHIP_STATS[cls];
      return {
        id, pilotId: id === 0 ? 'local' : null, name: `Ship ${id}`, team: (id < 5 ? 0 : 1) as Team, cls,
        pos: [0, 0, 0], rot: [0, 0, 0, 1], vel: [0, 0, -s.maxSpeed], throttle: 0.5, boosting: false,
        hull: s.hull, hullMax: s.hull, shield: s.shield, shieldMax: s.shield, energy: 1, heat: 0, missiles: s.missiles,
        lockTargetId: -1, lockProgress: 0, alive: true, respawnIn: 0, kills: 0, deaths: 0, angVel: [0, 0, 0],
      };
    });
    this.reload = this.ships.map(() => this.rng());
  }

  step(dt: number): FrameResult {
    const events: SimEvent[] = [];
    const before = this.time;
    this.time += dt;
    const t = this.time;
    const during = (a: number, b: number): boolean => t >= a && t < b;
    const once = (at: number, fn: () => void): void => {
      if (before < at && t >= at) fn();
    };
    const me = this.ships[0]!;

    // Closing distance over the first 15 seconds, a tight furball until 48, then it thins out.
    const spread = t < 15 ? 2400 - 140 * t : t < 48 ? 300 : 300 + (t - 48) * 180;
    me.throttle = during(0, 4) ? 0.3 + t * 0.15 : during(20, 26) ? 0.5 : 0.85;
    me.boosting = during(9, 12.5) || during(37, 39.5);
    me.angVel = during(15, 48) ? [Math.sin(t * 1.3), 0.7 * Math.cos(t * 0.9), 0.6 * Math.sin(t * 0.7)] : [0, 0.1, 0];
    const speed = SHIP_STATS.fighter.maxSpeed * (me.boosting ? 1.75 : 0.35 + 0.6 * me.throttle);
    me.vel = add(me.vel, sub([0, 0, -speed], me.vel), Math.min(1, dt * 1.5));
    me.pos = add(me.pos, me.vel, dt);
    for (const s of this.ships.slice(1)) {
      const a = s.id * 2.4 + t * (0.5 + s.id * 0.06);
      const orbit: Vec3 = [Math.cos(a) * spread * (0.4 + 0.08 * s.id), Math.sin(a * 1.7) * spread * 0.3, Math.sin(a) * spread * (0.5 + 0.06 * s.id)];
      const next = add(me.pos, orbit);
      if (t > dt * 1.5) s.vel = [(next[0] - s.pos[0]) / dt, (next[1] - s.pos[1]) / dt, (next[2] - s.pos[2]) / dt];
      s.pos = next;
    }

    // Everybody fires in bursts once in range.
    for (const s of this.ships) {
      this.reload[s.id] = this.reload[s.id]! - dt;
      const own = s === me;
      const burst = own ? during(16, 18) || during(21, 24.5) || during(30, 32) || during(40, 43) : during(12, 52) && Math.sin(t * 1.1 + s.id * 2) > 0.35;
      if (!s.alive || !burst || (me.overheated && own) || this.reload[s.id]! > 0) continue;
      this.reload[s.id] = SHIP_STATS[s.cls].laserInterval;
      const foe = this.ships[(s.id + 5) % 10]!;
      const dir: Vec3 = own ? [0, 0, -1] : unit(add(sub(foe.pos, s.pos), [this.rng() * 60 - 30, this.rng() * 60 - 30, this.rng() * 60 - 30]));
      const vel: Vec3 = [dir[0] * 1150, dir[1] * 1150, dir[2] * 1150];
      this.shots.push({ id: this.nextShot++, kind: 'laser', ownerId: s.id, team: s.team, pos: [...s.pos], vel, targetId: -1, life: 1.2 });
      events.push({ type: 'fire', ownerId: s.id, kind: 'laser', pos: [...s.pos], dir, team: s.team });
      if (own) me.heat = Math.min(1, me.heat + 0.04);
      const target = own ? foe : this.rng() < 0.1 ? me : foe;
      if (this.rng() < 0.3 && target !== me) events.push({ type: 'hit', targetId: target.id, byId: s.id, pos: [...target.pos], onShield: this.rng() < 0.6, damage: 9 });
    }
    me.heat = Math.max(0, me.heat - dt * 0.09);
    if (me.heat >= 1) me.overheated = true;
    if (me.heat < 0.6) me.overheated = false;
    for (const p of this.shots) {
      p.pos = add(p.pos, p.vel, dt);
      p.life = (p.life ?? 0) - dt;
    }
    this.shots = this.shots.filter((p) => (p.life ?? 0) > 0);

    // Lock, launch and kill.
    const locking = (a: number, b: number): boolean => during(a, b);
    me.lockTargetId = locking(24.5, 27) || locking(43, 45) ? 6 : -1;
    me.lockProgress = locking(24.5, 27) ? Math.min(1, (t - 24.5) / 1.3) : locking(43, 45) ? Math.min(1, (t - 43) / 1.3) : 0;
    for (const at of [25.8, 44.3]) once(at, () => events.push({ type: 'lock', shipId: 0, targetId: 6 }));
    for (const at of [26.3, 44.7]) once(at, () => events.push({ type: 'fire', ownerId: 0, kind: 'missile', pos: [...me.pos], dir: [0, 0, -1], team: 0 }));
    const kill = (id: number, by: number): void => {
      const s = this.ships[id]!;
      events.push({ type: 'explode', what: 'ship', id, pos: [...s.pos], team: s.team }, { type: 'kill', killerId: by, victimId: id });
    };
    once(24.2, () => kill(5, 0));
    once(28.4, () => {
      events.push({ type: 'explode', what: 'missile', id: 1, pos: [...this.ships[6]!.pos], team: 0 });
      kill(6, 0);
    });
    for (const [at, id, by] of [[19, 3, 7], [35, 8, 2], [41, 1, 9], [46.8, 6, 0]] as const) once(at, () => kill(id, by));

    // Being hunted: a missile, an evade, hits through the shield.
    if (during(32, 36)) {
      const from = unit([1, 0.3, 1]);
      const p: ProjectileState = { id: 1, kind: 'missile', ownerId: 7, team: 1, pos: add(me.pos, from, 1400 - 340 * (t - 32)), vel: [0, 0, 0], targetId: 0 };
      this.shots = [...this.shots.filter((s) => s.id !== 1), p];
    } else this.shots = this.shots.filter((s) => s.id !== 1);
    for (const at of [22, 35.7]) once(at, () => events.push({ type: 'evade', shipId: 0, dir: 1 }));
    for (const [at, damage] of [[18.3, 9], [18.6, 9], [29, 13], [29.3, 13], [33.2, 9], [38, 25], [39.8, 13], [40.1, 13], [47.2, 18]] as const) {
      once(at, () => {
        const onShield = me.shield > 0;
        events.push({ type: 'hit', targetId: 0, byId: 7, pos: [...me.pos], onShield, damage });
        if (onShield) me.shield = Math.max(0, me.shield - damage * 1.6);
        else me.hull -= damage * 2.6;
      });
    }
    once(38.6, () => events.push({ type: 'scrape', shipId: 0, pos: [...me.pos], speed: 40 }));
    for (const at of [27.5, 31, 45, 49]) {
      once(at, () => {
        const pos = add(me.pos, [this.rng() * 800 - 400, this.rng() * 300 - 150, -900]);
        events.push({ type: 'fire', ownerId: 500, kind: 'flak', pos, dir: [0, 0, 1], team: 1 }, { type: 'fire', ownerId: 501, kind: 'laser', pos, dir: [0, 0, 1], team: 1 }, { type: 'flakburst', pos: add(pos, [0, 0, 300]), team: 1 });
      });
    }
    once(50, () => events.push({ type: 'explode', what: 'hardpoint', id: 502, pos: add(me.pos, [300, 100, -900]), team: 1 }));
    once(53, () => events.push({ type: 'explode', what: 'capital', id: 600, pos: add(me.pos, [-500, 0, -2200]), team: 1 }));

    return {
      state: { tick: Math.round(t * 60), phase: 'battle', timeLeft: 300 - t, score: [0, 0], winner: null, ships: this.ships, projectiles: this.shots, capitals: [] },
      events,
    };
  }
}
