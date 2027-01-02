// Every menu screen, and the one focus model they share.

import { LAST_LIGHT, LOCAL_PILOT_ID, TEAM_SIZE } from '../shared/constants';
import { damageTaken } from '../shared/map';
import { savedMatch } from '../shared/saved-match';
import { getSettings, saveSettings } from '../shared/settings';
import type { BindingAction, GameSession, LoadingState, Lobby, LobbyPlayer, MatchConfig, MenuNav, PadBinder, PadControl, UIDeps, WorldState } from '../shared/types';
import { backdrop, menuArt, SIDE_IDS } from './art';
import { createRoster, createScoreboard } from './board';
import launchArt from './art/launch.webp?url';
import { action, choice, type Dir, type Item, keyGrid, modeCards, shipStats, slider, turnChoice, turner } from './controls';
import { h, setText } from './dom';
import { setName } from './fit';
import { hintKey, keycap, labelFor, padCap } from './labels';
import { createLoadingView } from './loading';
import { MOVE_MS, SLANT } from './style';
import { hasMinutes, LENGTHS, LIMITS, loadSetup, matchSeconds, MODES, saveSetup, type Setup, SHIPS, SIDES, SKILLS } from './setup';

export type ScreenId = 'title' | 'solo' | 'link' | 'join' | 'lobby' | 'settings' | 'name' | 'pad' | 'loading' | 'pause' | 'end' | 'lost';

/** What electron/preload.cjs offers. */
interface DesktopDisplay {
  get(): Promise<boolean>;
  set(full: boolean): void;
  onChange(cb: (full: boolean) => void): void;
}

/** Also from electron/preload.cjs, for the desktop app that updates itself. */
interface DesktopShell {
  update(): keyof typeof UPDATE | null;
  onUpdate(fn: () => void): void;
  restart(): void;
  playing(on: boolean): void;
}
const UPDATE = {
  reload: 'New version: restart',
  install: 'New version: restart to install',
  page: 'New version: open the page',
};
export const desktopShell = (): DesktopShell | undefined => (window as { shell?: DesktopShell }).shell;

interface Screen {
  el: HTMLElement;
  /** Width of the slab at its top, in rem. */
  reach: number;
  /** What else covers the 3D picture, in rem: the slab begins this far down, and plates take this much at the right and the top. */
  slabTop?: number;
  right?: number;
  top?: number;
  items: Item[];
  hints: [BindingAction, string][];
  back?: () => void;
  refresh?: () => void;
  /** Where the sentence about the selected line goes, on screens that have one. */
  help?: HTMLElement;
  /** Another line was selected. */
  moved?: () => void;
  /** Raw typing, for the code and the name. */
  type?: (e: KeyboardEvent) => boolean;
}

/** No 0, O, 1, I: nobody should have to ask which one it is. */
export const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 6;
const NAME_LENGTH = 14;
const NAME_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789- ';

export const cleanCode = (s: string): string => [...s.toUpperCase()].filter((c) => CODE_CHARS.includes(c)).join('').slice(0, CODE_LENGTH);
export const showCode = (s: string): string => (s.length > 3 ? `${s.slice(0, 3)}-${s.slice(3)}` : s);
/** A controller types in capitals; names read better with one. */
export const nameCase = (s: string): string => s.replace(/[A-Za-z]+/g, (w) => w[0]!.toUpperCase() + w.slice(1).toLowerCase());

const HINT_PICK: [BindingAction, string] = ['menuAccept', 'Select'];
const HINT_BACK: [BindingAction, string] = ['menuBack', 'Back'];
const DIRS: readonly Dir[] = ['up', 'down', 'left', 'right'];

/** The same sums as the style sheet: the size of a rem, the slab's slant and its 1.1rem edge. */
const remOf = (w: number, h: number): number => Math.max(6, Math.min(h / 72, w / 128));
/** Where the slab ends, 0..1 of the width, at half its height. */
export function plateEdge(reach: number, w: number, h: number, top = 0): number {
  const rem = remOf(w, h);
  return Math.min(0.8, Math.max(0, ((reach + 1.1) * rem - ((h - top * rem) / 2) * SLANT) / w));
}

/** The dark panel at the left of a screen, and its edge in the side's colour. */
const slab = (...inner: (HTMLElement | string)[]): HTMLElement[] => [h('div.edge'), h('div.slab', null, ...inner)];

export interface MenuHost {
  resume(): void;
  /** stay: the menus go straight on to another screen, so do not open the title. */
  quitMatch(stay?: boolean): void;
  /** Rules of the match being started, for the HUD. */
  started(match: { mode: Setup['mode']; killLimit: number }): void;
}

export class Menus {
  readonly setup = loadSetup();
  lobby: Lobby | null = null;
  current: ScreenId | null = null;

  private readonly screens: Record<ScreenId, Screen>;
  private readonly hints = h('div.hints');
  private readonly help = h('p.help');
  private at = 0;
  private moving = 0;
  private hintsFor = '';
  private from: ScreenId = 'title';
  private code = '';
  private name = '';
  private joining = 0;
  private shared = '';
  /** Rules of the last solo match, for Fly again. */
  lastSetup: MatchConfig | null = null;
  private typed = false;
  private message = { title: '', text: '', retry: null as (() => void) | null };
  private readonly off = new AbortController();

