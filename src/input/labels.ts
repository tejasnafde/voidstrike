// Binding names for the HUD and the controls screen, per device and pad family.

import type { InputDevice } from '../shared/types';
import type { PadFamily } from './pads';

export type FlightAction =
  | 'steer' | 'throttle' | 'roll' | 'firePrimary' | 'fireSecondary' | 'boost' | 'brake'
  | 'evadeLeft' | 'evadeRight' | 'cycleTarget' | 'scoreboard' | 'pause' | 'menuAccept' | 'menuBack';

export type BindingLabels = Readonly<Record<FlightAction, string>>;

const KEYBOARD: BindingLabels = {
  steer: 'Mouse', throttle: 'W / S', roll: 'A / D', firePrimary: 'Left click', fireSecondary: 'Right click',
  boost: 'Shift', brake: 'Space', evadeLeft: 'Q', evadeRight: 'E', cycleTarget: 'T', scoreboard: 'Tab', pause: 'Esc',
  menuAccept: 'Enter', menuBack: 'Esc',
};

const pad = (
  south: string, east: string, west: string, l1: string, r1: string, l2: string, r2: string, select: string, start: string, eastAccepts = false,
): BindingLabels => ({
  steer: 'Right stick', throttle: 'Left stick up / down', roll: 'Left stick left / right',
  firePrimary: r2, fireSecondary: l2, boost: south, brake: east, evadeLeft: l1, evadeRight: r1, cycleTarget: west, scoreboard: select, pause: start,
  menuAccept: eastAccepts ? east : south, menuBack: eastAccepts ? south : east,
});

const PADS: Record<PadFamily, BindingLabels> = {
  xbox: pad('A', 'B', 'X', 'LB', 'RB', 'LT', 'RT', 'View', 'Menu'),
  playstation: pad('Cross', 'Circle', 'Square', 'L1', 'R1', 'L2', 'R2', 'Create', 'Options'),
  // Same places on the pad, other letters. Nintendo players confirm with the right button.
  switch: pad('B', 'A', 'Y', 'L', 'R', 'ZL', 'ZR', 'Minus', 'Plus', true),
  generic: pad('Bottom button', 'Right button', 'Left button', 'L1', 'R1', 'L2', 'R2', 'Select', 'Start'),
};

export function bindingLabels(device: InputDevice, family: PadFamily = 'xbox'): BindingLabels {
  return device === 'keyboard' ? KEYBOARD : PADS[family];
}
