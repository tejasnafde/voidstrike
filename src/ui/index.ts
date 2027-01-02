import type { FrameResult, GameSession, GameUI, MenuNav, UIDeps } from '../shared/types';
import { getSettings } from '../shared/settings';
import { preloadMenuArt } from './art';
import { createScoreboard } from './board';
import { h } from './dom';
import { loadFonts } from './font';
import { Hud, type MatchRules } from './hud';
import { desktopShell, Menus } from './menus';
import { installStyle } from './style';

export { createFramePacer, type FpsCap, type FramePacer } from './pacer';
export { inspectShaderErrors, type ShaderCheckGL } from './shader-errors';

/** The result stays over the last seconds of the fight before the end screen covers it. */
const VERDICT_SEC = 3;

/** GameUI plus the menus themselves, so dev/ui.html can jump to a screen. */
export interface UIHandle extends GameUI {
  readonly menus: Menus;
}

export function createUI(root: HTMLElement, deps: UIDeps): UIHandle {
  const style = installStyle();
  const el = h('div', { id: 'vs' });
  const hud = new Hud(deps.project, deps.input);
  void loadFonts().then(() => hud.onFontsReady());
  const held = h('div.held');
  const heldBoard = createScoreboard();
  held.append(heldBoard.el);
  el.append(hud.el, held);
  root.replaceChildren(el);

  let rules: MatchRules = { mode: 'fleet', killLimit: 30 };
  let playing: GameSession | null = null;
  let last: FrameResult | null = null;
  let verdict = 0;
  let boardAge = 1;
  let boardShown = false;
  let menuCheckAcc = 1;
  const MENU_CHECK_STEP = 1 / 60;
  const EMPTY_NAV: MenuNav = { up: false, down: false, left: false, right: false, accept: false, back: false, pause: false, scoreboard: false };

  const menus = new Menus(el, deps, {
    resume: () => menus.open(null),
    quitMatch(stay) {
      playing = null;
      desktopShell()?.playing(false);
      last = null;
      hud.reset();
      deps.onQuit();
      if (stay) return;
      if (menus.lobby) {
        menus.lobby.leave();
        menus.lobby = null;
      }
      menus.open('title');
    },
    started: (match) => (rules = match),
  });

  let menuOpen: boolean | null = null;
  function flightMode(): void {
    const open = menus.current !== null;
    if (open === menuOpen) return;
    menuOpen = open;
    deps.input.setMenuOpen?.(open);
    el.classList.toggle('menu', open);
  }

  deps.audio.setVolume(getSettings().masterVolume);
  menus.open('title');
  flightMode();

  function inMatch(frame: FrameResult, session: GameSession, dt: number, nav: MenuNav, watchId: number | null): void {
    const { state } = frame;
    if (session !== playing) {
      playing = session;
      desktopShell()?.playing(true);
      verdict = 0;
      if (session.match) rules = { mode: session.match.mode, killLimit: session.match.killLimit ?? 30 };
      hud.reset();
      menus.open(null);
    }
    last = frame;
    if (session.loading) {
      menus.showLoading(session.loading, session.role === 'offline');
      menus.update(nav);
      flightMode();
      return;
    }
    if (menus.current === 'loading') menus.open(null);
    const localId = session.localShipId;
    const direct = localId !== null && localId >= 0 ? state.ships[localId] : undefined;
    const me = direct && direct.id === localId ? direct : state.ships.find((s) => s.id === localId);
    hud.take(frame.events, state, me);
    // A turn held at death must not fly the next ship into the hangar wall.
    if (me && !me.alive) deps.input.centreMouse?.();

    if (session.notice?.fatal && menus.current !== 'lost' && menus.current !== 'end') {
      menus.showLost(session.notice.text);
    } else if (state.phase === 'ended' && menus.current !== 'end' && menus.current !== 'lost') {
      verdict += dt;
      if (verdict > VERDICT_SEC) {
        menus.showEnd(state, session);
      }
    } else if (nav.pause && menus.current === null) {
      menus.showPause(state, session);
      flightMode();
      return; // the press that opened the menu must not also close it
    }

    const board = !!nav.scoreboard && menus.current === null;
    if (board !== boardShown) {
      boardShown = board;
      held.classList.toggle('show', board);
    }
    boardAge += dt;
    if (board && boardAge > 0.25) {
      heldBoard.show(state, session.localShipId);
      boardAge = 0;
    }
    if (menus.current === null) hud.draw(frame, session, dt, rules, watchId);
    else menus.update(nav);
    flightMode();
  }

  return {
    menus,
    get showcase() {
      return { cls: menus.setup.cls, team: menus.setup.team, ...menus.covered };
    },
    get paused() {
      return playing?.role === 'offline' && last?.state.phase !== 'ended' && menus.current !== null && menus.current !== 'loading';
    },
    get menuOpen() {
      return menus.current !== null;
    },
    update(frame, session, dt, watchId = null) {
      if (frame && session) {
        // While flying in a match at high refresh (120-240 Hz), poll menu/pause/scoreboard input at <= 60 Hz.
        let nav = EMPTY_NAV;
        if (menus.current !== null) {
          nav = deps.input.pollMenu();
          menuCheckAcc = 0;
        } else {
          menuCheckAcc += dt;
          if (menuCheckAcc >= MENU_CHECK_STEP) {
            nav = deps.input.pollMenu();
            menuCheckAcc = 0;
          }
        }
        return inMatch(frame, session, dt, nav, watchId);
      }
      // main.ts calls this only after the opening screen is gone.
      preloadMenuArt();
      const nav = deps.input.pollMenu();
      if (boardShown) {
        boardShown = false;
        held.classList.remove('show');
      }
      menus.update(nav);
      flightMode();
    },
    dispose() {
      menus.dispose();
      hud.dispose();
      style.remove();
      el.remove();
    },
  };
}
