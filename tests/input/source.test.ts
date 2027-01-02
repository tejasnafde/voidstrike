import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createInput, rumbleFor, type InputEnv, type PilotInput } from '../../src/input';
import { saveSettings, DEFAULT_SETTINGS } from '../../src/shared/settings';
import type { FrameResult, ShipState, SimEvent } from '../../src/shared/types';

const DT = 1 / 60;

function fakePad(index = 0, id = 'Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 02fd)') {
  return {
    id, index, connected: true, mapping: 'standard',
    axes: [0, 0, 0, 0],
    buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })),
    vibrationActuator: { playEffect: vi.fn(() => Promise.resolve('complete')) },
    set(button: number, on: boolean) {
      this.buttons[button] = { pressed: on, touched: on, value: on ? 1 : 0 };
    },
  };
}

function rig() {
  let time = 100;
  const pads: (ReturnType<typeof fakePad> | null)[] = [];
  const target = Object.assign(new EventTarget(), {
    requestPointerLock: vi.fn(async () => {
      doc.pointerLockElement = target;
      doc.dispatchEvent(new Event('pointerlockchange'));
    }),
  });
  const doc = Object.assign(new EventTarget(), {
    pointerLockElement: null as unknown,
    exitPointerLock: vi.fn(() => {
      doc.pointerLockElement = null;
      doc.dispatchEvent(new Event('pointerlockchange'));
    }),
  });
  const window = new EventTarget();
  const env = { window, document: doc, getGamepads: () => pads, now: () => time } as unknown as InputEnv;
  const input: PilotInput = createInput(target as unknown as HTMLElement, env);
  const send = (t: EventTarget, type: string, props: object = {}): void => {
    t.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), props));
  };
  return {
    input, pads, target, doc, window, send,
    key: (code: string, type = 'keydown') => send(window, type, { code, repeat: false }),
    poll: () => {
      time += DT;
      return input.poll(DT);
    },
    menu: (after = DT) => {
      time += after;
      return input.pollMenu();
    },
  };
}

beforeEach(() => void saveSettings(DEFAULT_SETTINGS));
let r: ReturnType<typeof rig>;
beforeEach(() => (r = rig()));
afterEach(() => r.input.dispose());

describe('controller', () => {
  test('maps the sticks, triggers and buttons to a flight command', () => {
    const p = fakePad();
    r.pads.push(p);
    p.axes = [1, 0, 1, -0.0];
    p.set(7, true);
    p.set(0, true);
    p.set(5, true);
    const c = r.poll();
    expect(c).toMatchObject({ yaw: 1, roll: 1, firePrimary: true, fireSecondary: false, boost: true, evade: 1 });
    expect(r.input.device).toBe('gamepad');
    expect(r.input.gamepadName).toBe('Xbox Wireless Controller');
    p.axes = [0, 0, 0, -1];
    expect(r.poll().pitch).toBe(1);
  });

  test('evade, cycle target and flares fire once per press, however long it is held', () => {
    const p = fakePad();
    r.pads.push(p);
    p.set(4, true);
    p.set(2, true);
    p.set(3, true);
    const out = Array.from({ length: 30 }, () => r.poll());
    const starts = (f: (c: (typeof out)[0]) => boolean): number => out.filter((c, i) => f(c) && !(i && f(out[i - 1]!))).length;
    expect(starts((c) => c.evade === -1)).toBe(1);
    expect(starts((c) => c.cycleTarget)).toBe(1);
    expect(starts((c) => !!c.flare)).toBe(1);
    expect(out.at(-1)).toMatchObject({ evade: 0, cycleTarget: false, flare: false });
  });

  test('settings apply live', () => {
    const p = fakePad();
    r.pads.push(p);
    p.axes = [0, 0, 0, -0.5];
    const normal = r.poll().pitch;
    saveSettings({ invertY: true });
    expect(r.poll().pitch).toBeCloseTo(-normal);
    saveSettings({ invertY: false, sensitivity: 2 });
    expect(r.poll().pitch).toBeGreaterThan(normal * 1.3);
  });

  test('controller and mouse ask for the same aim assist, as strong as the setting says', () => {
    const p = fakePad();
    r.pads.push(p);
    p.axes = [0, 0, 0.6, 0];
    expect(r.poll().assist).toBe(1);
    saveSettings({ aimAssist: 'low' });
    expect(r.poll().assist).toBe(0.5);
    saveSettings({ aimAssist: 'off' });
    expect(r.poll().assist).toBe(0);
    p.axes = [0, 0, 0, 0];
    r.key('KeyW');
    expect(r.input.device).toBe('keyboard');
    for (const [aimAssist, assist] of [['off', 0], ['low', 0.5], ['standard', 1]] as const) {
      saveSettings({ aimAssist });
      expect(r.poll().assist).toBe(assist);
    }
    // Nothing may steer the ship behind an open menu.
    r.input.setMenuOpen(true);
    expect(r.poll().assist ?? 0).toBe(0);
  });

  test('hot plug: the last used pad flies, and losing it asks for pause', () => {
    const a = fakePad(0);
    const b = fakePad(1, 'DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)');
    r.pads.push(a, b);
    a.set(0, true);
    r.poll();
    a.set(0, false);
    b.set(1, true);
    r.poll();
    expect(r.input.padFamily).toBe('playstation');
    expect(r.input.labels.firePrimary).toBe('R2');
    r.menu();
    r.pads.length = 0;
    r.poll();
    expect(r.input.device).toBe('keyboard');
    expect(r.input.gamepadName).toBe(null);
    expect(r.menu().pause).toBe(true);
  });

  test('rumble needs the setting, and a weak effect does not cut a strong one', () => {
    const p = fakePad();
    r.pads.push(p);
    r.input.rumble(1, 1, 100);
    expect(p.vibrationActuator.playEffect).not.toHaveBeenCalled();
    p.set(0, true);
    r.poll();
    r.input.rumble(1, 1, 500);
    r.input.rumble(0.2, 0, 50);
    expect(p.vibrationActuator.playEffect).toHaveBeenCalledTimes(1);
    saveSettings({ rumble: false });
    r.input.rumble(1, 1, 900);
    expect(p.vibrationActuator.playEffect).toHaveBeenCalledTimes(1);
  });
});

