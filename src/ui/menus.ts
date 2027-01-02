// Every menu screen, and the one focus model they share.

import { LAST_LIGHT, LOCAL_PILOT_ID, TEAM_SIZE } from '../shared/constants';
import { damageTaken } from '../shared/map';
import { savedMatch } from '../shared/saved-match';
import { getSettings, saveSettings } from '../shared/settings';
import type { BindingAction, GameSession, LoadingState, Lobby, LobbyPlayer, MatchConfig, MenuNav, PadBinder, PadControl, UIDeps, WorldState } from '../shared/types';
import { createBoard } from './board';
import { action, choice, type Dir, type Item, keyGrid, shipRow, shipStats, slider } from './controls';
import { h, setText } from './dom';
import { hintKey, keycap, padCap } from './labels';
import { createLoadingView } from './loading';
import { SLANT } from './style';
import { hasMinutes, LENGTHS, LIMITS, loadSetup, matchSeconds, MODES, saveSetup, type Setup, SIDES, SKILLS } from './setup';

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
  reload: 'A new version is ready. Restart to play it.',
  install: 'A new version is ready. Restart to install it.',
  page: 'A new version is out. Open the page to download it.',
};
export const desktopShell = (): DesktopShell | undefined => (window as { shell?: DesktopShell }).shell;