  constructor(
    private readonly root: HTMLElement,
    private readonly deps: UIDeps,
    private readonly host: MenuHost,
  ) {
    this.screens = {
      title: this.title(),
      solo: this.solo(),
      link: this.link(),
      join: this.join(),
      lobby: this.lobbyScreen(),
      settings: this.settings(),
      name: this.nameScreen(),
      pad: this.padScreen(),
      loading: this.loading(),
      pause: this.pause(),
      end: this.end(),
      lost: this.lost(),
    };
    root.append(h('div.shade'), ...Object.values(this.screens).map((s) => s.el));
    for (const s of Object.values(this.screens)) this.bindMouse(s);
    window.addEventListener('keydown', (e) => this.onKey(e), { signal: this.off.signal });
    window.addEventListener('paste', (e) => {
      if (this.current !== 'join') return;
      this.setCode(e.clipboardData?.getData('text') ?? '');
    }, { signal: this.off.signal });
    this.applySide();
  }

  // ------------------------------------------------------------ moving around

  open(id: ScreenId | null, focus = 0): void {
    const was = this.current;
    const first = this.root.dataset.screen === undefined;
    window.clearTimeout(this.moving);
    this.root.classList.remove('moving');
    for (const s of Object.values(this.screens)) s.el.classList.remove('leaving');
    if (was) this.screens[was].el.classList.remove('show');
    this.current = id;
    this.root.classList.toggle('closed', id === null);
    // The title does not move in: at the start it lies under the opening screen.
    if (was !== id && !first) {
      if (was) this.screens[was].el.classList.add('leaving');
      this.root.classList.add('moving');
      this.moving = window.setTimeout(() => {
        this.root.classList.remove('moving');
        if (was) this.screens[was].el.classList.remove('leaving');
      }, MOVE_MS);
    }
    if (id === null) return;
    if (id === 'settings' && was && was !== 'name' && was !== 'pad') this.from = was;
    const s = this.screens[id];
    for (const it of s.items) it.el.classList.remove('sel');
    s.el.classList.add('show');
    s.el.append(this.hints);
    if (s.help) s.help.append(this.help);
    else this.help.remove();
    this.root.dataset.screen = id;
    this.hintsFor = '';
    this.at = -1;
    this.refresh();
    this.focus(this.firstOn(focus));
  }

  /** How much of the picture the menu covers from each side, 0..1. The ship is shown in the rest. */
  get covered(): { clearLeft: number; clearRight: number; clearTop: number } {
    if (this.current === null) return { clearLeft: 0, clearRight: 0, clearTop: 0 };
    const [w, h] = [window.innerWidth, window.innerHeight];
    const { reach, slabTop, right = 0, top = 0 } = this.screens[this.current];
    const rem = remOf(w, h);
    return { clearLeft: plateEdge(reach, w, h, slabTop), clearRight: (right * rem) / w, clearTop: (top * rem) / h };
  }

  private firstOn(i: number): number {
    const items = this.screens[this.current!].items;
    const on = items.findIndex((it, j) => j >= i && !it.off?.());
    return on < 0 ? 0 : on;
  }

  private focus(i: number): void {
    const s = this.screens[this.current!];
    s.items[this.at]?.el.classList.remove('sel');
    this.at = i;
    const item = s.items[i];
    item?.el.classList.add('sel');
    setText(this.help, item?.help?.() ?? '');
    s.moved?.();
  }

  refresh(): void {
    if (!this.current) return;
    const s = this.screens[this.current];
    s.refresh?.();
    for (const it of s.items) {
      it.refresh?.();
      if (it.off && !it.keep) it.el.hidden = it.off();
    }
    if (s.items[this.at]?.off?.()) this.focus(this.firstOn(0));
    setText(this.help, s.items[this.at]?.help?.() ?? '');
  }

  update(nav: MenuNav): void {
    if (!this.current) return;
    const key = this.current + hintKey(this.deps.input);
    if (key !== this.hintsFor) {
      this.hintsFor = key;
      this.hints.replaceChildren(
        ...this.screens[this.current].hints.map(([a, text]) => h('span.hint', null, keycap(this.deps.input, a), text)),
      );
      if (this.current === 'settings' || this.current === 'pause') this.refresh();
    }
    if (this.current === 'pad' && this.padChanged()) return;
    // A letter typed into the code is not also "down" or "back".
    if (this.typed) {
      this.typed = false;
      return;
    }
    const s = this.screens[this.current];
    if (nav.back || (nav.pause && this.current === 'pause')) {
      if (s.back) {
        this.click();
        s.back();
      }
      return;
    }
    for (let i = 0; i < DIRS.length; i++) {
      const d = DIRS[i]!;
      if (nav[d]) return this.move(d);
    }
    if (nav.accept || (nav.pause && this.current === 'title')) this.press();
  }

  private press(): void {
    const item = this.screens[this.current!].items[this.at];
    if (!item?.accept || item.off?.()) return;
    this.click();
    item.accept();
  }

  private move(d: Dir): void {
    const { items } = this.screens[this.current!];
    const item = items[this.at];
    if (item?.move?.(d)) return this.click();
    if (d === 'left' || d === 'right') {
      if (!item?.turn) return;
      item.turn(d === 'left' ? -1 : 1);
      return this.click();
    }
    const step = d === 'up' ? -1 : 1;
    for (let i = this.at + step, n = 0; n < items.length; i += step, n++) {
      const j = (i + items.length) % items.length;
      if (items[j]!.off?.()) continue;
      if (j !== this.at) {
        this.focus(j);
        this.click();
      }
      return;
    }
  }

  private click(): void {
    this.deps.audio.uiClick();
  }

  private bindMouse(s: Screen): void {
    s.items.forEach((item, i) => {
      item.el.addEventListener('pointermove', () => this.at !== i && !item.off?.() && this.focus(i));
      if (item.el.tagName === 'BUTTON') {
        item.el.addEventListener('click', () => {
          if (item.off?.()) return;
          this.focus(i);
          this.press();
        });
      }
    });
  }

  private onKey(e: KeyboardEvent): void {
    if (!this.current || e.metaKey || e.ctrlKey || e.altKey) return;
    if (this.screens[this.current].type?.(e)) {
      this.typed = true;
      e.preventDefault();
    }
  }

