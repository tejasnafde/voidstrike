// The match loading screen, drawn from LoadingState alone: two rows of five seats, and a seat
// lights up when it is ready. The pictures in art/ are renders of our own ship models.

import { TEAM_NAMES, TEAM_SIZE } from '../shared/constants';
import type { LoadingState } from '../shared/types';
import { CLASS_NAMES } from './board';
import { h, setText, svg } from './dom';
import { MODES } from './setup';

const ART = import.meta.glob<string>('./art/seats/*.webp', { eager: true, query: '?url', import: 'default' });
const SIDES = ['helios', 'umbra'] as const;
const art = (team: number, what: string): string => ART[`./art/seats/${SIDES[team]}-${what}.webp`]!;
const EMBLEMS = [
  'M0 7L22 14L28 0L34 14L56 7L48 17L34 21L28 39L22 21L8 17Z M10 21L20 24L23 32L15 28ZM46 21L36 24L33 32L41 28Z',
  'M0 0L18 8L28 25L38 8L56 0L43 26L28 39L13 26Z M20 3L28 7L36 3L28 18Z',
];
/** Left edge of the first seat of each side, and the way to the next. */
const FIRST = [170, 0];
const STEP = 210;

// Drawn on a stage of 1280 by 720 that fits the window: every px below is a share of that stage.
const CSS = /* css */ `
#vs .load {
  --u: min(100vw / 1280, 100vh / 720); --ink: #efe8e2; --dim: #c9bbb3;
  inset: auto; left: 50%; top: 50%; width: 1280px; height: 720px; padding: 0; transform: translate(-50%, -50%);
  background: #040303; box-shadow: 0 0 0 100vmax #040303; font: 17px/1.25 var(--text);

  h1 { left: 32px; top: 32px; font-size: 54px; line-height: 40px; }
  h1 span + span { margin-left: 22px; font: 20px/20px var(--text); color: var(--dim); text-transform: none; }
  .count { position: absolute; right: 32px; top: 46px; font: 34px/26px var(--hull); text-transform: uppercase; }

  .deck { position: absolute; left: 0; right: 0; top: 90px; height: 262px; overflow: hidden; background: #0a0808; --sig: #f5b52e; --sigink: #140d0a; --lamp: #fff0d8; }
  .deck.umbra { top: 360px; --sig: #ff4a48; --lamp: #ffe9dc; }
  .name { position: absolute; top: 24px; left: 32px; width: 190px; color: var(--sig); }
  .name svg { width: 50px; display: block; fill: currentColor; margin-bottom: 14px; }
  .name h2 { font: 28px/30px var(--hull); text-transform: uppercase; }
  .tally { position: absolute; bottom: 19px; left: 32px; color: var(--dim); }
  .umbra .name { left: auto; right: 32px; text-align: right; }
  .umbra .name svg { margin-left: auto; }
  .umbra .tally { left: auto; right: 32px; }

  /* Each seat is a window on the same wide sunrise. The outer ones run square to the edge. */
  li { --cut: 65px; position: absolute; top: 0; bottom: 0; left: var(--x); width: 270px; clip-path: polygon(var(--cut) 0, 100% 0, calc(100% - var(--cut)) 100%, 0 100%); }
  .helios li:last-child { clip-path: polygon(var(--cut) 0, 100% 0, 100% 100%, 0 100%); }
  .umbra li:first-child { clip-path: polygon(0 0, 100% 0, calc(100% - var(--cut)) 100%, 0 100%); }
  .sky { position: absolute; inset: 0 0 66px; background: calc(var(--x) * -1) 0 / 1280px auto no-repeat; }
  .sky.up { opacity: 0; transition: opacity .5s; }
  .ready .sky.up { opacity: 1; }
  .sky.up::after { content: ""; position: absolute; inset: 0; background: linear-gradient(#ffe6c824, #ffe6c800 70%); }
  .craft { position: absolute; left: 27px; top: 32px; width: 216px; filter: brightness(.34); transition: filter .15s; }
  .ready .craft { filter: none; }
  .umbra .ready .craft { filter: brightness(1.22); }
  .lamp { position: absolute; inset: 0 0 auto; height: 7px; background: #5a2023; }
  .ready .lamp { background: var(--lamp); }
  .who { position: absolute; inset: auto 0 0; height: 66px; padding: 9px 0 0 32px; background: #0d0a0a; }
  .who div { display: flex; align-items: baseline; gap: 9px; width: 176px; height: 26px; font-size: 16px; line-height: 26px; color: var(--dim); }
  .who b { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 22px; color: var(--ink); }
  .who small { display: block; font-size: 16px; line-height: 20px; color: var(--dim); }
  .state { position: absolute; right: 74px; bottom: 11px; font-size: 16px; line-height: 20px; color: #ffb27d; }
  .helios li:last-child .state { right: 32px; }
  .state svg { display: none; width: 22px; fill: none; stroke: var(--ink); stroke-width: 3.2; }
  .ready .state svg { display: block; }
  .ready .state span { display: none; }
  .bot b { color: var(--dim); }
  .bot .state svg { stroke: #94857d; }
  .you .who { background: var(--sig); }
  .you .who *, .you .state { color: var(--sigink); }
  .you .state svg { stroke: var(--sigink); }

  .hints { left: 32px; bottom: 34px; gap: 26px; font-size: 18px; line-height: 30px; color: var(--ink); }
  .cap { height: 30px; min-width: 30px; font-size: 15px; }
  .cap svg { width: 30px; height: 30px; }
  .launch { position: absolute; right: 32px; top: 638px; font-size: 19px; }
  .leave { position: absolute; right: 32px; bottom: 12px; }
  .leave .act { padding: 0 26px 0 18px; }
}
@media (prefers-reduced-motion: reduce) { #vs .load * { transition: none; } }
`.replace(/([\d.]+)px/g, 'calc($1 * var(--u))');

