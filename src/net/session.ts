import type { FrameResult, GameMode, GameSession, InputCmd, MatchConfig, PlayerSlot, Sim, WorldState } from '../shared/types';
import { ClientCore } from './client';
import { HostCore } from './host';
import { type Control, KIND, control, packet, readControl, readInputs } from './protocol';
import { seatsOf } from './snapshot';
import type { Transport, TransportListener } from './transport';
import { Reader } from './wire';

export interface SessionDeps {
  createSim(config: MatchConfig): Sim;
  /** Milliseconds, only ever compared with itself. */
  now(): number;
}

/** A host that stays silent this long is lost, even if its link looks open. */
const HOST_SILENCE_MS = 3000;
/** Shorter when the signaling server has also seen it go. */
const HOST_GONE_MS = 1000;
/** The new host waits this long for the others before bots take their seats. */
const GATHER_MS = 6000;
/** How long to try one peer as the new host before trying the next. */
const CANDIDATE_MS = 12000;
const REJOIN_EVERY_MS = 500;
/** A window that draws no frames this long runs its match from network traffic instead. */
const HIDDEN_AFTER_MS = 100;

const RESUMING = { text: 'Host left, resuming', fatal: false } as const;
const LOST = { text: 'Connection lost', fatal: true } as const;

const noNetwork = (): void => {};

/** What is being played, for the HUD of a player who did not pick it. */
function matchOf(config: MatchConfig): { mode: GameMode; killLimit?: number } {
  const mode = config.mode ?? 'fleet';
  return config.killLimit === undefined ? { mode } : { mode, killLimit: config.killLimit };
}

