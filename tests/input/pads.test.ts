import { describe, expect, test } from 'vitest';
import { bindingLabels } from '../../src/input/labels';
import { choosePad, IDLE_PAD, padActive, padFamily, padName, readHat, readPad, type PadLike } from '../../src/input/pads';

const raw = (id: string, mapping: string, axes: number[], down: number[] = [], count = 17): PadLike => ({
  id, index: 0, connected: true, mapping, axes,
  buttons: Array.from({ length: count }, (_, i) => ({ pressed: down.includes(i), value: down.includes(i) ? 1 : 0 })),
});

describe('pad families and names', () => {
  test.each([
    ['Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 02fd)', 'xbox', 'Xbox Wireless Controller'],
    ['Xbox 360 Controller (XInput STANDARD GAMEPAD)', 'xbox', 'Xbox 360 Controller'],
    ['DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)', 'playstation', 'DualSense Wireless Controller'],
    ['Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)', 'playstation', 'Wireless Controller'],
    ['Pro Controller (STANDARD GAMEPAD Vendor: 057e Product: 2009)', 'switch', 'Pro Controller'],
    ['0079-0006-USB Gamepad', 'generic', 'USB Gamepad'],
    ['', 'generic', 'Controller'],
  ])('%s', (id, family, name) => {
    expect(padFamily(id)).toBe(family);
    expect(padName(id)).toBe(name);
  });
});

describe('layouts', () => {
  test('standard mapping', () => {
    const s = readPad(raw('Xbox (045e)', 'standard', [0.1, -0.2, 0.3, -0.4], [0, 5, 7, 9, 12]));
    expect(s).toMatchObject({ lx: 0.1, ly: -0.2, rx: 0.3, ry: -0.4, south: true, rb: true, rt: 1, lt: 0, start: true, up: true, down: false });
  });

  test('a raw PlayStation pad: right stick on axes 2 and 5, cross is button 1, d-pad on the hat', () => {
    const s = readPad(raw('Wireless Controller 054c', '', [0, 0, 0.5, -1, -1, -0.6, 0, 0, 0, 3 / 7], [1, 7], 14));
    expect(s).toMatchObject({ rx: 0.5, ry: -0.6, south: true, west: false, rt: 1, lt: 0, left: true, down: true, up: false });
  });

  test('raw trigger axes rest at -1 and read 0 before their first report', () => {
    const read = (v: number): number => readPad(raw('Xbox 045e', '', [0, 0, -1, 0, 0, v], [], 11)).rt;
    expect(read(0)).toBe(0);
    expect(read(-1)).toBe(0);
    expect(read(1)).toBe(1);
  });

  test('hat positions', () => {
    const dirs = (v: number | undefined): string => Object.entries(readHat(v)).filter(([, on]) => on).map(([k]) => k).sort().join('+');
    expect(dirs(-1)).toBe('up');
    expect(dirs(-1 + 2 / 7)).toBe('right+up');
    expect(dirs(-1 + 8 / 7)).toBe('down');
    expect(dirs(-1 + 12 / 7)).toBe('left');
    expect(dirs(1)).toBe('left+up');
    expect(dirs(1.2857)).toBe('');
    expect(dirs(undefined)).toBe('');
  });

  test('a pad with missing axes and buttons reads as idle', () => {
    expect(readPad(raw('odd', '', [], [], 0))).toEqual(IDLE_PAD);
  });
});

describe('the current pad', () => {
  test('drift is not activity', () => {
    expect(padActive({ ...IDLE_PAD, lx: 0.15, ry: -0.2, rt: 0.05 })).toBe(false);
    expect(padActive({ ...IDLE_PAD, rx: 0.8 })).toBe(true);
    expect(padActive({ ...IDLE_PAD, east: true })).toBe(true);
  });

  test('the last one used wins, a busy one keeps the seat, a lost one hands over', () => {
    expect(choosePad(null, [])).toBe(null);
    expect(choosePad(null, [{ index: 2, active: false }])).toBe(2);
    expect(choosePad(0, [{ index: 0, active: false }, { index: 1, active: true }])).toBe(1);
    expect(choosePad(0, [{ index: 0, active: true }, { index: 1, active: true }])).toBe(0);
    expect(choosePad(1, [{ index: 0, active: false }, { index: 1, active: false }])).toBe(1);
    expect(choosePad(1, [{ index: 0, active: false }])).toBe(0);
  });

  test('prefers standard-mapped pads over non-standard pads and falls back cleanly', () => {
    // Raw only
    expect(choosePad(null, [{ index: 0, active: true, standard: false }])).toBe(0);
    // Standard only
    expect(choosePad(null, [{ index: 1, active: true, standard: true }])).toBe(1);
    // Both active with raw first -> picks standard
    expect(choosePad(null, [
      { index: 0, active: true, standard: false },
      { index: 1, active: true, standard: true },
    ])).toBe(1);
    // Both active with raw as current -> switches away to standard
    expect(choosePad(0, [
      { index: 0, active: true, standard: false },
      { index: 1, active: true, standard: true },
    ])).toBe(1);
    // Among two active standard pads -> sticks with current
    expect(choosePad(2, [
      { index: 1, active: true, standard: true },
      { index: 2, active: true, standard: true },
    ])).toBe(2);
    // Standard unplugged mid-match -> falls back to raw
    expect(choosePad(1, [{ index: 0, active: true, standard: false }])).toBe(0);
    expect(choosePad(1, [{ index: 0, active: false, standard: false }])).toBe(0);
  });

  test('never switches to an active non-standard pad while a standard pad is connected and idle', () => {
    // Raw pad reports a press one frame before the virtual standard pad -> must stay on standard.
    expect(choosePad(1, [
      { index: 0, active: true, standard: false },
      { index: 1, active: false, standard: true },
    ])).toBe(1);
    expect(choosePad(null, [
      { index: 0, active: true, standard: false },
      { index: 1, active: false, standard: true },
    ])).toBe(1);
    expect(choosePad(0, [
      { index: 0, active: true, standard: false },
      { index: 1, active: false, standard: true },
    ])).toBe(1);
    // Only a non-standard pad connected -> still used.
    expect(choosePad(null, [{ index: 0, active: false, standard: false }])).toBe(0);
    expect(choosePad(null, [{ index: 0, active: true, standard: false }])).toBe(0);
  });
});

test('labels follow the letters printed on the pad', () => {
  expect(bindingLabels('keyboard')).toMatchObject({ firePrimary: 'Left click / F', fireSecondary: 'Right click / G' });
  const board = (['xbox', 'playstation', 'switch', 'generic'] as const).map((f) => bindingLabels('gamepad', f).scoreboard);
  expect([bindingLabels('keyboard').scoreboard, ...board]).toEqual(['Tab', 'View', 'Create', 'Minus', 'Select']);
  expect(bindingLabels('gamepad', 'xbox').boost).toBe('A');
  expect(bindingLabels('gamepad', 'playstation').firePrimary).toBe('R2');
  expect(bindingLabels('gamepad', 'switch')).toMatchObject({ boost: 'B', menuAccept: 'A', menuBack: 'B' });
});