  private set(patch: Partial<Setup>): void {
    Object.assign(this.setup, patch);
    saveSetup(this.setup);
    this.applySide();
    this.refresh();
  }

  applySide(): void {
    this.root.dataset.livery = String(this.setup.team);
  }

  private screen(reach: number, el: HTMLElement, items: Item[], rest: Partial<Screen> = {}): Screen {
    el.style.setProperty('--reach', String(reach));
    return { reach, el, items, hints: [HINT_PICK, HINT_BACK], ...rest };
  }

  // ------------------------------------------------------------- the screens

  private title(): Screen {
    const rejoin = action('Rejoin match', () => this.rejoinRoom(), undefined, () => !savedMatch());
    const items = [
      rejoin,
      action('Fly solo', () => this.open('solo')),
      action('Host a match', () => void this.hostRoom()),
      action('Join a match', () => this.open('join')),
      action('Settings', () => this.open('settings')),
    ];
    // Only the desktop app can close itself.
    if (/electron/i.test(navigator.userAgent)) items.push(action('Quit', () => window.close()));
    // Last in the order, so that nobody lands on it unasked.
    const shell = desktopShell();
    const news = action('', () => shell?.restart(), undefined, () => !shell?.update());
    news.el.classList.add('news');
    if (shell) items.push(news);
    shell?.onUpdate(() => this.current === 'title' && this.refresh());
    const el = h(
      'main.screen.title' as 'main', null,
      ...slab(h('div.list', null, ...items.map((i) => i.el))),
      h('h1.word', { 'aria-label': 'Voidstrike' }, h('span', null, 'Void'), h('span', null, 'Strike')),
    );
    el.style.setProperty('--launch', backdrop(launchArt));
    return this.screen(47.6, el, items, {
      top: 8,
      hints: [HINT_PICK],
      refresh: () => {
        const how = shell?.update();
        setText(news.el.firstElementChild as HTMLElement, how ? UPDATE[how] : '');
        // A longer list needs a darker ground.
        el.classList.toggle('more', !!how || !rejoin.off!());
      },
    });
  }

  private solo(): Screen {
    const s = this.setup;
    const mode = modeCards(MODES.map((m) => ({ ...m, fact: () => m.fact(s.killLimit), art: menuArt(`mode-${m.value}`) })), () => s.mode, (mode) => this.set({ mode }));
    const side = choice('Side', SIDES, () => s.team, (team) => this.set({ team }));
    const ship = choice('Ship', SHIPS, () => s.cls, (cls) => this.set({ cls }));
    const bots = choice('Bots', SKILLS, () => s.botSkill, (botSkill) => this.set({ botSkill }));
    const minutes = choice('Minutes', LENGTHS, () => s.minutes, (minutes) => this.set({ minutes }));
    const limit = choice('Kill limit', LIMITS, () => s.killLimit, (killLimit) => this.set({ killLimit }));
    minutes.off = () => !hasMinutes(s.mode);
    limit.off = () => s.mode !== 'dogfight';
    const stats = shipStats(() => s.cls);
    const go = action('Launch', () => this.launch());
    go.el.classList.add('big');
    const rows = [side, ship, bots, minutes, limit];
    const el = h(
      'main.screen.solo' as 'main', null,
      h('div.head'), h('h1.small', null, 'Fly solo'),
      ...slab(h('div.rows', null, ...rows.map((r) => r.el)), h('div.go', null, go.el)),
      mode.el, stats.el,
    );
    return this.screen(59, el, [mode, ...rows, go], {
      slabTop: 28.6,
      right: 28.6,
      top: 28.6,
      back: () => this.open('title'),
      refresh: () => stats.refresh(),
    });
  }

  private launch(): void {
    const s = this.setup;
    this.startOffline({
      seed: (Math.random() * 0xffffffff) >>> 0,
      mode: s.mode,
      killLimit: s.killLimit,
      players: [{ pilotId: LOCAL_PILOT_ID, name: getSettings().playerName, team: s.team, cls: s.cls }],
      durationSec: matchSeconds(s),
      botSkill: s.botSkill,
    });
  }

  private startOffline(config: MatchConfig): void {
    this.lastSetup = config;
    this.host.started({ mode: config.mode ?? 'fleet', killLimit: config.killLimit ?? 30 });
    this.deps.onSession(this.deps.net.createOfflineSession(config));
  }

  // One screen for "opening a room", "connecting" and what went wrong.
  private link(): Screen {
    const title = h('h1.verdict');
    const text = h('p.why', { role: 'status' });
    const sky = h('div.sky-wide');
    const retry = action('Try again', () => this.message.retry?.(), undefined, () => !this.message.retry);
    const back = action('Back', () => this.cancelLink());
    const el = h('main.screen.told' as 'main', null, ...slab(sky, title, text, h('div.list', null, retry.el, back.el)));
    return this.screen(50, el, [retry, back], {
      back: () => this.cancelLink(),
      refresh: () => {
        setText(title, this.message.title);
        setText(text, this.message.text);
        this.paintSky(sky, false);
      },
    });
  }

  /** The edge of a planet behind a big word, with the sun up or not. */
  private paintSky(el: HTMLElement, sun: boolean): void {
    el.style.backgroundImage = backdrop(menuArt(`verdict-${SIDE_IDS[this.setup.team]}-${sun ? 'dawn' : 'night'}`));
  }

  private cancelLink(): void {
    this.joining++;
    this.open('title');
  }

  private say(title: string, text: string, retry: (() => void) | null = null): void {
    this.message = { title, text, retry };
    this.open('link');
  }

