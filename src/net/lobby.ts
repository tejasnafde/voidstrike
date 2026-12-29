import { MAX_PLAYERS, TEAM_SIZE } from '../shared/constants';
import { type SavedMatch, forgetMatch, saveMatch, savedMatch } from '../shared/saved-match';
import type { GameSession, Lobby, LobbyPlayer, MatchConfig, Team } from '../shared/types';
import { FloodGuard } from './limits';
import { silent } from './log';
import { type Control, type LobbyOptions, PROTOCOL, type PlayerPatch, type StartOptions, control, readControl } from './protocol';
import { type Found, findMatch } from './rejoin';
import { MatchSession, type SessionDeps } from './session';
import { RoomGone, type Rooms, type Transport } from './transport';
import { CLASSES } from './wire';

export interface LobbyDeps extends SessionDeps {
  rooms: Rooms;
  /** Seed for the match. */
  newSeed(): number;
  /** Commit this game was built from. */
  build?: string;
  /** Resolves after this many ms on the clock of now(). */
  wait?(ms: number): Promise<void>;
}

const realWait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const NAME_LENGTH = 16;
const WELCOME_TIMEOUT_MS = 10_000;
/** A saved match is worth nothing this long after its clock must have run out. Hitches and changes of host make it run late. */
const SAVED_GRACE_MS = 10 * 60_000;
/** However fast players change their minds, the host sends the whole lobby to everyone no more often than this. */
const SHARE_EVERY_MS = 250;
const REMOVED = 'The host removed you from that room.';
/** A removed player gets this long to read why before its link closes. */
const GOODBYE_MS = 1000;
const HOST_ABSENT = 'The host is not in that room any more. Ask for a new code.';

const cleanName = (name: unknown): string => {
  // Control characters and runs of spaces have no place on a scoreboard.
  const text = typeof name === 'string' ? name.replace(/[\p{C}\s]+/gu, ' ').trim() : '';
  return [...text].slice(0, NAME_LENGTH).join('').trim() || 'Pilot';
};

/** Git shortens a commit to more characters in one clone than in another. */
const sameBuild = (a: string, b: string): boolean => a.startsWith(b) || b.startsWith(a);
/** For the log: this text comes from another machine. */
const cleanBuild = (build: string | undefined): string => (build !== undefined && /^[\w.-]{1,40}$/.test(build) ? build : 'unknown');

const onTeam = (players: readonly LobbyPlayer[], team: Team): number => players.filter((p) => p.team === team).length;

/** The players of a room under its rules. Only the host's copy decides. */
export class Roster {
  players: LobbyPlayer[] = [];

  /** Joins the smaller team. False when the room is full. */
  add(pilotId: string, name: unknown, isHost: boolean): boolean {
    if (this.players.length >= MAX_PLAYERS || this.players.some((p) => p.pilotId === pilotId)) return false;
    const team: Team = onTeam(this.players, 1) < onTeam(this.players, 0) ? 1 : 0;
    this.players = [...this.players, { pilotId, name: cleanName(name), team, cls: 'fighter', isHost, ready: false }];
    return true;
  }

  remove(pilotId: string): boolean {
    const before = this.players.length;
    this.players = this.players.filter((p) => p.pilotId !== pilotId);
    return this.players.length < before;
  }

  /** Applies what is allowed and skips the rest: patches come from other machines. */
  patch(pilotId: string, patch: PlayerPatch): boolean {
    const old = this.players.find((p) => p.pilotId === pilotId);
    if (!old || typeof patch !== 'object' || patch === null) return false;
    const next = { ...old };
    if (patch.name !== undefined) next.name = cleanName(patch.name);
    if (patch.cls !== undefined && CLASSES.includes(patch.cls)) next.cls = patch.cls;
    if (typeof patch.ready === 'boolean') next.ready = patch.ready;
    if ((patch.team === 0 || patch.team === 1) && patch.team !== old.team && onTeam(this.players, patch.team) < TEAM_SIZE) next.team = patch.team;
    this.players = this.players.map((p) => (p === old ? next : p));
    return true;
  }

  /** Every player but the host is ready. */
  get allReady(): boolean {
    return this.players.every((p) => p.isHost || p.ready);
  }
}

class NetLobby implements Lobby {
  private readonly roster = new Roster();
  private changeCbs: (() => void)[] = [];
  private startCbs: ((session: GameSession) => void)[] = [];
  private errorCbs: ((message: string) => void)[] = [];
  private session: GameSession | null = null;
  private error: string | null = null;
  private done = false;
  /** Client only: settles joinLobby(). */
  onWelcome: () => void = () => {};
  private picked: LobbyOptions | undefined;
  onRefused: (reason: string) => void = () => {};
  private readonly guard: FloodGuard;
  private readonly removed = new Set<string>();
  private lastShare = -Infinity;
  private shareDue = false;
  /** The next share also tells this machine's own UI. */
  private untold = false;

