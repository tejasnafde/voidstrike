import type { FrameResult, GameMode, GameSession, InputCmd, LoadingState, Lobby, MatchConfig, PlayerSlot, Sim, WorldState } from '../shared/types';
import { checkedBrains } from './brains';
import { ClientCore } from './client';
import { HostCore } from './host';
import { FloodGuard } from './limits';
import { LOADING_MS, crewOf, shouldStart } from './loading';
import { type Log, seconds, silent as noLog } from './log';
import { type Control, KIND, PROTOCOL, control, packet, readControl, readInputs } from './protocol';
import { MATCH_OVER } from './rejoin';
import { type Seat, seatsOf } from './snapshot';
import type { Transport, TransportListener } from './transport';
import { Reader } from './wire';

export interface SessionDeps {
  createSim(config: MatchConfig): Sim;
  /** Milliseconds, only ever compared with itself. */
  now(): number;
  log?: Log;
  /** This peer has no more business in the match: it ended, or the player left. A lost connection is not that. */
  onOver?(): void;
  /** Opens the lobby of this room again. order: who may host it, the likeliest first. */
  reopen?(order: readonly string[], self: PlayerSlot, players: readonly PlayerSlot[]): Lobby;
}

export const ALREADY_STARTED = 'That match has already started.';

/** A host that stays silent this long is lost, even if its link looks open. */
const HOST_SILENCE_MS = 3000;
/** Until the first snapshot: a slow machine may build its shaders for many seconds before its first match frame. */
const FIRST_SNAPSHOT_MS = 15000;
/** This program itself stood still for longer than this: that time says nothing about the others. */
const STALL_MS = 1000;
/** Shorter when the signaling server has also seen it go. */
const HOST_GONE_MS = 1000;
/** The new host waits this long for the others before bots take their seats. */
const GATHER_MS = 6000;
/** How long to try one peer as the new host before trying the next. */
const CANDIDATE_MS = 12000;
/** A host that is still signed in to the room gets this long to take us back before anyone else is asked. */
const HOST_RETRY_MS = 5000;
const REJOIN_EVERY_MS = 500;
/** One request to start from nothing costs the host a whole match message, so repeats wait. */
const BACK_EVERY_MS = 1500;
/** How often a new host tells the old one that the match went on without it. */
const TELL_EVERY_MS = 2000;
const STATS_EVERY_MS = 10_000;
/** A window that draws no frames this long runs its match from network traffic instead. */
const HIDDEN_AFTER_MS = 100;

const RESUMING = { text: 'Host left, resuming', fatal: false } as const;
const RECONNECTING = { text: 'Connection interrupted, reconnecting', fatal: false } as const;
const LOST = { text: 'Connection lost', fatal: true } as const;

/** After a match the lobby belongs to the first of these who is still in the room. All of them have the same list. */
export const lobbyHost = (order: readonly string[], room: Pick<Transport, 'selfId' | 'inRoom' | 'linked'>): string =>
  order.find((id) => id === room.selfId || room.inRoom(id) || room.linked(id)) ?? room.selfId;

const noNetwork = (): void => {};

/** What is being played, for the HUD of a player who did not pick it. */
function matchOf(config: MatchConfig): { mode: GameMode; killLimit?: number } {
  const mode = config.mode ?? 'fleet';
  return config.killLimit === undefined ? { mode } : { mode, killLimit: config.killLimit };
}

export function createOfflineSession(config: MatchConfig, deps: Pick<SessionDeps, 'createSim'>): GameSession {
  const sim = deps.createSim(config);
  const selfId = config.players[0]?.pilotId ?? '';
  const host = new HostCore(sim, null, new Map(), selfId, noNetwork);
  let ready = false;
  return {
    role: 'offline',
    match: matchOf(config),
    get localShipId() {
      return host.localShipId;
    },
    pingMs: 0,
    get loading() {
      // No clock: there is nobody else to keep waiting.
      return ready ? null : { rejoin: false, mode: config.mode ?? 'fleet', left: null, crew: crewOf(sim.state, [selfId], new Set(), selfId) };
    },
    markReady() {
      ready = true;
    },
    update(sec, input) {
      if (!ready) return host.frame();
      host.latch.frame(input);
      host.advance(sec);
      return host.frame();
    },
    dispose() {},
  };
}

