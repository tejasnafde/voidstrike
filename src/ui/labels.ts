import type { BindingAction, InputSource, PadFamily } from '../shared/types';
import { h, svg } from './dom';

type Labels = Record<BindingAction, string>;

const KEYBOARD: Labels = {
  steer: 'Mouse / arrows', throttle: 'W / S', roll: 'A / D', firePrimary: 'Left click / F', fireSecondary: 'Right click / G', boost: 'Shift',
  brake: 'Space', evadeLeft: 'Q', evadeRight: 'E', flare: 'X', cycleTarget: 'T', pause: 'Esc', scoreboard: 'Tab', menuAccept: 'Enter', menuBack: 'Esc',
};

const pad = (south: string, east: string, west: string, north: string, l1: string, r1: string, l2: string, r2: string, start: string, view: string): Labels => ({
  steer: 'Right stick', throttle: 'Left stick up / down', roll: 'Left stick left / right', firePrimary: r2, fireSecondary: l2, boost: south,
  brake: east, evadeLeft: l1, evadeRight: r1, flare: north, cycleTarget: west, pause: start, scoreboard: view, menuAccept: south, menuBack: east,
});

const PADS: Record<PadFamily, Labels> = {
  xbox: pad('A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'Menu', 'View'),
  playstation: pad('Cross', 'Circle', 'Square', 'Triangle', 'L1', 'R1', 'L2', 'R2', 'Options', 'Create'),
  switch: { ...pad('B', 'A', 'Y', 'X', 'L', 'R', 'ZL', 'ZR', 'Plus', 'Minus'), menuAccept: 'A', menuBack: 'B' },
  generic: pad('Bottom button', 'Right button', 'Left button', 'Top button', 'L1', 'R1', 'L2', 'R2', 'Start', 'Select'),
};

/** Fallback for an input module that names no pad family. */
export function familyFromName(name: string | null): PadFamily {
  const n = (name ?? '').toLowerCase();
  // First: Chrome also calls Xbox pads "Wireless Controller".
  if (/xbox|xinput|045e|360/.test(n)) return 'xbox';
  if (/dualsense|dualshock|playstation|054c|wireless controller/.test(n)) return 'playstation';
  if (/switch|pro controller|joy-con|057e/.test(n)) return 'switch';
  return 'generic';
}

export function labelFor(input: InputSource, action: BindingAction): string {
  const given = input.labels?.[action];
  if (given) return given;
  if (input.device === 'keyboard') return KEYBOARD[action];
  return PADS[input.padFamily ?? familyFromName(input.gamepadName)][action];
}

/** Changes when any hint would have to be drawn again. */
export const hintKey = (input: InputSource): string => `${input.device}/${input.padFamily ?? ''}/${input.gamepadName ?? ''}`;

const SHAPES: Record<string, string> = {
  Cross: '<path d="M6.5 6.5 13.5 13.5M13.5 6.5 6.5 13.5"/>',
  Circle: '<circle cx="10" cy="10" r="4.1"/>',
  Square: '<path d="M6.4 6.4h7.2v7.2H6.4z"/>',
  Triangle: '<path d="M10 5.6 14.4 13.2H5.6z"/>',
  Plus: '<path d="M10 6v8M6 10h8"/>',
  Minus: '<path d="M6 10h8"/>',
  Menu: '<path d="M6 7h8M6 10h8M6 13h8"/>',
};

/** One button, drawn the way it looks on the device. */
export function keycap(input: InputSource, action: BindingAction): HTMLElement {
  const text = labelFor(input, action);
  return input.device === 'keyboard' ? h('span.cap.key', null, text) : padCap(text);
}

export function padCap(text: string): HTMLElement {
  const shape = SHAPES[text];
  if (shape) return h('span.cap.round', { 'aria-label': text }, svg('0 0 20 20', shape));
  if (/^[ABXY]$/.test(text)) return h('span.cap.round', null, text);
  return h('span.cap.trigger', null, text);
}