  constructor(
    readonly code: string,
    private readonly hostId: string,
    private readonly transport: Transport,
    private readonly deps: LobbyDeps,
  ) {
    this.guard = new FloodGuard(deps.now(), false);
    transport.listen({
      onJoin: (id) => {
        if (this.removed.has(id)) transport.disconnect(id);
      },
      onLeave: (id) => this.onLeave(id),
      onMessage: (id, data) => {
        if (this.done || this.removed.has(id)) return;
        if (this.isHost && !this.guard.allow(id, deps.now())) {
          this.deps.log?.(`peer ${id} sends far too much and is shut out`, true);
          this.kick(id);
          return;
        }
        const msg = readControl(data);
        if (msg) this.onControl(id, msg);
      },
    });
  }

  get selfId(): string {
    return this.transport.selfId;
  }
  get isHost(): boolean {
    return this.hostId === this.selfId;
  }
  get players(): readonly LobbyPlayer[] {
    return this.roster.players;
  }
  get allReady(): boolean {
    return this.roster.allReady;
  }
  get options(): LobbyOptions | undefined {
    return this.picked;
  }

  /** Host only: what the match will be, so the guests see it before the start. */
  setOptions(opts: LobbyOptions): void {
    if (!this.isHost || this.done) return;
    const same = this.picked && this.picked.mode === opts.mode && this.picked.durationSec === opts.durationSec
      && this.picked.botSkill === opts.botSkill && this.picked.killLimit === opts.killLimit;
    if (same) return;
    this.picked = { ...opts };
    this.changed(true, true);
  }

  onChange(cb: () => void): void {
    this.changeCbs.push(cb);
  }
  onStart(cb: (session: GameSession) => void): void {
    this.startCbs.push(cb);
    if (this.session) cb(this.session);
  }
  onError(cb: (message: string) => void): void {
    this.errorCbs.push(cb);
    if (this.error !== null) cb(this.error);
  }

  hostAdds(id: string, name: string): void {
    this.roster.add(id, name, id === this.selfId);
  }

  setSelf(patch: PlayerPatch): void {
    if (this.done) return;
    if (this.isHost) this.changed(this.roster.patch(this.selfId, patch), true);
    else this.transport.send(this.hostId, control({ t: 'set', patch }), true);
  }

  kick(pilotId: string): void {
    if (!this.isHost || this.done || pilotId === this.selfId || this.removed.has(pilotId)) return;
    this.removed.add(pilotId);
    this.transport.send(pilotId, control({ t: 'reject', reason: REMOVED }), true);
    this.transport.kick(pilotId);
    this.deps.log?.(`player ${pilotId} removed from the room`);
    this.changed(this.roster.remove(pilotId), true);
    void this.wait(GOODBYE_MS).then(() => this.transport.disconnect(pilotId));
  }

  start(opts: StartOptions): void {
    if (!this.isHost || this.done) return;
    // A player still waiting for its first lobby must get that before the start.
    if (this.shareDue) this.share();
    for (const id of this.removed) this.transport.disconnect(id);
    this.transport.lock();
    const order = this.players.map((p) => p.pilotId);
    const config: MatchConfig = {
      seed: this.deps.newSeed(),
      mode: opts.mode ?? 'fleet',
      players: this.players.map(({ pilotId, name, team, cls }) => ({ pilotId, name, team, cls })),
      durationSec: opts.durationSec,
      botSkill: opts.botSkill,
    };
    if (opts.killLimit !== undefined) config.killLimit = opts.killLimit;
    this.transport.send(null, control({ t: 'start', config, order }), true);
    this.begin(config, order);
  }

  /** Once the match has started this does nothing: the session owns the connection then. */
  leave(): void {
    // A match found again after the player had stopped waiting: nobody plays it.
    if (this.done && !(this.session && this.startCbs.length === 0)) return;
    this.done = true;
    this.transport.close();
  }

  /** Back in a running match. */
  resume({ config, order, seats }: Found): void {
    this.roster.players = config.players.map((p) => ({ ...p, isHost: p.pilotId === order[0], ready: true }));
    this.begin(config, order, seats);
  }

  private begin(config: MatchConfig, order: string[], seats?: Found['seats']): void {
    this.done = true;
    const { pass } = this.transport;
    saveMatch({ ...pass, until: Date.now() + config.durationSec * 1000 + SAVED_GRACE_MS });
    const session = new MatchSession(config, order, this.transport, { ...this.deps, onOver: () => forgetMatch(pass.id) }, seats);
    this.session = session;
    for (const cb of this.startCbs) cb(session);
  }

  /** own: this machine's player did it, so its UI must not wait. */
  private changed(yes: boolean, own = !this.isHost): void {
    if (!yes) return;
    if (own) for (const cb of this.changeCbs) cb();
    else this.untold = true;
    if (!this.isHost || this.shareDue) return;
    const wait = this.lastShare + SHARE_EVERY_MS - this.deps.now();
    if (wait <= 0) return this.share();
    this.shareDue = true;
    void this.wait(wait).then(() => {
      if (this.shareDue && !this.done) this.share();
    });
  }