  private async enter(title: string, text: string, make: () => Promise<Lobby>, again: () => void): Promise<void> {
    const turn = ++this.joining;
    this.say(title, text);
    try {
      const lobby = await make();
      if (turn !== this.joining) return lobby.leave();
      this.enterLobby(lobby);
    } catch (e) {
      if (turn !== this.joining) return;
      this.say('No link', e instanceof Error && e.message ? e.message : 'The room did not answer.', again);
    }
  }

  private hostRoom(): Promise<void> {
    return this.enter('Hosting', 'Opening a room.', () => this.deps.net.hostLobby(getSettings().playerName), () => void this.hostRoom());
  }

  private joinRoom(): void {
    const code = showCode(this.code);
    void this.enter('Joining', `Looking for ${code}.`, () => this.deps.net.joinLobby(code, getSettings().playerName), () => this.open('join'));
  }

  /** joinLobby() finds the saved seat by its room code. */
  private rejoinRoom(): void {
    const saved = savedMatch();
    if (!saved) return this.open('title');
    void this.enter('Rejoining', 'Looking for your match.', () => this.deps.net.joinLobby(saved.code, getSettings().playerName), () => this.rejoinRoom());
  }

  private setCode(s: string): void {
    this.code = cleanCode(s);
    this.refresh();
    if (this.code.length === CODE_LENGTH) this.focus(1);
  }

  private join(): Screen {
    const slots = Array.from({ length: CODE_LENGTH }, () => h('div.slot'));
    const grid = keyGrid(CODE_CHARS, 8, (ch) => this.code.length < CODE_LENGTH && this.setCode(this.code + ch));
    grid.help = () => 'Type or paste a 6-character code.';
    const go = action('Join', () => this.joinRoom(), undefined, () => this.code.length < CODE_LENGTH);
    go.keep = true;
    go.el.classList.add('big');
    const help = h('div');
    const el = h('main.screen.letters' as 'main', null, ...slab(h('h1.small', null, 'Join a match'), h('div.slots', { role: 'status' }, ...slots), grid.el, help, h('div.list', null, go.el)));
    return this.screen(70, el, [grid, go], {
      help,
      hints: [HINT_PICK, ['menuBack', 'Delete, or back']],
      back: () => {
        if (!this.code) return this.open('title');
        this.setCode(this.code.slice(0, -1));
        this.focus(0);
      },
      refresh: () => slots.forEach((slot, i) => {
        setText(slot, this.code[i] ?? '');
        slot.classList.toggle('now', i === this.code.length);
      }),
      type: (e) => {
        if (e.key === 'Backspace') {
          this.setCode(this.code.slice(0, -1));
          return true;
        }
        const ch = cleanCode(e.key.length === 1 ? e.key : '');
        if (ch && this.code.length < CODE_LENGTH) this.setCode(this.code + ch);
        return e.key.length === 1 && e.key !== ' ';
      },
    });
  }

  // ------------------------------------------------------------------- lobby

  private me(): LobbyPlayer | undefined {
    return this.lobby?.players.find((p) => p.pilotId === this.lobby!.selfId);
  }

  enterLobby(lobby: Lobby): void {
    this.lobby = lobby;
    const mine = (): boolean => this.lobby === lobby;
    let started = false;
    lobby.setSelf({ cls: this.setup.cls });
    lobby.onChange(() => {
      if (!mine()) return;
      const me = this.me();
      if (me) {
        this.setup.team = me.team;
        this.setup.cls = me.cls;
        this.applySide();
      }
      if (this.current === 'lobby') this.refresh();
    });
    lobby.onStart((session) => {
      if (!mine()) return;
      started = true;
      const o = lobby.options;
      const s = this.setup;
      this.host.started(session.match ? { mode: session.match.mode, killLimit: session.match.killLimit ?? 30 } : { mode: o?.mode ?? (lobby.isHost ? s.mode : 'fleet'), killLimit: o?.killLimit ?? s.killLimit });
      this.deps.onSession(session);
    });
    lobby.onError((text) => {
      // During a match the session itself says what happened.
      if (!mine() || this.current !== 'lobby') return;
      this.lobby = null;
      this.say('Link lost', text);
    });
    const me = this.me();
    if (me) this.setup.team = me.team;
    this.applySide();
    // Back in a running match: there is no room to show.
    if (started) return;
    this.shared = '';
    this.shareRules();
    this.open('lobby');
  }

  private shareRules(): void {
    const s = this.setup;
    const key = `${s.mode}/${s.minutes}/${s.botSkill}/${s.killLimit}`;
    if (!this.lobby?.isHost || key === this.shared) return;
    this.shared = key; // first, because the lobby may answer with a change event at once
    this.lobby.setOptions?.({ mode: s.mode, durationSec: matchSeconds(s), botSkill: s.botSkill, killLimit: s.killLimit });
  }

