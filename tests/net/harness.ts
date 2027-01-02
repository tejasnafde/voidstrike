import { vi } from 'vitest';
import type { SavedMatch } from '../../src/shared/saved-match';
import type { FrameResult, GameMode, GameSession, InputCmd, Lobby, MatchConfig, Sim, SimEvent } from '../../src/shared/types';
import { type LobbyDeps, hostLobby, joinLobby } from '../../src/net/lobby';
import { type LinkQuality, LoopbackNetwork } from '../../src/net/loopback';
import { createFakeSim } from './fake-sim';

export const FRAME_MS = 1000 / 60;

export const input = (patch: Partial<InputCmd> = {}): InputCmd => ({
  seq: 0,
  pitch: 0,
  yaw: 0,
  roll: 0,
  throttle: 0.6,
  boost: false,
  brake: false,
  firePrimary: false,
  fireSecondary: false,
  evade: 0,
  cycleTarget: false,
  ...patch,
});

export interface Player {
  id: string;
  lobby: Lobby;
  session: GameSession;
  events: SimEvent[];
  frame: FrameResult;
  /** Set to stop calling update(), like a killed process or a hidden window. */
  asleep: boolean;
  steer(t: number): InputCmd;
}

/** A room of players over the loopback network, all in this test. */
export class World {
  readonly net: LoopbackNetwork;
  readonly deps: LobbyDeps;
  readonly players: Player[] = [];
  /** Every sim ever created, newest last. */
  readonly sims: Sim[] = [];
  /** What each player's game last wrote to its localStorage, by peer id. Null once it was cleared. */
  readonly saved = new Map<string, SavedMatch | null>();
  /** What all of them would write to their logs. */
  readonly log: string[] = [];

  constructor(quality: Partial<LinkQuality> = {}, seed = 1, simFor: (c: MatchConfig) => Sim = createFakeSim) {
    this.net = new LoopbackNetwork(quality, seed);
    this.useStorage(null);
    this.deps = {
      rooms: this.net,
      now: () => this.net.now,
      wait: (ms) => new Promise((resolve) => this.net.after(ms, resolve)),
      newSeed: () => 7,
      log: (text) => this.log.push(text),
      createSim: (c) => {
        const sim = simFor(c);
        this.sims.push(sim);
        return sim;
      },
    };
  }

  /** Every player has a machine of its own: this is the one the next call runs on. */
  private useStorage(start: SavedMatch | null): void {
    let text = start && JSON.stringify(start);
    vi.stubGlobal('localStorage', {
      getItem: () => text,
      setItem: (_: string, value: string) => {
        text = value;
        const match = JSON.parse(value) as SavedMatch;
        this.saved.set(match.id, match);
      },
      removeItem: () => {
        if (text) this.saved.set((JSON.parse(text) as SavedMatch).id, null);
        text = null;
      },
    });
  }

  /** A program that starts from nothing but what the last one saved, and goes back to its match. */
  async rejoin(saved: SavedMatch, loaded = true): Promise<Player> {
    this.useStorage(saved);
    let done = false;
    const joining = joinLobby(saved.code, 'Someone else', this.deps).finally(() => (done = true));
    joining.catch(() => {});
    for (let n = 0; n < 4000 && !done; n++) await this.run(FRAME_MS / 1000);
    const lobby = await joining;
    let session: GameSession | undefined;
    lobby.onStart((s) => (session = s));
    if (loaded) session!.markReady?.();
    const p: Player = { id: lobby.selfId, lobby, session: session!, events: [], frame: { state: undefined as never, events: [] }, asleep: false, steer: () => input() };
    this.players.push(p);
    return p;
  }

  host(name = 'Host'): Promise<Lobby> {
    return hostLobby(name, this.deps);
  }

  /** saved: what an earlier run of this player's game left behind. */
  async join(code: string, name: string, saved: SavedMatch | null = null): Promise<Lobby> {
    this.useStorage(saved);
    let done = false;
    const joining = joinLobby(code, name, this.deps).finally(() => (done = true));
    joining.catch(() => {});
    for (let n = 0; n < 400 && !done; n++) await this.net.advance(20);
    return joining;
  }

  /** This player joins players once the lobby starts a match. */
  seat(lobby: Lobby, loaded = true): void {
    lobby.onStart((session) => {
      const p: Player = { id: lobby.selfId, lobby, session, events: [], frame: { state: undefined as never, events: [] }, asleep: false, steer: () => input() };
      this.players.push(p);
      if (loaded) session.markReady?.();
    });
  }

  /** Host plus clients, match started. loaded: every machine has it ready at once. */
  async start(clients: number, durationSec = 300, loaded = true, mode: GameMode = 'fleet'): Promise<void> {
    const host = await this.host();
    const lobbies = [host];
    for (let n = 1; n <= clients; n++) lobbies.push(await this.join(host.code, `Client ${n}`));
    for (const lobby of lobbies) this.seat(lobby, loaded);
    host.start({ durationSec, botSkill: 0.5, mode });
    await this.net.advance(500);
    this.players.sort((a, b) => a.id.localeCompare(b.id, 'en', { numeric: true }));
  }

  async run(sec: number, each?: () => void): Promise<void> {
    for (let n = Math.round((sec * 1000) / FRAME_MS); n > 0; n--) {
      await this.net.advance(FRAME_MS);
      for (const p of this.players) {
        if (p.asleep || this.net.frozen(p.id)) continue;
        p.frame = p.session.update(FRAME_MS / 1000, p.steer(this.net.now / 1000));
        p.events.push(...p.frame.events);
      }
      each?.();
    }
  }

  kill(p: Player, how?: { silent?: boolean; signalLag?: number }): void {
    p.asleep = true;
    this.net.kill(p.id, how);
  }
}
