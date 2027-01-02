// The rows every menu is made of. One rule holds everywhere: up and down pick a
// row, left and right change it, accept presses it. Mouse does the same things.

import { SHIP_STATS } from '../shared/ships';
import type { ShipClassId } from '../shared/types';
import { backdrop } from './art';
import { h, setText } from './dom';
import { setName } from './fit';

export type Dir = 'up' | 'down' | 'left' | 'right';

export interface Item {
  el: HTMLElement;
  /** One plain sentence, shown while the row is selected. */
  help?: () => string;
  accept?: () => void;
  /** Left or right on the row. */
  turn?: (d: -1 | 1) => void;
  /** Rows with an inside of their own (the key grid) take a direction first; false lets it go on. */
  move?: (d: Dir) => boolean;
  refresh?: () => void;
  /** Skipped by up and down, and not shown. */
  off?: () => boolean;
  /** Shown while it is off: a button that needs something first. */
  keep?: boolean;
}

export function action(label: string, accept: () => void, help?: () => string, off?: () => boolean): Item {
  const el = h('button.act', { type: 'button', tabIndex: -1 }, h('span', null, label));
  return {
    el, accept, help, off,
    refresh: () => el.classList.toggle('off', !!off?.()),
  };
}

export interface Option<T> {
  value: T;
  label: string;
  help?: string;
}

export function choice<T>(label: string, options: readonly Option<T>[], get: () => T, set: (v: T) => void, help?: () => string): Item {
  const cells = options.map((o) => h('button.opt', { type: 'button', tabIndex: -1, onclick: () => set(o.value) }, o.label));
  const el = h('div.row', { role: 'group', 'aria-label': label }, h('span.lab', null, label), h('div.opts', null, ...cells));
  const at = (): number => options.findIndex((o) => o.value === get());
  return {
    el,
    help: help ?? (() => options[at()]?.help ?? ''),
    accept: () => step(options, get, set, 1, true),
    turn: (d) => step(options, get, set, d, false),
    refresh: () => {
      const i = at();
      cells.forEach((c, j) => {
        c.classList.toggle('on', i === j);
        c.setAttribute('aria-pressed', String(i === j));
      });
    },
  };
}

/** One step along the options. At an end it stays where it is, or goes round. */
function step<T>(options: readonly Option<T>[], get: () => T, set: (v: T) => void, d: number, wrap: boolean): void {
  const next = options.findIndex((o) => o.value === get()) + d;
  const o = options[wrap ? (next + options.length) % options.length : next];
  if (o) set(o.value);
}

/** The value alone, with an arrow on each side while the row is selected: for a narrow column. */
export function turner(label: string, text: () => string, turn: (d: -1 | 1, wrap: boolean) => void, press = (): void => turn(1, true)): Item {
  const value = h('b');
  const arrow = (d: -1 | 1): HTMLElement => h(`button.arrow${d > 0 ? '.next' : ''}` as 'button', {
    type: 'button', tabIndex: -1, 'aria-label': d > 0 ? 'Next' : 'Previous', onclick: (e: Event) => {
      e.stopPropagation();
      turn(d, true);
    },
  });
  return {
    el: h('div.row', { role: 'group', 'aria-label': label, onclick: press }, h('span.lab', null, label), arrow(-1), value, arrow(1)),
    accept: press,
    turn: (d) => turn(d, false),
    refresh: () => setName(value, text(), 1.9, 15.5),
  };
}

export const turnChoice = <T>(label: string, options: readonly Option<T>[], get: () => T, set: (v: T) => void): Item =>
  turner(label, () => options.find((o) => o.value === get())?.label ?? '', (d, wrap) => step(options, get, set, d, wrap));

/** The modes as big pictures, side by side. */
export function modeCards<T>(options: readonly (Option<T> & { fact: () => string; art?: string })[], get: () => T, set: (v: T) => void): Item {
  const cards = options.map((o, i) => {
    const fact = h('span');
    const pic = h('div.pic');
    return { o, fact, pic, el: h('li.card', { style: `--i:${i}`, onclick: () => set(o.value) }, pic, h('div.lampbar'), h('div.cap-bar', null, h('b', null, o.label), fact)) };
  });
  return {
    el: h('ol.cards', { role: 'group', 'aria-label': 'Mode', style: `--n:${options.length}` }, ...cards.map((c) => c.el)),
    accept: () => step(options, get, set, 1, true),
    turn: (d) => step(options, get, set, d, false),
    refresh: () => {
      for (const c of cards) {
        // Asked for only when the screen is first drawn.
        if (!c.pic.style.backgroundImage) c.pic.style.backgroundImage = backdrop(c.o.art);
        setText(c.fact, c.o.fact());
        c.el.classList.toggle('on', c.o.value === get());
        c.el.setAttribute('aria-current', String(c.o.value === get()));
      }
    },
  };
}

