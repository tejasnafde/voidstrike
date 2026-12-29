import { RoomGone, type RoomPass, type Rooms, type Transport, type TransportListener } from './transport';

// An in-memory network on a clock that only moves when advance() is called, so
// a test sees the same latency, jitter and loss on every run.

export interface LinkQuality {
  /** One way, in ms. */
  latency: number;
  /** Up to this many ms more, at random per packet. */
  jitter: number;
  /** 0..1 chance that a packet is lost. Reliable data is sent again and comes late. */
  loss: number;
  /** 0..1 chance that an unreliable packet arrives twice. */
  repeat: number;
}

interface Room {
  hostId: string;
  locked: boolean;
}

export class LoopbackNetwork implements Rooms {
  now = 0;
  readonly traffic = { packets: 0, bytes: 0 };
  private readonly peers = new Map<string, LoopbackTransport>();
  /** Everyone who was ever let in. */
  private readonly known = new Set<string>();
  private readonly room: Room = { hostId: '', locked: false };
  private queue: { at: number; n: number; run: () => void }[] = [];
  private count = 0;
  private ids = 0;
  private rng: number;
  /** Links that carry nothing until the given time, by their two ids. */
  private readonly paused = new Map<string, number>();
  private readonly thaws = new Map<string, number>();
  readonly quality: LinkQuality;

  constructor(quality: Partial<LinkQuality> = {}, seed = 1) {
    this.quality = { latency: 0, jitter: 0, loss: 0, repeat: 0, ...quality };
    this.rng = seed;
  }

  async create(): Promise<{ code: string; transport: LoopbackTransport }> {
    const transport = this.add();
    this.room.hostId = transport.selfId;
    return { code: 'AAA-AAA', transport };
  }

  async join(code: string): Promise<{ code: string; hostId: string; transport: LoopbackTransport }> {
    if (this.room.locked) throw new Error('That match has already started.');
    return { code, hostId: this.room.hostId, transport: this.add() };
  }

  async rejoin({ code, id, token }: RoomPass): Promise<{ code: string; hostId: string; transport: LoopbackTransport }> {
    if (token !== `token of ${id}` || !this.known.has(id)) throw new RoomGone('That match is over.');
    const transport = new LoopbackTransport(id, this);
    // The seat goes to the new program, whatever is left of the old one.
    const old = this.peers.get(id);
    if (old) old.dead = true;
    this.peers.set(id, transport);
    return { code, hostId: this.room.hostId, transport };
  }

  /** Move time on, delivering what is due, and let promises settle in between. */
  async advance(ms: number): Promise<void> {
    const end = this.now + ms;
    for (;;) {
      await settle();
      let next = -1;
      this.queue.forEach((q, k) => {
        const best = this.queue[next];
        if (q.at <= end && (!best || q.at < best.at || (q.at === best.at && q.n < best.n))) next = k;
      });
      const [due] = next < 0 ? [] : this.queue.splice(next, 1);
      if (!due) break;
      this.now = Math.max(this.now, due.at);
      due.run();
    }
    this.now = end;
  }

  /**
   * The machine dies: nothing more from it. Silent means its links do not even
   * close. signalLag: the room hears of it this many ms later.
   */
  kill(peerId: string, how: { silent?: boolean; signalLag?: number } = {}): void {
    const dead = this.peers.get(peerId);
    if (!dead) return;
    dead.dead = true;
    if (how.silent) return;
    const signOut = (): void => {
      if (this.peers.get(peerId) === dead) this.peers.delete(peerId);
    };
    if (how.signalLag) this.after(how.signalLag, signOut);
    else signOut();
    for (const p of this.peers.values()) this.after(this.quality.latency, () => this.awake(p.selfId, () => p.drop(peerId)));
  }

  /** Only the link between these two breaks. */
  cut(a: string, b: string): void {
    this.peers.get(a)?.drop(b);
    this.peers.get(b)?.drop(a);
  }

  /**
   * The link between these two carries nothing for a while, and nobody is told.
   * Reliable data arrives afterwards; the rest is lost. Infinity: they never reach each other again.
   */
  pause(a: string, b: string, ms: number): void {
    this.paused.set(pair(a, b), this.now + ms);
  }

  /** The program of this peer hangs: what is sent to it waits until it goes on. */
  freeze(peerId: string, ms: number): void {
    this.thaws.set(peerId, this.now + ms);
  }
  frozen(peerId: string): boolean {
    return (this.thaws.get(peerId) ?? 0) > this.now;
  }

  /** @internal */
  after(ms: number, run: () => void): void {
    this.queue.push({ at: this.now + ms, n: this.count++, run });
  }
  /** @internal Runs now, or once this peer no longer hangs. */
  awake(id: string, run: () => void): void {
    if (this.frozen(id)) this.after(this.thaws.get(id)! - this.now, () => this.awake(id, run));
    else run();
  }
  /** @internal How much longer the link between these two carries nothing. */
  held(a: string, b: string): number {
    return Math.max(0, (this.paused.get(pair(a, b)) ?? 0) - this.now);
  }
  /** @internal */
  others(id: string): string[] {
    return [...this.peers.keys()].filter((p) => p !== id);
  }
  /** @internal */
  peer(id: string): LoopbackTransport | undefined {
    return this.peers.get(id);
  }
  /** @internal Out of the room; its links stay. */
  signOut(id: string): void {
    this.known.delete(id);
  }
  /** @internal */
  lockRoom(): void {
    this.room.locked = true;
  }

