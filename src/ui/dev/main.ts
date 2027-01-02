// dev/ui.html: every screen, and the HUD over a real bots-only match.
//
// The Review button lists the screens. The same things work as a query, for
// screenshots: ?view=lobby&side=1&ship=bomber&pad=playstation&freeze=1&bare=1

import { LAST_LIGHT, TICK_DT } from '../../shared/constants';
import { forgetMatch, saveMatch } from '../../shared/saved-match';
import { Watcher } from '../../shared/watch';
import type { FrameResult, GameMode, GameSession, LoadingState, MatchConfig, PadFamily, ShipClassId, ShipState, Team, WorldState } from '../../shared/types';
import { createSim } from '../../sim';
import { h } from '../dom';
import { loadFonts } from '../font';
import { toLocal } from '../hud/math';
import { createUI } from '../index';
import type { ScreenId } from '../menus';
import { createFakeInput } from './input';
import { type DevSession, fakeNet, watchMatch } from './net';
import { createBackdrop } from './scene';

const query = new URLSearchParams(location.search);
const scene = createBackdrop(document.getElementById('game') as HTMLCanvasElement);
const input = createFakeInput();
let session: GameSession | null = null;
let last: FrameResult | null = null;
const watcher = new Watcher();

// ?rejoin: a match to go back to. ?news=reload, install or page: the desktop app has an update.
if (query.has('rejoin')) saveMatch({ code: 'KX7M2Q', id: 'dev', token: 'dev', until: Date.now() + 60_000 });
else forgetMatch('dev');
if (query.has('news')) Object.assign(window, { shell: { update: () => query.get('news'), onUpdate() {}, restart() {}, playing() {} } });

const ui = createUI(document.getElementById('ui')!, {
  net: fakeNet,
  input,
  audio: { unlock() {}, update() {}, uiClick() {}, setVolume() {}, dispose() {} },
  project: (p) => scene.project(p),
  onSession: (s) => {
    session = s;
  },
  onQuit: () => {
    session = null;
  },
});

const resize = (): void => scene.resize(innerWidth, innerHeight);
addEventListener('resize', resize);
resize();

function frame(dt: number): void {
  if (session) {
    const f = ui.paused && last ? { state: last.state, events: [] } : session.update(dt, input.poll(dt));
    if (query.has('wide')) for (const x of f.state.ships) x.name = 'WWWWWWWWWWWWWW';
    last = f;
    const watchId = watcher.update(f.state, session.localShipId, false, dt);
    scene.match(f, f.state.ships.find((s) => s.id === (watchId ?? session!.localShipId)), dt);
    ui.update(f, session, dt, watchId);
  } else {
    last = null;
    scene.menu(ui.showcase.cls, ui.showcase.team, dt);
    ui.update(null, null, dt);
  }
}

// ---------------------------------------------------------- moments in a match

type Moment = (s: WorldState, me: ShipState) => boolean;
const foe = (s: WorldState, me: ShipState): ShipState | undefined => s.ships.find((x) => x.id === me.lockTargetId && x.alive);
const ahead = (me: ShipState, t: ShipState | undefined, near: number, far: number): boolean => {
  if (!t) return false;
  const l = toLocal(me.pos, me.rot, t.pos);
  return -l[2] > near && -l[2] < far && Math.abs(l[0]) < -l[2] * 0.3 && Math.abs(l[1]) < -l[2] * 0.22;
};

const inFront = (s: WorldState, me: ShipState, far: number): boolean => {
  const l = toLocal(me.pos, me.rot, s.capitals[1 - me.team]!.pos);
  return -l[2] > 400 && -l[2] < far && Math.abs(l[0]) < -l[2] * 0.5 && Math.abs(l[1]) < -l[2] * 0.3;
};

