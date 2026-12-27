// Gamepads: which family a pad belongs to, how its raw values map to one PadState,
// and which pad the player is holding. Pure: works on plain objects.

import { clamp } from './mapping';

export type PadFamily = 'xbox' | 'playstation' | 'switch' | 'generic';

/** The part of the DOM Gamepad that is read here. */
export interface PadLike {
  readonly id: string;
  readonly index: number;
  readonly connected: boolean;
  readonly mapping: string;
  readonly axes: readonly number[];
  readonly buttons: readonly { readonly pressed: boolean; readonly value: number }[];
}

/** Named by position, as the standard mapping does: south is A on Xbox, cross on PlayStation, B on Switch. */
export interface PadState {
  lx: number;
  ly: number;
  rx: number;
  ry: number;
  lt: number;
  rt: number;
  south: boolean;
  east: boolean;
  west: boolean;
  north: boolean;
  lb: boolean;
  rb: boolean;
  l3: boolean;
  r3: boolean;
  select: boolean;
  start: boolean;
  up: boolean;
  down: boolean;
  left: boolean;
  right: boolean;
}

export const IDLE_PAD: Readonly<PadState> = {
  lx: 0, ly: 0, rx: 0, ry: 0, lt: 0, rt: 0,
  south: false, east: false, west: false, north: false, lb: false, rb: false, l3: false, r3: false,
  select: false, start: false, up: false, down: false, left: false, right: false,
};

export function padFamily(id: string): PadFamily {
  const s = id.toLowerCase();
  // Vendor ids first: names differ between macOS and Windows, the ids do not.
  if (/054c|dualsense|dualshock|playstation|\bps[345]\b/.test(s)) return 'playstation';
  if (/057e|pro controller|joy-?con|nintendo|switch/.test(s)) return 'switch';
  if (/045e|xbox|xinput|x-box/.test(s)) return 'xbox';
  // "Wireless Controller" is what a DualShock 4 calls itself over Bluetooth.
  if (/^wireless controller/.test(s)) return 'playstation';
  return 'generic';
}

/** "Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 02fd)" to its plain name. */
export function padName(id: string): string {
  const name = id
    .replace(/\s*\((?=[^)]*(standard gamepad|vendor:|xinput)).*$/i, '')
    .replace(/^[0-9a-f]{4}-[0-9a-f]{4}-/i, '')
    .trim();
  if (name && !/^xinput/i.test(name)) return name;
  return { xbox: 'Xbox controller', playstation: 'PlayStation controller', switch: 'Switch controller', generic: 'Controller' }[
    padFamily(id)
  ];
}

interface RawLayout {
  /** Axis indexes: left x, left y, right x, right y. */
  sticks: readonly [number, number, number, number];
  /** Trigger axes that rest at -1, when the triggers are not buttons. */
  triggerAxes?: readonly [number, number];
  /** Button indexes: south east west north lb rb lt rt select start l3 r3; -1 for none. */
  buttons: readonly number[];
  /** A d-pad that arrives as one hat axis. */
  hat?: number;
}

const STANDARD: RawLayout = { sticks: [0, 1, 2, 3], buttons: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] };

/** Raw HID order for pads the browser does not remap. */
const RAW: Record<PadFamily, RawLayout> = {
  playstation: { sticks: [0, 1, 2, 5], buttons: [1, 2, 0, 3, 4, 5, 6, 7, 8, 9, 10, 11], hat: 9 },
  xbox: { sticks: [0, 1, 3, 4], triggerAxes: [2, 5], buttons: [0, 1, 2, 3, 4, 5, -1, -1, 6, 7, 9, 10], hat: 9 },
  switch: { sticks: [0, 1, 2, 3], buttons: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], hat: 9 },
  // Most unbranded USB pads copy the PlayStation button order with four plain axes.
  generic: { sticks: [0, 1, 2, 3], buttons: [1, 2, 0, 3, 4, 5, 6, 7, 8, 9, 10, 11], hat: 9 },
};

