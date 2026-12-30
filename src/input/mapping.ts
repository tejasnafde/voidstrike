// Pure mapping from raw device values to flight and menu intent. No DOM here, so
// every rule in this file has a unit test.

import type { Settings } from '../shared/settings';

export type MouseSteering = Settings['mouseSteering'];

export interface StickTuning {
  /** Radius around the centre that reads as zero. */
  inner: number;
  /** Radius that already counts as full deflection. */
  outer: number;
  /** Output slope at the centre, 0..1. 1 is a straight line, lower is finer aim. */
  centre: number;
}

/**
 * The controller feel in one place. dev/input.html edits these live.
 *
 * aim (right stick): inner 0.10 covers the rest drift of worn Xbox and DualSense
 * sticks (typically 0.03 to 0.08) without eating fine aim. outer 0.94 because many
 * pads never report 1.0 on the diagonals. centre 0.32: ships turn fast, so
 * half stick gives about 23% of the turn rate for aiming, and the last third of
 * travel climbs steeply to the full rate for turning round.
 *
 * lever (left stick): a wider inner of 0.16, because a thumb resting there must not
 * change speed, and a straighter curve, because roll and throttle are coarse.
 * crossGate widens each axis' deadzone by the other axis' deflection, so pushing
 * throttle straight up does not also roll the ship.
 */
export const TUNING = {
  aim: { inner: 0.1, outer: 0.94, centre: 0.32 } as StickTuning,
  lever: { inner: 0.16, outer: 0.94, centre: 0.6 } as StickTuning,
  crossGate: 0.22,
  /**
   * 'hold': the stick moves the throttle lever and it stays where you leave it.
   * 'spring': centre is cruise, forward is full, back is idle.
   */
  throttleMode: 'hold' as 'hold' | 'spring',
  /** Lever travel per second at full deflection (hold), and the spring centre. */
  throttleRate: 1.3,
  throttleCruise: 0.6,
  /** Triggers fire early in the pull and let go a little lower, so they never chatter. */
  fireOn: 0.3,
  fireOff: 0.18,
  missileOn: 0.5,
  missileOff: 0.3,
  mouse: {
    /** Mouse counts from centre to full deflection at sensitivity 1. */
    radius: 340,
    /** How fast the virtual stick recentres, per second. */
    recentre: 2.4,
    inner: 0.03,
    /** Low for the same reason as aim.centre: small movements must stay fine. */
    centre: 0.35,
    /**
     * Mouse steering 'hold': nothing pulls the stick back, so a long travel costs no
     * effort and makes the middle of the range easy to hit (500 counts are 13 mm at 1000
     * dpi). The straighter curve cancels the longer travel near the centre: one count
     * turns the ship as much as in 'spring'. The dead zone is 30 counts, about 1 mm, wide
     * enough to stop a turn by hand without looking.
     */
    hold: { radius: 500, inner: 0.06, outer: 1, centre: 0.5 },
  },
};

export const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
/** NaN and infinities from odd drivers become 0. */
const finite = (v: number | undefined): number => (Number.isFinite(v) ? (v as number) : 0);

/** 0..1 to 0..1: a straight part for fine aim plus a cubic part for the fast edge. */
export function responseCurve(x: number, centre: number): number {
  const v = clamp(x, 0, 1);
  const c = clamp(centre, 0, 1);
  return c * v + (1 - c) * v * v * v;
}

/**
 * Radial deadzone and curve: works on the length and keeps the direction, so there
 * is no snapping to the axes. Sensitivity bends the curve and never the end point:
 * full stick is the full turn rate at every setting.
 */
const MOUSE_STICK_TUNING: StickTuning = {
  get inner() { return TUNING.mouse.inner; },
  outer: 1,
  get centre() { return TUNING.mouse.centre; },
};

/** Radial deadzone and curve into `out` (zero allocations). */
export function shapeStickInto(x: number, y: number, t: StickTuning, sensitivity: number, out: [number, number]): [number, number] {
  const fx = finite(x);
  const fy = finite(y);
  const len = Math.hypot(fx, fy);
  if (len <= t.inner) {
    out[0] = 0;
    out[1] = 0;
    return out;
  }
  const travel = clamp((len - t.inner) / (t.outer - t.inner), 0, 1);
  const k = responseCurve(travel, t.centre * sensitivity) / len;
  out[0] = fx * k;
  out[1] = fy * k;
  return out;
}

