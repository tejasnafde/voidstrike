// Turns a match frame into sounds to play: one-shot events, plus things that only
// show up as a change of state (shield gone, guns hot, a missile closing in).
// No WebAudio here, so all of it is testable.

import { isBossWave } from '../shared/constants';
import type { FrameResult, ProjectileState, ShipState, SimEvent, Vec3 } from '../shared/types';
import type { SfxId } from './sfx';

export interface Cue {
  sound: SfxId;
  /** World position; leave out for sounds in your own cockpit. */
  pos?: Vec3;
  /** Metres to half level. */
  reach?: number;
  gain: number;
  /** Playback rate: below 1 is bigger and heavier. */
  rate: number;
  /** 0..10; own ship and warnings are high. */
  priority: number;
  /** How far the music and distant fighting step back, 0..1. */
  duck?: number;
}

const CLASS_RATE = { interceptor: 1.12, fighter: 1, bomber: 0.8 } as const;
const REACH: Record<Extract<SimEvent, { type: 'explode' }>['what'], number> = { missile: 260, ship: 480, hardpoint: 900, capital: 5000 };

const dist = (a: Vec3, b: Vec3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** Seconds from now to the closest approach, and the distance then. */
export function closestApproach(rel: Vec3, relVel: Vec3): { time: number; distance: number } {
  const v2 = relVel[0] ** 2 + relVel[1] ** 2 + relVel[2] ** 2;
  const time = v2 > 1e-6 ? -(rel[0] * relVel[0] + rel[1] * relVel[1] + rel[2] * relVel[2]) / v2 : 0;
  return { time, distance: Math.hypot(rel[0] + relVel[0] * time, rel[1] + relVel[1] * time, rel[2] + relVel[2] * time) };
}

export class CueTracker {
  private last: { ship: ShipState; hull: number; shield: number; hot: boolean; boosting: boolean; energy: number } | null = null;
  private lockWait = 0;
  private warnWait = 0;
  private hullWait = 0;
  private whizzWait = 0;
  /** Projectile and ship ids whose pass was already heard. */
  private readonly passed = new Map<string, number>();
  private clock = 0;

  step(frame: FrameResult, localShipId: number | null, dt: number): Cue[] {
    this.clock += dt;
    const { state, events } = frame;
    const ship = state.ships.find((s) => s.id === localShipId) ?? null;
    const out: Cue[] = [];
    const inShip = new Map(state.ships.map((s) => [s.id, s] as const));
    for (const e of events) this.event(e, ship, inShip, out);
    if (ship) this.cockpit(ship, state.ships, state.projectiles, dt, out);
    else this.last = null;
    return out;
  }

  private event(e: SimEvent, me: ShipState | null, ships: ReadonlyMap<number, ShipState>, out: Cue[]): void {
    const own = (id: number): boolean => me !== null && id === me.id;
    const at = (sound: SfxId, pos: Vec3, reach: number, gain: number, priority: number, rate = 1): void => {
      out.push({ sound, pos, reach, gain, priority, rate });
    };
    const mine = (sound: SfxId, gain: number, priority: number, rate = 1, duck = 0): void => {
      out.push({ sound, gain, priority, rate, duck });
    };
    switch (e.type) {
      case 'fire': {
        const shooter = ships.get(e.ownerId);
        const rate = shooter ? CLASS_RATE[shooter.cls] : 1;
        if (e.kind === 'missile') {
          if (own(e.ownerId)) mine('missileLaunch', 0.8, 8);
          else at('missileLaunch', e.pos, 240, 0.8, 4);
        } else if (e.kind === 'flak') at('flak', e.pos, 420, 0.7, 2);
        else if (!shooter) at('turret', e.pos, 420, 0.75, 3);
        else {
          const sound = e.team === 0 ? 'laserHelios' : 'laserUmbra';
          if (own(e.ownerId)) mine(sound, 0.42, 6, rate);
          else at(sound, e.pos, 130, 0.4, 2, rate);
        }
        break;
      }
      case 'hit': {
        if (own(e.targetId)) {
          const force = Math.min(1, 0.55 + e.damage / 50);
          // Heavier hits play lower.
          if (e.onShield) mine('shieldHit', 0.7 * force, 8, 1.08 - 0.25 * force);
          else mine('hullHit', 0.95 * force, 9, 1.12 - 0.3 * force, 0.15);
        } else {
          if (own(e.byId)) mine('hitMarker', e.onShield ? 0.4 : 0.6, 6, e.onShield ? 1.2 : 1);
          at(e.onShield ? 'shieldHit' : 'hullHit', e.pos, 130, 0.4, 2);
        }
        break;
      }
      case 'explode': {
        if (e.what === 'ship' && own(e.id)) {
          mine('boomShip', 1, 10, 0.88, 0.8);
          break;
        }
        const sound = ({ missile: 'boomMissile', ship: 'boomShip', hardpoint: 'boomHardpoint', capital: 'boomCapital' } as const)[e.what];
        const cls = e.what === 'ship' ? ships.get(e.id)?.cls : undefined;
        const near = me ? 1 / (1 + (dist(me.pos, e.pos) / REACH[e.what]) ** 2) : 0.3;
        out.push({
          sound, pos: e.pos, reach: REACH[e.what], gain: e.what === 'missile' ? 0.8 : 1, rate: cls ? CLASS_RATE[cls] : 1,
          priority: e.what === 'capital' ? 10 : e.what === 'hardpoint' ? 7 : 5, duck: e.what === 'capital' ? 0.9 : near * 0.5,
        });
        break;
      }
      case 'kill':
        if (own(e.killerId) && e.killerId !== e.victimId) mine('killMarker', 0.75, 9);
        break;
      case 'impact':
        if (e.kind !== 'missile') at('rockImpact', e.pos, 110, 0.6, 1);
        break;
      case 'flakburst':
        at('flakBurst', e.pos, 260, 0.75, 3);
        break;
      case 'scrape': {
        const force = Math.min(1, 0.35 + e.speed / 90);
        if (own(e.shipId)) mine('scrape', force, 8, 1.15 - 0.3 * force);
        else at('scrape', e.pos, 120, force * 0.7, 2);
        break;
      }
      case 'spawn': {
        const s = ships.get(e.shipId);
        if (own(e.shipId)) mine('launch', 0.8, 8);
        else if (s) at('launch', s.pos, 160, 0.5, 1);
        break;
      }
      case 'evade': {
        const s = ships.get(e.shipId);
        if (own(e.shipId)) mine('evade', 0.8, 8);
        else if (s) at('evade', s.pos, 110, 0.6, 2);
        break;
      }
      case 'flare':
        if (own(e.shipId)) mine('flare', 0.75, 8);
        else at('flare', e.pos, 180, 0.6, 3);
        break;
      case 'lock':
        if (own(e.shipId)) mine('lockOn', 0.6, 9);
        break;
      case 'momentum':
        // Ours to attack: the lock chime, lower. Theirs: the shield alarm.
        if (me && e.attacker !== null) {
          if (e.attacker === me.team) mine('lockOn', 0.8, 9, 0.75, 0.3);
          else mine('shieldDown', 0.8, 9, 0.9, 0.3);
        } else if (e.attacker === null) mine('gunsReady', 0.6, 7);
        break;
      case 'wave':
        // A boss announces itself lower than the rest.
        if (e.cleared) mine('gunsReady', 0.8, 9);
        else if (isBossWave(e.n)) mine('shieldDown', 0.9, 9, 0.65, 0.4);
        else mine('lockOn', 0.8, 9, 0.75, 0.3);
        break;
      case 'phase':
        break; // The score answers phase changes.
    }
  }

  private cockpit(me: ShipState, ships: readonly ShipState[], shots: readonly ProjectileState[], dt: number, out: Cue[]): void {
    const was = this.last && this.last.ship.id === me.id ? this.last : null;
    const mine = (sound: SfxId, gain: number, priority: number, rate = 1, duck = 0): void => {
      out.push({ sound, gain, priority, rate, duck });
    };
    const hot = me.overheated ?? me.heat >= 1;
    this.last = { ship: me, hull: me.hull, shield: me.shield, hot, boosting: me.boosting, energy: me.energy };
    this.lockWait -= dt;
    this.warnWait -= dt;
    this.hullWait -= dt;
    this.whizzWait -= dt;
    if (!me.alive) {
      this.lockWait = this.warnWait = this.hullWait = 0;
      return;
    }

    if (was) {
      if (was.shield > 0 && me.shield <= 0) mine('shieldDown', 0.85, 9, 1, 0.25);
      if (!was.hot && hot) mine('overheat', 0.7, 9);
      if (was.hot && !hot) mine('gunsReady', 0.6, 7);
      if (!was.boosting && me.boosting) mine('boostOn', 0.8, 7);
      if (was.boosting && !me.boosting && me.energy < 0.05) mine('boostOff', 0.7, 6);
    }

    if (me.lockTargetId >= 0 && me.lockProgress > 0.02 && me.lockProgress < 1) {
      if (this.lockWait <= 0) {
        // Ticks close up and climb as the lock fills, so you can fly by ear.
        mine('lockTick', 0.4 + 0.25 * me.lockProgress, 6, 0.8 + 0.3 * me.lockProgress);
        this.lockWait = 0.34 - 0.25 * me.lockProgress;
      }
    } else this.lockWait = 0;

    let closing = Infinity;
    for (const p of shots) if (p.kind === 'missile' && p.targetId === me.id) closing = Math.min(closing, dist(p.pos, me.pos));
    if (closing < Infinity) {
      if (this.warnWait <= 0) {
        const near = 1 - Math.min(1, closing / 1500);
        mine('missileWarn', 0.55 + 0.35 * near, 10, 0.94 + 0.2 * near);
        this.warnWait = 0.62 - 0.47 * near;
      }
    } else if (ships.some((s) => s.alive && s.team !== me.team && s.lockTargetId === me.id && s.lockProgress > 0.35)) {
      // Someone is taking aim: the same voice, lower and unhurried.
      if (this.warnWait <= 0) {
        mine('missileWarn', 0.3, 6, 0.7);
        this.warnWait = 0.9;
      }
    } else this.warnWait = Math.min(this.warnWait, 0.05);

    const hull = me.hullMax > 0 ? me.hull / me.hullMax : 1;
    if (hull < 0.3 && this.hullWait <= 0) {
      mine('lowHull', 0.5, 7);
      this.hullWait = 1.1 + 3 * hull;
    }

    this.passes(me, ships, shots, out);
  }

  /** Enemy ships and shots that cut close past the canopy. */
  private passes(me: ShipState, ships: readonly ShipState[], shots: readonly ProjectileState[], out: Cue[]): void {
    for (const [k, until] of this.passed) if (until < this.clock) this.passed.delete(k);
    const rel = (p: Vec3): Vec3 => [p[0] - me.pos[0], p[1] - me.pos[1], p[2] - me.pos[2]];
    for (const s of ships) {
      if (s.id === me.id || !s.alive || this.passed.has(`s${s.id}`)) continue;
      const v = rel2(s.vel, me.vel);
      if (Math.hypot(...v) < 130) continue;
      const { time, distance } = closestApproach(rel(s.pos), v);
      // The recording peaks 0.62 s in, so it starts that much ahead of the pass.
      if (time > 0.35 && time < 0.68 && distance < 95) {
        out.push({ sound: 'passby', pos: s.pos, reach: 260, gain: 0.95 - distance / 190, rate: CLASS_RATE[s.cls], priority: 6 });
        this.passed.set(`s${s.id}`, this.clock + 2.5);
      }
    }
    if (this.whizzWait > 0) return;
    for (const p of shots) {
      if (p.kind !== 'laser' || p.team === me.team || this.passed.has(`p${p.id}`)) continue;
      const { time, distance } = closestApproach(rel(p.pos), rel2(p.vel, me.vel));
      if (time > 0 && time < 0.12 && distance > 9 && distance < 34) {
        out.push({ sound: 'whizz', pos: p.pos, reach: 90, gain: 0.75, rate: p.team === 0 ? 1.1 : 0.85, priority: 5 });
        this.passed.set(`p${p.id}`, this.clock + 2);
        this.whizzWait = 0.09;
        return;
      }
    }
  }
}

const rel2 = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
