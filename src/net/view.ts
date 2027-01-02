import type { InputCmd, ProjectileState, Quat, ShipState, Vec3, WorldState } from '../shared/types';
import { distSq, lerp3, lerp3Into, nlerp, nlerpInto } from './math';

/** Farther than this in one tick is a respawn, not flight. */
const JUMP = 60;
const JUMP_SQ = JUMP * JUMP;

interface ShipPrev {
  pos: Vec3;
  rot: Quat;
  stamp: number;
}

interface ShotPrev {
  pos: Vec3;
  stamp: number;
}

/**
 * The sim moves in 60 Hz steps, screens do not. Remembers where things were one
 * tick ago and draws them in between, so motion is even at any refresh rate.
 * Reuses its capture slots and smoothed output objects to avoid per-frame GC.
 */
export class Smoother {
  private readonly ships = new Map<number, ShipPrev>();
  private readonly shots = new Map<number, ShotPrev>();
  private readonly shotPrevPool: ShotPrev[] = [];
  private stamp = 0;

  // Pooled output structures for world() to eliminate per-frame object/array cloning.
  private readonly outShips: ShipState[] = [];
  private readonly outShots: ProjectileState[] = [];
  private readonly outShotPool: ProjectileState[] = [];
  private outWorld: WorldState | null = null;

  /** Call right before each sim step. */
  capture(state: WorldState): void {
    const stamp = ++this.stamp;
    for (let i = 0; i < state.ships.length; i++) {
      const s = state.ships[i]!;
      let prev = this.ships.get(s.id);
      if (!prev) {
        prev = { pos: [s.pos[0], s.pos[1], s.pos[2]], rot: [s.rot[0], s.rot[1], s.rot[2], s.rot[3]], stamp };
        this.ships.set(s.id, prev);
      } else {
        prev.pos[0] = s.pos[0]; prev.pos[1] = s.pos[1]; prev.pos[2] = s.pos[2];
        prev.rot[0] = s.rot[0]; prev.rot[1] = s.rot[1]; prev.rot[2] = s.rot[2]; prev.rot[3] = s.rot[3];
        prev.stamp = stamp;
      }
    }
    for (let i = 0; i < state.projectiles.length; i++) {
      const p = state.projectiles[i]!;
      let prev = this.shots.get(p.id);
      if (!prev) {
        prev = this.shotPrevPool.pop() ?? { pos: [0, 0, 0], stamp };
        this.shots.set(p.id, prev);
      }
      prev.pos[0] = p.pos[0]; prev.pos[1] = p.pos[1]; prev.pos[2] = p.pos[2];
      prev.stamp = stamp;
    }
    for (const [id, prev] of this.shots) {
      if (prev.stamp !== stamp) {
        this.shots.delete(id);
        if (this.shotPrevPool.length < 512) this.shotPrevPool.push(prev);
      }
    }
  }

  ship(s: ShipState, alpha: number): ShipState {
    const was = this.ships.get(s.id);
    if (!was || was.stamp !== this.stamp || distSq(was.pos, s.pos) > JUMP_SQ) return s;
    return { ...s, pos: lerp3(was.pos, s.pos, alpha), rot: nlerp(was.rot, s.rot, alpha) };
  }

  shot(p: ProjectileState, alpha: number): ProjectileState {
    const was = this.shots.get(p.id);
    return was && was.stamp === this.stamp && distSq(was.pos, p.pos) < JUMP_SQ ? { ...p, pos: lerp3(was.pos, p.pos, alpha) } : p;
  }

