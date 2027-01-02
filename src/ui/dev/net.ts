// Pretend lobby and sessions, so the room screens can be tried without a network.

import { TICK_DT } from '../../shared/constants';
import type { FrameResult, GameMode, GameSession, Lobby, LobbyPlayer, MatchConfig, NetApi, SimEvent } from '../../shared/types';
import { createSim } from '../../sim';

export interface DevSession extends GameSession {
  notice: { text: string; fatal: boolean } | null;
  remoteDelaySec: number;
  frozen: boolean;
}

/** A bots-only match seen from one ship. */
export function watchMatch(config: MatchConfig, shipId: number, role: GameSession['role'] = 'offline', skipTicks = 0): DevSession {
  const sim = createSim(config);
  const none = new Map();
  for (let i = 0; i < skipTicks; i++) sim.step(none);
  let acc = 0;
  return {
    role,
    localShipId: shipId,
    pingMs: role === 'client' ? 46 : 0,
    match: { mode: config.mode ?? 'fleet', killLimit: config.killLimit },
    notice: null,
    remoteDelaySec: 0,
    frozen: false,
    update(dt): FrameResult {
      const events: SimEvent[] = [];
      if (!this.frozen && !this.notice) acc += Math.min(dt, 0.1);
      while (acc >= TICK_DT - 1e-9) {
        acc -= TICK_DT;
        events.push(...sim.step(none));
      }
      return { state: sim.state, events };
    },
    dispose() {},
  };
}

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** ?wide puts the widest names there can be in the room. */
const WIDE = new URLSearchParams(location.search).has('wide') ? 'WWWWWWWWWWWWWW' : null;

function fakeLobby(name: string, isHost: boolean): Lobby {
  const guest = (pilotId: string, n: string, team: 0 | 1, cls: LobbyPlayer['cls'], ready: boolean, host = false): LobbyPlayer => ({ pilotId, name: WIDE ?? n, team, cls, ready, isHost: host });
  let players: LobbyPlayer[] = [
    guest('me', name, 0, 'fighter', false, isHost),
    guest('p2', 'Marlow', 0, 'bomber', true, !isHost),
    guest('p3', 'Ines', 1, 'interceptor', true),
    guest('p4', 'Okonkwo', 1, 'fighter', false),
  ];
  // ?full: more players than Last Light has seats for.
  if (new URLSearchParams(location.search).has('full')) players.push(guest('p5', 'Juno', 1, 'bomber', true), guest('p6', 'Abbas', 0, 'fighter', true), guest('p7', 'Wren', 1, 'interceptor', true));
  let changed = (): void => {};
  let started = (_: GameSession): void => {};
  let options = { mode: 'fleet' as GameMode, durationSec: 600, botSkill: 0.4, killLimit: 30 };
  setTimeout(() => {
    players = players.map((p) => (p.pilotId === 'p4' ? { ...p, ready: true } : p));
    changed();
  }, 6000);
  return {
    code: 'KX7-M2Q',
    selfId: 'me',
    isHost,
    get players() {
      return players;
    },
    get options() {
      return options;
    },
    setOptions(o) {
      options = { killLimit: 30, ...o };
      if (o.mode === 'lastlight') players = players.map((p) => ({ ...p, team: players[0]!.team }));
      changed();
    },
    onChange: (cb) => void (changed = cb),
    setSelf(patch) {
      players = players.map((p) => (p.pilotId === 'me' ? { ...p, ...patch } : p));
      changed();
    },
    start: (o) => started(watchMatch({ seed: 7, players: [], ...o }, players[0]!.team * 5, 'host')),
    onStart: (cb) => void (started = cb),
    kick(id) {
      players = players.filter((p) => p.pilotId !== id);
      changed();
    },
    onError() {},
    leave() {},
  };
}

export const fakeNet: NetApi = {
  createOfflineSession: (c) => watchMatch({ ...c, players: [] }, (c.players[0]?.team ?? 0) * 5),
  async hostLobby(name) {
    await wait(700);
    return fakeLobby(name, true);
  },
  async joinLobby(code, name) {
    await wait(1100);
    if (!code.startsWith('KX')) throw new Error(`No open room has the code ${code}. Check it with your host.`);
    return fakeLobby(name, false);
  },
};
