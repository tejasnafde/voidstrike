// Rebinding a pad: catching the control a player moves, putting it in that pad's
// map, and keeping one map per pad id. src/input/pads.ts reads through the map.

import type { PadControl } from '../shared/types';
import { defaultMap, hatAxis, readSource, type PadLike, type PadMap, type PadSlot, type Source } from './pads';

/** Where each control on the rebind screen lives in PadState. South and east also work the menus. */
export const CONTROL_SLOT: Readonly<Record<PadControl, PadSlot>> = {
  steerX: 'rx', steerY: 'ry', roll: 'lx', throttle: 'ly', firePrimary: 'rt', fireSecondary: 'lt', cycleTarget: 'west',
  boost: 'south', brake: 'east', evadeLeft: 'lb', evadeRight: 'rb', flare: 'north', scoreboard: 'select', pause: 'start',
};
const ON_SCREEN: ReadonlySet<string> = new Set(Object.values(CONTROL_SLOT));
const STICKS: readonly PadSlot[] = ['lx', 'ly', 'rx', 'ry'];
const isStick = (slot: string): boolean => (STICKS as readonly string[]).includes(slot);

/** A control counts as let go below this. */
export const RELEASED = 0.3;
/** How far a centred axis must move, and a resting trigger must be pulled, to be meant. */
const PUSHED = 0.6;
const PULLED = 1.2;
/** Seconds an axis must rest in the middle before it is a stick that came back. */
const CENTRED = 0.25;

/** Same physical control. Two halves of one centred axis are two controls. */
function clash(a: Source, b: Source): boolean {
  if ('button' in a || 'button' in b) return 'button' in a && 'button' in b && a.button === b.button;
  return a.axis === b.axis && (a.rest !== 0 || b.rest !== 0 || a.full === b.full);
}

/**
 * Puts a source on a slot. The control that had it takes the old source in exchange,
 * so no button does two things. Where an exchange makes no sense (a stick for a
 * button, or a slot the screen does not show) the other slot is left without one.
 */
export function rebind(map: PadMap, slot: PadSlot, source: Source): PadMap {
  const next: PadMap = { ...map, [slot]: source };
  let spare = map[slot];
  for (const other of Object.keys(map) as PadSlot[]) {
    const theirs = map[other];
    if (other === slot || !theirs) continue;
    const sameAxis = 'axis' in theirs && 'axis' in source && theirs.axis === source.axis;
    if (!(isStick(other) || isStick(slot) ? sameAxis : clash(theirs, source))) continue;
    if (spare && ON_SCREEN.has(other) && isStick(other) === isStick(slot)) {
      next[other] = spare;
      spare = undefined;
    } else delete next[other];
  }
  return next;
}

/** Watches a pad until the player moves something that fits the slot. */
export class Capture {
  /** Axis values when listening began; null while the press that started it is still down. */
  private start: number[] | null = null;
  /** Buttons seen up, so one that is held from before does not count. */
  private readonly up = new Set<number>();
  /** Axes that went from "no report yet" to the low end, and when they came back to the middle. */
  private readonly low = new Map<number, number | null>();

  constructor(
    readonly slot: PadSlot,
    private readonly map: PadMap,
    private readonly startedBy: Source | undefined,
  ) {}

  step(pad: PadLike, now: number): Source | null {
    if (!this.start) {
      if (Math.abs(readSource(pad, this.startedBy)) > RELEASED) return null;
      this.start = [...pad.axes];
    }
    if (!isStick(this.slot)) {
      for (let i = 0; i < pad.buttons.length; i++) {
        const v = readSource(pad, { button: i });
        if (v <= RELEASED) this.up.add(i);
        else if (v > 0.5 && this.up.has(i)) return { button: i };
      }
    }
    const hat = hatAxis(pad);
    for (let i = 0; i < pad.axes.length; i++) {
      const from = this.start[i];
      const v = pad.axes[i]!;
      // A hat rests outside -1..1.
      if (i === hat || from === undefined || !(Math.abs(from) <= 1.05) || !(Math.abs(v) <= 1.05)) continue;
      const found = isStick(this.slot) ? this.stick(i, from, v) : this.trigger(i, from, v, now);
      if (found) return found;
    }
    return null;
  }