type Stage =
  | { name: 'client'; core: ClientCore; hostId: string }
  /** resumeAt is set while a new host waits for the others: the match stands still. */
  | { name: 'host'; core: HostCore; gather: { until: number; missing: Set<string>; before: string[]; met: boolean } | null }
  | Moving
  | { name: 'lost' };

/** Asking `candidate` to take us in. */
interface Moving {
  name: 'moving';
  core: ClientCore;
  /** The old host, then every candidate that did not answer. */
  before: string[];
  candidate: string;
  until: number;
  nextTry: number;
  dialing: boolean;
  hostAlive: boolean;
}

const asksOldHost = (stage: Moving): boolean => stage.candidate === stage.before[0];

/** One online match on this machine, as host or client, through any number of host changes. */
export class MatchSession implements GameSession, TransportListener {
  private stage: Stage;
  /** First state of the match: what snapshots leave out, and where every player started. */
  private readonly template: WorldState;
  private readonly homes = new Map<string, { shipId: number; slot: PlayerSlot }>();
  private lastFrame: FrameResult;
  private heardHost: number;
  private lastRun: number;
  private lastWatch: number;
  private readonly startedAt: number;
  private gotSnapshot = false;
  /** The sim runs. Until then the host holds it at its first tick. */
  private begun = false;
  private readonly startBy: number;
  /** Who has the match loaded. The host tells everyone, so whoever takes over knows. */
  private ready = new Set<string>();
  private readonly rejoined: boolean;
  private sawDamage = false;
  private hidden = false;
  /** Peers that asked us to host before we knew the old host was gone. */
  private readonly early = new Set<string>();
  /** Peers whose game was restarted: they know nothing of the match, so they can neither host it nor go on by themselves. */
  private readonly blank = new Set<string>();
  private readonly servedBack = new Map<string, number>();
  /** Hosts we took over from. One that was only cut off still plays, alone. */
  private strayed = new Set<string>();
  private nextTell = 0;
  private readonly guard: FloodGuard;
  /** Peers that flooded this host. They stay out for the rest of the match. */
  private readonly barred = new Set<string>();
  private over = false;
  private disposed = false;
  /** Everyone who was still in the match when it ended, the host first, once the host has left the end screen. */
  private crew: string[] | null = null;
  /** The host's bot brains as last heard. */
  private bots: unknown;
  private readonly log: Log;
  private nextStats: number;
  /** Since the last line of numbers: snapshots received, or sent by a host. */
  private snapshots = 0;
  private largest = 0;

  /** order: peer ids in join order, the host first. seats: who flies what, when the match is already running. */
  constructor(
    private readonly config: MatchConfig,
    private order: string[],
    private readonly transport: Transport,
    private readonly deps: SessionDeps,
    seats?: readonly Seat[],
  ) {
    this.log = deps.log ?? noLog;
    this.guard = new FloodGuard(deps.now());
    this.nextStats = deps.now() + STATS_EVERY_MS;
    const sim = deps.createSim(config);
    this.template = sim.snapshot();
    for (const slot of config.players) {
      const shipId = sim.shipIdForPilot(slot.pilotId);
      if (shipId !== null) this.homes.set(slot.pilotId, { shipId, slot });
    }
    this.startedAt = this.heardHost = this.lastRun = this.lastWatch = deps.now();
    this.startBy = this.startedAt + LOADING_MS;
    this.rejoined = seats !== undefined;
    this.lastFrame = { state: this.template, events: [] };
    const hostId = order[0] ?? transport.selfId;
    if (hostId === transport.selfId) {
      const core = this.newHost(sim);
      for (const peerId of order) {
        if (peerId === hostId) continue;
        if (transport.linked(peerId)) core.addClient(peerId);
        else core.removePlayer(peerId);
      }
      this.stage = { name: 'host', core, gather: null };
    } else {
      const core = this.newClient(sim);
      if (seats) core.setSeats(seats);
      this.stage = { name: 'client', core, hostId };
    }
    this.log(`match start stage=${this.stage.name} self=${transport.selfId} host=${hostId} players=${order.length}`);
    transport.listen(this);
  }

