import { TICK_DT, TICK_RATE } from '../shared/constants';
import type { FrameResult, InputCmd, ProjectileState, Quat, ShipState, Sim, ShipStats, SimEvent, Vec3, WorldState } from '../shared/types';
import { type TimedEvent, readEvents } from './events';
import type { Send } from './host';
import { along, conj, dist, lerp3, mul, nlerp } from './math';
import { KIND, inputs, packet } from './protocol';
import { type Seat, SnapshotDecoder } from './snapshot';
import { InputLatch, Smoother } from './view';
import { type Reader, asSent } from './wire';

/** Other ships are drawn this far behind the newest snapshot, so one lost snapshot shows no gap. */
const INTERP_TICKS = 0.1 * TICK_RATE;
/** With no newer snapshot, ships coast this long before they stop. */
const COAST_TICKS = 0.25 * TICK_RATE;
/** Unconfirmed inputs kept for replay. */
const MAX_PENDING = TICK_RATE;
/** Inputs per packet: enough to cover several lost packets in a row. */
const INPUT_REPEATS = 6;
const PING_EVERY = 0.5;
/** A correction this large is a respawn or a crash: show it at once. */
const SNAP_DISTANCE = 60;
/** How fast a small correction is worked off, per second. */
const EASE = 12;
/** Ids for shots drawn from prediction, clear of every sim id. */
const LOCAL_SHOT_ID = 1_000_000;
/** Hours of play above the lasers. */
const LOCAL_FLARE_ID = 3_000_000;

const NO_TURN: Quat = [0, 0, 0, 1];

/** Ship fields where the host's word counts, not the prediction. */
type Ruled = 'hull' | 'hullMax' | 'shield' | 'shieldMax' | 'alive' | 'respawnIn' | 'kills' | 'deaths' | 'cls' | 'name' | 'pilotId';
const ruled = (s: ShipState): Pick<ShipState, Ruled> => ({
  hull: s.hull,
  hullMax: s.hullMax,
  shield: s.shield,
  shieldMax: s.shieldMax,
  alive: s.alive,
  respawnIn: s.respawnIn,
  kills: s.kills,
  deaths: s.deaths,
  cls: s.cls,
  name: s.name,
  pilotId: s.pilotId,
});

/**
 * Plays a match hosted by another peer. The own ship runs ahead on local input
 * (restore the snapshot, replay what the host has not confirmed); everything
 * else is drawn a little in the past, between two snapshots.
 */
export class ClientCore {
  pingMs = 0;
  remoteDelaySec = 0;
  /** Newest full state from the host: what a takeover resumes from. */
  latest: WorldState;
  readonly latch = new InputLatch();
  /** As last heard from the host. */
  stats: ShipStats[] | undefined;

  private readonly smoother = new Smoother();
  private readonly predInput = new Map<number, InputCmd>();
  private decoder: SnapshotDecoder;
  private history: WorldState[] = [];
  private pending: InputCmd[] = [];
  private events: TimedEvent[] = [];
  private foretold: SimEvent[] = [];
  private lastBatch = 0;
  private acc = 0;
  private sincePing = PING_EVERY;
  /** Host tick being drawn, or null before the first snapshot. */
  private renderTick: number | null = null;
  private sinceSnapshot = 0;
  private errPos: Vec3 = [0, 0, 0];
  private errRot: Quat = NO_TURN;

  /** sim is private to prediction; it must be fresh from the match config. */
  constructor(
    private readonly sim: Sim,
    private readonly template: WorldState,
    readonly localShipId: number | null,
    private readonly send: Send,
    private readonly now: () => number,
  ) {
    this.decoder = new SnapshotDecoder(template);
    this.latest = template;
  }

  /** Another host carries on from this tick: forget what the old one said after it. */
  follow(resumeTick: number, seats: readonly Seat[]): void {
    this.decoder = new SnapshotDecoder(this.template);
    this.setSeats(seats);
    this.history = [];
    this.pending = [];
    this.foretold = [];
    this.events = this.events.filter((e) => e.tick <= resumeTick);
    this.lastBatch = 0;
    this.renderTick = null;
    this.errPos = [0, 0, 0];
    this.errRot = NO_TURN;
  }

  setSeats(seats: readonly Seat[]): void {
    this.decoder.setRoster(seats);
  }

  onEvents(i: Reader): void {
    const { seq, list } = readEvents(i);
    if (seq <= this.lastBatch) return;
    this.lastBatch = seq;
    for (const e of list) if (!this.isForetold(e.event)) this.events.push(e);
  }