  private lobbyScreen(): Screen {
    const s = this.setup;
    const guest = (): boolean => !this.lobby?.isHost;
    const roster = createRoster();
    const code = h('b', { role: 'status' });
    let copied = '';
    const copy = action('Copy code', () => {
      const text = this.lobby?.code ?? '';
      navigator.clipboard?.writeText(text).then(() => {
        copied = text;
        this.refresh();
      }, () => undefined);
    });
    const side = turnChoice('Side', SIDES.map((o) => ({ ...o, label: o.label.split(' ')[0]! })), () => s.team, (team) => {
      this.lobby?.setSelf({ team });
      this.set({ team });
    });
    const ship = turnChoice('Ship', SHIPS, () => s.cls, (cls) => {
      this.lobby?.setSelf({ cls });
      this.set({ cls });
    });
    const mode = turnChoice('Mode', MODES, () => s.mode, (mode) => this.set({ mode }));
    const bots = turnChoice('Bots', SKILLS, () => s.botSkill, (botSkill) => this.set({ botSkill }));
    const minutes = turnChoice('Minutes', LENGTHS, () => s.minutes, (minutes) => this.set({ minutes }));
    const limit = turnChoice('Kill limit', LIMITS, () => s.killLimit, (killLimit) => this.set({ killLimit }));
    mode.off = bots.off = guest;
    minutes.off = () => guest() || !hasMinutes(s.mode);
    limit.off = () => guest() || s.mode !== 'dogfight';
    // Last Light: one side for all, the host's.
    const coop = (): boolean => (guest() ? this.lobby?.options?.mode : s.mode) === 'lastlight';
    side.off = () => guest() && coop();
    const crowd = (): string => {
      const n = this.lobby?.players.length ?? 0;
      return coop() && n > TEAM_SIZE ? `Last Light takes ${TEAM_SIZE} pilots. There are ${n} here.` : '';
    };
    const { row: remove, picked } = this.kickRow();
    const start = action('Launch', () => {
      this.shareRules();
      this.lobby?.start({ durationSec: matchSeconds(s), botSkill: s.botSkill, mode: s.mode, killLimit: s.killLimit });
    }, undefined, guest);
    const ready = action('Ready', () => this.lobby?.setSelf({ ready: !this.me()?.ready }), undefined, () => !guest());
    for (const it of [start, ready]) it.el.classList.add('big');
    const word = (it: Item): HTMLElement => it.el.querySelector('span')!;
    // What the host picked, for the others to read.
    const facts = ['Mode', 'Bots', 'Minutes', 'Kill limit'].map((label) => {
      const value = h('b');
      return { value, el: h('div.row.fixed', null, h('span.lab', null, label), value) };
    });
    const note = h('p.note', { role: 'status' });
    const own = [mode, bots, minutes, limit, remove];
    const el = h(
      'main.screen.lobby' as 'main', null,
      ...slab(
        h('div.code', null, h('span', null, 'Room code'), code),
        h('div.rows', null, side.el, ship.el, h('div.rule'), ...own.map((r) => r.el), ...facts.map((f) => f.el)),
        h('div.foot', null, note, copy.el, start.el, ready.el),
      ),
      roster.el,
    );
    const sayNote = (): void => {
      const l = this.lobby;
      if (!l) return;
      const late = l.players.filter((p) => !p.isHost && !p.ready).length;
      setText(note, l.waitingFor ? `Waiting for ${l.waitingFor}`
        : this.screens.lobby.items[this.at] === remove && picked() ? `${labelFor(this.deps.input, 'menuAccept')} removes this player`
          : crowd() ? crowd() : guest() ? (this.me()?.ready ? 'Waiting for the host' : '')
            : this.everyoneReady() ? '' : `${late || 'Some'} pilot${late === 1 ? '' : 's'} not ready`);
    };
    return this.screen(46, el, [side, ship, ...own, copy, start, ready], {
      hints: [HINT_PICK, ['menuBack', 'Leave']],
      back: () => {
        this.lobby?.leave();
        this.lobby = null;
        this.open('title');
      },
      moved: sayNote,
      refresh: () => {
        const l = this.lobby;
        if (!l) return;
        this.shareRules();
        setText(code, l.code);
        setText(word(ready), this.me()?.ready ? 'Not ready' : 'Ready');
        setText(word(copy), copied === l.code ? 'Copied' : 'Copy code');
        const o = l.isHost ? { mode: s.mode, durationSec: matchSeconds(s), botSkill: s.botSkill, killLimit: s.killLimit } : l.options;
        const bot = o ? SKILLS.reduce((a, b) => (Math.abs(b.value - o.botSkill) < Math.abs(a.value - o.botSkill) ? b : a)).label : '';
        const told = [
          MODES.find((m) => m.value === o?.mode)?.label,
          bot,
          o && hasMinutes(o.mode) ? String(Math.round(o.durationSec / 60)) : '',
          o?.mode === 'dogfight' ? String(o.killLimit ?? 30) : '',
        ];
        facts.forEach((f, i) => {
          f.el.hidden = !guest() || !told[i];
          setText(f.value, told[i] ?? '');
        });
        roster.show(l.players, l.selfId, bot);
        sayNote();
      },
    });
  }

  /** Left and right pick a guest, select takes that guest out of the room. */
  private kickRow(): { row: Item; picked: () => boolean } {
    const guests = (): LobbyPlayer[] => (this.lobby?.isHost && this.lobby.kick ? this.lobby.players.filter((p) => !p.isHost) : []);
    // Kept by id: when someone else leaves, the row must not jump to another player.
    let picked = '';
    const target = (): LobbyPlayer | undefined => guests().find((p) => p.pilotId === picked);
    const turn = (d: -1 | 1): void => {
      // Nobody is one of the stops.
      const ids = ['', ...guests().map((p) => p.pilotId)];
      picked = ids[(Math.max(0, ids.indexOf(picked)) + d + ids.length) % ids.length]!;
      this.refresh();
    };
    const row = turner('Remove', () => target()?.name ?? 'Nobody', turn, () => {
      const p = target();
      if (!p) return turn(1);
      picked = '';
      this.lobby?.kick?.(p.pilotId);
      this.refresh();
    });
    row.off = () => guests().length === 0;
    return { row, picked: () => !!target() };
  }

  private everyoneReady(): boolean {
    const l = this.lobby;
    return !!l && (l.allReady ?? l.players.every((p) => p.isHost || p.ready));
  }

  // ---------------------------------------------------------------- settings