  private share(): void {
    this.shareDue = false;
    this.lastShare = this.deps.now();
    const { players } = this.roster;
    this.transport.send(null, control(this.picked ? { t: 'lobby', players, options: this.picked } : { t: 'lobby', players }), true);
    if (!this.untold) return;
    this.untold = false;
    for (const cb of this.changeCbs) cb();
  }

  private wait(ms: number): Promise<void> {
    return (this.deps.wait ?? realWait)(ms);
  }

  private fail(message: string): void {
    if (this.done) return;
    this.done = true;
    this.transport.close();
    this.deps.log?.(`lobby failed: ${message}`);
    this.error = message;
    this.onRefused(message);
    for (const cb of this.errorCbs) cb(message);
  }

  private onLeave(id: string): void {
    if (this.done) return;
    if (this.isHost) this.changed(this.roster.remove(id));
    else if (id === this.hostId) this.fail('The host closed the room.');
  }

  private onControl(from: string, msg: Control): void {
    if (this.done) return;
    if (this.isHost) {
      if (msg.t === 'hello') this.greet(from, msg);
      else if (msg.t === 'set') this.changed(this.roster.patch(from, msg.patch));
      return;
    }
    if (from !== this.hostId) return;
    if (msg.t === 'lobby') {
      this.roster.players = msg.players;
      this.picked = msg.options;
      this.onWelcome();
      this.changed(true);
    } else if (msg.t === 'reject') {
      this.fail(msg.reason);
    } else if (msg.t === 'start' && msg.order[0] === this.hostId) {
      this.begin(msg.config, msg.order);
    }
  }

  private greet(from: string, msg: Extract<Control, { t: 'hello' }>): void {
    if (msg.protocol !== PROTOCOL) {
      this.transport.send(from, control({ t: 'reject', reason: 'You and the host have different versions of the game. Update both.' }), true);
      this.deps.log?.(`player ${from} refused: protocol ${msg.protocol}, ours ${PROTOCOL}`);
    } else if (this.roster.add(from, msg.name, false)) {
      const [theirs, ours] = [cleanBuild(msg.build), cleanBuild(this.deps.build)];
      if (sameBuild(theirs, ours)) this.deps.log?.(`player ${from} joined build=${theirs}`);
      else this.deps.log?.(`build mismatch: player ${from} has ${theirs}, this game is ${ours}`, true);
      this.changed(true);
    } else {
      this.transport.send(from, control({ t: 'reject', reason: 'That room is full.' }), true);
    }
  }
}

export async function hostLobby(playerName: string, deps: LobbyDeps): Promise<Lobby> {
  const { code, transport } = await deps.rooms.create();
  const lobby = new NetLobby(code, transport.selfId, transport, deps);
  lobby.hostAdds(transport.selfId, playerName);
  return lobby;
}

const bare = (code: string): string => code.toUpperCase().replace(/[^A-Z0-9]/g, '');

/** Takes back the seat this player holds in a running match. The lobby it returns has started already. */
async function rejoinMatch(saved: SavedMatch, deps: LobbyDeps): Promise<Lobby> {
  const log = deps.log ?? silent;
  let transport: Transport | undefined;
  try {
    log(`going back to a running match as ${saved.id}`);
    const room = await deps.rooms.rejoin(saved);
    transport = room.transport;
    const lobby = new NetLobby(room.code, room.hostId, transport, deps);
    await findMatch(transport, room.hostId, { now: deps.now, wait: deps.wait ?? realWait, log }, (found) => lobby.resume(found));
    return lobby;
  } catch (err) {
    log(`rejoin failed: ${err instanceof Error ? err.message : String(err)}`);
    if (err instanceof RoomGone) forgetMatch(saved.id);
    transport?.close();
    throw err;
  }
}

/** With the code of a match this player was thrown out of, it goes back to it. */
export async function joinLobby(typed: string, playerName: string, deps: LobbyDeps): Promise<Lobby> {
  const saved = savedMatch();
  if (saved && bare(saved.code) === bare(typed)) return rejoinMatch(saved, deps);
  const { code, hostId, transport } = await deps.rooms.join(typed);
  const lobby = new NetLobby(code, hostId, transport, deps);
  const welcome = new Promise<void>((resolve, reject) => {
    lobby.onWelcome = resolve;
    lobby.onRefused = (reason) => reject(new Error(reason));
  });
  // Awaited below; this keeps an early refusal from counting as unhandled.
  welcome.catch(() => {});
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    if (!transport.inRoom(hostId)) throw new Error(HOST_ABSENT);
    await transport.connect(hostId).catch((err: unknown) => {
      // The host may have left while we were calling.
      throw transport.inRoom(hostId) ? err : new Error(HOST_ABSENT);
    });
    transport.send(hostId, control({ t: 'hello', protocol: PROTOCOL, name: playerName, build: deps.build }), true);
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('The host does not answer. Try again.')), WELCOME_TIMEOUT_MS);
    });
    await Promise.race([welcome, late]);
    return lobby;
  } catch (err) {
    deps.log?.(`join failed: ${err instanceof Error ? err.message : String(err)}`);
    lobby.leave();
    throw err;
  } finally {
    clearTimeout(timer);
  }
}