/** A hat axis runs -1 (up) clockwise to 1 (up-left) in eighths; any other value is centred. */
export function readHat(v: number | undefined): Pick<PadState, 'up' | 'down' | 'left' | 'right'> {
  const none = { up: false, down: false, left: false, right: false };
  // Exactly 0 is what an axis reads before its first report, and no hat position maps to it.
  if (v === undefined || v === 0 || !(v >= -1.05 && v <= 1.05)) return none;
  const step = Math.round(((v + 1) * 7) / 2);
  return {
    up: step === 0 || step === 1 || step === 7,
    right: step >= 1 && step <= 3,
    down: step >= 3 && step <= 5,
    left: step >= 5 && step <= 7,
  };
}

export function readPad(pad: PadLike): PadState {
  const standard = pad.mapping === 'standard';
  const layout = standard ? STANDARD : RAW[padFamily(pad.id)];
  const axis = (i: number): number => {
    const v = pad.axes[i];
    return v !== undefined && Number.isFinite(v) ? clamp(v, -1, 1) : 0;
  };
  const value = (slot: number): number => {
    const b = pad.buttons[layout.buttons[slot] ?? -1];
    return b ? Math.max(b.value || 0, b.pressed ? 1 : 0) : 0;
  };
  const down = (slot: number): boolean => value(slot) > 0.5;
  const trigger = (side: 0 | 1): number => {
    if (!layout.triggerAxes) return value(6 + side);
    // An axis at exactly 0 has not reported yet: that is a trigger at rest, not half pulled.
    const raw = axis(layout.triggerAxes[side]);
    return raw === 0 ? 0 : (raw + 1) / 2;
  };
  const dpad = standard
    ? { up: !!pad.buttons[12]?.pressed, down: !!pad.buttons[13]?.pressed, left: !!pad.buttons[14]?.pressed, right: !!pad.buttons[15]?.pressed }
    : readHat(layout.hat === undefined ? undefined : pad.axes[layout.hat]);
  return {
    lx: axis(layout.sticks[0]), ly: axis(layout.sticks[1]), rx: axis(layout.sticks[2]), ry: axis(layout.sticks[3]),
    lt: trigger(0), rt: trigger(1),
    south: down(0), east: down(1), west: down(2), north: down(3), lb: down(4), rb: down(5),
    select: down(8), start: down(9), l3: down(10), r3: down(11),
    ...dpad,
  };
}

/** True when a person is touching the pad. The stick limit is far above any drift. */
export function padActive(s: PadState): boolean {
  return (
    s.lx * s.lx + s.ly * s.ly > 0.16 ||
    s.rx * s.rx + s.ry * s.ry > 0.16 ||
    s.lt > 0.25 ||
    s.rt > 0.25 ||
    s.south || s.east || s.west || s.north ||
    s.lb || s.rb || s.l3 || s.r3 ||
    s.select || s.start ||
    s.up || s.down || s.left || s.right
  );
}

export interface PadCandidate {
  index: number;
  active: boolean;
  /** True when the browser reports `mapping === 'standard'`. */
  standard?: boolean;
}

/**
 * The most recently used pad, preferring a standard-mapped pad over a raw one
 * when both are present (for example when a remapper exposes a virtual Xbox 360
 * pad alongside the raw HID device and both report every press at once).
 * Never merges input from two pads.
 */
export function choosePad(current: number | null, pads: readonly PadCandidate[]): number | null {
  if (pads.length === 0) return null;
  const mine = pads.find((p) => p.index === current);

  // Active standard pad always wins over an active non-standard pad, even if non-standard was current.
  if (mine?.active && mine.standard) return mine.index;
  const activeStd = pads.find((p) => p.active && p.standard);
  if (activeStd) return activeStd.index;

  // Among equals, keep an active current pad, else first active pad.
  if (mine?.active) return mine.index;
  const activeAny = pads.find((p) => p.active);
  if (activeAny) return activeAny.index;

  // Idle: prefer current if standard, else any standard pad, else current, else first connected.
  if (mine?.standard) return mine.index;
  const anyStd = pads.find((p) => p.standard);
  if (anyStd) return anyStd.index;
  return mine?.index ?? pads[0]!.index;
}