  get match(): { mode: GameMode; killLimit?: number } {
    return matchOf(this.config);
  }
  get role(): 'host' | 'client' {
    return this.stage.name === 'host' ? 'host' : 'client';
  }
  get localShipId(): number | null {
    return this.stage.name === 'lost' ? null : this.stage.core.localShipId;
  }
  get pingMs(): number {
    return this.stage.name === 'client' ? Math.round(this.stage.core.pingMs) : 0;
  }
  get remoteDelaySec(): number {
    return this.stage.name === 'client' ? this.stage.core.remoteDelaySec : 0;
  }
  get loading(): LoadingState | null {
    const { selfId } = this.transport;
    if (this.stage.name === 'lost' || (this.begun && this.ready.has(selfId))) return null;
    return {
      rejoin: this.rejoined,
      mode: this.config.mode ?? 'fleet',
      left: this.begun || this.rejoined ? null : Math.max(0, this.startBy - this.deps.now()) / 1000,
      crew: crewOf(this.template, this.order, this.ready, selfId),
    };
  }
  get notice(): { text: string; fatal: boolean } | null {
    if (this.stage.name === 'lost') return LOST;
    if (this.stage.name === 'moving') return asksOldHost(this.stage) ? RECONNECTING : RESUMING;
    return this.stage.name === 'host' && this.stage.gather ? RESUMING : null;
  }

  markReady(): void {
    const { selfId } = this.transport;
    if (this.disposed || this.ready.has(selfId)) return;
    this.log(`match loaded after=${seconds(this.deps.now() - this.startedAt)}`);
    if (this.stage.name === 'host') return this.onReady(selfId);
    this.ready.add(selfId);
    // While another host is sought, the one who takes us in is told then.
    if (this.stage.name === 'client') this.tellReady(this.stage.hostId);
  }

  update(sec: number, input: InputCmd): FrameResult {
    if (this.disposed) return { state: this.lastFrame.state, events: [] };
    this.watch();
    const { stage } = this;
    const now = this.deps.now();
    this.guard.tick(now);
    if (stage.name === 'client') {
      this.lastFrame = stage.core.update(sec, this.begun && this.ready.has(this.transport.selfId) ? input : null);
    } else if (stage.name === 'host' && !stage.gather && this.begun) {
      stage.core.latch.frame(input);
      // After a spell without frames, runHidden() has already played most of the gap.
      stage.core.advance(this.hidden ? (now - this.lastRun) / 1000 : sec);
      this.lastFrame = stage.core.frame();
    } else {
      this.lastFrame = { state: this.lastFrame.state, events: [] };
    }
    this.hidden = false;
    this.lastRun = now;
    if (this.lastFrame.state.phase === 'ended') this.finish();
    return this.lastFrame;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.log(`match left stage=${this.stage.name}`);
    if (this.stage.name !== 'lost') this.finish();
    this.transport.close();
  }

  backToLobby(): Lobby | null {
    const { selfId } = this.transport;
    const home = this.homes.get(selfId);
    if (this.disposed || this.stage.name === 'lost' || !home || !this.deps.reopen) return null;
    this.disposed = true;
    this.finish();
    this.log('back to the lobby');
    // The transport goes on to the lobby.
    return this.deps.reopen(this.crew ?? this.order, home.slot, this.config.players);
  }

  private finish(): void {
    if (this.over) return;
    this.over = true;
    this.deps.onOver?.();
  }

  // -------------------------------------------------------------- transport

  onJoin(peerId: string): void {
    // A link alone means nothing: a player counts once it asks to rejoin.
    if (this.barred.has(peerId)) this.transport.disconnect(peerId);
  }

  onLeave(peerId: string): void {
    if (this.disposed) return;
    this.early.delete(peerId);
    const { stage } = this;
    if (stage.name === 'host') {
      if (this.order.includes(peerId) && !stage.gather) this.playerLeft(stage.core, peerId);
    } else if (stage.name === 'client' && peerId === stage.hostId) {
      this.hostLost('link closed');
    }
  }

