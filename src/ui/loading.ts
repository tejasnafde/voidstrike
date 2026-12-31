// The match loading screen, drawn from LoadingState alone. Plain on purpose: its final look
// is still being chosen, and only this file has to change for it.

import { TEAM_NAMES } from '../shared/constants';
import type { LoadingState } from '../shared/types';
import { CLASS_NAMES } from './board';
import { h, setText } from './dom';
import { MODES } from './setup';

export function createLoadingView(): { el: HTMLElement; draw(state: LoadingState): void } {
  const title = h('h1');
  const status = h('p.say', { style: 'top:17rem', role: 'status' });
  const teams = ([0, 1] as const).map(() => h('p', { style: 'width:36rem;white-space:pre-line' }));
  const el = h('div', null, title, status, h('div', { style: 'position:absolute;left:8rem;top:26rem;display:flex' }, ...teams));
  return {
    el,
    draw({ rejoin, mode, left, crew }) {
      setText(title, rejoin ? 'Rejoining' : 'Loading');
      const name = MODES.find((m) => m.value === mode)!.label;
      setText(status, left === null ? name : `${name}. Starts in ${Math.ceil(left)} s at the latest.`);
      teams.forEach((list, team) => {
        const rows = crew
          .filter((c) => c.team === team)
          .map((c) => `${c.name ?? 'BOT'}, ${CLASS_NAMES[c.cls]}${c.name === null ? '' : c.ready ? ' - ready' : ' - loading'}`);
        setText(list, [TEAM_NAMES[team]!, ...rows].join('\n'));
      });
    },
  };
}