  private settings(): Screen {
    const g = getSettings;
    const save = (patch: Parameters<typeof saveSettings>[0]): void => {
      saveSettings(patch);
      this.refresh();
    };
    const pct = (v: number): string => `${Math.round(v * 100)}%`;
    const volume = (label: string, key: 'masterVolume' | 'musicVolume' | 'sfxVolume'): Item =>
      slider(label, { min: 0, max: 1, step: 0.05, get: () => g()[key], set: (v) => {
        save({ [key]: v });
        if (key === 'masterVolume') this.deps.audio.setVolume(v);
      }, show: pct });
    const onOff = [{ value: true, label: 'On' }, { value: false, label: 'Off' }] as const;
    const nameText = h('b');
    const name: Item = {
      el: h('div.row', { onclick: () => this.openName() }, h('span.lab', null, 'Call sign'), nameText),
      accept: () => this.openName(),
      refresh: () => setText(nameText, g().playerName),
    };
    const padText = h('b');
    const controller: Item = {
      el: h('div.row', { onclick: () => controller.accept!() }, h('span.lab', null, 'Controller'), padText),
      help: () => 'Change what its buttons, sticks and triggers do.',
      accept: () => this.deps.input.binder && this.open('pad'),
      off: () => !this.deps.input.binder,
      keep: true,
      refresh: () => setText(padText, (this.deps.input.binder && this.deps.input.gamepadName) || 'Not connected'),
    };
    const items = [
      name,
      volume('Volume', 'masterVolume'),
      volume('Music', 'musicVolume'),
      volume('Effects', 'sfxVolume'),
      slider('Sensitivity', { min: 0.5, max: 2, step: 0.1, get: () => g().sensitivity, set: (v) => save({ sensitivity: Math.round(v * 10) / 10 }), show: (v) => v.toFixed(1) }),
      choice('Mouse steering', [
        { value: 'hold', label: 'Hold', help: 'The ship keeps turning until you move the mouse back. Middle click or C centres it.' },
        { value: 'spring', label: 'Spring', help: 'The turn fades by itself when the mouse stops.' },
      ] as const, () => g().mouseSteering, (mouseSteering) => save({ mouseSteering })),
      choice('Pitch', [{ value: false, label: 'Normal' }, { value: true, label: 'Inverted' }], () => g().invertY, (invertY) => save({ invertY }), () => (g().invertY ? 'Pull back to climb.' : 'Push up to climb.')),
      choice('Rumble', onOff, () => g().rumble, (rumble) => {
        save({ rumble });
        if (rumble) this.deps.input.rumble(0.4, 0.6, 160);
      }),
      choice('Aim assist', [{ value: 'off', label: 'Off' }, { value: 'low', label: 'Low' }, { value: 'standard', label: 'Standard' }] as const, () => g().aimAssist, (aimAssist) => save({ aimAssist }), () => 'Near a locked target the nose follows it, turns slow down, and shots bend to it.'),
      controller,
      ...this.display(),
      choice('Graphics', [{ value: 'low', label: 'Low' }, { value: 'medium', label: 'Medium' }, { value: 'high', label: 'High' }] as const, () => g().quality, (quality) => save({ quality })),
      choice('Frame rate limit', [{ value: 0, label: 'Display' }, { value: 60, label: '60' }, { value: 120, label: '120' }, { value: 144, label: '144' }, { value: 240, label: '240' }] as const, () => g().fpsCap, (fpsCap) => save({ fpsCap })),
    ];
    const saveDiag = (window as unknown as { voidstrikeDesktop?: { saveDiagnostics?: () => Promise<{ ok: boolean; file?: string; error?: string }> } }).voidstrikeDesktop?.saveDiagnostics;
    if (saveDiag) {
      let diagNote = '';
      const diagValue = h('b');
      const diag: Item = {
        el: h('div.row', { onclick: () => diag.accept?.() }, h('span.lab', null, 'Diagnostics'), diagValue),
        help: () => diagNote,
        accept: () => {
          diagNote = 'Saving...';
          this.refresh();
          void saveDiag().then(
            (res) => {
              diagNote = res.ok ? `Saved ${res.file ?? 'report'} to Desktop.` : (res.error ?? 'Could not save diagnostics.');
              this.refresh();
            },
            () => {
              diagNote = 'Could not save diagnostics.';
              this.refresh();
            },
          );
        },
        refresh: () => setText(diagValue, 'Save report (F8)'),
      };
      items.push(diag);
    }
    const list = h('ol');
    const title = h('h2');
    const help = h('div');
    const el = h(
      'main.screen.settings' as 'main', { style: `--count:${items.length}` },
      ...slab(h('h1.small', null, 'Settings'), h('div.rows', null, ...items.map((i) => i.el)), help), h('section.keys', { style: `--n:${CONTROLS.length}` }, title, list),
    );
    return this.screen(66, el, items, {
      help,
      back: () => this.open(this.from, this.from === 'title' ? 4 : this.from === 'pause' ? 1 : 0),
      refresh: () => {
        const input = this.deps.input;
        setText(title, input.device === 'keyboard' ? 'Keyboard and mouse' : 'Controller');
        list.replaceChildren(...CONTROLS.map(([a, text], i) => h('li', { style: `--i:${i}` }, h('span', null, text), keycap(input, a))));
      },
    });
  }