  /** @internal */
  carry(from: string, to: string, data: Uint8Array, reliable: boolean, lane: { last: number }): void {
    this.traffic.packets++;
    this.traffic.bytes += data.length;
    const { latency, jitter, loss, repeat } = this.quality;
    const bytes = data.slice();
    const deliver = (): void => this.awake(to, () => this.peers.get(to)?.receive(from, bytes));
    const held = this.held(from, to);
    if (held > 0 && !reliable) return;
    let delay = held + latency + this.random() * jitter;
    if (reliable) {
      while (this.random() < loss) delay += 2 * latency + 20;
      lane.last = Math.max(lane.last, this.now + delay);
      this.after(lane.last - this.now, deliver);
      return;
    }
    if (this.random() < loss) return;
    this.after(delay, deliver);
    if (this.random() < repeat) this.after(delay + this.random() * jitter, deliver);
  }

  private random(): number {
    this.rng = (this.rng + 0x6d2b79f5) >>> 0;
    let t = Math.imul(this.rng ^ (this.rng >>> 15), 1 | this.rng);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  private add(): LoopbackTransport {
    const t = new LoopbackTransport(`p${++this.ids}`, this);
    this.peers.set(t.selfId, t);
    this.known.add(t.selfId);
    return t;
  }
}

const pair = (a: string, b: string): string => (a < b ? `${a} ${b}` : `${b} ${a}`);

/** As in webrtc.ts: a call nobody answers fails after this long. */
const CONNECT_TIMEOUT_MS = 15_000;
/** A peer that hears nothing at all, not even a goodbye, notices the dead link after this long. */
const NOTICE_MS = 8000;

async function settle(): Promise<void> {
  for (let n = 0; n < 8; n++) await Promise.resolve();
}

export class LoopbackTransport implements Transport {
  online = true;
  readonly waitingBytes = 0;
  /** @internal */
  dead = false;
  private readonly lanes = new Map<string, { last: number }>();
  private listener: TransportListener | null = null;

  constructor(
    readonly selfId: string,
    private readonly net: LoopbackNetwork,
  ) {}

  listen(listener: TransportListener): void {
    this.listener = listener;
  }
  get pass(): RoomPass {
    return { code: 'AAA-AAA', id: this.selfId, token: `token of ${this.selfId}` };
  }
  get peers(): readonly string[] {
    return this.net.others(this.selfId);
  }
  inRoom(peerId: string): boolean {
    return this.net.peer(peerId) !== undefined;
  }
  linked(peerId: string): boolean {
    return this.lanes.has(peerId);
  }

  connect(peerId: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const held = this.net.held(this.selfId, peerId);
      const fail = (): void => reject(new Error('Cannot connect to that player.'));
      if (held >= CONNECT_TIMEOUT_MS) {
        this.net.after(CONNECT_TIMEOUT_MS, fail);
        return;
      }
      this.net.after(held + 2 * this.net.quality.latency, () =>
        this.net.awake(peerId, () => {
          const other = this.net.peer(peerId);
          if (this.dead) return;
          if (!other || other.dead) {
            fail();
            return;
          }
          // The other side called at the same time, and that link stands.
          if (!(this.lanes.has(peerId) && other.lanes.has(this.selfId))) {
            other.open(this.selfId);
            this.open(peerId);
          }
          resolve();
        }),
      );
    });
  }

  send(to: string | null, data: Uint8Array<ArrayBuffer>, reliable: boolean): void {
    if (this.dead) return;
    for (const [id, lane] of this.lanes) if (to === null || to === id) this.net.carry(this.selfId, id, data, reliable, lane);
  }

  disconnect(peerId: string): void {
    if (!this.lanes.delete(peerId)) return;
    const wait = Math.min(this.net.held(this.selfId, peerId), NOTICE_MS);
    this.net.after(wait, () => this.net.awake(peerId, () => this.net.peer(peerId)?.drop(this.selfId)));
  }

  lock(): void {
    this.net.lockRoom();
  }
  kick(peerId: string): void {
    this.net.signOut(peerId);
  }
  close(): void {
    if (this.net.peer(this.selfId) === this) this.net.kill(this.selfId);
    this.lanes.clear();
  }

  /** @internal */
  open(peerId: string): void {
    // As over WebRTC: a new call ends the old link, whose other end may be long gone.
    this.drop(peerId);
    this.lanes.set(peerId, { last: 0 });
    this.listener?.onJoin(peerId);
  }
  /** @internal */
  drop(peerId: string): void {
    if (this.dead || !this.lanes.delete(peerId)) return;
    this.listener?.onLeave(peerId);
  }
  /** @internal */
  receive(from: string, data: Uint8Array): void {
    if (!this.dead && this.lanes.has(from)) this.listener?.onMessage(from, data);
  }
}