  /** The screen asks for right, or for up, which a pad reports as negative. */
  private stick(axis: number, from: number, v: number): Source | null {
    if (Math.abs(from) >= 0.5 || Math.abs(v) < PUSHED) return null;
    const asked = this.slot === 'ly' || this.slot === 'ry' ? -1 : 1;
    return { axis, rest: 0, full: Math.sign(v) === asked ? 1 : -1 };
  }

  private trigger(axis: number, from: number, v: number, now: number): Source | null {
    if (Math.abs(from) >= 0.5) {
      const rest = Math.sign(from);
      return Math.abs(v - rest) > PULLED ? { axis, rest, full: -rest } : null;
    }
    // Exactly 0 can be an axis that has not reported yet. A trigger then jumps to its
    // rest at -1 on the first touch, which looks like a stick pushed all the way.
    if (from === 0 && v < -PUSHED) {
      this.low.set(axis, null);
      return null;
    }
    const back = this.low.get(axis);
    if (back !== undefined) {
      if (v > PUSHED) return { axis, rest: -1, full: 1 };
      if (Math.abs(v) > RELEASED) this.low.set(axis, null);
      else if (back === null) this.low.set(axis, now);
      else if (now - back > CENTRED) return this.half(axis, -1);
      return null;
    }
    return Math.abs(v) > PUSHED ? this.half(axis, Math.sign(v)) : null;
  }

  /** One direction of a centred axis. Not one a stick is using: a nudged stick is an accident. */
  private half(axis: number, full: number): Source | null {
    const used = STICKS.some((s) => {
      const source = this.map[s];
      return !!source && 'axis' in source && source.axis === axis;
    });
    return used ? null : { axis, rest: 0, full };
  }
}

/**
 * A button for the flares in a map from before there were any. The top button was on
 * no screen then, so giving it another job left its slot empty, and the button that
 * job had before is the one without work now.
 */
const freeButton = (map: PadMap, usual: PadMap): Source | undefined =>
  [usual.north, ...Object.values(usual)].find((s) => s && 'button' in s && !Object.values(map).some((used) => clash(used, s)));

const KEY = 'voidstrike.pads';

const isIndex = (v: unknown): boolean => Number.isInteger(v) && (v as number) >= 0;
function isSource(s: unknown): s is Source {
  if (typeof s !== 'object' || s === null) return false;
  const { button, axis, rest, full } = s as Record<string, unknown>;
  return isIndex(button) || (isIndex(axis) && [-1, 0, 1].includes(rest as number) && (full === 1 || full === -1) && rest !== full);
}

/** The saved maps: localStorage holds { [pad id]: map }, only for pads the player changed. */
export class PadMaps {
  private readonly saved = new Map<string, PadMap>();
  /** Pads whose map was looked at for a flare button. */
  private readonly checked = new Set<string>();

  constructor() {
    try {
      const stored = JSON.parse(globalThis.localStorage?.getItem(KEY) ?? '{}') as Record<string, PadMap>;
      for (const [id, map] of Object.entries(stored)) {
        if (map && typeof map === 'object') this.saved.set(id, Object.fromEntries(Object.entries(map).filter(([, s]) => isSource(s))));
      }
    } catch {
      // Unreadable storage: every pad starts from its default.
    }
  }

  has(id: string): boolean {
    return this.saved.has(id);
  }

  get(pad: PadLike): PadMap {
    const own = this.saved.get(pad.id);
    if (!own) return defaultMap(pad);
    if (!own.north && !this.checked.has(pad.id)) {
      this.checked.add(pad.id);
      const north = freeButton(own, defaultMap(pad));
      if (north) this.saved.set(pad.id, { ...own, north });
    }
    return this.saved.get(pad.id)!;
  }

  /** null goes back to the default. */
  set(id: string, map: PadMap | null): void {
    if (map) this.saved.set(id, map);
    else this.saved.delete(id);
    try {
      globalThis.localStorage?.setItem(KEY, JSON.stringify(Object.fromEntries(this.saved)));
    } catch {
      // Same as the settings: without storage it lasts for the session.
    }
  }
}