describe('keyboard and mouse', () => {
  test('keys fly the ship and take over from the pad', () => {
    const p = fakePad();
    r.pads.push(p);
    p.set(0, true);
    r.poll();
    p.set(0, false);
    r.poll();
    r.key('KeyD');
    r.key('KeyW');
    r.key('ShiftLeft');
    const start = r.poll();
    expect(r.input.device).toBe('keyboard');
    expect(start.boost).toBe(true);
    let c = start;
    for (let i = 0; i < 30; i++) c = r.poll();
    expect(c.roll).toBe(1);
    expect(c.throttle).toBeGreaterThan(start.throttle + 0.4);
    r.key('KeyW', 'keyup');
    const kept = r.poll().throttle;
    expect(r.poll().throttle).toBe(kept);
  });

  test('the first click takes the pointer without firing, the next one fires', async () => {
    r.poll();
    r.send(r.target, 'mousedown', { button: 0 });
    await Promise.resolve();
    expect(r.input.pointerLocked).toBe(true);
    expect(r.poll().firePrimary).toBe(false);
    r.send(r.target, 'mousedown', { button: 0 });
    r.send(r.window, 'mouseup', { button: 0 });
    expect(r.poll().firePrimary).toBe(true);
  });

  test('mouse motion steers only while the pointer is locked', async () => {
    r.poll();
    r.send(r.window, 'mousemove', { movementX: 200, movementY: 0 });
    expect(r.poll().yaw).toBe(0);
    r.send(r.target, 'mousedown', { button: 0 });
    await Promise.resolve();
    r.send(r.window, 'mousemove', { movementX: 200, movementY: -100 });
    const c = r.poll();
    expect(c.yaw).toBeGreaterThan(0.2);
    expect(c.pitch).toBeGreaterThan(0.05);
  });

  test('in hold mode the mouse holds a turn, until C, a middle click or the UI centres it', async () => {
    saveSettings({ mouseSteering: 'hold' });
    r.poll();
    expect(r.input.mouseStick).toBeNull();
    r.send(r.target, 'mousedown', { button: 0 });
    await Promise.resolve();
    const turn = (): number => {
      r.send(r.window, 'mousemove', { movementX: 250, movementY: 0 });
      return r.poll().yaw;
    };
    const yaw = turn();
    expect(yaw).toBeGreaterThan(0.2);
    for (let i = 0; i < 120; i++) r.poll();
    expect(r.poll().yaw).toBe(yaw);
    expect(r.input.mouseStick).toEqual([0.5, 0]);
    for (const centre of [
      () => r.key('KeyC'),
      () => r.send(r.target, 'mousedown', { button: 1 }),
      () => r.input.centreMouse!(),
    ]) {
      centre();
      expect(r.poll().yaw).toBe(0);
      expect(turn()).toBe(yaw);
    }
    saveSettings({ mouseSteering: 'spring' });
    for (let i = 0; i < 120; i++) r.poll();
    expect(r.poll().yaw).toBe(0);
  });

  test('a mouse knocked while the pad flies does not turn the ship later', async () => {
    r.poll();
    r.send(r.target, 'mousedown', { button: 0 });
    await Promise.resolve();
    const p = fakePad();
    r.pads.push(p);
    p.axes = [0, 0, 1, 0];
    r.send(r.window, 'mousemove', { movementX: 250, movementY: 0 });
    r.poll();
    expect(r.input.device).toBe('gamepad');
    expect(r.input.mouseStick).toBeNull();
    p.axes = [0, 0, 0, 0];
    r.key('KeyW');
    expect(r.poll().yaw).toBe(0);
  });

  test('losing pointer lock means pause; leaving the match gives the mouse back without one', async () => {
    r.poll();
    r.send(r.target, 'mousedown', { button: 0 });
    await Promise.resolve();
    r.doc.exitPointerLock();
    expect(r.menu().pause).toBe(true);
    r.poll();
    r.send(r.target, 'mousedown', { button: 0 });
    await Promise.resolve();
    expect(r.menu(1).pause).toBe(false);
    expect(r.input.pointerLocked).toBe(false);
  });

  test('an open menu holds the controls neutral but keeps the throttle', () => {
    r.key('KeyA');
    r.poll();
    r.input.setMenuOpen(true);
    r.key('KeyD');
    r.key('ShiftLeft');
    expect(r.poll()).toMatchObject({ roll: 0, boost: false, throttle: 0.5 });
  });

  test('typing a name does not fly or navigate', () => {
    const field = { tagName: 'INPUT', type: 'text' };
    const e = Object.assign(new Event('keydown'), { code: 'KeyD', repeat: false });
    Object.defineProperty(e, 'target', { value: field });
    r.window.dispatchEvent(e);
    expect(r.menu().right).toBe(false);
  });

  describe.each([
    ['guns', 'KeyF', 0, 'firePrimary'],
    ['missile', 'KeyG', 2, 'fireSecondary'],
  ] as const)('%s on a key', (_name, code, button, field) => {
    const other = field === 'firePrimary' ? 'fireSecondary' : 'firePrimary';
    const settle = () => {
      for (let i = 0; i < 5; i++) r.poll();
      return r.poll();
    };

    test('fires while held, without the mouse, and stops on release', () => {
      r.poll();
      r.key(code);
      for (let i = 0; i < 30; i++) expect(r.poll()).toMatchObject({ [field]: true, [other]: false });
      expect(r.input.pointerLocked).toBe(false);
      r.key(code, 'keyup');
      expect(settle()[field]).toBe(false);
    });

    test('a tap between two polls still fires, once', () => {
      r.poll();
      r.key(code);
      r.key(code, 'keyup');
      expect(r.poll()[field]).toBe(true);
      expect(settle()[field]).toBe(false);
    });

    test('letting go of the mouse button or the key leaves the other one firing', async () => {
      r.poll();
      r.send(r.target, 'mousedown', { button });
      await Promise.resolve();
      r.send(r.target, 'mousedown', { button });
      r.key(code);
      expect(r.poll()[field]).toBe(true);
      r.send(r.window, 'mouseup', { button });
      expect(settle()[field]).toBe(true);
      r.send(r.target, 'mousedown', { button });
      r.key(code, 'keyup');
      expect(settle()[field]).toBe(true);
      r.send(r.window, 'mouseup', { button });
      expect(settle()[field]).toBe(false);
    });

    test('typed in a text field it does not fire', () => {
      r.poll();
      const e = Object.assign(new Event('keydown', { cancelable: true }), { code, repeat: false });
      Object.defineProperty(e, 'target', { value: { tagName: 'INPUT', type: 'text' } });
      r.window.dispatchEvent(e);
      expect(r.poll()[field]).toBe(false);
      expect(e.defaultPrevented).toBe(false);
    });

    // The room code and call sign screens read keys from the window, with no text field.
    test('typed on a menu screen it does not fire, then or when the menu closes', () => {
      r.input.setMenuOpen(true);
      r.key(code);
      expect(r.poll()[field]).toBe(false);
      r.key(code, 'keyup');
      r.key(code);
      r.input.setMenuOpen(false);
      expect(r.poll()[field]).toBe(false);
    });
  });

  test('losing focus lets go of every key', () => {
    r.poll();
    r.key('ShiftLeft');
    r.send(r.window, 'blur');
    expect(r.poll().boost).toBe(false);
  });
});