  onMessage(peerId: string, data: Uint8Array): void {
    if (this.disposed || this.barred.has(peerId)) return;
    if (this.stage.name === 'host' && !this.guard.allow(peerId, this.deps.now())) return this.bar(peerId);
    try {
      if (data[0] === KIND.control) {
        const msg = readControl(data);
        if (msg) this.onControl(peerId, msg);
        else if (!this.sawDamage) {
          // Once is enough: the next ones may come in thousands.
          this.sawDamage = true;
          this.log(`damaged control message from ${peerId} dropped`, true);
        }
      } else {
        this.onPacket(peerId, data);
      }
    } catch (err) {
      // A cut or hostile packet costs only itself. Anything else is a bug.
      if (!(err instanceof RangeError || err instanceof SyntaxError)) throw err;
    }
    this.watch();
    this.runHidden();
  }

  private onPacket(peerId: string, data: Uint8Array): void {
    const { stage } = this;
    const body = new Reader(data.subarray(1));
    if (data[0] === KIND.ping) {
      this.transport.send(peerId, packet(KIND.pong, (o) => o.uint(body.uint(4), 4)), false);
      return;
    }
    if (stage.name === 'host') {
      if (data[0] === KIND.inputs) stage.core.takeInputs(peerId, readInputs(body));
      return;
    }
    if (stage.name !== 'client' || peerId !== stage.hostId) return;
    this.heardHost = this.deps.now();
    if (data[0] === KIND.snapshot) {
      if (!this.gotSnapshot) this.log(`first snapshot after=${seconds(this.deps.now() - this.startedAt)} size=${data.length}B`);
      this.gotSnapshot = this.begun = true;
      this.count(data);
      stage.core.onSnapshot(data.subarray(1));
    } else if (data[0] === KIND.events) stage.core.onEvents(body);
    else if (data[0] === KIND.pong) stage.core.onPong(body.uint(4));
  }

  private onControl(peerId: string, msg: Control): void {
    const { stage } = this;
    if (msg.t === 'rejoin') return this.onRejoin(peerId);
    if (msg.t === 'back') return this.onBack(peerId, msg.protocol);
    if (msg.t === 'hello') return this.onHello(peerId);
    if (msg.t === 'moved') return this.onMoved(peerId);
    if (msg.t === 'ready') return this.onReady(peerId);
    if (msg.t === 'roster' && stage.name === 'client' && peerId === stage.hostId) {
      this.order = msg.order;
      stage.core.setSeats(msg.seats);
    } else if (msg.t === 'loading' && stage.name === 'client' && peerId === stage.hostId) {
      const self = this.ready.has(this.transport.selfId);
      this.ready = new Set(msg.ready);
      // The host may not have heard ours yet, and only this machine knows when it is not true.
      if (self) this.ready.add(this.transport.selfId);
      else this.ready.delete(this.transport.selfId);
    } else if (msg.t === 'minds' && stage.name === 'client' && peerId === stage.hostId) {
      this.bots = msg.bots;
      stage.core.stats = msg.stats;
    } else if (msg.t === 'host-alive' && stage.name === 'moving' && peerId === stage.candidate) {
      stage.hostAlive = true;
    } else if (msg.t === 'resume' && stage.name === 'moving' && peerId === stage.candidate) {
      this.order = msg.order;
      stage.core.follow(msg.tick, msg.seats);
      this.heardHost = this.deps.now();
      this.blank.clear();
      this.go({ name: 'client', core: stage.core, hostId: peerId });
      if (this.ready.has(this.transport.selfId)) this.tellReady(peerId);
    }
  }

  // --------------------------------------------------------- host duties

  private tellReady(hostId: string): void {
    this.transport.send(hostId, control({ t: 'ready' }), true);
  }

  private shareReady(): void {
    this.transport.send(null, control({ t: 'loading', ready: [...this.ready].filter((id) => this.order.includes(id)) }), true);
  }

  private onReady(peerId: string): void {
    const { stage } = this;
    if (stage.name !== 'host' || !this.order.includes(peerId)) return;
    const known = this.ready.has(peerId);
    this.ready.add(peerId);
    if (!stage.gather && stage.core.sim.shipIdForPilot(peerId) === null) {
      stage.core.setFlying(peerId, true);
      stage.core.sendRoster(this.order);
    }
    if (!known) this.shareReady();
  }

