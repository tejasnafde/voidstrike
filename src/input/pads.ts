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

export type PadSlot = keyof PadState;

/** One physical control. An axis reads 0 at `rest` and 1 at `full`; a trigger axis rests at -1. */
export type Source = { readonly button: number } | { readonly axis: number; readonly rest: number; readonly full: number };

/** Which control feeds each part of PadState. A slot that is missing reads as untouched. */
export type PadMap = Partial<Record<PadSlot, Source>>;

const BUTTON_SLOTS: readonly PadSlot[] = ['south', 'east', 'west', 'north', 'lb', 'rb', 'lt', 'rt', 'select', 'start', 'l3', 'r3', 'up', 'down', 'left', 'right'];

/** sticks: axis indexes of lx ly rx ry. buttons: indexes in BUTTON_SLOTS order, -1 for none. triggerAxes rest at -1. */
function layout(sticks: readonly [number, number, number, number], buttons: readonly number[], triggerAxes?: readonly [number, number]): PadMap {
  const map: PadMap = {};
  (['lx', 'ly', 'rx', 'ry'] as const).forEach((slot, i) => (map[slot] = { axis: sticks[i]!, rest: 0, full: 1 }));
  buttons.forEach((button, i) => {
    if (button >= 0) map[BUTTON_SLOTS[i]!] = { button };
  });
  if (triggerAxes) {
    map.lt = { axis: triggerAxes[0], rest: -1, full: 1 };
    map.rt = { axis: triggerAxes[1], rest: -1, full: 1 };
  }
  return map;
}

const STANDARD = layout([0, 1, 2, 3], [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]);

/** Raw HID order for pads the browser does not remap. Their d-pad is one hat axis. */
const RAW: Record<PadFamily, PadMap> = {
  playstation: layout([0, 1, 2, 5], [1, 2, 0, 3, 4, 5, 6, 7, 8, 9, 10, 11]),
  xbox: layout([0, 1, 3, 4], [0, 1, 2, 3, 4, 5, -1, -1, 6, 7, 9, 10], [2, 5]),
  switch: layout([0, 1, 2, 3], [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]),
  // Most unbranded USB pads copy the PlayStation button order with four plain axes.
  generic: layout([0, 1, 2, 3], [1, 2, 0, 3, 4, 5, 6, 7, 8, 9, 10, 11]),
};
const RAW_HAT = 9;

export const defaultMap = (pad: PadLike): PadMap => (pad.mapping === 'standard' ? STANDARD : RAW[padFamily(pad.id)]);
/** The axis that is the d-pad, or -1. */
export const hatAxis = (pad: PadLike): number => (pad.mapping === 'standard' ? -1 : RAW_HAT);

/** -1..1: 0 at rest, 1 at the full end. */
export function readSource(pad: PadLike, s: Source | undefined): number {
  if (!s) return 0;
  if ('button' in s) {
    const b = pad.buttons[s.button];
    return b ? Math.max(b.value || 0, b.pressed ? 1 : 0) : 0;
  }
  const v = pad.axes[s.axis];
  if (v === undefined || !Number.isFinite(v)) return 0;
  // An axis at exactly 0 has not reported yet: that is a trigger at rest, not half pulled.
  if (v === 0 && s.rest !== 0) return 0;
  return clamp((clamp(v, -1, 1) - s.rest) / (s.full - s.rest), -1, 1);
}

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

export function readPad(pad: PadLike, map: PadMap = defaultMap(pad)): PadState {
  const at = (slot: PadSlot): number => readSource(pad, map[slot]);
  const down = (slot: PadSlot): boolean => at(slot) > 0.5;
  const hat = readHat(pad.axes[hatAxis(pad)]);
  return {
    lx: at('lx'), ly: at('ly'), rx: at('rx'), ry: at('ry'),
    lt: Math.max(0, at('lt')), rt: Math.max(0, at('rt')),
    south: down('south'), east: down('east'), west: down('west'), north: down('north'), lb: down('lb'), rb: down('rb'),
    select: down('select'), start: down('start'), l3: down('l3'), r3: down('r3'),
    up: hat.up || down('up'), down: hat.down || down('down'), left: hat.left || down('left'), right: hat.right || down('right'),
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
  /** True when the layout is known: the browser reports `mapping === 'standard'`, or the player bound the pad. */
  standard?: boolean;
}

/**
 * The most recently used pad. When the layout of any connected pad is known,
 * the others are excluded completely (active or not) so a raw HID device
 * reporting one frame ahead of a virtual Xbox remapper can never hijack input.
 * Non-standard pads are candidates only when no standard pad is connected.
 * Never merges input from two pads.
 */
export function choosePad(current: number | null, pads: readonly PadCandidate[]): number | null {
  if (pads.length === 0) return null;
  let hasStandard = false;
  for (let i = 0; i < pads.length; i++) {
    if (pads[i]!.standard) {
      hasStandard = true;
      break;
    }
  }
  let mine: PadCandidate | undefined;
  let firstActive: PadCandidate | undefined;
  let first: PadCandidate | undefined;
  for (let i = 0; i < pads.length; i++) {
    const p = pads[i]!;
    if (hasStandard && !p.standard) continue;
    first ??= p;
    if (p.index === current) mine = p;
    if (p.active && !firstActive) firstActive = p;
  }
  if (mine?.active) return mine.index;
  return firstActive?.index ?? mine?.index ?? first?.index ?? null;
}