test('menu presses are edges', () => {
  const p = fakePad();
  r.pads.push(p);
  r.menu();
  p.set(0, true);
  p.set(13, true);
  expect(r.menu()).toMatchObject({ accept: true, down: true, back: false });
  expect(r.menu()).toMatchObject({ accept: false, down: false });
});

describe('the scoreboard button is held, not an edge', () => {
  test('Tab shows it until released, frame after frame', () => {
    r.poll();
    expect(r.menu().scoreboard).toBe(false);
    r.key('Tab');
    for (let i = 0; i < 90; i++) {
      r.poll();
      expect(r.menu().scoreboard).toBe(true);
    }
    r.key('Tab', 'keyup');
    r.poll();
    expect(r.menu().scoreboard).toBe(false);
  });

  test('so does the select button of a pad', () => {
    const p = fakePad();
    r.pads.push(p);
    p.set(8, true);
    for (let i = 0; i < 3; i++) {
      r.poll();
      expect(r.menu().scoreboard).toBe(true);
    }
    p.set(8, false);
    r.poll();
    expect(r.menu().scoreboard).toBe(false);
  });

  test('not in menus, and losing focus lets go', () => {
    r.key('Tab');
    expect(r.menu().scoreboard).toBe(false);
    r.poll();
    expect(r.menu().scoreboard).toBe(true);
    r.send(r.window, 'blur');
    r.poll();
    expect(r.menu().scoreboard).toBe(false);
    r.key('Tab');
    r.input.setMenuOpen(true);
    r.poll();
    expect(r.menu().scoreboard).toBe(false);
  });
});

