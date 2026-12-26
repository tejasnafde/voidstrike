import type { InputCmd, ProjectileState, Quat, ShipState, Vec3, WorldState } from '../shared/types';
import { dist, lerp3, nlerp } from './math';

/** Farther than this in one tick is a respawn, not flight. */
const JUMP = 60;

/**
 * The sim moves in 60 Hz steps, screens do not. Remembers where things were one
 * tick ago and draws them in between, so motion is even at any refresh rate.
 */
export class Smoother {
  private readonly ships = new Map<number, { pos: Vec3; rot: Quat }>();
  private readonly shots = new Map<number, Vec3>();

  /** Call right before each sim step. */
  capture(state: WorldState): void {
    this.ships.clear();
    this.shots.clear();
    for (const s of state.ships) this.ships.set(s.id, { pos: [...s.pos], rot: [...s.rot] });
    for (const p of state.projectiles) this.shots.set(p.id, [...p.pos]);
  }

  ship(s: ShipState, alpha: number): ShipState {
    const was = this.ships.get(s.id);
    if (!was || dist(was.pos, s.pos) > JUMP) return s;
    return { ...s, pos: lerp3(was.pos, s.pos, alpha), rot: nlerp(was.rot, s.rot, alpha) };
  }

  shot(p: ProjectileState, alpha: number): ProjectileState {
    const was = this.shots.get(p.id);
    return was && dist(was, p.pos) < JUMP ? { ...p, pos: lerp3(was, p.pos, alpha) } : p;
  }

  world(state: WorldState, alpha: number): WorldState {
    return { ...state, ships: state.ships.map((s) => this.ship(s, alpha)), projectiles: state.projectiles.map((p) => this.shot(p, alpha)) };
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
  private tapped: Partial<InputCmd> = {};
  private seq = 0;

  frame(input: InputCmd): void {
    this.held = input;
    if (input.evade !== 0) this.tapped.evade = input.evade;
    if (input.cycleTarget) this.tapped.cycleTarget = true;
    if (input.firePrimary) this.tapped.firePrimary = true;
    if (input.fireSecondary) this.tapped.fireSecondary = true;
  }

  /** Nobody is reading the controls (hidden window): fly straight on. */
  release(): void {
    this.held = { ...HANDS_OFF, throttle: this.held.throttle };
    this.tapped = {};
  }

  tick(): InputCmd {
    const cmd = { ...this.held, ...this.tapped, seq: ++this.seq };
    this.tapped = {};
    return cmd;
  }
}