  /** Everyone is ready, or has had time enough. Bots fly for those who still load. */
  private begin(core: HostCore): void {
    const late = this.order.filter((id) => !this.ready.has(id));
    this.log(`match begins after=${seconds(this.deps.now() - this.startedAt)} still loading=${late.length}`);
    this.begun = true;
    this.lastRun = this.deps.now();
    for (const id of late) core.setFlying(id, false);
    if (late.length > 0) core.sendRoster(this.order);
  }

  private readonly sendToAll = (to: string | null, data: Uint8Array<ArrayBuffer>, reliable: boolean): void => {
    // A client talks only to its host, though links to former candidates may still be open.
    const { stage } = this;
    if (data[0] === KIND.snapshot) this.count(data);
    this.transport.send(stage.name === 'client' ? stage.hostId : to, data, reliable);
  };

  private count(snapshot: Uint8Array): void {
    this.snapshots++;
    if (snapshot.length > this.largest) this.largest = snapshot.length;
  }

  private go(stage: Stage): void {
    const was = this.stage.name;
    this.stage = stage;
    let more = '';
    if (stage.name === 'client') more = ` host=${stage.hostId}`;
    else if (stage.name === 'moving') more = ` ask=${stage.candidate}${asksOldHost(stage) ? ' (same host)' : ''} for=${seconds(stage.until - this.deps.now())}`;
    else if (stage.name === 'host' && stage.gather) more = ` waiting=${stage.gather.missing.size}`;
    this.log(`stage ${was} -> ${stage.name}${more}`);
  }

  private stats(now: number): void {
    this.nextStats = now + STATS_EVERY_MS;
    const { stage } = this;
    if (stage.name === 'client' || stage.name === 'host') {
      const what = stage.name === 'client' ? `ping=${this.pingMs}ms received` : 'sent';
      this.log(`stat ${stage.name} ${what}=${this.snapshots} largest=${this.largest}B waiting=${this.transport.waitingBytes}B`);
    }
    this.snapshots = this.largest = 0;
  }

  private newHost(sim: Sim, latch?: ClientCore['latch']): HostCore {
    return new HostCore(sim, this.template, this.homes, this.transport.selfId, this.sendToAll, latch);
  }

  private newClient(sim: Sim): ClientCore {
    const own = this.homes.get(this.transport.selfId)?.shipId ?? null;
    return new ClientCore(sim, this.template, own, this.sendToAll, this.deps.now);
  }

  private bar(peerId: string): void {
    this.log(`peer ${peerId} sends far too much and is shut out`, true);
    this.barred.add(peerId);
    this.transport.disconnect(peerId);
    // Not every transport reports a link that we closed ourselves.
    if (this.stage.name === 'host' && !this.stage.gather && this.order.includes(peerId)) this.playerLeft(this.stage.core, peerId);
  }

  private playerLeft(core: HostCore, peerId: string): void {
    this.log(`player ${peerId} left, a bot flies on`);
    core.removePlayer(peerId);
    this.order = this.order.filter((id) => id !== peerId);
    core.sendRoster(this.order);
  }

  /** Browsers stop drawing hidden windows. Client packets still arrive, so they keep the match running. */
  private runHidden(): void {
    const { stage } = this;
    const now = this.deps.now();
    if (stage.name !== 'host' || stage.gather || !this.begun || now - this.lastRun < (this.hidden ? 1 : HIDDEN_AFTER_MS)) return;
    if (!this.hidden) stage.core.latch.release();
    this.hidden = true;
    stage.core.advance((now - this.lastRun) / 1000);
    this.lastRun = now;
  }

  // ------------------------------------------------------ change of host