test('rumble follows what happens to the local ship', () => {
  const ship = { id: 3, cls: 'fighter', pos: [0, 0, 0] } as unknown as ShipState;
  const frame = (...events: SimEvent[]): FrameResult => ({ state: { ships: [ship] } as FrameResult['state'], events });
  const hit = (targetId: number, onShield: boolean): SimEvent => ({ type: 'hit', targetId, byId: 9, pos: [0, 0, 0], onShield, damage: 10 });
  expect(rumbleFor(frame(), 3)).toBe(null);
  expect(rumbleFor(frame(hit(4, false)), 3)).toBe(null);
  expect(rumbleFor(frame(hit(3, false)), 3)!.strong).toBeGreaterThan(rumbleFor(frame(hit(3, true)), 3)!.strong);
  const boom: SimEvent = { type: 'explode', what: 'ship', id: 3, pos: [0, 0, 0], team: 0 };
  expect(rumbleFor(frame(hit(3, true), boom), 3)).toMatchObject({ weak: 1, strong: 1 });
  expect(rumbleFor(frame(boom), null)).toBe(null);
  const flare = (shipId: number): SimEvent => ({ type: 'flare', shipId, pos: [0, 0, 0] });
  expect(rumbleFor(frame(flare(3)), 3)!.strong).toBeLessThan(0.3);
  expect(rumbleFor(frame(flare(4)), 3)).toBe(null);
});

