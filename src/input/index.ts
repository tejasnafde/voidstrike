import { getSettings } from '../shared/settings';
import type { InputCmd, InputDevice, InputSource, MenuNav } from '../shared/types';
import { bindingLabels, type BindingLabels } from './labels';
import {
  approach, hysteresis, NavRepeat, pitchFrom, PressLatch, shapeAxis, shapeMouse, shapeStick, stepMouseStick, stepThrottle, TUNING,
} from './mapping';
import { choosePad, IDLE_PAD, padActive, padFamily, padName, readPad, type PadFamily, type PadState } from './pads';

export { bindingLabels, type BindingLabels, type FlightAction } from './labels';
export { rumbleFor, type Rumble } from './rumble';
export type { PadFamily } from './pads';

export const NEUTRAL_INPUT: InputCmd = {
  seq: 0, pitch: 0, yaw: 0, roll: 0, throttle: 0.5,
  boost: false, brake: false, firePrimary: false, fireSecondary: false,
  evade: 0, cycleTarget: false,
};

/** InputSource plus what the HUD and dev/input.html read. */
export interface PilotInput extends InputSource {
  readonly padFamily: PadFamily | null;
  readonly labels: BindingLabels;
  /** Raw state of the current pad, for the test page. */
  readonly pad: Readonly<PadState>;
  readonly pointerLocked: boolean;
  setMenuOpen(open: boolean): void;
}

/** What createInput needs from the browser. Tests pass a fake. */
export interface InputEnv {
  window: EventTarget;
  document: EventTarget & { pointerLockElement: Element | null; exitPointerLock(): void; hidden?: boolean };
  getGamepads(): readonly (Gamepad | null)[];
  now(): number;
}

const browserEnv = (): InputEnv => ({
  window,
  document,
  // Throws when a permissions policy blocks gamepads, for example inside an iframe.
  getGamepads: () => {
    try {
      return navigator.getGamepads?.() ?? [];
    } catch {
      return [];
    }
  },
  now: () => performance.now() / 1000,
});

/** Keys the browser would scroll or move focus with while you fly. */
const FLIGHT_KEYS = new Set(['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab', 'KeyT', 'KeyQ', 'KeyE', 'KeyW', 'KeyA', 'KeyS', 'KeyD']);

const isTextField = (t: EventTarget | null): boolean => {
  const el = t as { tagName?: string; isContentEditable?: boolean; type?: string } | null;
  if (el?.tagName === 'INPUT') return !/^(button|checkbox|radio|range|submit)$/.test(el.type ?? 'text');
  return el?.tagName === 'TEXTAREA' || !!el?.isContentEditable;
};

/** Seconds without poll() after which the game counts as being in menus. */
const FLIGHT_TIMEOUT = 0.3;
/** Seconds a pad may still rumble after the mouse took over; a pad on the desk must not buzz. */
const RUMBLE_GRACE = 10;