  /** Everything that depends on time passing. Runs on every frame and every packet. */
  private watch(): void {
    const { stage } = this;
    const now = this.deps.now();
    const stalled = now - this.lastWatch;
    this.lastWatch = now;
    if (now >= this.nextStats) this.stats(now);
    if (stalled > STALL_MS) {
      this.log(`stood still for ${seconds(stalled)}`);
      // What arrived meanwhile may still wait to be read, so every clock starts from here.
      this.heardHost = now;
      if (stage.name === 'moving') stage.until += stalled;
      else if (stage.name === 'host' && stage.gather) stage.gather.until += stalled;
    }
    if (stage.name === 'client') {
      const silent = now - this.heardHost;
      if (silent > (this.gotSnapshot ? HOST_SILENCE_MS : FIRST_SNAPSHOT_MS)) this.hostLost(this.gotSnapshot ? 'silence' : 'no first snapshot');
      else if (silent > HOST_GONE_MS && this.transport.online && !this.transport.inRoom(stage.hostId)) this.hostLost('left the room');
    } else if (stage.name === 'moving') {
      const { candidate } = stage;
      const linked = this.transport.linked(candidate);
      // A link can close before the signaling server reports that the host left for good.
      const left = asksOldHost(stage) && !linked && this.transport.online && !this.transport.inRoom(candidate);
      if (now >= stage.until || left) this.nextCandidate();
      else if (now >= stage.nextTry && linked) {
        stage.nextTry = now + REJOIN_EVERY_MS;
        this.transport.send(candidate, control({ t: 'rejoin' }), true);
      } else if (now >= stage.nextTry && asksOldHost(stage) && !stage.dialing) this.dial(stage);
    } else if (stage.name === 'host' && stage.gather) {
      const { missing, until } = stage.gather;
      for (const id of missing) if (this.transport.online && !this.transport.inRoom(id)) missing.delete(id);
      if (missing.size === 0 || now >= until) this.resume();
    } else if (stage.name === 'host' && !this.begun) {
      const humans = this.order.filter((id) => id === this.transport.selfId || this.transport.linked(id));
      if (shouldStart(humans, this.ready, this.startBy - now)) this.begin(stage.core);
    } else if (stage.name === 'host' && this.strayed.size > 0 && now >= this.nextTell) {
      this.nextTell = now + TELL_EVERY_MS;
      this.tellStrayed(stage.core);
    }
  }

  private hostLost(rule: string): void {
    const { stage } = this;
    if (stage.name !== 'client') return;
    const { core, hostId } = stage;
    const { online } = this.transport;
    const ended = core.latest.phase === 'ended';
    if (ended) this.crew = this.order;
    this.log(`host lost rule="${rule}" silent=${Math.round(this.deps.now() - this.heardHost)}ms host=${hostId} inRoom=${this.transport.inRoom(hostId)} signal=${online ? 'online' : 'offline'}`);
    this.order = this.order.filter((id) => id !== hostId);
    // A restarted host waits on this link for whoever takes over, and after the match the lobby needs it.
    if (!this.blank.has(hostId) && !ended) this.transport.disconnect(hostId);
    if (ended) {
      // On the end screen there is nothing left to share: let it run out locally.
      this.order = [this.transport.selfId];
      this.takeOver(core, []);
    } else if (this.blank.has(hostId)) {
      this.appoint(core, [hostId]);
    } else if (this.transport.inRoom(hostId)) {
      // Most likely only the link broke. Taking over now would split the match in two.
      this.ask(core, hostId, [hostId], HOST_RETRY_MS);
    } else {
      this.appoint(core, [hostId]);
    }
  }

  private nextCandidate(): void {
    const { stage } = this;
    if (stage.name !== 'moving') return;
    // The others still play with the old host: only our link to it broke.
    if (this.blank.has(stage.candidate)) this.log(`${stage.candidate} was restarted and cannot host`);
    else if (stage.hostAlive) return this.giveUp();
    else this.transport.disconnect(stage.candidate);
    this.order = this.order.filter((id) => id !== stage.candidate);
    this.appoint(stage.core, asksOldHost(stage) ? stage.before : [...stage.before, stage.candidate]);
  }

  /** The first peer still on the list takes over. Every client has the same list. */
  private appoint(core: ClientCore, before: string[]): void {
    const candidate = this.order[0];
    if (candidate === undefined) return this.giveUp();
    if (candidate === this.transport.selfId) return this.takeOver(core, before);
    this.ask(core, candidate, before, CANDIDATE_MS);
  }