/** What everyone waits for. */
export function launchLine({ rejoin, left, crew }: LoadingState, solo: boolean): string {
  if (crew.every((c) => c.ready)) return 'Launching';
  // No clock: nobody waits for this player, or the match already runs.
  if (solo || rejoin || left === null) return 'Launches when you are ready';
  return `Host launches when all are ready, in ${Math.ceil(left)} s at the latest`;
}

export function createLoadingView(): { el: HTMLElement; draw(state: LoadingState, solo: boolean): void } {
  const title = h('span.mode');
  const kind = h('span');
  const count = h('p.count', { role: 'status' });
  const launch = h('p.launch');
  const decks = SIDES.map((cls, team) => {
    const seats = Array.from({ length: TEAM_SIZE }, (_, i) => {
      const craft = h('img.craft', { alt: '' });
      const name = h('b');
      const you = h('span');
      const ship = h('small');
      const el = h(
        'li', { style: `--x:calc(${FIRST[team]! + i * STEP} * var(--u))` },
        h('div.sky', { style: `background-image:url(${art(team, 'night')})` }), h('div.sky.up', { style: `background-image:url(${art(team, 'dawn')})` }),
        craft, h('div.lamp'), h('div.who', null, h('div', null, name, you), ship),
        h('div.state', null, h('span', null, 'Loading'), svg('0 0 24 24', '<path d="M3.5 12.5 9.5 18.5 20.5 6"/>')),
      );
      return { el, craft, name, you, ship };
    });
    const tally = h('p.tally');
    const el = h(
      `section.deck.${cls}`, { 'aria-label': TEAM_NAMES[team] },
      h('ol', null, ...seats.map((s) => s.el)), h('div.name', null, svg('0 0 56 40', `<path d="${EMBLEMS[team]}"/>`), h('h2', null, TEAM_NAMES[team]!)), tally,
    );
    return { el, seats, tally };
  });
  return {
    el: h('div', null, h('style', null, CSS), h('h1', null, title, kind), count, ...decks.map((d) => d.el), launch),
    draw(state, solo) {
      const { rejoin, mode, crew } = state;
      const label = MODES.find((m) => m.value === mode)!.label;
      setText(title, rejoin ? 'Rejoining' : label);
      setText(kind, rejoin ? label : solo ? 'Solo' : 'Multiplayer');
      setText(count, `${crew.filter((c) => c.ready).length} of ${crew.length} ready`);
      setText(launch, launchLine(state, solo));
      decks.forEach(({ seats, tally }, team) => {
        const side = crew.filter((c) => c.team === team);
        setText(tally, `${side.filter((c) => c.ready).length} of ${side.length} ready`);
        seats.forEach((seat, i) => {
          const c = side[i];
          seat.el.hidden = !c;
          if (!c) return;
          seat.el.className = `${c.ready ? 'ready' : ''} ${c.name === null ? 'bot' : ''} ${c.self ? 'you' : ''}`;
          const src = art(team, c.cls);
          if (seat.craft.getAttribute('src') !== src) seat.craft.src = src;
          setText(seat.name, c.name ?? 'BOT');
          setText(seat.you, c.self ? 'you' : '');
          setText(seat.ship, CLASS_NAMES[c.cls]);
        });
      });
    },
  };
}