test('gamepad polling stays at <= 60 Hz when idle and at most once per frame when connected', () => {
  let time = 10;
  let calls = 0;
  const pads: (ReturnType<typeof fakePad> | null)[] = [];
  const doc = Object.assign(new EventTarget(), { pointerLockElement: null as unknown, exitPointerLock: vi.fn() });
  const win = new EventTarget();
  const target = Object.assign(new EventTarget(), { requestPointerLock: vi.fn() });
  const input = createInput(target as unknown as HTMLElement, {
    window: win,
    document: doc,
    getGamepads: () => {
      calls++;
      return pads;
    },
    now: () => time,
  } as unknown as InputEnv);

  // 1 second of 180 Hz frames with no pad connected -> <= 61 getGamepads() calls.
  for (let i = 0; i < 180; i++) {
    time += 1 / 180;
    input.poll(1 / 180);
  }
  expect(calls).toBeLessThanOrEqual(61);

  // Connecting a pad wakes immediately; calling poll() and pollMenu() at the same timestamp polls once.
  calls = 0;
  pads.push(fakePad());
  win.dispatchEvent(new Event('gamepadconnected'));
  time += 1 / 180;
  input.poll(1 / 180);
  input.pollMenu();
  expect(calls).toBe(1);
  input.dispose();
});

test('prefers virtual standard pad over raw duplicate, never merges inputs, and logs choice once', () => {
  const info = vi.spyOn(console, 'info').mockImplementation(() => {});
  try {
    const rawPad = {
      ...fakePad(0, '0079-0006-USB Gamepad'),
      mapping: '',
      axes: [0, 0, 0, 0],
      buttons: Array.from({ length: 12 }, () => ({ pressed: false, touched: false, value: 0 })),
    };
    const stdPad = fakePad(1, 'Xbox 360 Controller (XInput STANDARD GAMEPAD)');

    // Start with only the raw pad active so it becomes current.
    r.pads.push(rawPad as unknown as ReturnType<typeof fakePad>);
    rawPad.buttons[1] = { pressed: true, touched: true, value: 1 }; // generic raw south = button 1
    expect(r.poll().boost).toBe(true);
    expect(info).toHaveBeenCalledWith('[vs] pad: using USB Gamepad (non-standard)');

    // Virtual standard pad appears and both report activity; raw has button 3 (north), standard has button 0 (south/boost) and button 7 (rt/fire).
    r.pads.push(stdPad);
    rawPad.buttons[1] = { pressed: false, touched: false, value: 0 };
    rawPad.buttons[4] = { pressed: true, touched: true, value: 1 }; // raw lb (evade left) -> must NOT merge!
    stdPad.set(0, true); // standard south (boost)
    stdPad.set(7, true); // standard rt (firePrimary)

    const c = r.poll();
    expect(c.boost).toBe(true);
    expect(c.firePrimary).toBe(true);
    expect(c.evade).toBe(0); // raw lb was ignored, not merged
    expect(r.input.gamepadName).toBe('Xbox 360 Controller');
    expect(info).toHaveBeenCalledWith('[vs] pad: using Xbox 360 Controller (standard), ignoring USB Gamepad (non-standard)');

    // Subsequent identical frames must not re-log.
    const countAfterSwitch = info.mock.calls.length;
    r.poll();
    r.poll();
    expect(info.mock.calls.length).toBe(countAfterSwitch);

    // Raw pad fires one frame BEFORE the virtual standard pad (standard is idle):
    // must stay on standard pad, ignore raw input, and not log any switch.
    stdPad.set(0, false);
    stdPad.set(7, false);
    rawPad.buttons[1] = { pressed: true, touched: true, value: 1 };
    rawPad.buttons[4] = { pressed: true, touched: true, value: 1 };
    const earlyRaw = r.poll();
    expect(earlyRaw.boost).toBe(false);
    expect(earlyRaw.evade).toBe(0);
    expect(r.input.gamepadName).toBe('Xbox 360 Controller');
    expect(info.mock.calls.length).toBe(countAfterSwitch);

    // Unplug standard pad mid-match -> falls back cleanly to raw pad and logs once.
    r.pads.pop();
    rawPad.buttons[4] = { pressed: false, touched: false, value: 0 };
    rawPad.buttons[1] = { pressed: true, touched: true, value: 1 };
    const fallback = r.poll();
    expect(fallback.boost).toBe(true);
    expect(r.input.gamepadName).toBe('USB Gamepad');
    expect(info).toHaveBeenCalledWith('[vs] pad: using USB Gamepad (non-standard)');
  } finally {
    info.mockRestore();
  }
});