  private ask(core: ClientCore, candidate: string, before: string[], ms: number): void {
    const now = this.deps.now();
    const stage: Moving = { name: 'moving', core, before, candidate, until: now + ms, nextTry: now, dialing: false, hostAlive: false };
    this.go(stage);
    if (!this.transport.linked(candidate)) this.dial(stage);
  }

  private dial(stage: Moving): void {
    stage.dialing = true;
    this.transport.connect(stage.candidate).then(
      () => {
        stage.dialing = false;
      },
      () => {
        stage.dialing = false;
        if (this.disposed || this.stage !== stage) return;
        // The old host gets its full time: a call into a broken network fails early.
        if (asksOldHost(stage)) stage.nextTry = this.deps.now() + REJOIN_EVERY_MS;
        else this.nextCandidate();
      },
    );
  }

  private takeOver(core: ClientCore, before: string[]): void {
    const sim = this.deps.createSim(this.config);
    const bots = checkedBrains(this.bots);
    if (this.bots !== undefined && bots === undefined) this.log('bot brains from the old host are damaged, bots start afresh', true);
    sim.restore({ ...core.latest, bots, stats: core.stats });
    const host = this.newHost(sim, core.latch);
    for (const s of sim.state.ships) if (s.pilotId !== null && !this.order.includes(s.pilotId)) host.removePlayer(s.pilotId);
    const missing = new Set(this.order.filter((id) => id !== this.transport.selfId));
    this.go({ name: 'host', core: host, gather: { until: this.deps.now() + GATHER_MS, missing, before, met: false } });
    for (const id of this.early) this.onRejoin(id);
    this.early.clear();
    this.watch();
  }

  /** A player looks for the lobby of this room. */
  private onHello(peerId: string): void {
    if (this.lastFrame.state.phase === 'ended') {
      // Back from this match already: it asks again until the host is there too.
      if (this.homes.has(peerId)) return;
      const host = lobbyHost(this.crew ?? this.order, this.transport);
      if (host !== this.transport.selfId) return this.transport.send(peerId, control({ t: 'host', id: host }), true);
    }
    this.transport.send(peerId, control({ t: 'reject', reason: ALREADY_STARTED }), true);
  }

  /** A restarted peer looks for the match. */
  private onBack(peerId: string, protocol: number): void {
    const { stage } = this;
    if (!this.homes.has(peerId) && stage.name === 'host') this.transport.send(peerId, control({ t: 'reject', reason: MATCH_OVER }), true);
    if (!this.homes.has(peerId) || stage.name === 'lost') return;
    if (protocol !== PROTOCOL) {
      this.log(`player ${peerId} refused: protocol ${protocol}, ours ${PROTOCOL}`);
      this.transport.send(peerId, control({ t: 'reject', reason: 'You and the host have different versions of the game. Update both.' }), true);
      return;
    }
    if (stage.name === 'host') {
      const now = this.deps.now();
      if (stage.gather) {
        this.blank.add(peerId);
        this.ready.delete(peerId);
        this.arrived(stage.gather, peerId);
      } else if (now - (this.servedBack.get(peerId) ?? -Infinity) >= BACK_EVERY_MS) {
        this.servedBack.set(peerId, now);
        // It loads everything again, and a bot flies until it says that it is done.
        this.ready.delete(peerId);
        // Its old link may still look open from here.
        stage.core.removePlayer(peerId);
        this.seat(stage.core, peerId, true);
      }
      return;
    }
    const host = stage.name === 'client' ? stage.hostId : stage.candidate;
    if (peerId === host) {
      this.blank.add(peerId);
      if (stage.name === 'client') this.hostLost('restarted');
      else this.nextCandidate();
    } else if (stage.name === 'client' && this.deps.now() - this.heardHost < HOST_GONE_MS) {
      this.transport.send(peerId, control({ t: 'host', id: stage.hostId }), true);
    }
  }

  /** The others went on with another host while this one was cut off. */
  private onMoved(peerId: string): void {
    const { stage } = this;
    // Only a host that plays with bots alone gives up its match for that.
    if (stage.name !== 'host' || stage.gather || this.order.length > 1 || !this.homes.has(peerId) || stage.core.sim.state.phase === 'ended') return;
    this.log(`the match went on at ${peerId}, going there`);
    const core = this.newClient(this.deps.createSim(this.config));
    core.latest = stage.core.sim.snapshot();
    this.ask(core, peerId, [peerId], HOST_RETRY_MS);
  }

