import { MAX_PLAYERS, TEAM_SIZE } from '../shared/constants';
import { type SavedMatch, forgetMatch, saveMatch, savedMatch } from '../shared/saved-match';
import type { GameSession, Lobby, LobbyPlayer, MatchConfig, PlayerSlot, Team } from '../shared/types';
import { FloodGuard } from './limits';
import { silent } from './log';
import { type Control, type LobbyOptions, PROTOCOL, type PlayerPatch, type StartOptions, control, readControl } from './protocol';
import { type Found, MATCH_OVER, findMatch } from './rejoin';
import { ALREADY_STARTED, MatchSession, type SessionDeps, lobbyHost } from './session';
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
/** After a match, how often a player asks whether the host is back in the lobby. */
const HELLO_EVERY_MS = 1000;
/** A newcomer is sent on to the real host at most this often. */
const MAX_HOPS = 3;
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
  /** Last Light: everybody flies for the host's side. What they flew for before, by pilot, while that is on. */
  private before: Map<string, Team> | null = null;

  /** Back to other modes, everybody gets the old side again. */
  setCoop(on: boolean): void {
    if (on === (this.before !== null)) return;
    const was = this.before;
    this.before = on ? new Map(this.players.map((p) => [p.pilotId, p.team])) : null;
    if (was) this.players = this.players.map((p) => ({ ...p, team: was.get(p.pilotId) ?? p.team }));
    this.gather();
  }

  /** More pilots than one side has seats: nobody is moved, and the match cannot start. */
  get crowded(): boolean {
    return this.before !== null && this.players.length > TEAM_SIZE;
  }

  private gather(): void {
    const host = this.players.find((p) => p.isHost);
    if (this.before && host && !this.crowded) this.players = this.players.map((p) => (p.team === host.team ? p : { ...p, team: host.team }));
  }

  /** No seat for one more. */
  get full(): boolean {
    return this.players.length >= (this.before ? TEAM_SIZE : MAX_PLAYERS);
  }

  /** Joins the smaller team. False when the room is full. */
  add(pilotId: string, name: unknown, isHost: boolean): boolean {
    if (this.full || this.players.some((p) => p.pilotId === pilotId)) return false;
    const team: Team = onTeam(this.players, 1) < onTeam(this.players, 0) ? 1 : 0;
    this.players = [...this.players, { pilotId, name: cleanName(name), team, cls: 'fighter', isHost, ready: false }];
    this.gather();
    return true;
  }

  remove(pilotId: string): boolean {
    const before = this.players.length;
    this.players = this.players.filter((p) => p.pilotId !== pilotId);
    this.gather();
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
    const sideOpen = this.before ? old.isHost && !this.crowded : onTeam(this.players, patch.team as Team) < TEAM_SIZE;
    if ((patch.team === 0 || patch.team === 1) && patch.team !== old.team && sideOpen) next.team = patch.team;
    this.players = this.players.map((p) => (p === old ? next : p));
    this.gather();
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
  /** Client only, in joinLobby(): another peer hosts this room now. */
  onElsewhere: (hostId: string) => void = () => {};
  /** After a match: name of the host who is not back yet. */
  waitingFor: string | null = null;
  private readonly guard: FloodGuard;
  private readonly removed = new Set<string>();
  private lastShare = -Infinity;
  private shareDue = false;
  /** The next share also tells this machine's own UI. */
  private untold = false;

  constructor(
    readonly code: string,
    private hostId: string,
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
    this.roster.setCoop(opts.mode === 'lastlight');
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

  /** In joinLobby(): who is taken for the host now. */
  callAt(hostId: string): void {
    this.hostId = hostId;
  }

  hostAdds(id: string, name: string): void {
    this.roster.add(id, name, id === this.selfId);
  }

  setSelf(patch: PlayerPatch): void {
    if (this.done) return;
    if (this.isHost || this.waitingFor !== null) this.changed(this.roster.patch(this.selfId, patch), true);
    else this.transport.send(this.hostId, control({ t: 'set', patch }), true);
  }

  kick(pilotId: string): void {
    if (!this.isHost || this.done || pilotId === this.selfId || this.removed.has(pilotId)) return;
    this.removed.add(pilotId);
    this.turnAway(pilotId, REMOVED);
    this.transport.kick(pilotId);
    this.deps.log?.(`player ${pilotId} removed from the room`);
    this.changed(this.roster.remove(pilotId), true);
  }

  private turnAway(id: string, reason: string): void {
    this.transport.send(id, control({ t: 'reject', reason }), true);
    void this.wait(GOODBYE_MS).then(() => this.transport.disconnect(id));
  }

  start(opts: StartOptions): void {
    if (!this.isHost || this.done) return;
    this.roster.setCoop(opts.mode === 'lastlight');
    if (this.roster.crowded) return;
    // A player still waiting for its first lobby must get that before the start.
    if (this.shareDue) this.share();
    for (const id of this.removed) this.transport.disconnect(id);
    // Still on the end screen of the last match, or a moment too late: no part of this one.
    for (const id of this.transport.peers) {
      if (this.transport.linked(id) && !this.players.some((p) => p.pilotId === id)) this.turnAway(id, ALREADY_STARTED);
    }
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

  /** After a match, in the room it was played in. */
  reopen(order: readonly string[], self: PlayerSlot, players: readonly PlayerSlot[]): void {
    this.roster.players = [{ ...self, isHost: false, ready: false }];
    void this.findHost(order, players);
  }

  private async findHost(order: readonly string[], players: readonly PlayerSlot[]): Promise<void> {
    do {
      const host = lobbyHost(order, this.transport);
      this.hostId = host;
      if (host === this.selfId) {
        this.waitingFor = null;
        this.roster.players = this.players.map((p) => ({ ...p, isHost: true, ready: false }));
        return this.changed(true, true);
      }
      const name = players.find((p) => p.pilotId === host)?.name ?? 'the host';
      const news = name !== this.waitingFor;
      this.waitingFor = name;
      if (news) this.changed(true);
      if (!this.transport.linked(host)) await this.transport.connect(host).catch(() => {});
      const me = this.players.find((p) => p.pilotId === this.selfId);
      if (me && this.seeking && this.transport.linked(host)) {
        const { name, team, cls } = me;
        this.transport.send(host, control({ t: 'hello', protocol: PROTOCOL, name, build: this.deps.build, patch: { team, cls } }), true);
      }
      await this.wait(HELLO_EVERY_MS);
    } while (this.seeking);
  }

  private get seeking(): boolean {
    return !this.done && this.waitingFor !== null;
  }

  private begin(config: MatchConfig, order: string[], seats?: Found['seats']): void {
    this.done = true;
    const { pass } = this.transport;
    saveMatch({ ...pass, until: Date.now() + config.durationSec * 1000 + SAVED_GRACE_MS });
    const session = new MatchSession(config, order, this.transport, {
      ...this.deps,
      onOver: () => forgetMatch(pass.id),
      reopen: (crew, self, players) => {
        const lobby = new NetLobby(this.code, this.selfId, this.transport, this.deps);
        lobby.reopen(crew, self, players);
        return lobby;
      },
    }, seats);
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
    else if (id === this.hostId && this.waitingFor === null) this.fail('The host closed the room.');
  }

  private onControl(from: string, msg: Control): void {
    if (this.done) return;
    if (this.isHost) {
      if (msg.t === 'hello') this.greet(from, msg);
      else if (msg.t === 'set') this.changed(this.roster.patch(from, msg.patch));
      // Thrown out of a match that ended meanwhile.
      else if (msg.t === 'back') this.transport.send(from, control({ t: 'reject', reason: MATCH_OVER }), true);
      return;
    }
    if (from !== this.hostId) {
      if (msg.t === 'hello' || msg.t === 'back') this.transport.send(from, control({ t: 'host', id: this.hostId }), true);
      return;
    }
    if (msg.t === 'lobby') {
      // Sent to all before the host has read our hello.
      if (!msg.players.some((p) => p.pilotId === this.selfId)) return;
      const mine = this.waitingFor === null ? undefined : this.players[0];
      this.roster.players = msg.players;
      this.picked = msg.options;
      this.waitingFor = null;
      this.onWelcome();
      this.changed(true);
      // What the player changed between our hello and now.
      if (mine) this.setSelf({ name: mine.name, team: mine.team, cls: mine.cls, ready: mine.ready });
    } else if (msg.t === 'host') {
      this.onElsewhere(msg.id);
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
    } else if (this.players.some((p) => p.pilotId === from)) {
      this.changed(true);
    } else if (this.roster.add(from, msg.name, false)) {
      if (msg.patch) this.roster.patch(from, msg.patch);
      const [theirs, ours] = [cleanBuild(msg.build), cleanBuild(this.deps.build)];
      if (sameBuild(theirs, ours)) this.deps.log?.(`player ${from} joined build=${theirs}`);
      else this.deps.log?.(`build mismatch: player ${from} has ${theirs}, this game is ${ours}`, true);
      this.changed(true);
    } else {
      this.transport.send(from, control({ t: 'reject', reason: this.picked?.mode === 'lastlight' ? `That room plays Last Light and has its ${TEAM_SIZE} pilots.` : 'That room is full.' }), true);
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
  if (saved && bare(saved.code) === bare(typed)) {
    try {
      return await rejoinMatch(saved, deps);
    } catch (err) {
      // The others may be back in the lobby: come in as anyone else.
      if (!(err instanceof Error && err.message === MATCH_OVER) || err instanceof RoomGone) throw err;
      forgetMatch(saved.id);
    }
  }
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
    const call = async (id: string | undefined): Promise<void> => {
      if (id === undefined || !transport.inRoom(id)) throw new Error(HOST_ABSENT);
      lobby.callAt(id);
      await transport.connect(id).catch((err: unknown) => {
        // The host may have left while we were calling.
        throw transport.inRoom(id) ? err : new Error(HOST_ABSENT);
      });
      transport.send(id, control({ t: 'hello', protocol: PROTOCOL, name: playerName, build: deps.build }), true);
    };
    let hops = 0;
    lobby.onElsewhere = (id) => {
      if (hops++ < MAX_HOPS) call(id).catch((err: Error) => lobby.onRefused(err.message));
    };
    // Who opened the room may have left since; then anyone in it knows who hosts.
    await call(transport.inRoom(hostId) ? hostId : transport.peers[0]);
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
    lobby.onElsewhere = () => {};
    clearTimeout(timer);
  }
}