const MOMENTS: Record<string, { text: string; mode?: GameMode; when: Moment }> = {
  launch: { text: 'Launch countdown', when: (s) => s.phase === 'warmup' && s.timeLeft < 3.3 },
  fight: { text: 'Fight, lock building', when: (s, me) => s.phase === 'battle' && s.timeLeft < 560 && ahead(me, foe(s, me), 180, 700) && me.lockProgress > 0.3 && me.lockProgress < 0.9 && me.heat > 0.25 },
  locked: { text: 'Missile lock', mode: 'dogfight', when: (s, me) => s.timeLeft < 520 && ahead(me, foe(s, me), 250, 900) && me.lockProgress >= 1 && me.shield < me.shieldMax * 0.7 },
  missile: { text: 'Under fire, missile inbound', when: (s, me) => s.timeLeft < 560 && me.hull < me.hullMax * 0.6 && s.projectiles.some((p) => p.kind === 'missile' && p.targetId === me.id) },
  astern: { text: 'Target off the screen', when: (s, me) => { const t = foe(s, me); return s.timeLeft < 570 && !!t && toLocal(me.pos, me.rot, t.pos)[2] > 100; } },
  flagship: { text: 'Attack on the flagship', when: (s, me) => { const c = s.capitals.find((x) => x.team !== me.team)!; const l = toLocal(me.pos, me.rot, c.pos); return s.phase === 'battle' && -l[2] > 500 && -l[2] < 1100 && Math.abs(l[0]) < 250 && Math.abs(l[1]) < 200 && c.hardpoints.some((p) => p.kind === 'shieldgen' && p.hp < p.hpMax * 0.8); } },
  contest: { text: 'Contest, bar leaning', when: (s, me) => s.phase === 'battle' && me.alive && s.momentum?.attacker === null && Math.abs(s.momentum.bar) > 0.6 },
  attack: { text: 'Our attack, generators marked', when: (s, me) => s.momentum?.attacker === me.team && me.alive && inFront(s, me, 1500) },
  defend: { text: 'Their attack', when: (s, me) => s.momentum?.attacker === 1 - me.team && s.momentum.strength < 0.7 && me.alive },
  finale: { text: 'Reactor open', when: (s, me) => s.momentum?.finale === true && s.momentum.attacker === me.team && me.alive && inFront(s, me, 1200) },
  down: { text: 'Shot down', when: (s, me) => s.phase === 'battle' && !me.alive && me.respawnIn < 3.4 },
  lastwing: { text: 'Last Wing, a round', mode: 'lastwing', when: (s, me) => s.phase === 'battle' && s.round!.n > 1 && me.alive && s.ships.filter((x) => !x.alive).length > 3 && ahead(me, foe(s, me), 180, 900) },
  watching: { text: 'Last Wing, out of the round', mode: 'lastwing', when: (s, me) => s.phase === 'battle' && !me.alive && me.respawnIn === 0 },
  roundover: { text: 'Last Wing, round decided', mode: 'lastwing', when: (s) => s.phase === 'roundover' && s.timeLeft < 2 },
  lastwingend: { text: 'Last Wing, end screen', mode: 'lastwing', when: (s) => s.phase === 'ended' && s.timeLeft < 8.4 },
  wave: { text: 'Last Light, a wave', mode: 'lastlight', when: (s, me) => s.phase === 'battle' && s.wave!.n > 2 && s.wave!.pause === 0 && me.alive && ahead(me, foe(s, me), 180, 900) },
  boss: { text: 'Last Light, the boss', mode: 'lastlight', when: (s, me) => { const b = s.ships.find((x) => x.scale && x.alive); return !!b && b.hull < b.hullMax * 0.8 && me.alive && ahead(me, b, 150, 600); } },
  cleared: { text: 'Last Light, wave cleared', mode: 'lastlight', when: (s, me) => s.wave!.n > 1 && s.wave!.pause > 0 && s.wave!.pause < LAST_LIGHT.pauseSec - 0.8 && me.alive },
  nolives: { text: 'Last Light, no lives left', mode: 'lastlight', when: (s, me) => s.phase === 'battle' && !me.alive && s.wave!.lives === 0 },
  lastlightend: { text: 'Last Light, end screen', mode: 'lastlight', when: (s) => s.phase === 'ended' && s.timeLeft < 8.4 },
  verdict: { text: 'Final seconds', when: (s) => s.phase === 'ended' && s.timeLeft < 11 },
  victory: { text: 'End screen, won', when: (s, me) => s.phase === 'ended' && s.timeLeft < 8.4 && s.winner === me.team },
  end: { text: 'End screen', when: (s) => s.phase === 'ended' && s.timeLeft < 8.4 },
};