// target is the element that receives mouse and pointer-lock events.
export function createInput(target: HTMLElement, env: InputEnv = browserEnv()): PilotInput {
  const off = new AbortController();
  const listen = (t: EventTarget, type: string, fn: (e: never) => void): void =>
    t.addEventListener(type, fn as EventListener, { signal: off.signal });

  let device: InputDevice = 'keyboard';
  let padIndex: number | null = null;
  let padUsedAt = -Infinity;
  let pad: Gamepad | null = null;
  let padState: PadState = { ...IDLE_PAD };
  let throttle = NEUTRAL_INPUT.throttle;

  const keys = new Set<string>();
  const mouseButtons = new Set<number>();
  let mouseDx = 0;
  let mouseDy = 0;
  let mouseTravel = 0;
  let mouseStick: [number, number] = [0, 0];
  let keyRoll = 0;
  let keyPitch = 0;
  let keyYaw = 0;

  let menuOpen = false;
  let lastPoll = -Infinity;
  let lastMenuPoll: number | null = null;
  let wasLocked = false;
  /** Set when this code let the pointer go, so losing it does not count as pressing pause. */
  let releasing = false;

  const latch = {
    fire: new PressLatch(), missile: new PressLatch(), left: new PressLatch(), right: new PressLatch(), cycle: new PressLatch(),
  };
  const held = { fire: false, missile: false };
  /** Presses waiting for pollMenu. */
  const nav = { accept: false, back: false, pause: false };
  const keyNav = { up: false, down: false, left: false, right: false };
  const repeat = { up: new NavRepeat(), down: new NavRepeat(), left: new NavRepeat(), right: new NavRepeat() };

  const flying = (): boolean => !menuOpen && env.now() - lastPoll < FLIGHT_TIMEOUT;
  const locked = (): boolean => env.document.pointerLockElement === target;

  function releaseAll(): void {
    keys.clear();
    mouseButtons.clear();
    mouseDx = mouseDy = 0;
    mouseStick = [0, 0];
    keyRoll = keyPitch = keyYaw = 0;
    held.fire = held.missile = false;
    for (const l of Object.values(latch)) l.clear();
  }

  function releasePointer(): void {
    if (!locked()) return;
    releasing = true;
    env.document.exitPointerLock();
  }

  async function grabPointer(): Promise<void> {
    if (locked()) return;
    try {
      // Raw counts: the desktop's pointer acceleration would make the same hand
      // movement turn the ship by different amounts.
      await target.requestPointerLock({ unadjustedMovement: true });
    } catch (e) {
      if ((e as Error)?.name !== 'NotSupportedError') return; // Refused for now; the next click asks again.
      try {
        await target.requestPointerLock();
      } catch {
        // Same: the next click asks again.
      }
    }
  }

  // The standard buttons rise into latches here, so poll and pollMenu both see every press.
  function readPads(): void {
    const all = env.getGamepads().filter((p): p is Gamepad => !!p?.connected);
    const states = new Map(all.map((p) => [p.index, readPad(p)] as const));
    const next = choosePad(padIndex, all.map((p) => ({ index: p.index, active: padActive(states.get(p.index)!) })));
    const switched = next !== padIndex;
    padIndex = next;
    pad = all.find((p) => p.index === next) ?? null;
    const before = switched ? IDLE_PAD : padState;
    padState = (next !== null && states.get(next)) || { ...IDLE_PAD };
    if (!pad) {
      if (device === 'gamepad') {
        device = 'keyboard';
        // The pad died mid-fight: ask for the pause menu, as consoles do.
        if (flying()) nav.pause = true;
      }
      held.fire = held.missile = false;
      return;
    }
    if (padActive(padState)) {
      device = 'gamepad';
      padUsedAt = env.now();
    }

    const rose = (k: 'south' | 'east' | 'west' | 'lb' | 'rb' | 'r3' | 'start'): boolean => padState[k] && !before[k];
    if (rose('lb')) latch.left.press();
    if (rose('rb')) latch.right.press();
    if (rose('west') || rose('r3')) latch.cycle.press();
    const swap = padFamily(pad.id) === 'switch';
    if (rose(swap ? 'east' : 'south')) nav.accept = true;
    if (rose(swap ? 'south' : 'east')) nav.back = true;
    if (rose('start')) nav.pause = true;
  }

  listen(env.window, 'keydown', (e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const text = isTextField(e.target);
    if (text && !['Enter', 'Escape', 'ArrowUp', 'ArrowDown'].includes(e.code)) return;
    if (flying() && FLIGHT_KEYS.has(e.code)) e.preventDefault();
    if (e.repeat) return;
    device = 'keyboard';
    if (!text) keys.add(e.code);
    switch (e.code) {
      case 'KeyQ': latch.left.press(); break;
      case 'KeyE': latch.right.press(); break;
      case 'KeyT': latch.cycle.press(); break;
      case 'Enter': case 'NumpadEnter': nav.accept = true; break;
      case 'Space': if (!flying()) nav.accept = true; break;
      case 'Escape': nav.pause = nav.back = true; break;
      case 'Backspace': nav.back = true; break;
      case 'ArrowUp': case 'KeyW': keyNav.up = true; break;
      case 'ArrowDown': case 'KeyS': keyNav.down = true; break;
      case 'ArrowLeft': case 'KeyA': keyNav.left = true; break;
      case 'ArrowRight': case 'KeyD': keyNav.right = true; break;
    }
  });
  listen(env.window, 'keyup', (e: KeyboardEvent) => {
    // macOS sends no keyup for keys that were down together with Cmd.
    if (e.key === 'Meta') keys.clear();
    keys.delete(e.code);
  });
  listen(target, 'mousedown', (e: MouseEvent) => {
    if (!flying()) return;
    device = 'keyboard';
    if (!locked()) {
      // This click only takes the pointer; it must not also fire.
      void grabPointer();
      return;
    }
    mouseButtons.add(e.button);
    if (e.button === 0) latch.fire.press();
    if (e.button === 2) latch.missile.press();
  });
  listen(env.window, 'mouseup', (e: MouseEvent) => {
    mouseButtons.delete(e.button);
  });
  listen(target, 'contextmenu', (e: Event) => e.preventDefault());
  listen(env.window, 'mousemove', (e: MouseEvent) => {
    // A knocked desk must not take the HUD labels away from a pad player.
    mouseTravel += Math.abs(e.movementX) + Math.abs(e.movementY);
    if (mouseTravel > 24) device = 'keyboard';
    if (!locked()) return;
    mouseDx += e.movementX;
    mouseDy += e.movementY;
  });
  listen(env.window, 'blur', releaseAll);
  listen(env.document, 'pointerlockchange', () => {
    const now = locked();
    // The browser keeps the Esc press that ends pointer lock to itself, so losing the lock is the pause key.
    if (wasLocked && !now && !releasing) nav.pause = nav.back = true;
    if (!now) releaseAll();
    releasing = false;
    wasLocked = now;
  });

  return {
    get device() {
      return device;
    },
    get gamepadName() {
      return pad ? padName(pad.id) : null;
    },
    get padFamily() {
      return pad ? padFamily(pad.id) : null;
    },
    get labels() {
      return bindingLabels(device, pad ? padFamily(pad.id) : 'xbox');
    },
    get pad() {
      return padState;
    },
    get pointerLocked() {
      return locked();
    },

    poll(dtSec) {
      lastPoll = env.now();
      readPads();
      mouseTravel = Math.max(0, mouseTravel - 60 * dtSec);
      const { sensitivity, invertY } = getSettings();
      const cmd: InputCmd = { ...NEUTRAL_INPUT, throttle };

      const [mx, my] = [mouseDx, mouseDy];
      mouseDx = mouseDy = 0;
      if (menuOpen) {
        for (const l of Object.values(latch)) l.clear();
        return cmd;
      }

      const key = (c: string): number => (keys.has(c) ? 1 : 0);
      mouseStick = stepMouseStick(mouseStick, mx, my, dtSec, sensitivity);
      keyRoll = approach(keyRoll, key('KeyD') - key('KeyA'), 7 * dtSec);
      keyYaw = approach(keyYaw, key('ArrowRight') - key('ArrowLeft'), 4 * dtSec);
      keyPitch = approach(keyPitch, key('ArrowUp') - key('ArrowDown'), 4 * dtSec);

      if (device === 'gamepad') {
        const [x, y] = shapeStick(padState.rx, padState.ry, TUNING.aim, sensitivity);
        cmd.yaw = x;
        cmd.pitch = pitchFrom(y, invertY);
        cmd.roll = shapeAxis(padState.lx, padState.ly, TUNING.lever, TUNING.crossGate);
        const lever = -shapeAxis(padState.ly, padState.lx, TUNING.lever, TUNING.crossGate);
        throttle = stepThrottle(throttle, lever, dtSec, TUNING.throttleMode);
        held.fire = hysteresis(held.fire, padState.rt, TUNING.fireOn, TUNING.fireOff);
        held.missile = hysteresis(held.missile, padState.lt, TUNING.missileOn, TUNING.missileOff);
        // Stick clicks repeat boost and target, so the right thumb can stay on the aim stick.
        cmd.boost = padState.south || padState.l3;
        cmd.brake = padState.east;
      } else {
        const [x, y] = shapeMouse(mouseStick);
        cmd.yaw = Math.max(-1, Math.min(1, x + keyYaw));
        cmd.pitch = Math.max(-1, Math.min(1, pitchFrom(y, invertY) + keyPitch));
        cmd.roll = keyRoll;
        throttle = stepThrottle(throttle, key('KeyW') - key('KeyS'), dtSec, 'hold');
        held.fire = mouseButtons.has(0);
        held.missile = mouseButtons.has(2);
        cmd.boost = keys.has('ShiftLeft') || keys.has('ShiftRight');
        cmd.brake = keys.has('Space');
      }
      cmd.throttle = throttle;
      cmd.firePrimary = latch.fire.step(held.fire, dtSec);
      cmd.fireSecondary = latch.missile.step(held.missile, dtSec);
      cmd.cycleTarget = latch.cycle.step(false, dtSec);
      const left = latch.left.step(false, dtSec);
      const right = latch.right.step(false, dtSec);
      cmd.evade = left === right ? 0 : left ? -1 : 1;
      return cmd;
    },

    pollMenu(): MenuNav {
      const now = env.now();
      const dt = lastMenuPoll === null ? 0 : now - lastMenuPoll;
      lastMenuPoll = now;
      if (!flying()) {
        // No poll() for a while: the game is in menus, so give the mouse back.
        releasePointer();
        readPads();
        mouseTravel = Math.max(0, mouseTravel - 60 * dt);
      }
      if (dt > 0.5) {
        // Nobody asked for a while, so these are old flight presses (boost is also "accept").
        nav.accept = nav.back = false;
        keyNav.up = keyNav.down = keyNav.left = keyNav.right = false;
      }
      const s = padState;
      const key = (...c: string[]): boolean => c.some((k) => keys.has(k));
      const dir = (k: 'up' | 'down' | 'left' | 'right', on: boolean): boolean => {
        const tapped = keyNav[k];
        keyNav[k] = false;
        // A tap that ended between two polls is not held any more but still counts once.
        return repeat[k].step(on || tapped, dt);
      };
      const out: MenuNav = {
        up: dir('up', s.up || s.ly < -0.55 || key('ArrowUp', 'KeyW')),
        down: dir('down', s.down || s.ly > 0.55 || key('ArrowDown', 'KeyS')),
        left: dir('left', s.left || s.lx < -0.55 || key('ArrowLeft', 'KeyA')),
        right: dir('right', s.right || s.lx > 0.55 || key('ArrowRight', 'KeyD')),
        ...nav,
        // Only in flight: in a menu, Tab moves the focus.
        scoreboard: flying() && (key('Tab') || s.select),
      };
      nav.accept = nav.back = nav.pause = false;
      return out;
    },

    setMenuOpen(open) {
      if (menuOpen === open) return;
      menuOpen = open;
      releaseAll();
      if (open) releasePointer();
      // Closing a menu with a click carries the gesture the browser wants for pointer lock.
      else if (device === 'keyboard') void grabPointer();
    },

    rumble: createRumble(() => (getSettings().rumble && (device === 'gamepad' || env.now() - padUsedAt < RUMBLE_GRACE) ? pad : null), env.now),

    dispose() {
      off.abort();
      releasePointer();
      pad = null;
    },
  };
}

function createRumble(padNow: () => Gamepad | null, now: () => number): InputSource['rumble'] {
  let until = 0;
  let level = 0;
  return (weak, strong, ms) => {
    const actuator = padNow()?.vibrationActuator;
    if (!actuator?.playEffect || ms <= 0) return;
    const w = Math.max(0, Math.min(1, weak));
    const s = Math.max(0, Math.min(1, strong));
    // A new effect replaces the running one, so gun buzz must not cut off an explosion.
    const next = w * 0.6 + s;
    if (now() < until && next < level) return;
    level = next;
    until = now() + ms / 1000;
    // Rejects when the pad has no motors or left during the call; there is nothing to do then.
    actuator.playEffect('dual-rumble', { startDelay: 0, duration: ms, weakMagnitude: w, strongMagnitude: s }).catch(() => {});
  };
}
