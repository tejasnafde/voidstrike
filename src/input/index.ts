import { getSettings } from '../shared/settings';
import type { InputCmd, InputDevice, InputSource, MenuNav, PadBinder, PadControl } from '../shared/types';
import { Capture, CONTROL_SLOT, PadMaps, rebind, RELEASED } from './bindings';
import { acceptSlot, bindingLabels, padLabels, type BindingLabels } from './labels';
import {
  approach, hysteresis, NavRepeat, pitchFrom, PressLatch, shapeAxis, shapeMouseInto, shapeStickInto, stepMouseStickInto, stepThrottle, TUNING,
} from './mapping';
import { choosePad, IDLE_PAD, padActive, padFamily, padName, readPad, readSource, type PadCandidate, type PadFamily, type PadMap, type PadState, type Source } from './pads';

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
const FLIGHT_KEYS = new Set(['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab', 'KeyF', 'KeyG', 'KeyT', 'KeyX', 'KeyQ', 'KeyE', 'KeyW', 'KeyA', 'KeyS', 'KeyD']);

const isTextField = (t: EventTarget | null): boolean => {
  const el = t as { tagName?: string; isContentEditable?: boolean; type?: string } | null;
  if (el?.tagName === 'INPUT') return !/^(button|checkbox|radio|range|submit)$/.test(el.type ?? 'text');
  return el?.tagName === 'TEXTAREA' || !!el?.isContentEditable;
};