/** Runs the match ahead to a moment, then plays the last seconds through the real UI so the feed is honest. */
function seek(name: string, shipId: number, role: GameSession['role'] = 'offline'): DevSession {
  const m = MOMENTS[name]!;
  const config: MatchConfig = { seed: Number(query.get('seed') ?? 11), players: [], durationSec: 600, botSkill: Number(query.get('skill') ?? 0.6), mode: m.mode ?? 'fleet', killLimit: 15 };
  ui.menus.lastSetup = config;
  const sim = createSim(config);
  const none = new Map();
  let t = 0;
  while (t < 60 * 1200 && !m.when(sim.state, sim.state.ships[shipId]!)) {
    sim.step(none);
    t++;
  }
  const lead = Math.min(t, 300);
  const s = watchMatch(config, shipId, role, t - lead);
  session = s;
  for (let i = 0; i < lead; i++) frame(TICK_DT);
  return s;
}

// ---------------------------------------------------------------------- views

const side = (): Team => ui.menus.setup.team;
/** Players take seats on both sides in turn, the first one on ours. late: who still loads; the first one when left out. */
function crew(names: string[], late = names.slice(0, 1)): LoadingState {
  const classes = ['fighter', 'interceptor', 'bomber', 'fighter', 'interceptor'] as const;
  const seats = Array.from({ length: 10 }, (_, i) => {
    const name = names[i] ?? null;
    return { name, team: (i % 2 ? 1 - side() : side()) as Team, cls: classes[i >> 1]!, ready: name === null || !late.includes(name), self: i === 0 };
  });
  return { rejoin: false, mode: 'fleet', left: null, crew: seats };
}

const SCREENS: Record<string, { text: string; go(): void | Promise<void> }> = {
  title: { text: 'Title', go: () => ui.menus.open('title') },
  solo: { text: 'Fly solo', go: () => ui.menus.open('solo') },
  dogfight: { text: 'Fly solo, dogfight', go: () => { ui.menus.setup.mode = 'dogfight'; ui.menus.open('solo'); } },
  lastwingsetup: { text: 'Fly solo, Last Wing', go: () => { ui.menus.setup.mode = 'lastwing'; ui.menus.open('solo'); } },
  lastlightsetup: { text: 'Fly solo, Last Light', go: () => { ui.menus.setup.mode = 'lastlight'; ui.menus.open('solo'); } },
  join: { text: 'Join by code', go: () => ui.menus.open('join') },
  failed: { text: 'Room not found', go: async () => { ui.menus.open('join'); for (const k of 'ABC234') dispatchEvent(new KeyboardEvent('keydown', { key: k })); frame(0); (document.querySelector('.screen.show .act') as HTMLElement).click(); await new Promise((r) => setTimeout(r, 1300)); } },
  lobby: { text: 'Lobby, as host', go: async () => { const team = side(); const l = await fakeNet.hostLobby('Tamsin'); l.setSelf({ team }); ui.menus.enterLobby(l); } },
  guest: { text: 'Lobby, as guest', go: async () => { const team = side(); const l = await fakeNet.joinLobby('KX7-M2Q', 'Tamsin'); l.setSelf({ team }); ui.menus.enterLobby(l); } },
  lastlightlobby: { text: 'Last Light lobby, as host', go: async () => { ui.menus.setup.mode = 'lastlight'; ui.menus.enterLobby(await fakeNet.hostLobby('Tamsin')); } },
  lastlightguest: { text: 'Last Light lobby, as guest', go: async () => { const l = await fakeNet.joinLobby('KX7-M2Q', 'Tamsin'); l.setOptions!({ mode: 'lastlight', durationSec: 1800, botSkill: 0.4 }); ui.menus.enterLobby(l); } },
  settings: { text: 'Settings', go: () => ui.menus.open('settings') },
  pad: { text: 'Controller buttons', go: () => ui.menus.open('pad') },
  name: { text: 'Call sign', go: () => ui.menus.openName() },
  pause: { text: 'Pause', go: () => { seek('fight', side() * 5); ui.menus.showPause(last!.state, session!); } },
  board: { text: 'Scoreboard (hold Tab)', go: () => { seek('fight', side() * 5); dispatchEvent(new KeyboardEvent('keydown', { code: 'Tab' })); } },
  notice: { text: 'Host left', go: () => { seek('fight', side() * 5, 'client').notice = { text: 'Host left, resuming', fatal: false }; } },
  loading: { text: 'Loading, solo', go: () => ui.menus.showLoading(crew(['Tamsin']), true) },
  loadingroom: { text: 'Loading, one seat late', go: () => ui.menus.showLoading({ ...crew(['Tamsin', 'Marlow', 'Ines', 'Okonkwo'], ['Ines']), left: 14 }, false) },
  rejoining: { text: 'Rejoining', go: () => ui.menus.showLoading({ ...crew(['Tamsin', 'Marlow']), rejoin: true }, false) },
  endonline: { text: 'End screen, online', go: () => { seek('lastwingend', side() * 5, 'host').backToLobby = () => null; ui.menus.open('end'); } },
  lost: { text: 'Link lost', go: () => { seek('fight', side() * 5, 'client').notice = { text: 'The host left and no other pilot could take over. The match is over.', fatal: true }; } },
};
for (const [id, m] of Object.entries(MOMENTS)) SCREENS[id] = { text: m.text, go: () => void seek(id, side() * 5) };