export function shapeStick(x: number, y: number, t: StickTuning, sensitivity = 1): [x: number, y: number] {
  return shapeStickInto(x, y, t, sensitivity, [0, 0]);
}

/** One axis with a deadzone that grows with the deflection of the other axis. */
export function shapeAxis(v: number, other: number, t: StickTuning, gate: number): number {
  const a = finite(v);
  const inner = t.inner + gate * Math.min(1, Math.abs(finite(other)));
  const mag = Math.abs(a);
  if (mag <= inner) return 0;
  return Math.sign(a) * responseCurve((mag - inner) / (t.outer - inner), t.centre);
}

/** Trigger with separate press and release points. */
export function hysteresis(was: boolean, value: number, on: number, off: number): boolean {
  return was ? value > off : value >= on;
}

/** Moves the throttle for one frame. axis is 1 for full forward. */
export function stepThrottle(current: number, axis: number, dt: number, mode: 'hold' | 'spring'): number {
  if (mode === 'spring') {
    const cruise = TUNING.throttleCruise;
    return axis >= 0 ? cruise + axis * (1 - cruise) : cruise * (1 + axis);
  }
  return clamp(current + axis * TUNING.throttleRate * dt, 0, 1);
}

/** Moves a digital key axis toward its target, so a tap is a nudge and a hold is full. */
export function approach(current: number, target: number, maxStep: number): number {
  return current + clamp(target - current, -maxStep, maxStep);
}

/**
 * Virtual stick of the mouse into `out` (zero allocations): motion pushes it. In 'spring'
 * time pulls it back to the centre, in 'hold' it stays.
 */
export function stepMouseStickInto(
  stick: readonly [number, number], dx: number, dy: number, dt: number, sensitivity: number, mode: MouseSteering, out: [number, number],
): [number, number] {
  const hold = mode === 'hold';
  const decay = hold ? 1 : Math.exp(-TUNING.mouse.recentre * dt);
  const gain = sensitivity / (hold ? TUNING.mouse.hold : TUNING.mouse).radius;
  const x = stick[0] * decay + finite(dx) * gain;
  const y = stick[1] * decay + finite(dy) * gain;
  const over = Math.max(1, Math.hypot(x, y));
  out[0] = x / over;
  out[1] = y / over;
  return out;
}

export function stepMouseStick(
  stick: readonly [number, number], dx: number, dy: number, dt: number, sensitivity: number, mode: MouseSteering,
): [number, number] {
  return stepMouseStickInto(stick, dx, dy, dt, sensitivity, mode, [0, 0]);
}

export function shapeMouseInto(stick: readonly [number, number], mode: MouseSteering, out: [number, number]): [number, number] {
  return shapeStickInto(stick[0], stick[1], mode === 'hold' ? TUNING.mouse.hold : MOUSE_STICK_TUNING, 1, out);
}

export function shapeMouse(stick: readonly [number, number], mode: MouseSteering): [number, number] {
  return shapeMouseInto(stick, mode, [0, 0]);
}

/** Screen-down stick or mouse travel to pitch: up is nose up, inverted is flight-stick style. */
export const pitchFrom = (down: number, invertY: boolean): number => (invertY ? down : -down) || 0;

/** Turns held directions into menu steps: one at once, then repeats while held. */
export class NavRepeat {
  private heldFor = 0;
  private was = false;
  step(held: boolean, dt: number): boolean {
    if (!held) {
      this.was = false;
      return false;
    }
    if (!this.was) {
      this.was = true;
      this.heldFor = 0;
      return true;
    }
    const before = this.heldFor;
    this.heldFor += dt;
    const ticks = (t: number): number => (t < 0.42 ? 0 : 1 + Math.floor((t - 0.42) / 0.12));
    return ticks(this.heldFor) > ticks(before);
  }
}

/**
 * Keeps a press alive for a minimum time. The sim samples input at 60 Hz, so on a
 * 144 Hz display a one-frame tap could fall between two ticks and be lost.
 */
export class PressLatch {
  private left = 0;
  private queued = false;
  /** Record a press that may start and end between two polls. */
  press(): void {
    this.queued = true;
  }
  step(held: boolean, dt: number): boolean {
    this.left = this.queued ? 0.04 : Math.max(0, this.left - dt);
    this.queued = false;
    return held || this.left > 0;
  }
  clear(): void {
    this.left = 0;
    this.queued = false;
  }
}
