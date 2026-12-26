// The rows every menu is made of. One rule holds everywhere: up and down pick a
// row, left and right change it, accept presses it. Mouse does the same things.

import { SHIP_STATS } from '../shared/ships';
import type { ShipClassId, Team } from '../shared/types';
import { h, setText, svg } from './dom';
import { shipPlanSvg } from './plans';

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
  /** Skipped by up and down. */
  off?: () => boolean;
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
  const step = (d: number, wrap: boolean): void => {
    const next = at() + d;
    if (wrap) set(options[(next + options.length) % options.length]!.value);
    else if (options[next]) set(options[next].value);
  };
  return {
    el,
    help: help ?? (() => options[at()]?.help ?? ''),
    accept: () => step(1, true),
    turn: (d) => step(d, false),
    refresh: () => {
      const i = at();
      cells.forEach((c, j) => {
        c.classList.toggle('on', i === j);
        c.setAttribute('aria-pressed', String(i === j));
      });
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

export const SHIP_ORDER: readonly ShipClassId[] = ['interceptor', 'fighter', 'bomber'];
export const SHIP_HELP: Readonly<Record<ShipClassId, string>> = {
  interceptor: 'Fastest and tightest in a turn. Two missiles and a thin hull.',
  fighter: 'No weak side. Four missiles, and enough hull to survive a mistake.',
  bomber: 'Slow and heavy. Eight missiles, and guns that open up flagships.',
};

/** Three plan drawings at one scale. */
export function shipRow(getCls: () => ShipClassId, getTeam: () => Team, set: (c: ShipClassId) => void): Item {
  const cells = SHIP_ORDER.map((cls) => {
    const art = h('div.art');
    return { cls, art, el: h('button.ship', { type: 'button', tabIndex: -1, onclick: () => set(cls) }, art, h('span', null, SHIP_STATS[cls].label)) };
  });
  const el = h('div.row.ships', { role: 'group', 'aria-label': 'Ship' }, h('span.lab', null, 'Ship'), h('div.hangar', null, ...cells.map((c) => c.el)));
  let drawn: Team | null = null;
  const step = (d: number, wrap: boolean): void => {
    const next = SHIP_ORDER.indexOf(getCls()) + d;
    const cls = SHIP_ORDER[wrap ? (next + 3) % 3 : next];
    if (cls) set(cls);
  };
  return {
    el,
    help: () => SHIP_HELP[getCls()],
    accept: () => step(1, true),
    turn: (d) => step(d, false),
    refresh: () => {
      const team = getTeam();
      if (drawn !== team) for (const c of cells) c.art.replaceChildren(svg('-15.6 -12.2 31.2 24.4', shipPlanSvg(c.cls, team)));
      drawn = team;
      for (const c of cells) c.el.classList.toggle('on', c.cls === getCls());
    },
  };
}

const STATS: readonly { label: string; of(c: ShipClassId): number; show(v: number): string }[] = [
  { label: 'Boost speed', of: (c) => SHIP_STATS[c].boostSpeed, show: (v) => `${v} m/s` },
  { label: 'Turn rate', of: (c) => (SHIP_STATS[c].pitchRate * 180) / Math.PI, show: (v) => `${Math.round(v)} deg/s` },
  { label: 'Hull and shield', of: (c) => SHIP_STATS[c].hull + SHIP_STATS[c].shield, show: (v) => String(v) },
  { label: 'Gun damage', of: (c) => SHIP_STATS[c].laserDamage / SHIP_STATS[c].laserInterval, show: (v) => `${Math.round(v)} /s` },
  { label: 'Missiles', of: (c) => SHIP_STATS[c].missiles, show: (v) => String(v) },
  { label: 'Against flagships', of: (c) => SHIP_STATS[c].capitalDamage, show: (v) => `×${v}` },
];

/** The numbers the sim flies by. The small ticks on each scale are the other two ships. */
export function shipStats(get: () => ShipClassId): { el: HTMLElement; refresh(): void } {
  const rows = STATS.map((s) => {
    const max = Math.max(...SHIP_ORDER.map(s.of)) * 1.02;
    const num = h('b');
    const bar = h('div.scale', null, h('i.fill'), ...SHIP_ORDER.map((c) => h('i.tick', { style: `left:${(s.of(c) / max) * 100}%` })));
    return { s, max, num, bar, el: h('div.stat', null, h('span', null, s.label), num, bar) };
  });
  return {
    el: h('div.stats', null, ...rows.map((r) => r.el)),
    refresh: () => {
      for (const r of rows) {
        const v = r.s.of(get());
        setText(r.num, r.s.show(v));
        r.bar.style.setProperty('--v', String(v / r.max));
        r.bar.querySelectorAll<HTMLElement>('.tick').forEach((t, i) => (t.style.visibility = SHIP_ORDER[i] === get() ? 'hidden' : ''));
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