  // One row for each control. A press on a row listens for the next thing moved on the pad.
  private padScreen(): Screen {
    const binder = (): PadBinder | null | undefined => this.deps.input.binder;
    const help = (own: string) => (): string => {
      const waiting = binder()?.waiting;
      if (!waiting) return own;
      const ask = PAD_CONTROLS.find(([c]) => c === waiting.control)![2] ?? 'Press a button or pull a trigger.';
      return `${ask} Esc cancels, or wait ${Math.ceil(waiting.left)} s.`;
    };
    const rows = PAD_CONTROLS.map(([control, label]): Item => {
      const value = h('div.bound');
      let shown = '';
      const item: Item = {
        el: h('div.row', { onclick: () => item.accept!() }, h('span.lab', null, label), value),
        help: () => {
          const swap = this.deps.input.padFamily === 'switch';
          const menu = control === 'boost' ? !swap : control === 'brake' ? swap : null;
          return help(menu === null ? '' : menu ? 'Also Select in menus.' : 'Also Back in menus.')();
        },
        accept: () => {
          const b = binder();
          if (b?.waiting?.control === control) b.cancel();
          else b?.bind(control);
          this.refresh();
        },
        refresh: () => {
          const b = binder();
          const text = !b ? '' : b.waiting?.control === control ? 'Waiting' : b.labels[control];
          if (text === shown) return;
          shown = text;
          value.replaceChildren(text === 'Waiting' || text === 'Not set' ? h('b', null, text) : padCap(text));
        },
      };
      return item;
    });
    const reset = action('Reset to default', () => {
      binder()?.reset();
      this.hintsFor = '';
      this.refresh();
    }, help(''), () => !binder()?.custom);
    reset.keep = true;
    reset.el.classList.add('small');
    const say = h('div');
    const el = h(
      'main.screen.settings' as 'main', { style: `--count:${rows.length + 1}` },
      ...slab(h('h1.small', null, 'Controller'), h('div.rows', null, ...rows.map((i) => i.el), reset.el), say),
    );
    return this.screen(66, el, [...rows, reset], {
      help: say,
      back: () => this.closePad(),
    });
  }

  private closePad(): void {
    this.deps.input.binder?.cancel();
    this.open('settings', Math.max(0, this.screens.settings.items.findIndex((i) => i.el.textContent?.startsWith('Controller'))));
  }

  private listening = false;

  /** Follows the binder from frame to frame. True when the pad is gone and the screen with it. */
  private padChanged(): boolean {
    const { binder } = this.deps.input;
    if (!binder) {
      this.closePad();
      return true;
    }
    const listening = !!binder.waiting;
    if (listening || this.listening) this.refresh();
    // The hints name the buttons too, and one of them may just have moved.
    if (this.listening && !listening) this.hintsFor = '';
    this.listening = listening;
    return false;
  }

  /** Full screen or a window. The desktop shell owns and remembers it; a browser has its own key for this. */
  private display(): Item[] {
    const shell = (window as unknown as { voidstrikeDesktop?: { display?: DesktopDisplay } }).voidstrikeDesktop?.display;
    if (!shell) return [];
    let full = true;
    const show = (now: boolean): void => {
      full = now;
      row.refresh?.();
    };
    const row = choice('Display', [{ value: true, label: 'Fullscreen' }, { value: false, label: 'Windowed' }] as const, () => full, (want) => {
      show(want);
      shell.set(want);
    }, () => 'F11 or Alt+Enter switches at any time.');
    row.el.append(h('span.cap.key', { style: 'margin-left:1.4rem' }, 'F11'));
    shell.onChange(show);
    void shell.get().then(show);
    return [row];
  }

  openName(): void {
    this.name = getSettings().playerName;
    this.open('name');
  }

