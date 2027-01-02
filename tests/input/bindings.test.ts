import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createInput, type InputEnv, type PilotInput } from '../../src/input';
import { Capture, PadMaps, rebind } from '../../src/input/bindings';
import { padLabels } from '../../src/input/labels';
import { defaultMap, readPad, type PadSlot } from '../../src/input/pads';
import { DEFAULT_SETTINGS, saveSettings } from '../../src/shared/settings';

const DT = 1 / 60;
const RAW_ID = 'USB Gamepad (Vendor: 0079 Product: 0006)';
const STD_ID = 'Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 02fd)';

function fakePad(id = STD_ID, axes = [0, 0, 0, 0], index = 0) {
  return {
    id, index, connected: true, mapping: id.includes('STANDARD') ? 'standard' : '', axes,
    buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })),
    set(i: number, value: number) {
      this.buttons[i] = { pressed: value > 0.5, value };
    },
  };
}
type FakePad = ReturnType<typeof fakePad>;

let store: Record<string, string>;
beforeEach(() => {
  store = {};
  vi.stubGlobal('localStorage', { getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => void (store[k] = v) });
  vi.spyOn(console, 'info').mockImplementation(() => {});
  saveSettings(DEFAULT_SETTINGS);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('capture', () => {
  /** Plays axis or button values one frame at a time and returns what was caught. */
  const watch = (pad: FakePad, slot: PadSlot, frames: ((p: FakePad) => void)[], startedBy?: { button: number }) => {
    const c = new Capture(slot, defaultMap(pad), startedBy);
    let now = 0;
    let got = c.step(pad, now);
    for (const f of frames) {
      if (got) break;
      f(pad);
      got = c.step(pad, (now += 0.1));
    }
    return got;
  };
  const axis = (i: number, v: number) => (p: FakePad) => void (p.axes[i] = v);

  test('a button, but not the one still down from picking the row', () => {
    const p = fakePad();
    p.set(0, 1);
    expect(watch(p, 'south', [() => {}, () => {}], { button: 0 })).toBe(null);
    expect(watch(p, 'south', [() => {}, (q) => q.set(5, 1)])).toEqual({ button: 5 });
    expect(watch(fakePad(), 'south', [(q) => q.set(0, 1)], { button: 0 })).toEqual({ button: 0 });
  });

  test('a trigger that is a button counts past half way', () => {
    const p = fakePad();
    expect(watch(p, 'rt', [(q) => q.set(7, 0.4)])).toBe(null);
    p.set(7, 0);
    expect(watch(p, 'rt', [(q) => q.set(7, 0.2), (q) => q.set(7, 0.7)])).toEqual({ button: 7 });
  });

  test('a trigger that is an axis resting at -1', () => {
    expect(watch(fakePad(RAW_ID, [0, 0, -1, 0]), 'rt', [axis(2, -0.4), axis(2, 0.5)])).toEqual({ axis: 2, rest: -1, full: 1 });
  });

  test('a trigger axis that reports nothing until it is first touched', () => {
    expect(watch(fakePad(RAW_ID, [0, 0, 0, 0]), 'rt', [axis(2, -0.95), axis(2, -0.1), axis(2, 0.8)])).toEqual({ axis: 2, rest: -1, full: 1 });
  });

  test('half of a centred axis no stick uses, once it is clear which way it rests', () => {
    const six = (): FakePad => fakePad(RAW_ID, [0, 0, 0, 0, 0, 0]);
    expect(watch(six(), 'lb', [axis(5, 1)])).toEqual({ axis: 5, rest: 0, full: 1 });
    expect(watch(six(), 'lb', [axis(5, -1), axis(5, -1)])).toBe(null);
    expect(watch(six(), 'lb', [axis(5, -1), axis(5, 0), axis(5, 0), axis(5, 0), axis(5, 0)])).toEqual({ axis: 5, rest: 0, full: -1 });
  });

  test('a nudged stick or the d-pad hat is not a button', () => {
    expect(watch(fakePad(), 'south', [axis(0, 1)])).toBe(null);
    const p = fakePad(RAW_ID, [0, 0, 0, 0, 0, 0, 0, 0, 0, 3.28]);
    expect(watch(p, 'south', [axis(9, -1)])).toBe(null);
  });

  test('a stick takes its direction from the push, and ignores buttons and triggers', () => {
    expect(watch(fakePad(), 'rx', [(p) => p.set(0, 1), axis(3, 0.9)])).toEqual({ axis: 3, rest: 0, full: 1 });
    expect(watch(fakePad(), 'rx', [axis(3, -0.9)])).toEqual({ axis: 3, rest: 0, full: -1 });
    // Up is negative on a normal pad.
    expect(watch(fakePad(), 'ry', [axis(3, -0.9)])).toEqual({ axis: 3, rest: 0, full: 1 });
    expect(watch(fakePad(RAW_ID, [0, 0, -1, 0]), 'rx', [axis(2, 1)])).toBe(null);
  });
});

describe('rebind', () => {
  const pad = fakePad();
  const usual = defaultMap(pad);

  test('two buttons change places, so none does two things', () => {
    const map = rebind(usual, 'south', { button: 5 });
    expect(map).toMatchObject({ south: { button: 5 }, rb: { button: 0 } });
    expect(usual.south).toEqual({ button: 0 });
  });

  test('the flare button changes places like the others', () => {
    expect(rebind(usual, 'north', { button: 0 })).toMatchObject({ north: { button: 0 }, south: { button: 3 } });
  });

  test('a button with a hidden second job loses it', () => {
    const map = rebind(usual, 'lb', { button: 11 });
    expect(map.lb).toEqual({ button: 11 });
    expect(map.r3).toBeUndefined();
    expect(rebind(usual, 'lb', { button: 12 }).up).toBeUndefined();
  });

  test('a trigger taken from a stick leaves the stick unset; sticks swap whole', () => {
    const map = rebind(usual, 'rt', { axis: 2, rest: -1, full: 1 });
    expect(map.rx).toBeUndefined();
    expect(padLabels(pad, map).steerX).toBe('Not set');
    expect(rebind(usual, 'rx', { axis: 0, rest: 0, full: 1 }).lx).toEqual({ axis: 2, rest: 0, full: 1 });
  });

  test('trigger axes read 0 at rest and before the first report, 1 when pulled', () => {
    const map = rebind(usual, 'rt', { axis: 3, rest: -1, full: 1 });
    const rt = (v: number): number => readPad({ ...pad, axes: [0, 0, 0, v] }, map).rt;
    expect([rt(-1), rt(0), rt(1)]).toEqual([0, 0, 1]);
  });

  test('labels: printed names on a standard pad, plain numbers on an unknown one', () => {
    expect(padLabels(pad, rebind(usual, 'south', { button: 5 }))).toMatchObject({ boost: 'RB', evadeRight: 'A', menuAccept: 'RB', steer: 'Right stick' });
    const raw = fakePad(RAW_ID);
    expect(padLabels(raw, rebind(defaultMap(raw), 'south', { button: 2 }))).toMatchObject({ boost: 'Button 3', brake: 'Button 2', evadeLeft: 'L1' });
  });
});

test('damaged storage falls back to the default', () => {
  for (const bad of ['{', 'null', '[]', JSON.stringify({ [STD_ID]: 3 })]) {
    store['voidstrike.pads'] = bad;
    expect(new PadMaps().get(fakePad())).toBe(defaultMap(fakePad()));
  }
  store['voidstrike.pads'] = JSON.stringify({ [STD_ID]: { south: { button: 3 }, east: { button: 'x' }, rt: { axis: 1, rest: 1, full: 1 } } });
  expect(new PadMaps().get(fakePad())).toMatchObject({ south: { button: 3 } });
});

describe('a map saved before there were flares', () => {
  const load = (patch: object, id = STD_ID) => {
    store['voidstrike.pads'] = JSON.stringify({ [id]: { ...defaultMap(fakePad(id)), ...patch } });
    return new PadMaps().get(fakePad(id));
  };

  test('keeps every job it had and has the top button for flares', () => {
    const saved = { south: { button: 5 }, rb: { button: 0 } };
    expect(load(saved)).toEqual({ ...defaultMap(fakePad()), ...saved });
    expect(padLabels(fakePad(), load(saved))).toMatchObject({ flare: 'Y', boost: 'RB', evadeRight: 'A' });
  });

  test('with another job on the top button, flares go to the button that job left', () => {
    // What the old game saved for "boost on Y": the top button lost its own, unused slot.
    const map = load({ south: { button: 3 }, north: undefined });
    expect(map).toMatchObject({ south: { button: 3 }, north: { button: 0 }, west: { button: 2 } });
    const raw = load({ rt: { button: 3 }, north: undefined }, RAW_ID);
    expect(raw).toMatchObject({ rt: { button: 3 }, north: { button: 7 } });
  });
});

describe('through the input source', () => {
  function rig(...pads: FakePad[]) {
    let time = 100;
    const doc = Object.assign(new EventTarget(), { pointerLockElement: null as unknown, exitPointerLock: () => {} });
    const target = Object.assign(new EventTarget(), {
      requestPointerLock: async () => {
        doc.pointerLockElement = target;
      },
    });
    const window = new EventTarget();
    const input: PilotInput = createInput(target as unknown as HTMLElement, { window, document: doc, getGamepads: () => pads, now: () => time } as unknown as InputEnv);
    const send = (t: EventTarget, type: string, props: object): void => void t.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), props));
    return {
      input, pads, target,
      send: (type: string, props: object, on: EventTarget = window) => send(on, type, props),
      key: (code: string, type = 'keydown') => send(window, type, { code, repeat: false }),
      wait: (sec: number) => void (time += sec),
      menu: () => {
        time += DT;
        return input.pollMenu();
      },
      fly: (frames = 1) => {
        let c = input.poll(0);
        for (let i = 0; i < frames; i++) {
          time += DT;
          c = input.poll(DT);
        }
        return c;
      },
    };
  }
  /** Binds a control to a button, from an idle pad to an idle pad. */
  function bindButton(r: ReturnType<typeof rig>, control: 'boost' | 'firePrimary', button: number): void {
    const p = r.pads[0]!;
    r.menu();
    r.input.binder!.bind(control);
    r.menu();
    p.set(button, 1);
    r.menu();
    p.set(button, 0);
    r.menu();
  }

  test('binds with the pad alone, and the caught press does not work the menu', () => {
    const p = fakePad();
    const r = rig(p);
    r.menu();
    p.set(0, 1);
    expect(r.menu().accept).toBe(true);
    r.input.binder!.bind('boost');
    r.menu();
    expect(r.input.binder!.waiting?.control).toBe('boost');
    p.set(0, 0);
    r.menu();
    p.set(1, 1);
    const heard = [r.menu(), r.menu(), r.menu()];
    expect(r.input.binder!.waiting).toBe(null);
    expect(heard.some((n) => n.accept || n.back)).toBe(false);
    p.set(1, 0);
    r.menu();
    p.set(1, 1);
    expect(r.menu()).toMatchObject({ accept: true, back: false });
    expect(r.input.binder!.labels).toMatchObject({ boost: 'B', brake: 'A' });
  });

  test('is saved for that pad id only, and reset brings the default back', () => {
    const r = rig(fakePad(RAW_ID));
    bindButton(r, 'boost', 7);
    expect(Object.keys(JSON.parse(store['voidstrike.pads']!) as object)).toEqual([RAW_ID]);

    const again = rig(fakePad(RAW_ID));
    again.menu();
    expect(again.input.binder!.custom).toBe(true);
    again.pads[0]!.set(7, 1);
    expect(again.fly().boost).toBe(true);
    again.input.binder!.reset();
    expect(again.input.binder!.custom).toBe(false);
    expect(again.fly()).toMatchObject({ boost: false, firePrimary: true });
    expect(store['voidstrike.pads']).toBe('{}');

    const other = rig(fakePad());
    other.menu();
    expect(other.input.binder!.custom).toBe(false);
  });

  test('the press that resets is not also "back" in the default map', () => {
    const p = fakePad();
    const r = rig(p);
    bindButton(r, 'boost', 1);
    p.set(1, 1);
    expect(r.menu().accept).toBe(true);
    r.input.binder!.reset();
    expect([r.menu().back, r.menu().back]).toEqual([false, false]);
    p.set(1, 0);
    r.menu();
    p.set(1, 1);
    expect(r.menu().back).toBe(true);
  });

  test('Esc or time ends the wait and changes nothing', () => {
    const r = rig(fakePad());
    r.menu();
    r.input.binder!.bind('boost');
    r.key('Escape');
    expect(r.menu()).toMatchObject({ back: false, pause: false });
    expect(r.input.binder!.waiting).toBe(null);
    r.input.binder!.bind('boost');
    r.menu();
    r.wait(7);
    r.menu();
    expect(r.input.binder!.waiting).toBe(null);
    bindButton(r, 'boost', 0);
    expect(r.input.binder!.custom).toBe(false);
  });

  test('a pad with saved bindings flies even beside a standard one; without them it is ignored', () => {
    const r = rig(fakePad(RAW_ID));
    bindButton(r, 'firePrimary', 3);
    r.pads.push(fakePad(STD_ID, [0, 0, 0, 0], 1));
    r.pads[0]!.set(3, 1);
    expect(r.fly().firePrimary).toBe(true);
    expect(r.input.gamepadName).toBe('USB Gamepad');
    r.input.binder!.reset();
    r.fly();
    expect(r.input.gamepadName).toBe('Xbox Wireless Controller');
  });

  test('unplugging the pad ends the wait', () => {
    const r = rig(fakePad());
    r.menu();
    r.input.binder!.bind('boost');
    r.pads.length = 0;
    r.menu();
    expect(r.input.binder).toBe(null);
  });

  describe('arrow keys', () => {
    test('a tap is a nudge, a hold is a full turn, and letting go comes back', () => {
      const r = rig();
      r.fly();
      r.key('ArrowRight');
      r.key('ArrowUp');
      const tap = r.fly(2);
      expect(tap.yaw).toBeGreaterThan(0.05);
      expect(tap.yaw).toBeLessThan(0.2);
      expect(r.fly(20)).toMatchObject({ yaw: 1, pitch: 1 });
      r.key('ArrowRight', 'keyup');
      r.key('ArrowUp', 'keyup');
      expect(r.fly(20)).toMatchObject({ yaw: 0, pitch: 0 });
    });

    test('follow the pitch setting', () => {
      const r = rig();
      saveSettings({ invertY: true });
      r.key('ArrowUp');
      expect(r.fly(20).pitch).toBe(-1);
    });

    test('add to the mouse up to full deflection, and leave it alone when idle', async () => {
      const yaw = async (key: string | null, movementX: number): Promise<number> => {
        const r = rig();
        r.fly();
        r.send('mousedown', { button: 0 }, r.target);
        await Promise.resolve();
        if (key) r.key(key);
        r.fly(20);
        r.send('mousemove', { movementX, movementY: 0 });
        return r.fly().yaw;
      };
      const mouse = await yaw(null, 200);
      expect(mouse).toBeGreaterThan(0.2);
      expect(await yaw('ArrowLeft', 200)).toBeCloseTo(mouse - 1);
      expect(await yaw('ArrowRight', 200)).toBe(1);
    });
  });
});
