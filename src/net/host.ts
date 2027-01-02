import { SNAPSHOT_RATE, TICK_DT, TICK_RATE } from '../shared/constants';
import type { FrameResult, InputCmd, PlayerSlot, Sim, SimEvent, WorldState } from '../shared/types';
import { type TimedEvent, writeEvents } from './events';
import { KIND, control, framed, minds, packet } from './protocol';
import { SnapshotEncoder, seatsOf } from './snapshot';
import { InputLatch, Smoother } from './view';

export type Send = (to: string | null, data: Uint8Array<ArrayBuffer>, reliable: boolean) => void;

const TICKS_PER_SNAPSHOT = Math.round(TICK_RATE / SNAPSHOT_RATE);
/** Only a takeover needs the bot brains, and bots carry on well from slightly old ones. */
const TICKS_PER_MINDS = 2 * TICK_RATE;
/** Most time one call may simulate; a longer hitch slows the match instead of jumping it. */
const MAX_CATCH_UP = 0.25;
/** Events kept for a host whose window is hidden. */
const MAX_LOCAL_EVENTS = 256;

/** Keep a tap when the input that carried it is skipped. */
function keepTaps(skipped: InputCmd, next: InputCmd): InputCmd {
  return {
    ...next,
    evade: next.evade || skipped.evade,
    cycleTarget: next.cycleTarget || skipped.cycleTarget,
    flare: next.flare || skipped.flare,
    fireSecondary: next.fireSecondary || skipped.fireSecondary,
  };
}

/**
 * One client's inputs on their way into the sim, one per tick. Packets repeat
 * inputs and come late or out of order; a queue that stays long is delay, so it
 * is shortened one input at a time.
 */
export class InputQueue {
  private waiting: InputCmd[] = [];
  private taken = -1;
  private slack = Infinity;
  private ticks = 0;

  push(cmds: readonly InputCmd[]): void {
    for (const c of cmds) {
      if (c.seq <= this.taken || this.waiting.some((w) => w.seq === c.seq)) continue;
      this.waiting.push(c);
    }
    this.waiting.sort((a, b) => a.seq - b.seq);
    while (this.waiting.length > 12) this.skip();
  }

  /** Undefined when nothing arrived in time: the ship then flies on its last input. */
  take(): InputCmd | undefined {
    const cmd = this.waiting.shift();
    if (cmd) this.taken = cmd.seq;
    this.slack = Math.min(this.slack, this.waiting.length);
    if (++this.ticks >= TICK_RATE) {
      if (this.slack >= 2) this.skip();
      this.ticks = 0;
      this.slack = Infinity;
    }
    return cmd;
  }

  private skip(): void {
    const [a, b] = this.waiting;
    if (!a || !b) return;
    this.waiting.splice(0, 2, keepTaps(a, b));
  }
}

/** Runs the only real sim of a match, for this player and every linked client. */
export class HostCore {
  readonly pingMs = 0;
  readonly latch: InputLatch;
  private readonly smoother = new Smoother();
  private encoder: SnapshotEncoder | null = null;
  private readonly clients = new Map<string, InputQueue>();
  private readonly given = new Map<number, InputCmd>();
  private outbox: TimedEvent[] = [];
  private batch = 0;
  /** A seat changed hands or its ship a life: the brains sent last are wrong for it. */
  private mindsDue = false;
  private localA: SimEvent[] = [];
  private localB: SimEvent[] = [];
  private useA = true;
  private acc = 0;

  /**
   * template: first state of the match (null for offline matches). homes: the ship each player started in,
   * so one who comes back gets it again.
   */
  constructor(
    readonly sim: Sim,
    private readonly template: WorldState | null,
    private readonly homes: ReadonlyMap<string, { shipId: number; slot: PlayerSlot }>,
    private readonly selfId: string,
    private readonly send: Send,
    latch = new InputLatch(),
  ) {
    this.latch = latch;
    if (template) {
      this.encoder = new SnapshotEncoder(template);
      this.encoder.observe(sim.state);
    }
  }

