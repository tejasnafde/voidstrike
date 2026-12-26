// A small stand-in for src/input: enough to walk the menus with a keyboard or a
// real controller, and to pretend to be any pad so the button hints can be checked.

import { TICK_DT } from '../../shared/constants';
import type { InputCmd, InputDevice, InputSource, MenuNav, PadFamily } from '../../shared/types';

const NEUTRAL: InputCmd = { seq: 0, pitch: 0, yaw: 0, roll: 0, throttle: 0.6, boost: false, brake: false, firePrimary: false, fireSecondary: false, evade: 0, cycleTarget: false };
const KEYS: Record<string, keyof MenuNav> = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', KeyW: 'up', KeyS: 'down', KeyA: 'left', KeyD: 'right', Enter: 'accept', Escape: 'back' };
const REPEAT_AFTER = 0.38;
const REPEAT_EVERY = 0.1;

export interface FakeInput extends InputSource {
  pretend(family: PadFamily | null): void;
}

export function createFakeInput(): FakeInput {
  let device: InputDevice = 'keyboard';
  let family: PadFamily | null = null;
  let forced = false;
  let queue: Partial<MenuNav> = {};
  let tab = false;
  let held: Partial<Record<keyof MenuNav, number>> = {};
  const off = new AbortController();

  window.addEventListener('keydown', (e) => {
    if (e.code === 'Tab') {
      tab = true;
      e.preventDefault();
    }
    const k = KEYS[e.code];
    if (!k) return;
    if (!forced) device = 'keyboard';
    queue[k] = true;
    if (e.code === 'Escape') queue.pause = !e.repeat;
  }, { signal: off.signal });
  window.addEventListener('keyup', (e) => e.code === 'Tab' && (tab = false), { signal: off.signal });

  return {
    get device() {
      return device;
    },
    get gamepadName() {
      return device === 'gamepad' ? (navigator.getGamepads().find((p) => p)?.id ?? family) : null;
    },
    get padFamily() {
      return family;
    },
    pretend(f) {
      forced = f !== null;
      family = f;
      device = f ? 'gamepad' : 'keyboard';
    },
    poll: () => ({ ...NEUTRAL }),
    pollMenu() {
      const nav: MenuNav = { up: false, down: false, left: false, right: false, accept: false, back: false, pause: false, ...queue, scoreboard: tab };
      queue = {};
      const pad = navigator.getGamepads().find((p) => p?.connected);
      if (!pad) return nav;
      const b = (i: number): boolean => !!pad.buttons[i]?.pressed;
      const [x = 0, y = 0] = pad.axes;
      const now: Partial<Record<keyof MenuNav, boolean>> = {
        up: b(12) || y < -0.6, down: b(13) || y > 0.6, left: b(14) || x < -0.6, right: b(15) || x > 0.6, accept: b(0), back: b(1), pause: b(9),
      };
      for (const k of Object.keys(now) as (keyof MenuNav)[]) {
        if (!now[k]) {
          delete held[k];
          continue;
        }
        if (!forced) {
          device = 'gamepad';
          family = null;
        }
        const t = held[k];
        const turns = k === 'up' || k === 'down' || k === 'left' || k === 'right';
        if (t === undefined) nav[k] = true;
        else if (turns && t > REPEAT_AFTER) {
          nav[k] = true;
          held[k] = REPEAT_AFTER - REPEAT_EVERY;
        }
        held[k] = (held[k] ?? 0) + TICK_DT;
      }
      nav.scoreboard ||= b(8);
      return nav;
    },
    rumble() {},
    dispose: () => off.abort(),
  };
}
