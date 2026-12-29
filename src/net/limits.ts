/** A client sends about 62 packets a second: one per tick, and two pings. */
const PACKETS_PER_SEC = 300;
/** The program itself stood still for longer than this: what queued up meanwhile is nobody's flood. */
const STALL_MS = 1000;
const LONGEST_STALL_MS = 60_000;

/** Tells a host which peer sends far more than a game does. */
export class FloodGuard {
  private readonly peers = new Map<string, { tokens: number; at: number }>();
  private last: number;
  /** Room for what a stall let pile up. A peer first heard afterwards gets it too. */
  private piled = 0;

  /** forgives: a stall of this program leaves room for what queued up. Off where peers have little to say anyway. */
  constructor(now: number, private readonly forgives = true) {
    this.last = now;
  }

  /** Call on every frame as well, or a quiet room looks like a stall. */
  tick(now: number): void {
    const gap = now - this.last;
    this.last = now;
    if (!this.forgives || gap <= STALL_MS) return;
    this.piled = (Math.min(gap, LONGEST_STALL_MS) / 1000) * PACKETS_PER_SEC;
    for (const p of this.peers.values()) p.tokens = Math.max(p.tokens, this.piled + PACKETS_PER_SEC);
  }

  /** Count one packet. False when this peer is over the limit. */
  allow(peerId: string, now: number): boolean {
    this.tick(now);
    let p = this.peers.get(peerId);
    if (!p) this.peers.set(peerId, (p = { tokens: this.piled + PACKETS_PER_SEC, at: now }));
    // One second in hand, on top of what a stall left over.
    p.tokens = Math.max(p.tokens, Math.min(PACKETS_PER_SEC, p.tokens + ((now - p.at) / 1000) * PACKETS_PER_SEC));
    p.at = now;
    return --p.tokens >= 0;
  }
}