interface Screen {
  el: HTMLElement;
  /** Where the plate's edge meets the top of the screen, in rem. */
  reach: number;
  items: Item[];
  hints: [BindingAction, string][];
  back?: () => void;
  refresh?: () => void;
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

/** The same sums as the style sheet: the size of a rem, the plate's slant and its 2.1rem trim. */
export function plateEdge(reach: number, w: number, h: number): number {
  const rem = Math.max(6, Math.min(h / 90, w / 144));
  return Math.min(0.8, Math.max(0, ((reach + 2.1) * rem - (h / 2) * SLANT) / w));
}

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
  private readonly plate: HTMLElement;
  private readonly hints = h('div.hints');
  private readonly help = h('p.help');
  private at = 0;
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
    this.plate = h('div.plate', null, h('i.trim'), h('i.gap'), h('i.face'));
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
    root.append(this.plate, ...Object.values(this.screens).map((s) => s.el));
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
    if (this.current) this.screens[this.current].el.classList.remove('show');
    const was = this.current;
    this.current = id;
    this.root.classList.toggle('closed', id === null);
    if (id === null) return;
    if (id === 'settings' && was && was !== 'name' && was !== 'pad') this.from = was;
    const s = this.screens[id];
    for (const it of s.items) it.el.classList.remove('sel');
    s.el.classList.add('show');
    s.el.append(this.help, this.hints);
    this.root.style.setProperty('--reach', String(s.reach));
    this.root.style.setProperty('--edge', String(s.reach));
    this.hintsFor = '';
    this.at = -1;
    this.refresh();
    this.focus(this.firstOn(focus));
  }

  /** Where the plate ends at half the height of the window, 0..1 of its width. */
  get clearLeft(): number {
    if (this.current === null) return 0;
    const [w, h] = [window.innerWidth, window.innerHeight];
    return plateEdge(this.screens[this.current].reach, w, h);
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
  }

  refresh(): void {
    if (!this.current) return;
    const s = this.screens[this.current];
    s.refresh?.();
    for (const it of s.items) it.refresh?.();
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

  /** Rows play in one after the other. */
  private screen(reach: number, el: HTMLElement, items: Item[], rest: Partial<Screen> = {}): Screen {
    items.forEach((it, i) => {
      it.el.classList.add('in');
      it.el.style.setProperty('--n', String(i));
    });
    return { reach, el, items, hints: [HINT_PICK, HINT_BACK], ...rest };
  }

  // ------------------------------------------------------------- the screens

  private title(): Screen {
    const rejoin = action('Rejoin match', () => this.rejoinRoom(), () => 'Your match may still be running.', () => !savedMatch());
    const items = [
      rejoin,
      action('Fly solo', () => this.open('solo')),
      action('Host a match', () => void this.hostRoom()),
      action('Join a match', () => this.open('join')),
      action('Settings', () => this.open('settings')),
    ];
    // Only the desktop app can close itself.
    if (/electron/i.test(navigator.userAgent)) items.push(action('Quit', () => window.close()));
    // One line above the list, last in the order so that nobody lands on it unasked.
    const shell = desktopShell();
    const news = action('', () => shell?.restart(), undefined, () => !shell?.update());
    news.el.classList.add('news');
    if (shell) items.push(news);
    shell?.onUpdate(() => this.current === 'title' && this.refresh());
    const list = h('div.list', null, ...items.map((i) => i.el));
    const word = (cls: string): HTMLElement => h(`div.${cls}` as 'div', null, h('span', null, 'Void', h('i'), 'strike'));
    const el = h(
      'main.screen', null,
      h('div.cross', { role: 'heading', 'aria-label': 'Voidstrike' }, word('under'), word('over')),
      list,
    );
    return this.screen(62, el, items, {
      hints: [HINT_PICK],
      refresh: () => {
        const off = rejoin.off!();
        rejoin.el.style.display = off ? 'none' : '';
        // One more row, so the list starts one row higher.
        list.style.top = off ? '45rem' : '39rem';
        const how = shell?.update();
        news.el.style.display = how ? '' : 'none';
        setText(news.el.firstElementChild as HTMLElement, how ? UPDATE[how] : '');
      },
    });
  }

  private rules(): Item[] {
    const s = this.setup;
    return [
      choice('Mode', MODES, () => s.mode, (mode) => this.set({ mode })),
      choice('Bots', SKILLS, () => s.botSkill, (botSkill) => this.set({ botSkill })),
      choice('Minutes', LENGTHS, () => s.minutes, (minutes) => this.set({ minutes })),
      choice('Kill limit', LIMITS, () => s.killLimit, (killLimit) => this.set({ killLimit })),
    ];
  }

  private solo(): Screen {
    const s = this.setup;
    const [mode, bots, minutes, limit] = this.rules() as [Item, Item, Item, Item];
    minutes.off = () => !hasMinutes(s.mode);
    limit.off = () => s.mode !== 'dogfight';
    const side = choice('Side', SIDES, () => s.team, (team) => this.set({ team }));
    const ship = shipRow(() => s.cls, () => s.team, (cls) => this.set({ cls }));
    const stats = shipStats(() => s.cls);
    const go = action('Launch', () => this.launch());
    const items = [mode, side, ship, bots, minutes, limit, go];
    const el = h(
      'main.screen', null, h('h1', null, 'Fly solo'),
      h('div.form', { style: 'top:15rem' }, mode.el, side.el, ship.el, stats.el, bots.el, minutes.el, limit.el),
      h('div.list', { style: 'top:68.4rem' }, go.el),
    );
    return this.screen(88, el, items, {
      hints: [HINT_PICK, HINT_BACK],
      back: () => this.open('title'),
      refresh: () => {
        stats.refresh();
        for (const r of [minutes, limit]) r.el.style.visibility = r.off!() ? 'hidden' : '';
      },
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
    const title = h('h1');
    const text = h('p.say', { style: 'top:17rem' });
    const retry = action('Try again', () => this.message.retry?.(), undefined, () => !this.message.retry);
    const back = action('Back', () => this.cancelLink());
    const el = h('main.screen', null, title, text, h('div.list', { style: 'top:58rem' }, retry.el, back.el));
    return this.screen(72, el, [retry, back], {
      back: () => this.cancelLink(),
      refresh: () => {
        setText(title, this.message.title);
        setText(text, this.message.text);
        retry.el.style.display = this.message.retry ? '' : 'none';
      },
    });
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
    const el = h('main.screen', null, h('h1', null, 'Join a match'), h('div.slots', { role: 'status' }, ...slots), grid.el, h('div.list', { style: 'top:63rem' }, go.el));
    return this.screen(88, el, [grid, go], {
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
    const board = createBoard();
    const code = h('b');
    let copied = '';
    const copy = action('Copy code', () => {
      const text = this.lobby?.code ?? '';
      navigator.clipboard?.writeText(text).then(() => {
        copied = text;
        this.refresh();
      }, () => undefined);
    }, () => (copied === this.lobby?.code ? 'Copied.' : ''));
    const side = choice('Side', SIDES.map((o) => ({ ...o, label: o.label.split(' ')[0]! })), () => s.team, (team) => {
      this.lobby?.setSelf({ team });
      this.set({ team });
    });
    const ship = choice('Ship', [{ value: 'interceptor', label: 'Interceptor' }, { value: 'fighter', label: 'Fighter' }, { value: 'bomber', label: 'Bomber' }] as const, () => s.cls, (cls) => {
      this.lobby?.setSelf({ cls });
      this.set({ cls });
    });
    const rules = this.rules();
    const [mode, , minutes, limit] = rules as [Item, Item, Item, Item];
    for (const r of rules) {
      r.off = guest;
      const { refresh } = r;
      r.refresh = () => {
        refresh?.();
        r.el.style.display = r.off!() ? 'none' : '';
      };
    }
    mode.off = guest;
    minutes.off = () => guest() || !hasMinutes(s.mode);
    limit.off = () => guest() || s.mode !== 'dogfight';
    // Last Light: one side for all, the host's.
    const coop = (): boolean => (this.lobby?.options?.mode ?? s.mode) === 'lastlight';
    side.off = () => guest() && coop();
    const sideRefresh = side.refresh;
    side.refresh = () => {
      sideRefresh?.();
      side.el.style.display = side.off!() ? 'none' : '';
    };
    const crowd = (): string => {
      const n = this.lobby?.players.length ?? 0;
      return coop() && n > TEAM_SIZE ? `Last Light takes ${TEAM_SIZE} pilots. There are ${n} here.` : '';
    };
    const modeHelp = mode.help!;
    mode.help = () => crowd() || modeHelp();
    const remove = this.kickRow();
    const start = action('Launch', () => {
      this.shareRules();
      this.lobby?.start({ durationSec: matchSeconds(s), botSkill: s.botSkill, mode: s.mode, killLimit: s.killLimit });
    }, () => crowd() || (this.everyoneReady() ? '' : 'Some pilots are not ready.'), guest);
    const ready = action('Ready', () => this.lobby?.setSelf({ ready: !this.me()?.ready }), () => (this.me()?.ready ? 'Waiting for the host.' : ''), () => !guest());
    const word = ready.el.querySelector('span')!;
    const briefing = h('p.say', { style: 'top:29rem;width:48rem;font-size:1.7rem' });
    const el = h(
      'main.screen', null, h('h1', null, 'Lobby'), h('div.plaque.in', null, h('span', null, 'Room code'), code),
      h('div.form', { style: 'top:16rem;--w:52rem' }, side.el, ship.el, ...rules.map((r) => r.el), remove.el),
      briefing,
      h('div.list', { style: 'top:58rem' }, start.el, ready.el, copy.el),
      board.el,
    );
    return this.screen(75, el, [side, ship, ...rules, remove, start, ready, copy], {
      hints: [HINT_PICK, ['menuBack', 'Leave room']],
      back: () => {
        this.lobby?.leave();
        this.lobby = null;
        this.open('title');
      },
      refresh: () => {
        const l = this.lobby;
        if (!l) return;
        this.shareRules();
        setText(code, l.code);
        setText(word, this.me()?.ready ? 'Not ready' : 'Ready');
        start.el.style.display = guest() ? 'none' : '';
        ready.el.style.display = guest() ? '' : 'none';
        const o = l.options;
        const m = o && MODES.find((x) => x.value === o.mode);
        briefing.style.display = guest() ? '' : 'none';
        setText(briefing, l.waitingFor ? `Waiting for ${l.waitingFor} to come back to the lobby.` : crowd() ? crowd() : m ? `${m.label}${!hasMinutes(o.mode) ? '' : `, ${Math.round(o.durationSec / 60)} minutes`}. ${m.help}` : 'The host picks the mode and the length.');
        board.showLobby(l.players, l.selfId);
      },
    });
  }

  /** Left and right pick a guest, select takes that guest out of the room. */
  private kickRow(): Item {
    const guests = (): LobbyPlayer[] => (this.lobby?.isHost && this.lobby.kick ? this.lobby.players.filter((p) => !p.isHost) : []);
    // Kept by id: when someone else leaves, the row must not jump to another player.
    let picked = '';
    const target = (): LobbyPlayer | undefined => guests().find((p) => p.pilotId === picked);
    const name = h('b');
    const row: Item = {
      el: h('div.row', { onclick: () => row.accept!() }, h('span.lab', null, 'Remove'), name),
      help: () => {
        const p = target();
        return p ? `Select takes ${p.name} out of the room.` : 'Left and right pick a player.';
      },
      accept: () => {
        const p = target();
        if (!p) return row.turn!(1);
        picked = '';
        this.lobby?.kick?.(p.pilotId);
        this.refresh();
      },
      turn: (d) => {
        // Nobody is one of the stops.
        const ids = ['', ...guests().map((p) => p.pilotId)];
        picked = ids[(Math.max(0, ids.indexOf(picked)) + d + ids.length) % ids.length]!;
        this.refresh();
      },
      off: () => guests().length === 0,
      refresh: () => {
        row.el.style.display = row.off!() ? 'none' : '';
        setText(name, target()?.name ?? 'Nobody');
      },
    };
    return row;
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
    const card = h('section.slab.card', null, h('header', null, title), list);
    const el = h('main.screen', null, h('h1', null, 'Settings'), h(`div.form${items.length > 12 ? '.tight' : ''}` as 'div', { style: 'top:16rem;--w:52rem' }, ...items.map((i) => i.el)), card);
    return this.screen(84, el, items, {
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
    reset.el.classList.add('small');
    const el = h(
      'main.screen', null, h('h1', null, 'Controller'),
      h('div.form.tight', { style: 'top:16rem;--w:52rem' }, ...rows.map((i) => i.el)),
      h('div.list', { style: 'top:71.4rem' }, reset.el),
    );
    return this.screen(84, el, [...rows, reset], {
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
    const el = h('main.screen', null, h('h1', null, 'Call sign'), entry, grid.el, h('div.list', { style: 'top:63rem' }, done.el));
    return this.screen(88, el, [grid, done], {
      hints: [HINT_PICK, ['menuBack', 'Delete, or back']],
      back: () => (this.name ? put(this.name.slice(0, -1)) : this.open('settings')),
      refresh: () => setText(entry, this.name),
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
    const el = h('main.screen.load', null, this.loadingView.el, h('div.leave', null, leave.el));
    return this.screen(0, el, [leave], {
      hints: [['fireSecondary', 'Missile'], ['boost', 'Boost'], ['evadeLeft', 'Evade left'], ['evadeRight', 'Evade right']],
    });
  }

  private readonly pauseBoard = createBoard();
  private online = false;

  showPause(state: WorldState, session: GameSession): void {
    this.online = session.role !== 'offline';
    this.pauseBoard.showScore(state, session.localShipId);
    this.open('pause');
  }

  private pause(): Screen {
    const title = h('h1');
    const items = [
      action('Resume', () => this.host.resume(), () => (this.online ? 'The match is still running.' : '')),
      action('Settings', () => this.open('settings')),
      action('Leave match', () => this.host.quitMatch(), () => (this.online ? 'A bot takes your ship.' : '')),
    ];
    const el = h('main.screen', null, title, h('div.list', { style: 'top:45rem' }, ...items.map((i) => i.el)), this.pauseBoard.el);
    return this.screen(66, el, items, {
      back: () => this.host.resume(),
      refresh: () => setText(title, this.online ? 'Menu' : 'Paused'),
    });
  }

  private readonly endBoard = createBoard();
  private result = { word: '', why: '' };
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
    this.endBoard.showScore(state, session.localShipId);
    this.open('end');
  }

  private end(): Screen {
    const word = h('h1.big');
    const why = h('p.say', { style: 'top:26rem' });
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
    }, () => 'Same room, same side and ship.', () => !this.ended?.backToLobby);
    const leave = action('Leave', () => this.host.quitMatch());
    const el = h(
      'main.screen', null,
      word, why,
      h('div.list', { style: 'top:45rem' }, again.el, lobby.el, leave.el), this.endBoard.el,
    );
    return this.screen(75, el, [again, lobby, leave], {
      hints: [HINT_PICK],
      refresh: () => {
        setText(word, this.result.word);
        setText(why, this.result.why);
        for (const it of [again, lobby]) it.el.style.display = it.off!() ? 'none' : '';
      },
    });
  }

  private lostText = '';

  showLost(text: string): void {
    this.lostText = text;
    this.open('lost');
  }

  private lost(): Screen {
    const text = h('p.say', { style: 'top:17rem' });
    const rejoin = action('Rejoin match', () => {
      this.host.quitMatch(true);
      this.lobby = null;
      this.rejoinRoom();
    }, undefined, () => !savedMatch());
    const leave = action('Leave', () => this.host.quitMatch());
    const el = h('main.screen', null, h('h1', null, 'Link lost'), text, h('div.list', { style: 'top:58rem' }, rejoin.el, leave.el));
    return this.screen(72, el, [rejoin, leave], {
      hints: [HINT_PICK],
      refresh: () => {
        setText(text, this.lostText);
        rejoin.el.style.display = rejoin.off!() ? 'none' : '';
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
  ['flare', 'Drop flares'],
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
  ['flare', 'Drop flares'],
  ['cycleTarget', 'Next target'],
  ['boost', 'Boost'],
  ['brake', 'Brake'],
  ['evadeLeft', 'Evade left'],
  ['evadeRight', 'Evade right'],
  ['scoreboard', 'Scoreboard'],
  ['pause', 'Menu'],
];