  get localShipId(): number | null {
    return this.sim.shipIdForPilot(this.selfId);
  }

  /** flying: false leaves the ship to a bot until setFlying(). */
  addClient(peerId: string, flying = true): boolean {
    const home = this.homes.get(peerId);
    if (!home || this.clients.has(peerId)) return false;
    this.clients.set(peerId, new InputQueue());
    if (flying) this.setFlying(peerId, true);
    if (!this.encoder) {
      this.encoder = new SnapshotEncoder(this.template ?? this.sim.snapshot());
      this.encoder.observe(this.sim.state);
    }
    this.encoder.resend();
    this.mindsDue = true;
    return true;
  }

  /** The player is gone: a bot takes the ship. */
  removePlayer(peerId: string): void {
    this.clients.delete(peerId);
    this.setFlying(peerId, false);
  }

  /** Who has the controls of this player's ship: the player or a bot. */
  setFlying(peerId: string, on: boolean): void {
    const home = this.homes.get(peerId);
    const shipId = this.sim.shipIdForPilot(peerId);
    if (on && home && shipId === null) this.sim.setPilot(home.shipId, home.slot);
    if (!on && shipId !== null) this.sim.setPilot(shipId, null);
    this.mindsDue = true;
  }

  takeInputs(peerId: string, cmds: readonly InputCmd[]): void {
    this.clients.get(peerId)?.push(cmds);
  }

  sendRoster(order: string[]): void {
    this.send(null, control({ t: 'roster', order, seats: seatsOf(this.sim.state) }), true);
  }

  advance(sec: number): void {
    this.acc = Math.min(this.acc + sec, MAX_CATCH_UP);
    while (this.acc >= TICK_DT) {
      this.acc -= TICK_DT;
      this.tick();
    }
  }

  /** What to draw now, with the events since the last call. */
  frame(): FrameResult {
    const events = this.useA ? this.localA : this.localB;
    this.useA = !this.useA;
    (this.useA ? this.localA : this.localB).length = 0;
    return { state: this.smoother.world(this.sim.state, this.acc / TICK_DT), events };
  }

  private tick(): void {
    const { sim } = this;
    const given = this.given;
    given.clear();
    const own = this.localShipId;
    const cmd = this.latch.tick();
    if (own !== null) given.set(own, cmd);
    for (const [peerId, queue] of this.clients) {
      const shipId = sim.shipIdForPilot(peerId);
      const next = queue.take();
      if (shipId !== null && next) given.set(shipId, next);
    }
    this.smoother.capture(sim.state);
    const events = sim.step(given);
    const local = this.useA ? this.localA : this.localB;
    for (let i = 0; i < events.length; i++) local.push(events[i]!);
    if (local.length > MAX_LOCAL_EVENTS) local.splice(0, local.length - MAX_LOCAL_EVENTS);
    if (this.clients.size === 0 || !this.encoder) return;

    this.encoder.observe(sim.state);
    const { tick } = sim.state;
    for (let i = 0; i < events.length; i++) {
      this.outbox.push({ tick, event: events[i]! });
      const { type } = events[i]!;
      // phase: the stats of a finished match go out at once.
      if (type === 'spawn' || type === 'phase') this.mindsDue = true;
    }
    if (sim.state.bots !== undefined && (this.mindsDue || tick % TICKS_PER_MINDS === 0)) {
      this.mindsDue = false;
      this.send(null, minds(sim.state.bots, sim.state.stats), true);
    }
    if (tick % TICKS_PER_SNAPSHOT !== 0) return;
    if (this.outbox.length > 0) {
      const list = this.outbox;
      this.outbox = [];
      this.send(null, packet(KIND.events, (o) => writeEvents(o, ++this.batch, list)), true);
    }
    this.send(null, framed(KIND.snapshot, this.encoder.encode(sim.state)), false);
  }
}