export function createOfflineSession(config: MatchConfig, deps: Pick<SessionDeps, 'createSim'>): GameSession {
  const sim = deps.createSim(config);
  const host = new HostCore(sim, null, new Map(), config.players[0]?.pilotId ?? '', noNetwork);
  return {
    role: 'offline',
    match: matchOf(config),
    get localShipId() {
      return host.localShipId;
    },
    pingMs: 0,
    update(sec, input) {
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
  | { name: 'host'; core: HostCore; gather: { until: number; missing: Set<string>; oldHost: string; met: boolean } | null }
  /** Asking `candidate` to take us in. */
  | { name: 'moving'; core: ClientCore; oldHost: string; candidate: string; until: number; nextTry: number; hostAlive: boolean }
  | { name: 'lost' };

/** One online match on this machine, as host or client, through any number of host changes. */
export class MatchSession implements GameSession, TransportListener {
  private stage: Stage;
  /** First state of the match: what snapshots leave out, and where every player started. */
  private readonly template: WorldState;
  private readonly homes = new Map<string, { shipId: number; slot: PlayerSlot }>();
  private lastFrame: FrameResult;
  private heardHost: number;
  private lastRun: number;
  private hidden = false;
  /** Peers that asked us to host before we knew the old host was gone. */
  private readonly early = new Set<string>();
  private disposed = false;
  /** The host's bot brains as last heard. */
  private bots: unknown;

  /** order: peer ids in join order, the host first. */
  constructor(
    private readonly config: MatchConfig,
    private order: string[],
    private readonly transport: Transport,
    private readonly deps: SessionDeps,
  ) {
    const sim = deps.createSim(config);
    this.template = sim.snapshot();
    for (const slot of config.players) {
      const shipId = sim.shipIdForPilot(slot.pilotId);
      if (shipId !== null) this.homes.set(slot.pilotId, { shipId, slot });
    }
    this.heardHost = this.lastRun = deps.now();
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
      const own = this.homes.get(transport.selfId)?.shipId ?? null;
      this.stage = { name: 'client', core: new ClientCore(sim, this.template, own, this.sendToAll, deps.now), hostId };
    }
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
  get notice(): { text: string; fatal: boolean } | null {
    if (this.stage.name === 'lost') return LOST;
    return this.stage.name === 'moving' || (this.stage.name === 'host' && this.stage.gather) ? RESUMING : null;
  }

  update(sec: number, input: InputCmd): FrameResult {
    if (this.disposed) return { state: this.lastFrame.state, events: [] };
    this.watch();
    const { stage } = this;
    const now = this.deps.now();
    if (stage.name === 'client') {
      this.lastFrame = stage.core.update(sec, input);
    } else if (stage.name === 'host' && !stage.gather) {
      stage.core.latch.frame(input);
      // After a spell without frames, runHidden() has already played most of the gap.
      stage.core.advance(this.hidden ? (now - this.lastRun) / 1000 : sec);
      this.lastFrame = stage.core.frame();
    } else {
      this.lastFrame = { state: this.lastFrame.state, events: [] };
    }
    this.hidden = false;
    this.lastRun = now;
    return this.lastFrame;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.transport.close();
  }

  // -------------------------------------------------------------- transport

  onJoin(): void {
    // A link alone means nothing: a player counts once it asks to rejoin.
  }

  onLeave(peerId: string): void {
    if (this.disposed) return;
    this.early.delete(peerId);
    const { stage } = this;
    if (stage.name === 'host') {
      if (this.order.includes(peerId) && !stage.gather) this.playerLeft(stage.core, peerId);
    } else if (stage.name === 'client' && peerId === stage.hostId) {
      this.hostLost();
    }
  }

  onMessage(peerId: string, data: Uint8Array): void {
    if (this.disposed) return;
    try {
      if (data[0] === KIND.control) {
        const msg = readControl(data);
        if (msg) this.onControl(peerId, msg);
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
    if (data[0] === KIND.snapshot) stage.core.onSnapshot(data.subarray(1));
    else if (data[0] === KIND.events) stage.core.onEvents(body);
    else if (data[0] === KIND.pong) stage.core.onPong(body.uint(4));
  }

  private onControl(peerId: string, msg: Control): void {
    const { stage } = this;
    if (msg.t === 'rejoin') return this.onRejoin(peerId);
    if (msg.t === 'roster' && stage.name === 'client' && peerId === stage.hostId) {
      this.order = msg.order;
      stage.core.setSeats(msg.seats);
    } else if (msg.t === 'minds' && stage.name === 'client' && peerId === stage.hostId) {
      this.bots = msg.bots;
    } else if (msg.t === 'host-alive' && stage.name === 'moving' && peerId === stage.candidate) {
      stage.hostAlive = true;
    } else if (msg.t === 'resume' && stage.name === 'moving' && peerId === stage.candidate) {
      this.order = msg.order;
      stage.core.follow(msg.tick, msg.seats);
      this.heardHost = this.deps.now();
      this.stage = { name: 'client', core: stage.core, hostId: peerId };
    }
  }

  // --------------------------------------------------------- host duties

  private readonly sendToAll = (to: string | null, data: Uint8Array<ArrayBuffer>, reliable: boolean): void => {
    // A client talks only to its host, though links to former candidates may still be open.
    const { stage } = this;
    this.transport.send(stage.name === 'client' ? stage.hostId : to, data, reliable);
  };

  private newHost(sim: Sim, latch?: ClientCore['latch']): HostCore {
    return new HostCore(sim, this.template, this.homes, this.transport.selfId, this.sendToAll, latch);
  }

  private playerLeft(core: HostCore, peerId: string): void {
    core.removePlayer(peerId);
    this.order = this.order.filter((id) => id !== peerId);
    core.sendRoster(this.order);
  }

  /** Browsers stop drawing hidden windows. Client packets still arrive, so they keep the match running. */
  private runHidden(): void {
    const { stage } = this;
    const now = this.deps.now();
    if (stage.name !== 'host' || stage.gather || now - this.lastRun < (this.hidden ? 1 : HIDDEN_AFTER_MS)) return;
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
    if (stage.name === 'client') {
      const silent = now - this.heardHost;
      if (silent > HOST_SILENCE_MS || (silent > HOST_GONE_MS && this.transport.online && !this.transport.inRoom(stage.hostId))) this.hostLost();
    } else if (stage.name === 'moving') {
      if (now >= stage.until) this.nextCandidate();
      else if (now >= stage.nextTry && this.transport.linked(stage.candidate)) {
        stage.nextTry = now + REJOIN_EVERY_MS;
        this.transport.send(stage.candidate, control({ t: 'rejoin' }), true);
      }
    } else if (stage.name === 'host' && stage.gather) {
      const { missing, until } = stage.gather;
      for (const id of missing) if (this.transport.online && !this.transport.inRoom(id)) missing.delete(id);
      if (missing.size === 0 || now >= until) this.resume();
    }
  }

  private hostLost(): void {
    const { stage } = this;
    if (stage.name !== 'client') return;
    this.order = this.order.filter((id) => id !== stage.hostId);
    this.transport.disconnect(stage.hostId);
    // On the end screen there is nothing left to share: let it run out locally.
    if (stage.core.latest.phase === 'ended') this.order = [this.transport.selfId];
    this.appoint(stage.core, stage.hostId);
  }

  private nextCandidate(): void {
    const { stage } = this;
    if (stage.name !== 'moving') return;
    // The others still play with the old host: only our link to it broke.
    if (stage.hostAlive) return this.giveUp();
    this.transport.disconnect(stage.candidate);
    this.order = this.order.filter((id) => id !== stage.candidate);
    this.appoint(stage.core, stage.oldHost);
  }

  /** The first peer still on the list takes over. Every client has the same list. */
  private appoint(core: ClientCore, oldHost: string): void {
    const candidate = this.order[0];
    const now = this.deps.now();
    if (candidate === undefined) return this.giveUp();
    if (candidate === this.transport.selfId) return this.takeOver(core, oldHost);
    this.stage = { name: 'moving', core, oldHost, candidate, until: now + CANDIDATE_MS, nextTry: now, hostAlive: false };
    if (!this.transport.linked(candidate)) {
      this.transport.connect(candidate).catch(() => {
        const s = this.stage;
        if (!this.disposed && s.name === 'moving' && s.candidate === candidate) this.nextCandidate();
      });
    }
  }

  private takeOver(core: ClientCore, oldHost: string): void {
    const sim = this.deps.createSim(this.config);
    sim.restore({ ...core.latest, bots: this.bots });
    const host = this.newHost(sim, core.latch);
    for (const s of sim.state.ships) if (s.pilotId !== null && !this.order.includes(s.pilotId)) host.removePlayer(s.pilotId);
    const missing = new Set(this.order.filter((id) => id !== this.transport.selfId));
    this.stage = { name: 'host', core: host, gather: { until: this.deps.now() + GATHER_MS, missing, oldHost, met: false } };
    for (const id of this.early) this.onRejoin(id);
    this.early.clear();
    this.watch();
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
      stage.gather.missing.delete(peerId);
      stage.gather.met = true;
      if (!this.order.includes(peerId)) this.order.push(peerId);
      return;
    }
    // Late, but welcome: the bot in its ship gives the seat back.
    if (stage.core.addClient(peerId)) {
      if (!this.order.includes(peerId)) this.order.push(peerId);
      this.sendResume(peerId, stage.core);
      stage.core.sendRoster(this.order);
    }
  }

  private resume(): void {
    const { stage } = this;
    if (stage.name !== 'host' || !stage.gather) return;
    const { oldHost, met, missing } = stage.gather;
    // Nobody came although they should have, and the old host is still signed in
    // or we are cut off ourselves: it is our connection that broke, not theirs.
    if (!met && (!this.transport.online || this.transport.inRoom(oldHost)) && missing.size > 0) return this.giveUp();
    this.order = this.order.filter((id) => id === this.transport.selfId || this.transport.linked(id));
    for (const { pilotId } of this.config.players) if (!this.order.includes(pilotId)) stage.core.removePlayer(pilotId);
    stage.gather = null;
    const others = this.order.filter((id) => id !== this.transport.selfId);
    // Seat everyone first: each resume message carries the whole seat list.
    for (const id of others) stage.core.addClient(id);
    for (const id of others) this.sendResume(id, stage.core);
    this.lastRun = this.deps.now();
  }

  private sendResume(peerId: string, core: HostCore): void {
    const { state } = core.sim;
    this.transport.send(peerId, control({ t: 'resume', tick: state.tick, order: this.order, seats: seatsOf(state) }), true);
  }

  private giveUp(): void {
    this.stage = { name: 'lost' };
    this.transport.close();
  }
}
