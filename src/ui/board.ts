// Two plates, one per side, leaning along the same cut: the lobby roster and the
// scoreboard are the same object with other columns.

import { TEAM_NAMES, TEAM_SIZE } from '../shared/constants';
import { type AwardKind, awardsOf } from '../shared/awards';
import type { LobbyPlayer, ShipClassId, Team, WorldState } from '../shared/types';
import { h, setText, svg } from './dom';
import { shipPlanSvg } from './plans';

export const CLASS_NAMES: Readonly<Record<ShipClassId, string>> = { interceptor: 'Interceptor', fighter: 'Fighter', bomber: 'Bomber' };

const AWARD_NAMES: Readonly<Record<AwardKind, string>> = {
  generators: 'Most generators', flagship: 'Most flagship damage', streak: 'Best streak', missiles: 'Most missile hits', damage: 'Most damage', losses: 'Fewest losses',
};

interface Seat {
  /** In place of the class name: the drawing shows the class. */
  award?: string;
  name: string;
  cls: ShipClassId | null;
  cells: string[];
  self: boolean;
  dim: boolean;
}

export interface Board {
  el: HTMLElement;
  showLobby(players: readonly LobbyPlayer[], selfId: string): void;
  showScore(state: WorldState, localShipId: number | null): void;
}

export function createBoard(cls = ''): Board {
  const sides = ([0, 1] as const).map((team) => {
    const heads = [h('span'), h('span')];
    const total = h('b.total');
    const seats = Array.from({ length: TEAM_SIZE }, (_, i) => {
      const art = h('span.art');
      const name = h('b');
      const sub = h('small');
      const cells = [h('span.c'), h('span.c')];
      return { art, name, sub, cells, drawn: '', el: h('li', { style: `--i:${i}` }, art, name, sub, ...cells) };
    });
    const el = h(
      'section.slab', { 'data-team': team, 'aria-label': TEAM_NAMES[team] },
      h('header', null, h('h2', null, TEAM_NAMES[team]), total, h('span.heads', null, ...heads)),
      h('ol', null, ...seats.map((s) => s.el)),
    );
    return { el, heads, total, seats };
  });
  const el = h('div.board', null, ...sides.map((s) => s.el));
  if (cls) el.classList.add(cls);

  function fill(team: Team, heads: [string, string], total: string, rows: Seat[]): void {
    const s = sides[team]!;
    setText(s.heads[0]!, heads[0]);
    setText(s.heads[1]!, heads[1]);
    setText(s.total, total);
    s.seats.forEach((seat, i) => {
      const r = rows[i];
      const key = r?.cls ?? '';
      if (seat.drawn !== key) {
        seat.art.replaceChildren(...(r?.cls ? [svg('-15.6 -12.2 31.2 24.4', shipPlanSvg(r.cls, team))] : []));
        seat.drawn = key;
      }
      setText(seat.name, r?.name ?? '');
      setText(seat.sub, r?.award ?? (r?.cls ? CLASS_NAMES[r.cls] : ''));
      setText(seat.cells[0]!, r?.cells[0] ?? '');
      setText(seat.cells[1]!, r?.cells[1] ?? '');
      seat.el.classList.toggle('self', !!r?.self);
      seat.el.classList.toggle('dim', !!r?.dim);
      seat.el.classList.toggle('won', !!r?.award);
    });
  }

  return {
    el,
    showLobby(players, selfId) {
      el.classList.add('roster');
      for (const team of [0, 1] as const) {
        const humans = players.filter((p) => p.team === team);
        const rows: Seat[] = humans.map((p) => ({
          name: p.name,
          cls: p.cls,
          cells: ['', p.isHost ? 'Host' : p.ready ? 'Ready' : 'Waiting'],
          self: p.pilotId === selfId,
          dim: false,
        }));
        while (rows.length < TEAM_SIZE) rows.push({ name: 'Bot', cls: null, cells: ['', ''], self: false, dim: true });
        fill(team, ['', ''], `${humans.length} / ${TEAM_SIZE}`, rows);
      }
    },
    showScore(state, localShipId) {
      el.classList.remove('roster');
      const awards = state.phase === 'ended' ? awardsOf(state) : [];
      const awardOf = (id: number): string | undefined => {
        const a = awards.find((x) => x.shipId === id);
        return a && `${AWARD_NAMES[a.kind]}: ${a.value}`;
      };
      for (const team of [0, 1] as const) {
        const rows = state.ships
          .filter((s) => s.team === team)
          .sort((a, b) => b.kills - a.kills || a.deaths - b.deaths || a.id - b.id)
          .map((s): Seat => ({
            name: s.name, cls: s.cls, cells: [String(s.kills), String(s.deaths)], self: s.id === localShipId, dim: !s.alive && state.phase === 'battle', award: awardOf(s.id),
          }));
        // Last Light is not a race between the sides.
        fill(team, ['Kills', 'Lost'], state.wave ? '' : String(state.score[team]), rows);
      }
    },
  };
}