  onPong(sentAt: number): void {
    const rtt = Math.max(0, (Math.floor(this.now()) % 2 ** 32) - sentAt);
    this.pingMs = this.pingMs === 0 ? rtt : this.pingMs + (rtt - this.pingMs) * 0.25;
  }

  onSnapshot(bytes: Uint8Array): void {
    const state = this.decoder.decode(bytes);
    if (!state) return;
    const first = this.renderTick === null;
    this.latest = state;
    this.history.push(state);
    while (this.history.length > 2 && this.history[1]!.tick < state.tick - TICK_RATE) this.history.shift();
    this.sinceSnapshot = 0;
    if (first) this.renderTick = state.tick - INTERP_TICKS;
    this.reconcile(state, first);
  }

  /** input: null while the match loads here. Nothing is flown then, but the host still hears pings. */
  update(sec: number, input: InputCmd | null): FrameResult {
    if (input) {
      this.latch.frame(input);
      this.acc = Math.min(this.acc + sec, 0.25);
    }
    let ticked = false;
    while (this.acc >= TICK_DT) {
      this.acc -= TICK_DT;
      this.tick();
      ticked = true;
    }
    if (ticked) this.send(null, inputs(this.pending.slice(-INPUT_REPEATS)), false);
    this.sincePing += sec;
    if (this.sincePing >= PING_EVERY) {
      this.sincePing = 0;
      this.send(null, packet(KIND.ping, (o) => o.uint(Math.floor(this.now()) % 2 ** 32, 4)), false);
    }
    const ease = Math.exp(-EASE * sec);
    this.errPos[0] *= ease;
    this.errPos[1] *= ease;
    this.errPos[2] *= ease;
    this.errRot = nlerp(NO_TURN, this.errRot, ease);
    this.moveClock(sec);
    return { state: this.compose(), events: this.dueEvents() };
  }

  // -------------------------------------------------------------- own ship

  private tick(): void {
    const cmd = asSent(this.latch.tick());
    this.pending.push(cmd);
    if (this.pending.length > MAX_PENDING) this.pending.shift();
    if (this.renderTick === null) return;
    for (const e of this.predict(cmd)) if (this.isForetold(e)) this.foretold.push(e);
  }

  private predict(cmd: InputCmd): SimEvent[] {
    this.smoother.capture(this.sim.state);
    this.predInput.clear();
    if (this.localShipId !== null) this.predInput.set(this.localShipId, cmd);
    return this.sim.step(this.predInput);
  }

  /** Own shots, flares and rolls are shown the moment the button goes down, so the host's copy is dropped. */
  private isForetold(e: SimEvent): boolean {
    if (this.localShipId === null) return false;
    return (e.type === 'fire' && e.kind === 'laser' && e.ownerId === this.localShipId) || ((e.type === 'evade' || e.type === 'flare') && e.shipId === this.localShipId);
  }

  private reconcile(state: WorldState, first: boolean): void {
    const shown = first ? null : this.ownPose();
    const wasAlive = this.predicted()?.alive;
    const own = state.ships.find((s) => s.id === this.localShipId);
    const flown = own?.lastInput?.seq ?? 0;
    this.pending = this.pending.filter((c) => c.seq > flown);
    this.sim.restore(this.forPrediction(state));
    if (this.pending.length === 0) this.smoother.capture(this.sim.state);
    for (const cmd of this.pending) this.predict(cmd);

    this.errPos = [0, 0, 0];
    this.errRot = NO_TURN;
    const now = this.ownPose();
    if (!shown || !now || wasAlive !== own?.alive || dist(shown.pos, now.pos) > SNAP_DISTANCE) return;
    this.errPos = [shown.pos[0] - now.pos[0], shown.pos[1] - now.pos[1], shown.pos[2] - now.pos[2]];
    this.errRot = mul(shown.rot, conj(now.rot));
  }

  /**
   * The snapshot, cut down to what bears on the own ship. Bots become pilots
   * without input, so replays do not run their brains, and nobody else shoots:
   * damage is the host's to deal.
   */
  private forPrediction(state: WorldState): WorldState {
    return {
      ...state,
      ships: state.ships.map((s) => (s.pilotId === null ? { ...s, pilotId: `#${s.id}` } : s)),
      projectiles: state.projectiles.filter((p) => this.isOwnShot(p)),
      capitals: state.capitals.map((c) => ({ ...c, hardpoints: c.hardpoints.map((h) => ({ ...h, cooldown: 1e6 })) })),
    };
  }

  private predicted(): ShipState | undefined {
    return this.sim.state.ships.find((s) => s.id === this.localShipId);
  }