function quit(): void {
  if (session) {
    session = null;
    ui.menus.lobby = null;
  }
  dispatchEvent(new KeyboardEvent('keyup', { code: 'Tab' }));
}

function reviewPanel(): void {
  const pick = <T extends string>(text: string, options: readonly (readonly [T, string])[], set: (v: T) => void): HTMLElement =>
    h('label', null, text, h('select', { onchange: (e: Event) => { set((e.target as HTMLSelectElement).value as T); (e.target as HTMLElement).blur(); } }, ...options.map(([v, t]) => h('option', { value: v }, t))));
  const list = h(
    'div', { id: 'review-list', hidden: true },
    ...Object.values(SCREENS).map((s) => h('button', { onclick: (e: Event) => { (e.target as HTMLElement).blur(); quit(); void s.go(); } }, s.text)),
    pick('Side', [['0', 'Helios'], ['1', 'Umbra']], (v) => { ui.menus.setup.team = Number(v) as Team; ui.menus.applySide(); ui.menus.refresh(); }),
    pick('Notice', [['', 'None'], ['left', 'Host left'], ['fatal', 'Cannot connect']], (v) => {
      if (!session) return;
      (session as DevSession).notice = v === 'left' ? { text: 'Host left, resuming', fatal: false } : v === 'fatal' ? { text: 'Cannot connect to the host. Its network does not allow direct links.', fatal: true } : null;
    }),
    pick('Lag for lead', [['0', 'None'], ['0.1', '100 ms'], ['0.25', '250 ms']], (v) => {
      if (session) (session as DevSession).remoteDelaySec = Number(v);
    }),
    pick('Button hints', [['', 'Follow my device'], ['xbox', 'Xbox'], ['playstation', 'PlayStation'], ['switch', 'Switch']], (v) => input.pretend((v || null) as PadFamily | null)),
  );
  const toggle = h('button', { onclick: () => { list.hidden = !list.hidden; toggle.blur(); } }, 'Review');
  document.body.append(h('div', { id: 'review' }, list, toggle));
}

async function boot(): Promise<void> {
  await loadFonts();
  const s = ui.menus.setup;
  if (query.has('side')) s.team = Number(query.get('side')) as Team;
  if (query.has('ship')) s.cls = query.get('ship') as ShipClassId;
  ui.menus.applySide();
  if (query.has('pad')) input.pretend(query.get('pad') as PadFamily);
  if (!query.has('bare')) reviewPanel();
  await SCREENS[query.get('view') ?? 'title']?.go();
  if (query.has('lag') && session) (session as DevSession).remoteDelaySec = Number(query.get('lag'));
  if (query.has('freeze') && session) (session as DevSession).frozen = true;
  // ?then=solo&t=120: on to another screen, held that many ms into the move.
  if (query.has('then')) {
    const later = window.setTimeout;
    window.setTimeout = (() => 0) as unknown as typeof window.setTimeout;
    ui.menus.open(query.get('then') as ScreenId);
    window.setTimeout = later;
    for (const a of document.getAnimations()) {
      a.pause();
      a.currentTime = Number(query.get('t') ?? 0);
    }
  }
  let was = performance.now();
  const loop = (now: number): void => {
    const dt = Math.min((now - was) / 1000, 0.1);
    was = now;
    // A frozen moment keeps drawing, but its fades must not run out.
    frame(query.has('freeze') && session && !ui.menus.current ? 0 : dt);
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
  document.body.dataset.ok = '1';
}
void boot();