export function slider(
  label: string,
  o: { min: number; max: number; step: number; get(): number; set(v: number): void; show(v: number): string; help?: string },
): Item {
  const fill = h('i.fill');
  const track = h('div.track', null, fill, h('i.knob'));
  const value = h('span.num');
  const el = h('div.row', { role: 'slider', 'aria-label': label }, h('span.lab', null, label), track, value);
  const put = (v: number): void => o.set(Math.min(o.max, Math.max(o.min, Number((Math.round(v / o.step) * o.step).toFixed(2)))));
  const drag = (e: PointerEvent): void => {
    const r = track.getBoundingClientRect();
    put(o.min + ((e.clientX - r.left) / r.width) * (o.max - o.min));
  };
  track.addEventListener('pointerdown', (e) => {
    track.setPointerCapture(e.pointerId);
    drag(e);
  });
  track.addEventListener('pointermove', (e) => track.hasPointerCapture(e.pointerId) && drag(e));
  return {
    el,
    help: () => o.help ?? '',
    turn: (d) => put(o.get() + d * o.step),
    refresh: () => {
      const v = o.get();
      track.style.setProperty('--v', String((v - o.min) / (o.max - o.min)));
      setText(value, o.show(v));
      el.setAttribute('aria-valuetext', o.show(v));
    },
  };
}

const SHIP_ORDER: readonly ShipClassId[] = ['interceptor', 'fighter', 'bomber'];

const STATS: readonly { label: string; of(c: ShipClassId): number; show(v: number): string }[] = [
  { label: 'Boost speed', of: (c) => SHIP_STATS[c].boostSpeed, show: (v) => `${v} m/s` },
  { label: 'Turn rate', of: (c) => (SHIP_STATS[c].pitchRate * 180) / Math.PI, show: (v) => `${Math.round(v)} deg/s` },
  { label: 'Hull and shield', of: (c) => SHIP_STATS[c].hull + SHIP_STATS[c].shield, show: (v) => String(v) },
  { label: 'Gun damage', of: (c) => SHIP_STATS[c].laserDamage / SHIP_STATS[c].laserInterval, show: (v) => `${Math.round(v)} /s` },
  { label: 'Missiles', of: (c) => SHIP_STATS[c].missiles, show: (v) => String(v) },
  { label: 'Against flagships', of: (c) => SHIP_STATS[c].capitalDamage, show: (v) => `x${v}` },
];

/** The numbers the sim flies by, each against the best of the three ships. */
export function shipStats(get: () => ShipClassId): { el: HTMLElement; refresh(): void } {
  const title = h('h2');
  const rows = STATS.map((s, i) => {
    const num = h('b');
    return { s, num, max: Math.max(...SHIP_ORDER.map(s.of)), el: h('div.stat', { style: `--i:${i}` }, h('span', null, s.label), num) };
  });
  return {
    el: h('section.stats', null, title, ...rows.map((r) => r.el)),
    refresh: () => {
      setText(title, SHIP_STATS[get()].label);
      for (const r of rows) {
        const v = r.s.of(get());
        setText(r.num, r.s.show(v));
        r.el.style.setProperty('--v', String(v / r.max));
      }
    },
  };
}

/** Letters to pick with a stick. Real typing goes straight to `type`. */
export function keyGrid(chars: string, cols: number, type: (ch: string) => void): Item {
  const keys = [...chars].map((ch, i) =>
    h('button.k', { type: 'button', tabIndex: -1, onclick: () => type(ch), onpointermove: () => pick(i) }, ch === ' ' ? 'Space' : ch),
  );
  const el = h('div.grid', { style: `--cols:${cols}` }, ...keys);
  let at = 0;
  const pick = (i: number): void => {
    keys[at]!.classList.remove('on');
    at = i;
    keys[at]!.classList.add('on');
  };
  pick(0);
  return {
    el,
    accept: () => type(chars[at]!),
    move: (d) => {
      const col = at % cols;
      const next = { up: at - cols, down: at + cols, left: at - 1, right: at + 1 }[d];
      if (d === 'left' && col === 0) pick(Math.min(at + cols - 1, chars.length - 1));
      else if (d === 'right' && (col === cols - 1 || !chars[next])) pick(at - col);
      else if (chars[next] === undefined) return false;
      else pick(next);
      return true;
    },
  };
}