  private ownPose(): ShipState | undefined {
    const s = this.predicted();
    if (!s) return undefined;
    const drawn = this.smoother.ship(s, this.acc / TICK_DT);
    const e = this.errPos;
    return { ...drawn, pos: [drawn.pos[0] + e[0], drawn.pos[1] + e[1], drawn.pos[2] + e[2]], rot: mul(this.errRot, drawn.rot) };
  }

  /** Shots that leave the ship the moment the button goes down. */
  private isOwnShot(p: ProjectileState): boolean {
    return (p.kind === 'laser' || p.kind === 'flare') && p.ownerId === this.localShipId;
  }

  // ------------------------------------------------------------ everyone else

  private moveClock(sec: number): void {
    if (this.renderTick === null) return;
    const ticks = sec * TICK_RATE;
    this.sinceSnapshot += ticks;
    const goal = this.latest.tick + Math.min(this.sinceSnapshot, COAST_TICKS) - INTERP_TICKS;
    const off = goal - (this.renderTick + ticks);
    // Speed up or slow down a little to follow the host; jump only when far off.
    if (Math.abs(off) > TICK_RATE / 2) this.renderTick = goal;
    else this.renderTick += ticks * (1 + Math.max(-0.2, Math.min(0.2, off * 0.05)));
    const delay = Math.max(0, (this.latest.tick + this.pending.length - this.renderTick) * TICK_DT);
    this.remoteDelaySec += (delay - this.remoteDelaySec) * Math.min(1, sec * 4);
  }

  private compose(): WorldState {
    const at = this.renderTick;
    if (at === null) return this.latest;
    let n = this.history.length - 1;
    while (n > 0 && this.history[n]!.tick > at) n--;
    const from = this.history[n]!;
    const to = this.history[n + 1];
    const own = this.ownPose();
    const ships = from.ships.map((a) => {
      if (a.id === this.localShipId && own) {
        const rule = this.latest.ships.find((s) => s.id === a.id);
        return rule ? { ...own, ...ruled(rule) } : own;
      }
      return { ...a, ...place(a, to?.ships.find((s) => s.id === a.id), from.tick, to?.tick, at) };
    });
    const alpha = this.acc / TICK_DT;
    const seq = this.pending.at(-1)?.seq ?? 0;
    return {
      ...this.latest,
      stats: this.stats,
      capitals: from.capitals,
      ships,
      projectiles: [
        ...this.decoder.shotsAt(at).filter((p) => !this.isOwnShot(p)),
        ...this.sim.state.projectiles.filter((p) => this.isOwnShot(p)).map((p) => ({ ...this.smoother.shot(p, alpha), id: localShotId(p, seq) })),
      ],
    };
  }

  /** Events wait until the drawn past catches up with them, except those that happen to this ship. */
  private dueEvents(): SimEvent[] {
    const out = this.foretold;
    this.foretold = [];
    const at = this.renderTick;
    const later: TimedEvent[] = [];
    for (const e of this.events) {
      if ((at !== null && e.tick <= at) || this.strikesSelf(e.event)) out.push(e.event);
      else later.push(e);
    }
    this.events = later;
    return out;
  }

  private strikesSelf(e: SimEvent): boolean {
    const me = this.localShipId;
    if (me === null) return false;
    switch (e.type) {
      case 'hit':
        return e.targetId === me;
      case 'kill':
        return e.victimId === me;
      case 'explode':
        return e.what === 'ship' && e.id === me;
      case 'spawn':
      case 'scrape':
      case 'lock':
        return e.shipId === me;
      case 'phase':
        return true;
      default:
        return false;
    }
  }
}

/** Where to draw another ship at host tick `at`. */
function place(a: ShipState, b: ShipState | undefined, ta: number, tb: number | undefined, at: number): Partial<ShipState> {
  if (!b || tb === undefined) {
    return a.alive ? { pos: along(a.pos, a.vel, Math.max(0, Math.min(at - ta, COAST_TICKS)) * TICK_DT) } : {};
  }
  // Died, respawned or thrown across the map: do not draw a streak between the two places.
  if (a.alive !== b.alive || dist(a.pos, b.pos) > 40 + 600 * (tb - ta) * TICK_DT) return {};
  const t = Math.max(0, Math.min(1, (at - ta) / (tb - ta)));
  return { pos: lerp3(a.pos, b.pos, t), rot: nlerp(a.rot, b.rot, t), vel: lerp3(a.vel, b.vel, t) };
}

/** A replay may number a shot anew. The input tick it burns out on stays the same, and no two lasers of a ship, or two flares, end on one tick. */
function localShotId(p: ProjectileState, seq: number): number {
  return (p.kind === 'flare' ? LOCAL_FLARE_ID : LOCAL_SHOT_ID) + (p.life === undefined ? p.id : Math.round(seq + p.life * TICK_RATE));
}