  private tellStrayed(core: HostCore): void {
    if (core.sim.state.phase === 'ended') this.strayed.clear();
    for (const id of this.strayed) {
      if (this.order.includes(id)) this.strayed.delete(id);
      else if (!this.transport.online || !this.transport.inRoom(id)) continue;
      else if (this.transport.linked(id)) this.transport.send(id, control({ t: 'moved' }), true);
      else {
        // One call at a time: it can take many seconds to fail.
        this.strayed.delete(id);
        const again = (): void => void this.strayed.add(id);
        this.transport.connect(id).then(again, again);
      }
    }
  }

  private arrived(gather: { missing: Set<string>; met: boolean }, peerId: string): void {
    gather.missing.delete(peerId);
    gather.met = true;
    if (!this.order.includes(peerId)) this.order.push(peerId);
  }

  private onRejoin(peerId: string): void {
    const { stage } = this;
    if (!this.homes.has(peerId)) return;
    if (stage.name !== 'host') {
      this.early.add(peerId);
      if (stage.name === 'client' && this.deps.now() - this.heardHost < HOST_GONE_MS) this.transport.send(peerId, control({ t: 'host-alive' }), true);
      return;
    }
    if (stage.gather) {
      this.arrived(stage.gather, peerId);
      return;
    }
    this.seat(stage.core, peerId, false);
  }

  /** Late, but welcome: the bot in its ship gives the seat back. */
  private seat(core: HostCore, peerId: string, blank: boolean): void {
    if (!core.addClient(peerId, this.ready.has(peerId))) return;
    this.log(`player ${peerId} is back${blank ? ' after a restart' : ''}`);
    if (!this.order.includes(peerId)) this.order.push(peerId);
    if (blank) this.sendMatch(peerId, core);
    else this.sendResume(peerId, core);
    core.sendRoster(this.order);
    if (blank) this.shareReady();
  }

  private resume(): void {
    const { stage } = this;
    if (stage.name !== 'host' || !stage.gather) return;
    const { before, met } = stage.gather;
    // Nobody came, and we are cut off ourselves or someone who should host instead
    // of us is still signed in: the match goes on there, not here with bots only.
    if (!met && before.length > 0 && (!this.transport.online || before.some((id) => this.transport.inRoom(id) && !this.blank.has(id)))) return this.giveUp();
    this.order = this.order.filter((id) => id === this.transport.selfId || this.transport.linked(id));
    for (const { pilotId } of this.config.players) if (!this.order.includes(pilotId)) stage.core.removePlayer(pilotId);
    stage.gather = null;
    const others = this.order.filter((id) => id !== this.transport.selfId);
    // Seat everyone first: each resume message carries the whole seat list.
    for (const id of others) stage.core.addClient(id, this.ready.has(id));
    // Loaded just as the old host went: it never gave us the ship.
    if (this.ready.has(this.transport.selfId)) stage.core.setFlying(this.transport.selfId, true);
    for (const id of others) {
      if (this.blank.has(id)) this.sendMatch(id, stage.core);
      else this.sendResume(id, stage.core);
    }
    this.shareReady();
    this.strayed = new Set(before.filter((id) => !this.blank.has(id)));
    this.blank.clear();
    this.lastRun = this.deps.now();
    this.log(`match goes on as host tick=${stage.core.sim.state.tick} players=${this.order.length}`);
  }

  private sendResume(peerId: string, core: HostCore): void {
    const { state } = core.sim;
    this.transport.send(peerId, control({ t: 'resume', tick: state.tick, order: this.order, seats: seatsOf(state) }), true);
  }

  private sendMatch(peerId: string, core: HostCore): void {
    this.transport.send(peerId, control({ t: 'match', config: this.config, order: this.order, seats: seatsOf(core.sim.state) }), true);
  }

  private giveUp(): void {
    this.go({ name: 'lost' });
    this.transport.close();
  }
}
