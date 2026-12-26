import type { Rooms, Transport, TransportListener } from './transport';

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
  private readonly room: Room = { hostId: '', locked: false };
  private queue: { at: number; n: number; run: () => void }[] = [];
  private count = 0;
  private ids = 0;
  private rng: number;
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

  /** The machine dies: nothing more from it. Silent means its links do not even close. */
  kill(peerId: string, how: { silent?: boolean } = {}): void {
    const dead = this.peers.get(peerId);
    if (!dead) return;
    dead.dead = true;
    if (how.silent) return;
    this.peers.delete(peerId);
    for (const p of this.peers.values()) this.after(this.quality.latency, () => p.drop(peerId));
  }

  /** Only the link between these two breaks. */
  cut(a: string, b: string): void {
    this.peers.get(a)?.drop(b);
    this.peers.get(b)?.drop(a);
  }

  /** @internal */
  after(ms: number, run: () => void): void {
    this.queue.push({ at: this.now + ms, n: this.count++, run });
  }
  /** @internal */
  peer(id: string): LoopbackTransport | undefined {
    return this.peers.get(id);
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
    const deliver = (): void => this.peers.get(to)?.receive(from, bytes);
    let delay = latency + this.random() * jitter;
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
    return t;
  }
}

async function settle(): Promise<void> {
  for (let n = 0; n < 8; n++) await Promise.resolve();
}

export class LoopbackTransport implements Transport {
  online = true;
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
  inRoom(peerId: string): boolean {
    return this.net.peer(peerId) !== undefined;
  }
  linked(peerId: string): boolean {
    return this.lanes.has(peerId);
  }

  connect(peerId: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const rtt = 2 * this.net.quality.latency;
      this.net.after(rtt, () => {
        const other = this.net.peer(peerId);
        if (this.dead) return;
        if (!other || other.dead) {
          reject(new Error('Cannot connect to that player.'));
          return;
        }
        other.open(this.selfId);
        this.open(peerId);
        resolve();
      });
    });
  }

  send(to: string | null, data: Uint8Array<ArrayBuffer>, reliable: boolean): void {
    if (this.dead) return;
    for (const [id, lane] of this.lanes) if (to === null || to === id) this.net.carry(this.selfId, id, data, reliable, lane);
  }

  disconnect(peerId: string): void {
    if (!this.lanes.delete(peerId)) return;
    this.net.after(0, () => this.net.peer(peerId)?.drop(this.selfId));
  }

  lock(): void {
    this.net.lockRoom();
  }
  close(): void {
    this.net.kill(this.selfId);
    this.lanes.clear();
  }

  /** @internal */
  open(peerId: string): void {
    if (this.lanes.has(peerId)) return;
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