  private nameScreen(): Screen {
    const entry = h('div.entry', { role: 'status' });
    const put = (s: string): void => {
      this.name = s.slice(0, NAME_LENGTH);
      this.refresh();
    };
    const grid = keyGrid(NAME_CHARS, 10, (ch) => put(nameCase(this.name + ch)));
    grid.el.lastElementChild!.classList.add('space');
    grid.help = () => `Type or pick up to ${NAME_LENGTH} characters.`;
    const done = action('Save', () => {
      saveSettings({ playerName: this.name.trim() });
      this.lobby?.setSelf({ name: this.name.trim() });
      this.open('settings');
    }, undefined, () => !this.name.trim());
    done.keep = true;
    done.el.classList.add('big');
    const help = h('div');
    const el = h('main.screen.letters' as 'main', null, ...slab(h('h1.small', null, 'Call sign'), entry, grid.el, help, h('div.list', null, done.el)));
    return this.screen(76, el, [grid, done], {
      help,
      hints: [HINT_PICK, ['menuBack', 'Delete, or back']],
      back: () => (this.name ? put(this.name.slice(0, -1)) : this.open('settings')),
      refresh: () => setName(entry, this.name, 6, 51),
      type: (e) => {
        if (e.key === 'Backspace') put(this.name.slice(0, -1));
        else if (/^[\w .'-]$/.test(e.key)) {
          put(this.name + e.key);
          // On the grid, Enter would add a letter to the typed name.
          if (this.name.trim()) this.focus(1);
        } else return false;
        return true;
      },
    });
  }

  // -------------------------------------------------------------- in a match

  private readonly loadingView = createLoadingView();

  showLoading(state: LoadingState, solo: boolean): void {
    this.loadingView.draw(state, solo);
    if (this.current !== 'loading') this.open('loading');
  }

  private loading(): Screen {
    const leave = action('Leave match', () => this.host.quitMatch());
    leave.el.classList.add('small');
    const el = h('main.screen.load' as 'main', null, this.loadingView.el, h('div.leave', null, leave.el));
    return this.screen(0, el, [leave], {
      hints: [['fireSecondary', 'Missile'], ['boost', 'Boost'], ['evadeLeft', 'Evade left'], ['evadeRight', 'Evade right']],
    });
  }

  private readonly pauseBoard = createScoreboard();
  private online = false;

  showPause(state: WorldState, session: GameSession): void {
    this.online = session.role !== 'offline';
    this.pauseBoard.show(state, session.localShipId);
    this.open('pause');
  }

  private pause(): Screen {
    const title = h('h1.verdict');
    const help = h('div');
    const items = [
      action('Resume', () => this.host.resume(), () => (this.online ? 'The match is still running.' : '')),
      action('Settings', () => this.open('settings')),
      action('Leave match', () => this.host.quitMatch(), () => (this.online ? 'A bot takes your ship.' : '')),
    ];
    const el = h('main.screen.pause' as 'main', null, ...slab(title, h('div.list', null, ...items.map((i) => i.el)), help), this.pauseBoard.el);
    return this.screen(46, el, items, {
      help,
      back: () => this.host.resume(),
      refresh: () => setText(title, this.online ? 'Menu' : 'Paused'),
    });
  }

  private readonly endBoard = createScoreboard();
  private result = { word: '', why: '', won: false };
  /** The match on the end screen. */
  private ended: GameSession | null = null;

  showEnd(state: WorldState, session: GameSession): void {
    this.ended = session;
    const me = state.ships.find((s) => s.id === session.localShipId);
    const team = me?.team ?? this.setup.team;
    const { winner } = state;
    const sunk = state.capitals.find((c) => !c.alive);
    const hurt = state.capitals.map(damageTaken);
    const byDamage = !!state.momentum && winner !== null && hurt[1 - winner]! > hurt[winner]!;
    const names = ['Helios', 'Umbra'] as const;
    const { wave } = state;
    this.result = {
      won: winner === team,
      word: winner === null ? 'Draw' : winner === team ? 'Victory' : 'Defeat',
      why: wave
        ? winner === wave.side ? `Held all ${LAST_LIGHT.waves} waves.` : `Held to wave ${wave.n}. ${sunk ? 'The flagship is destroyed.' : 'No pilots left.'}`
        : sunk
        ? `The ${names[sunk.team]} flagship is destroyed.`
        : state.round
          ? winner === null ? 'Neither side won more rounds.' : `${names[winner]} won ${state.score[winner]} rounds to ${state.score[winner ? 0 : 1]}.`
          : winner === null ? 'Time ran out on an even score.'
            : byDamage ? `Time ran out. ${names[winner]} did more damage to the enemy flagship.`
              : state.momentum ? `Time ran out. Equal flagship damage, and ${names[winner]} had the higher score.` : `${names[winner]} finished ahead on kills.`,
    };
    this.endBoard.show(state, session.localShipId);
    this.open('end');
  }

  private end(): Screen {
    const word = h('h1.verdict');
    const why = h('p.why');
    const sky = h('div.sky-wide');
    const again = action('Fly again', () => {
      const c = this.lastSetup!;
      this.host.quitMatch(true);
      this.startOffline({ ...c, seed: (Math.random() * 0xffffffff) >>> 0 });
    }, undefined, () => !!this.ended?.backToLobby || !this.lastSetup);
    const lobby = action('Back to lobby', () => {
      const room = this.ended?.backToLobby?.();
      if (!room) return this.host.quitMatch();
      this.host.quitMatch(true);
      this.enterLobby(room);
    }, undefined, () => !this.ended?.backToLobby);
    const leave = action('Leave', () => this.host.quitMatch());
    const el = h('main.screen.end' as 'main', null, ...slab(sky, word, why, h('div.list', null, again.el, lobby.el, leave.el)), this.endBoard.el);
    return this.screen(46, el, [again, lobby, leave], {
      hints: [HINT_PICK],
      refresh: () => {
        setText(word, this.result.word);
        setText(why, this.result.why);
        this.paintSky(sky, this.result.won);
      },
    });
  }

  private lostText = '';

  showLost(text: string): void {
    this.lostText = text;
    this.open('lost');
  }

  private lost(): Screen {
    const text = h('p.why');
    const sky = h('div.sky-wide');
    const rejoin = action('Rejoin match', () => {
      this.host.quitMatch(true);
      this.lobby = null;
      this.rejoinRoom();
    }, undefined, () => !savedMatch());
    const leave = action('Leave', () => this.host.quitMatch());
    const el = h('main.screen.told' as 'main', null, ...slab(sky, h('h1.verdict', null, 'Link lost'), text, h('div.list', null, rejoin.el, leave.el)));
    return this.screen(50, el, [rejoin, leave], {
      hints: [HINT_PICK],
      refresh: () => {
        setText(text, this.lostText);
        this.paintSky(sky, false);
      },
    });
  }

  dispose(): void {
    this.off.abort();
    this.lobby?.leave();
  }
}

const CONTROLS: readonly [BindingAction, string][] = [
  ['steer', 'Steer'],
  ['throttle', 'Throttle'],
  ['roll', 'Roll'],
  ['firePrimary', 'Fire guns'],
  ['fireSecondary', 'Launch missile'],
  ['cycleTarget', 'Next target'],
  ['boost', 'Boost'],
  ['brake', 'Brake'],
  ['evadeLeft', 'Evade left'],
  ['evadeRight', 'Evade right'],
  ['scoreboard', 'Scoreboard'],
  ['pause', 'Menu'],
];

/** The last part is what to ask for, where it is not a button or a trigger. */
const PAD_CONTROLS: readonly [PadControl, string, string?][] = [
  ['steerX', 'Turn', 'Push the stick right.'],
  ['steerY', 'Climb', 'Push the stick up.'],
  ['throttle', 'Throttle', 'Push the stick up.'],
  ['roll', 'Roll', 'Push the stick right.'],
  ['firePrimary', 'Fire guns'],
  ['fireSecondary', 'Launch missile'],
  ['cycleTarget', 'Next target'],
  ['boost', 'Boost'],
  ['brake', 'Brake'],
  ['evadeLeft', 'Evade left'],
  ['evadeRight', 'Evade right'],
  ['scoreboard', 'Scoreboard'],
  ['pause', 'Menu'],
];