  world(state: WorldState, alpha: number): WorldState {
    const ships = state.ships;
    const nShips = ships.length;
    this.outShips.length = nShips;
    for (let i = 0; i < nShips; i++) {
      const s = ships[i]!;
      let dst = this.outShips[i];
      if (!dst) {
        dst = { ...s, pos: [s.pos[0], s.pos[1], s.pos[2]], rot: [s.rot[0], s.rot[1], s.rot[2], s.rot[3]] };
        this.outShips[i] = dst;
      } else {
        const pos = dst.pos;
        const rot = dst.rot;
        // Clear optional fields that the source may have deleted (e.g. nextCls after launch).
        dst.angVel = undefined;
        dst.evadeTime = undefined;
        dst.evadeDir = undefined;
        dst.evadeCooldown = undefined;
        dst.boostLock = undefined;
        dst.fireCooldown = undefined;
        dst.muzzle = undefined;
        dst.coolDelay = undefined;
        dst.overheated = undefined;
        dst.missileCooldown = undefined;
        dst.missileReload = undefined;
        dst.flares = undefined;
        dst.flareReload = undefined;
        dst.flareCooldown = undefined;
        dst.shieldDelay = undefined;
        dst.spawnProtect = undefined;
        dst.lastInput = undefined;
        dst.nextCls = undefined;
        dst.lastHitBy = undefined;
        dst.lastHitAge = undefined;
        dst.scale = undefined;
        Object.assign(dst, s);
        dst.pos = pos;
        dst.rot = rot;
      }
      const was = this.ships.get(s.id);
      if (was && was.stamp === this.stamp && distSq(was.pos, s.pos) <= JUMP_SQ) {
        lerp3Into(was.pos, s.pos, alpha, dst.pos);
        nlerpInto(was.rot, s.rot, alpha, dst.rot);
      } else {
        dst.pos[0] = s.pos[0]; dst.pos[1] = s.pos[1]; dst.pos[2] = s.pos[2];
        dst.rot[0] = s.rot[0]; dst.rot[1] = s.rot[1]; dst.rot[2] = s.rot[2]; dst.rot[3] = s.rot[3];
      }
    }

    const shots = state.projectiles;
    const nShots = shots.length;
    while (this.outShots.length > nShots) {
      const old = this.outShots.pop()!;
      if (this.outShotPool.length < 512) this.outShotPool.push(old);
    }
    for (let i = 0; i < nShots; i++) {
      const p = shots[i]!;
      let dst = this.outShots[i];
      if (!dst) {
        dst = this.outShotPool.pop() ?? {
          id: p.id, kind: p.kind, ownerId: p.ownerId, team: p.team,
          pos: [0, 0, 0], vel: p.vel, targetId: p.targetId,
        };
        this.outShots[i] = dst;
      }
      dst.id = p.id;
      dst.kind = p.kind;
      dst.ownerId = p.ownerId;
      dst.team = p.team;
      dst.vel = p.vel;
      dst.targetId = p.targetId;
      dst.life = p.life;
      dst.damage = p.damage;
      dst.capitalDamage = p.capitalDamage;
      const was = this.shots.get(p.id);
      if (was && was.stamp === this.stamp && distSq(was.pos, p.pos) < JUMP_SQ) {
        lerp3Into(was.pos, p.pos, alpha, dst.pos);
      } else {
        dst.pos[0] = p.pos[0]; dst.pos[1] = p.pos[1]; dst.pos[2] = p.pos[2];
      }
    }

    if (!this.outWorld) {
      this.outWorld = { ...state, ships: this.outShips, projectiles: this.outShots };
    } else {
      this.outWorld.tick = state.tick;
      this.outWorld.phase = state.phase;
      this.outWorld.timeLeft = state.timeLeft;
      this.outWorld.score = state.score;
      this.outWorld.winner = state.winner;
      this.outWorld.capitals = state.capitals;
      this.outWorld.momentum = state.momentum;
      this.outWorld.round = state.round;
      this.outWorld.wave = state.wave;
      this.outWorld.stats = state.stats;
      this.outWorld.rng = state.rng;
      this.outWorld.nextProjectileId = state.nextProjectileId;
      this.outWorld.bots = state.bots;
    }
    return this.outWorld;
  }
}

const HANDS_OFF: InputCmd = {
  seq: 0,
  pitch: 0,
  yaw: 0,
  roll: 0,
  throttle: 0.6,
  boost: false,
  brake: false,
  firePrimary: false,
  fireSecondary: false,
  evade: 0,
  cycleTarget: false,
};

/** Turns per-frame input into per-tick input without losing a tap that fell between two ticks. */
export class InputLatch {
  private held: InputCmd = HANDS_OFF;
  private tapEvade: -1 | 0 | 1 = 0;
  private tapCycle = false;
  private tapFlare = false;
  private tapFire = false;
  private tapSecondary = false;
  private seq = 0;

  frame(input: InputCmd): void {
    this.held = input;
    if (input.evade !== 0) this.tapEvade = input.evade;
    if (input.cycleTarget) this.tapCycle = true;
    if (input.flare) this.tapFlare = true;
    if (input.firePrimary) this.tapFire = true;
    if (input.fireSecondary) this.tapSecondary = true;
  }

  /** Nobody is reading the controls (hidden window): fly straight on. */
  release(): void {
    this.held = { ...HANDS_OFF, throttle: this.held.throttle };
    this.tapEvade = 0;
    this.tapCycle = false;
    this.tapFlare = false;
    this.tapFire = false;
    this.tapSecondary = false;
  }

  tick(): InputCmd {
    const h = this.held;
    const cmd: InputCmd = {
      seq: ++this.seq,
      pitch: h.pitch,
      yaw: h.yaw,
      roll: h.roll,
      throttle: h.throttle,
      boost: h.boost,
      brake: h.brake,
      firePrimary: this.tapFire || h.firePrimary,
      fireSecondary: this.tapSecondary || h.fireSecondary,
      evade: this.tapEvade !== 0 ? this.tapEvade : h.evade,
      cycleTarget: this.tapCycle || h.cycleTarget,
      flare: this.tapFlare || h.flare,
      assist: h.assist,
    };
    this.tapEvade = 0;
    this.tapCycle = false;
    this.tapFlare = false;
    this.tapFire = false;
    this.tapSecondary = false;
    return cmd;
  }
}
