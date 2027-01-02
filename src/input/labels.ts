// Binding names for the HUD and the controls screen, per device and pad family.

import type { InputDevice, PadControl } from '../shared/types';
import { CONTROL_SLOT } from './bindings';
import { defaultMap, padFamily, type PadFamily, type PadLike, type PadMap, type PadSlot, type Source } from './pads';

export type FlightAction =
  | 'steer' | 'throttle' | 'roll' | 'firePrimary' | 'fireSecondary' | 'boost' | 'brake'
  | 'evadeLeft' | 'evadeRight' | 'flare' | 'cycleTarget' | 'scoreboard' | 'pause' | 'menuAccept' | 'menuBack';

export type BindingLabels = Readonly<Record<FlightAction, string>>;

const KEYBOARD: BindingLabels = {
  steer: 'Mouse / arrows', throttle: 'W / S', roll: 'A / D', firePrimary: 'Left click / F', fireSecondary: 'Right click / G',
  boost: 'Shift', brake: 'Space', evadeLeft: 'Q', evadeRight: 'E', flare: 'X', cycleTarget: 'T', scoreboard: 'Tab', pause: 'Esc',
  menuAccept: 'Enter', menuBack: 'Esc',
};

type SlotNames = Readonly<Record<PadSlot, string>>;

const names = (
  south: string, east: string, west: string, north: string, lb: string, rb: string, lt: string, rt: string, l3: string, r3: string, select: string, start: string,
): SlotNames => ({
  lx: 'Left stick left / right', ly: 'Left stick up / down', rx: 'Right stick left / right', ry: 'Right stick up / down',
  south, east, west, north, lb, rb, lt, rt, l3, r3, select, start,
  up: 'D-pad up', down: 'D-pad down', left: 'D-pad left', right: 'D-pad right',
});

const PADS: Record<PadFamily, SlotNames> = {
  xbox: names('A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'LS', 'RS', 'View', 'Menu'),
  playstation: names('Cross', 'Circle', 'Square', 'Triangle', 'L1', 'R1', 'L2', 'R2', 'L3', 'R3', 'Create', 'Options'),
  // Same places on the pad, other letters.
  switch: names('B', 'A', 'Y', 'X', 'L', 'R', 'ZL', 'ZR', 'L3', 'R3', 'Minus', 'Plus'),
  generic: names('Bottom button', 'Right button', 'Left button', 'Top button', 'L1', 'R1', 'L2', 'R2', 'L3', 'R3', 'Select', 'Start'),
};

/** Nintendo players confirm with the right button. */
export const acceptSlot = (family: PadFamily): 'south' | 'east' => (family === 'switch' ? 'east' : 'south');

function fromSlots(name: (slot: PadSlot) => string, steer: string, family: PadFamily): BindingLabels & Record<PadControl, string> {
  const controls = Object.fromEntries(Object.entries(CONTROL_SLOT).map(([c, slot]) => [c, name(slot)])) as Record<PadControl, string>;
  const accept = acceptSlot(family);
  return { ...controls, steer, menuAccept: name(accept), menuBack: name(accept === 'east' ? 'south' : 'east') };
}

export function bindingLabels(device: InputDevice, family: PadFamily = 'xbox'): BindingLabels {
  return device === 'keyboard' ? KEYBOARD : fromSlots((slot) => PADS[family][slot], 'Right stick', family);
}

/** Counted from 1, as the controller panel in Windows does. */
function rawName(s: Source | undefined): string {
  if (!s) return 'Not set';
  if ('button' in s) return `Button ${s.button + 1}`;
  return `Axis ${s.axis + 1}`;
}

const same = (a: Source | undefined, b: Source): boolean =>
  !!a && ('button' in a ? 'button' in b && a.button === b.button : 'axis' in b && a.axis === b.axis && a.rest === b.rest);

/** Names for a pad with the player's own map. */
export function padLabels(pad: PadLike, map: PadMap): BindingLabels & Record<PadControl, string> {
  const family = padFamily(pad.id);
  const usual = defaultMap(pad);
  const name = (slot: PadSlot): string => {
    const source = map[slot];
    if (!source) return 'Not set';
    if (same(usual[slot], source)) return PADS[family][slot];
    // Without the standard layout nobody knows what is printed on the other buttons.
    const place = pad.mapping === 'standard' && (Object.keys(usual) as PadSlot[]).find((s) => same(usual[s], source));
    if (place) return PADS[family][place];
    return rawName(source) + ('axis' in source && source.rest === 0 && !/^[lr][xy]$/.test(slot) ? (source.full > 0 ? ' +' : ' -') : '');
  };
  const stick = /^(?:Left|Right) stick/;
  const [x, y] = [stick.exec(name('rx'))?.[0], stick.exec(name('ry'))?.[0]];
  return fromSlots(name, x && x === y ? x : `${rawName(map.rx)}, ${rawName(map.ry)}`, family);
}