/** Aim assist setting to InputCmd.assist. */
const ASSIST = { off: 0, low: 0.5, standard: 1 } as const;
/** Seconds without poll() after which the game counts as being in menus. */
const FLIGHT_TIMEOUT = 0.3;
/** Seconds a pad may still rumble after the mouse took over; a pad on the desk must not buzz. */
const RUMBLE_GRACE = 10;
/** Seconds the rebind screen waits. The way out for a pad alone, where any button could be the answer. */
const CAPTURE_TIME = 6;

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
  const mouseStick: [number, number] = [0, 0];
  const stickOut: [number, number] = [0, 0];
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
    fire: new PressLatch(), missile: new PressLatch(), left: new PressLatch(), right: new PressLatch(), cycle: new PressLatch(), flare: new PressLatch(),
  };
  const held = { fire: false, missile: false };
  /** Presses waiting for pollMenu. */
  const nav = { accept: false, back: false, pause: false };
  const keyNav = { up: false, down: false, left: false, right: false };
  const repeat = { up: new NavRepeat(), down: new NavRepeat(), left: new NavRepeat(), right: new NavRepeat() };

  const flying = (): boolean => !menuOpen && env.now() - lastPoll < FLIGHT_TIMEOUT;
  const locked = (): boolean => env.document.pointerLockElement === target;

  function centreMouse(): void {
    mouseDx = mouseDy = 0;
    mouseStick[0] = 0;
    mouseStick[1] = 0;
  }

  function releaseAll(): void {
    keys.clear();
    mouseButtons.clear();
    centreMouse();
    keyRoll = keyPitch = keyYaw = 0;
    held.fire = held.missile = false;
    latch.fire.clear();
    latch.missile.clear();
    latch.left.clear();
    latch.right.clear();
    latch.cycle.clear();
    latch.flare.clear();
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

  const maps = new PadMaps();
  let capture: { control: PadControl; until: number; watch: Capture } | null = null;
  /** Held while the map changed under it: until it is let go, the pad does not work the menu. */
  let settling: Source | null = null;
  let named: { pad: string; mapping: string; map: PadMap; labels: ReturnType<typeof padLabels> } | null = null;

  function labelsOf(p: Gamepad): ReturnType<typeof padLabels> {
    const map = maps.get(p);
    if (named?.pad !== p.id || named.map !== map || named.mapping !== p.mapping) named = { pad: p.id, mapping: p.mapping, map, labels: padLabels(p, map) };
    return named.labels;
  }

  function stepCapture(p: Gamepad, now: number): void {
    if (!capture) return;
    const source = capture.watch.step(p, now);
    if (source) {
      const map = maps.get(p);
      const next = rebind(map, capture.watch.slot, source);
      // Pressing what is already there changes nothing, so it does not make the pad a custom one.
      if (JSON.stringify(next) !== JSON.stringify(map)) maps.set(p.id, next);
      settling = source;
    }
    if (source || now >= capture.until) capture = null;
  }

  const binder: PadBinder = {
    get labels() {
      return labelsOf(pad!);
    },
    get custom() {
      return !!pad && maps.has(pad.id);
    },
    get waiting() {
      return capture && { control: capture.control, left: Math.max(0, capture.until - env.now()) };
    },
    bind(control) {
      if (!pad) return;
      const map = maps.get(pad);
      settling = null;
      capture = { control, until: env.now() + CAPTURE_TIME, watch: new Capture(CONTROL_SLOT[control], map, map[acceptSlot(padFamily(pad.id))]) };
    },
    cancel() {
      capture = null;
    },
    reset() {
      if (!pad) return;
      capture = null;
      // The press that asked for this may mean "back" in the default map.
      settling = maps.get(pad)[acceptSlot(padFamily(pad.id))] ?? null;
      maps.set(pad.id, null);
    },
  };

  const padEntries: PadCandidate[] = [];
  const connectedPads: Gamepad[] = [];
  const padStates = new Map<number, PadState>();
  let lastPadPoll = -Infinity;
  let lastConnectedCount = 0;
  let padSetChanged = true;
  let lastPadLog = '';
  // When no pad is connected, poll navigator.getGamepads at most 60 Hz (waking immediately on connect).
  const NO_PAD_POLL_DT = 1 / 60 - 1e-4;
  listen(env.window, 'gamepadconnected', () => { lastPadPoll = -Infinity; padSetChanged = true; });
  listen(env.window, 'gamepaddisconnected', () => { lastPadPoll = -Infinity; padSetChanged = true; });

  // The standard buttons rise into latches here, so poll and pollMenu both see every press.
  function readPads(now: number): void {
    if (pad !== null) {
      if (now === lastPadPoll) return;
    } else if (now - lastPadPoll < NO_PAD_POLL_DT) {
      return;
    }
    lastPadPoll = now;
    const raw = env.getGamepads();
    connectedPads.length = 0;
    for (let i = 0; i < raw.length; i++) {
      const p = raw[i];
      if (p?.connected) connectedPads.push(p);
    }
    if (connectedPads.length === 0) {
      padIndex = null;
      pad = null;
      capture = settling = null;
      padState = IDLE_PAD;
      lastConnectedCount = 0;
      lastPadLog = '';
      padSetChanged = true;
      if (device === 'gamepad') {
        device = 'keyboard';
        // The pad died mid-fight: ask for the pause menu, as consoles do.
        if (flying()) nav.pause = true;
      }
      held.fire = held.missile = false;
      return;
    }
    padStates.clear();
    padEntries.length = 0;
    for (let i = 0; i < connectedPads.length; i++) {
      const p = connectedPads[i]!;
      const st = readPad(p, maps.get(p));
      padStates.set(p.index, st);
      padEntries.push({ index: p.index, active: padActive(st), standard: p.mapping === 'standard' || maps.has(p.id) });
    }
    // The pad being bound keeps its seat, whatever another one reports.
    const next = capture && padStates.has(padIndex!) ? padIndex : choosePad(padIndex, padEntries);
    const switched = next !== padIndex;
    if (switched) capture = settling = null;
    padIndex = next;
    pad = null;
    for (let i = 0; i < connectedPads.length; i++) {
      if (connectedPads[i]!.index === next) {
        pad = connectedPads[i]!;
        break;
      }
    }
    if (switched || connectedPads.length !== lastConnectedCount || padSetChanged) {
      lastConnectedCount = connectedPads.length;
      padSetChanged = false;
      if (pad) {
        const chosen = `${padName(pad.id)} (${pad.mapping === 'standard' ? 'standard' : 'non-standard'})`;
        const ignored: string[] = [];
        for (let i = 0; i < connectedPads.length; i++) {
          const other = connectedPads[i]!;
          if (other.index !== pad.index) {
            ignored.push(`${padName(other.id)} (${other.mapping === 'standard' ? 'standard' : 'non-standard'})`);
          }
        }
        const line = ignored.length > 0 ? `[vs] pad: using ${chosen}, ignoring ${ignored.join(', ')}` : `[vs] pad: using ${chosen}`;
        if (line !== lastPadLog) {
          lastPadLog = line;
          console.info(line);
        }
      }
    }
    const before = switched ? IDLE_PAD : padState;
    padState = (next !== null && padStates.get(next)) || IDLE_PAD;
    if (!pad) {
      if (device === 'gamepad') {
        device = 'keyboard';
        if (flying()) nav.pause = true;
      }
      held.fire = held.missile = false;
      return;
    }
    if (padActive(padState)) {
      device = 'gamepad';
      padUsedAt = env.now();
    }

    const resting = capture !== null || settling !== null;
    stepCapture(pad, now);
    if (settling && Math.abs(readSource(pad, settling)) <= RELEASED) settling = null;
    if (resting) return;

    if (padState.lb && !before.lb) latch.left.press();
    if (padState.rb && !before.rb) latch.right.press();
    if ((padState.west && !before.west) || (padState.r3 && !before.r3)) latch.cycle.press();
    if (padState.north && !before.north) latch.flare.press();
    const acceptKey = acceptSlot(padFamily(pad.id));
    const backKey = acceptKey === 'east' ? 'south' : 'east';
    if (padState[acceptKey] && !before[acceptKey]) nav.accept = true;
    if (padState[backKey] && !before[backKey]) nav.back = true;
    if (padState.start && !before.start) nav.pause = true;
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
      case 'KeyF': latch.fire.press(); break;
      case 'KeyG': latch.missile.press(); break;
      case 'KeyQ': latch.left.press(); break;
      case 'KeyE': latch.right.press(); break;
      case 'KeyT': latch.cycle.press(); break;
      case 'KeyX': latch.flare.press(); break;
      case 'KeyC': centreMouse(); break;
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
    if (e.button === 1) centreMouse();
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
      return device === 'gamepad' && pad ? labelsOf(pad) : bindingLabels(device);
    },
    get binder() {
      return pad && binder;
    },
    get pad() {
      return padState;
    },
    get pointerLocked() {
      return locked();
    },
    get mouseStick() {
      return device === 'keyboard' && locked() ? mouseStick : null;
    },
    centreMouse,

    poll(dtSec) {
      const now = env.now();
      lastPoll = now;
      readPads(now);
      mouseTravel = Math.max(0, mouseTravel - 60 * dtSec);
      const { sensitivity, invertY, aimAssist, mouseSteering } = getSettings();
      const cmd: InputCmd = {
        seq: 0, pitch: 0, yaw: 0, roll: 0, throttle,
        boost: false, brake: false, firePrimary: false, fireSecondary: false,
        evade: 0, cycleTarget: false,
      };

      const mx = mouseDx;
      const my = mouseDy;
      mouseDx = mouseDy = 0;
      if (menuOpen) {
        latch.fire.clear();
        latch.missile.clear();
        latch.left.clear();
        latch.right.clear();
        latch.cycle.clear();
        latch.flare.clear();
        return cmd;
      }

      stepMouseStickInto(mouseStick, mx, my, dtSec, sensitivity, mouseSteering, mouseStick);
      keyRoll = approach(keyRoll, (keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0), 7 * dtSec);
      keyYaw = approach(keyYaw, (keys.has('ArrowRight') ? 1 : 0) - (keys.has('ArrowLeft') ? 1 : 0), 4 * dtSec);
      keyPitch = approach(keyPitch, (keys.has('ArrowUp') ? 1 : 0) - (keys.has('ArrowDown') ? 1 : 0), 4 * dtSec);

      if (device === 'gamepad') {
        // A mouse knocked now must not turn the ship when the mouse takes over again.
        centreMouse();
        shapeStickInto(padState.rx, padState.ry, TUNING.aim, sensitivity, stickOut);
        cmd.yaw = stickOut[0];
        cmd.pitch = pitchFrom(stickOut[1], invertY);
        cmd.roll = shapeAxis(padState.lx, padState.ly, TUNING.lever, TUNING.crossGate);
        const lever = -shapeAxis(padState.ly, padState.lx, TUNING.lever, TUNING.crossGate);
        throttle = stepThrottle(throttle, lever, dtSec, TUNING.throttleMode);
        held.fire = hysteresis(held.fire, padState.rt, TUNING.fireOn, TUNING.fireOff);
        held.missile = hysteresis(held.missile, padState.lt, TUNING.missileOn, TUNING.missileOff);
        // Stick clicks repeat boost and target, so the right thumb can stay on the aim stick.
        cmd.boost = padState.south || padState.l3;
        cmd.brake = padState.east;
      } else {
        shapeMouseInto(mouseStick, mouseSteering, stickOut);
        cmd.yaw = Math.max(-1, Math.min(1, stickOut[0] + keyYaw));
        // The arrows add to the mouse, up to full deflection, and follow the same pitch setting.
        cmd.pitch = Math.max(-1, Math.min(1, pitchFrom(stickOut[1] - keyPitch, invertY)));
        cmd.roll = keyRoll;
        throttle = stepThrottle(throttle, (keys.has('KeyW') ? 1 : 0) - (keys.has('KeyS') ? 1 : 0), dtSec, 'hold');
        held.fire = mouseButtons.has(0) || keys.has('KeyF');
        held.missile = mouseButtons.has(2) || keys.has('KeyG');
        cmd.boost = keys.has('ShiftLeft') || keys.has('ShiftRight');
        cmd.brake = keys.has('Space');
      }
      cmd.throttle = throttle;
      cmd.assist = ASSIST[aimAssist] ?? 0;
      cmd.firePrimary = latch.fire.step(held.fire, dtSec);
      cmd.fireSecondary = latch.missile.step(held.missile, dtSec);
      cmd.cycleTarget = latch.cycle.step(false, dtSec);
      cmd.flare = latch.flare.step(false, dtSec);
      const left = latch.left.step(false, dtSec);
      const right = latch.right.step(false, dtSec);
      cmd.evade = left === right ? 0 : left ? -1 : 1;
      return cmd;
    },

    pollMenu(): MenuNav {
      const now = env.now();
      const dt = lastMenuPoll === null ? 0 : now - lastMenuPoll;
      lastMenuPoll = now;
      const inFlight = flying();
      if (!inFlight) {
        // No poll() for a while: the game is in menus, so give the mouse back.
        releasePointer();
        readPads(now);
        mouseTravel = Math.max(0, mouseTravel - 60 * dt);
      }
      if (dt > 0.5) {
        // Nobody asked for a while, so these are old flight presses (boost is also "accept").
        nav.accept = nav.back = false;
        keyNav.up = keyNav.down = keyNav.left = keyNav.right = false;
      }
      if (capture) {
        // Only Esc and Backspace get here: the pad's own presses are being caught.
        if (nav.back) capture = null;
        nav.accept = nav.back = nav.pause = false;
        keyNav.up = keyNav.down = keyNav.left = keyNav.right = false;
        return { up: false, down: false, left: false, right: false, accept: false, back: false, pause: false, scoreboard: false };
      }
      const s = settling ? IDLE_PAD : padState;
      const tapUp = keyNav.up; keyNav.up = false;
      const tapDown = keyNav.down; keyNav.down = false;
      const tapLeft = keyNav.left; keyNav.left = false;
      const tapRight = keyNav.right; keyNav.right = false;
      const out: MenuNav = {
        up: repeat.up.step(s.up || s.ly < -0.55 || keys.has('ArrowUp') || keys.has('KeyW') || tapUp, dt),
        down: repeat.down.step(s.down || s.ly > 0.55 || keys.has('ArrowDown') || keys.has('KeyS') || tapDown, dt),
        left: repeat.left.step(s.left || s.lx < -0.55 || keys.has('ArrowLeft') || keys.has('KeyA') || tapLeft, dt),
        right: repeat.right.step(s.right || s.lx > 0.55 || keys.has('ArrowRight') || keys.has('KeyD') || tapRight, dt),
        accept: nav.accept,
        back: nav.back,
        pause: nav.pause,
        // Only in flight: in a menu, Tab moves the focus.
        scoreboard: inFlight && (keys.has('Tab') || s.select),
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
