// The two sides, one deck above the other, leaning along the same cut: ten seats in the lobby,
// and the score of every ship on the scoreboard.

import { TEAM_NAMES, TEAM_SIZE } from '../shared/constants';
import { type AwardKind, awardsOf } from '../shared/awards';
import type { LobbyPlayer, ShipClassId, Team, WorldState } from '../shared/types';
import { backdrop, emblem, seatArt } from './art';
import { h, setText } from './dom';
import { setName } from './fit';

export const CLASS_NAMES: Readonly<Record<ShipClassId, string>> = { interceptor: 'Interceptor', fighter: 'Fighter', bomber: 'Bomber' };

const AWARD_NAMES: Readonly<Record<AwardKind, string>> = {
  generators: 'Most generators', flagship: 'Most flagship damage', streak: 'Best streak', missiles: 'Most missile hits', damage: 'Most ship damage', losses: 'Fewest losses',
};
const SEATS = Array.from({ length: TEAM_SIZE }, (_, i) => i);

export interface Roster {
  el: HTMLElement;
  /** bots: what the seats without a player show under their name. */
  show(players: readonly LobbyPlayer[], selfId: string, bots: string): void;
}

export function createRoster(): Roster {
  const decks = ([0, 1] as const).map((team) => {
    const count = h('span');
    const seats = SEATS.map((i) => {
      const sky = h('div.sky');
      const ship = h('img.ship', { alt: '' });
      const name = h('b');
      const cls = h('span');
      const state = h('em');
      const el = h('li.seat', { style: `--i:${i}` }, sky, ship, h('div.lampbar'), h('div.who', null, name, h('small', null, cls, state)));
      return { el, sky, ship, name, cls, state };
    });
    const el = h(
      `section.wing${team ? '.low' : ''}` as 'section', { 'data-team': team, 'aria-label': TEAM_NAMES[team] },
      h('header', null, emblem(team), h('h2', null, TEAM_NAMES[team]), count), h('ol', null, ...seats.map((s) => s.el)),
    );
    return { el, count, seats };
  });
  return {
    el: h('div.board', null, ...decks.map((d) => d.el)),
    show(players, selfId, bots) {
      for (const team of [0, 1] as const) {
        const { count, seats } = decks[team]!;
        const side = players.filter((p) => p.team === team);
        // More than a side holds, when the host turns a full room to Last Light: they stand on the other deck, still to be seen.
        const crew = [...side.slice(0, TEAM_SIZE), ...players.filter((p) => p.team !== team).slice(TEAM_SIZE)];
        setText(count, `${side.length} / ${TEAM_SIZE}`);
        seats.forEach((seat, i) => {
          const p = crew[i];
          const lit = !!p && p.team === team && (p.isHost || p.ready);
          seat.el.className = `seat ${p ? (lit ? 'lit' : 'wait') : 'bot'} ${p?.pilotId === selfId ? 'you' : ''}`;
          const sky = backdrop(seatArt(team, lit ? 'dawn' : 'night'));
          if (seat.sky.style.backgroundImage !== sky) seat.sky.style.backgroundImage = sky;
          seat.ship.hidden = !p;
          const src = p && seatArt(team, p.cls);
          if (src && seat.ship.getAttribute('src') !== src) seat.ship.src = src;
          setName(seat.name, p?.name ?? 'Bot', 1.8, 13.5);
          setText(seat.cls, p ? CLASS_NAMES[p.cls] : bots);
          setText(seat.state, !p ? '' : p.team !== team ? 'No seat' : p.isHost ? 'Host' : p.ready ? 'Ready' : 'Waiting');
        });
      }
    },
  };
}

export interface Scoreboard {
  el: HTMLElement;
  show(state: WorldState, localShipId: number | null): void;
}

export function createScoreboard(): Scoreboard {
  const decks = [0, 1].map((n) => {
    const mark = h('span.mark');
    const title = h('h2');
    const total = h('b');
    const lines = SEATS.map((i) => {
      const ship = h('img', { alt: '' });
      const name = h('b');
      const award = h('span.award');
      const cells = SEATS.slice(0, 3).map(() => h('span.n'));
      return { el: h('li.line', { style: `--i:${i}` }, ship, name, award, ...cells), ship, name, award, cells };
    });
    const el = h(
      `section.wing${n ? '.low' : ''}` as 'section', null,
      h('header', null, mark, title, total), h('div.heads', null, ...['', '', '', 'Kills', 'Lost', 'Damage'].map((t) => h('span', null, t))), h('ol', null, ...lines.map((l) => l.el)),
    );
    return { el, mark, title, total, lines, team: -1 };
  });
  return {
    el: h('div.board.scores', null, ...decks.map((d) => d.el)),
    show(state, localShipId) {
      const own = state.ships.find((s) => s.id === localShipId)?.team ?? 0;
      const awards = state.phase === 'ended' ? awardsOf(state) : [];
      decks.forEach((deck, n) => {
        const team = (n ? 1 - own : own) as Team;
        if (deck.team !== team) {
          deck.team = team;
          deck.el.dataset.team = String(team);
          deck.el.setAttribute('aria-label', TEAM_NAMES[team]);
          deck.mark.replaceChildren(emblem(team));
          setText(deck.title, TEAM_NAMES[team]);
        }
        // Last Light is not a race between the sides.
        setText(deck.total, state.wave ? '' : String(state.score[team]));
        const ships = state.ships.filter((s) => s.team === team).sort((a, b) => b.kills - a.kills || a.deaths - b.deaths || a.id - b.id);
        deck.lines.forEach((line, i) => {
          const s = ships[i];
          line.el.hidden = !s;
          if (!s) return;
          line.el.classList.toggle('you', s.id === localShipId);
          line.el.classList.toggle('down', !s.alive && state.phase === 'battle');
          const src = seatArt(team, s.cls);
          if (line.ship.getAttribute('src') !== src) line.ship.src = src;
          setName(line.name, s.name, 2, 16.4);
          const award = awards.find((a) => a.shipId === s.id);
          setText(line.award, award ? `${AWARD_NAMES[award.kind]}: ${award.value.toLocaleString('en')}` : '');
          const stats = state.stats?.[s.id];
          const damage = stats ? Math.round(stats.shipDamage + stats.flagshipDamage) : 0;
          [String(s.kills), String(s.deaths), damage.toLocaleString('en')].forEach((text, c) => setText(line.cells[c]!, text));
        });
      });
    },
  };
}
