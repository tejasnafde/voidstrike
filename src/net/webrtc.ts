import { type Log, silent } from './log';
import { SignalClient, SignalError, newCode, parseCode, showCode } from './signaling';
import { RoomGone, type RoomPass, type Rooms, type Transport, type TransportListener } from './transport';

export interface RtcConfig {
  /** ws:// or wss:// address of the Worker in signal/. */
  signalUrl: string;
  /** Public STUN only: there is no relay, by design. */
  stunUrls: string[];
  log?: Log;
}

export const CANNOT_CONNECT =
  'Cannot connect to that player. One of your networks blocks direct connections. Try another network, or turn off any VPN.';

const CONNECT_TIMEOUT_MS = 15_000;
/** An interrupted link gets this long to recover before the peer counts as gone. */
const RECOVER_MS = 4000;
/** Skip unreliable data while this much is still waiting to go out: old news helps nobody. */
const MAX_BACKLOG_BYTES = 64 * 1024;

type SignalData = { sdp: RTCSessionDescriptionInit; link: string } | { ice: RTCIceCandidateInit; link: string };

/** How the two ends reach each other: host (same network), srflx (through a router) or relay. No addresses. */
export function routeOf(report: Iterable<[string, unknown]>): string {
  const all = new Map(report as Iterable<[string, Record<string, unknown>]>);
  let pair: Record<string, unknown> | undefined;
  for (const s of all.values()) {
    if (s.type === 'transport' && typeof s.selectedCandidatePairId === 'string') pair = all.get(s.selectedCandidatePairId) ?? pair;
    else if (s.type === 'candidate-pair' && s.nominated === true && s.state === 'succeeded') pair ??= s;
  }
  const end = (id: unknown): Record<string, unknown> | undefined => all.get(String(id));
  const local = end(pair?.localCandidateId);
  const remote = end(pair?.remoteCandidateId);
  return `local=${String(local?.candidateType ?? 'unknown')} remote=${String(remote?.candidateType ?? 'unknown')} protocol=${String(local?.protocol ?? 'unknown')}`;
}

class Link {
  readonly pc: RTCPeerConnection;
  private readonly reliable: RTCDataChannel;
  private readonly fast: RTCDataChannel;
  private readonly early: RTCIceCandidateInit[] = [];
  private readonly connectTimer: ReturnType<typeof setTimeout>;
  private recoverTimer: ReturnType<typeof setTimeout> | undefined;
  private described = false;
  private readonly madeAt = performance.now();
  opened = false;
  closed = false;

  constructor(
    /** Same on both ends, so signals of an abandoned attempt are ignored. */
    readonly name: string,
    readonly offering: boolean,
    stunUrls: string[],
    private readonly on: { signal(data: SignalData): void; open(): void; message(data: Uint8Array): void; close(wasOpen: boolean): void },
    private readonly log: Log,
  ) {
    log(`${offering ? 'calling' : 'called'}`);
    this.pc = new RTCPeerConnection({ iceServers: [{ urls: stunUrls }] });
    // Fixed ids on both ends: no waiting for the other side to announce channels.
    this.reliable = this.pc.createDataChannel('reliable', { negotiated: true, id: 0 });
    this.fast = this.pc.createDataChannel('fast', { negotiated: true, id: 1, ordered: false, maxRetransmits: 0 });
    for (const ch of [this.reliable, this.fast]) {
      ch.binaryType = 'arraybuffer';
      ch.onopen = () => this.checkOpen();
      ch.onclose = () => this.close('channel closed');
      ch.onmessage = (e) => {
        if (this.closed || !(e.data instanceof ArrayBuffer)) return;
        // Data can beat the other channel's open event.
        this.checkOpen(true);
        this.on.message(new Uint8Array(e.data));
      };
    }
    this.pc.onicecandidate = (e) => {
      if (e.candidate) this.on.signal({ ice: e.candidate.toJSON(), link: name });
    };
    this.pc.onconnectionstatechange = () => {
      clearTimeout(this.recoverTimer);
      const s = this.pc.connectionState;
      log(`state=${s}`);
      if (s === 'failed' || s === 'closed') this.close(s);
      else if (s === 'disconnected') this.recoverTimer = setTimeout(() => this.close('did not recover'), RECOVER_MS);
    };
    this.pc.oniceconnectionstatechange = () => log(`ice=${this.pc.iceConnectionState}`);
    this.connectTimer = setTimeout(() => this.close('no connection in time'), CONNECT_TIMEOUT_MS);
  }

  async offer(): Promise<void> {
    await this.pc.setLocalDescription();
    this.sendDescription();
  }

  async take(data: SignalData): Promise<void> {
    if ('ice' in data) {
      if (this.described) await this.pc.addIceCandidate(data.ice);
      else this.early.push(data.ice);
      return;
    }
    await this.pc.setRemoteDescription(data.sdp);
    this.described = true;
    for (const ice of this.early.splice(0)) await this.pc.addIceCandidate(ice);
    if (data.sdp.type === 'offer') {
      await this.pc.setLocalDescription();
      this.sendDescription();
    }
  }

  send(data: Uint8Array<ArrayBuffer>, reliable: boolean): void {
    const ch = reliable ? this.reliable : this.fast;
    if (ch.readyState !== 'open' || (!reliable && ch.bufferedAmount > MAX_BACKLOG_BYTES)) return;
    ch.send(data);
  }

  get waitingBytes(): number {
    return this.reliable.bufferedAmount;
  }

  close(why: string): void {
    if (this.closed) return;
    this.closed = true;
    this.log(`closed why="${why}" after=${this.age()}ms wasOpen=${this.opened}`);
    clearTimeout(this.connectTimer);
    clearTimeout(this.recoverTimer);
    this.pc.close();
    this.on.close(this.opened);
  }

  private sendDescription(): void {
    const sdp = this.pc.localDescription;
    if (sdp && !this.closed) this.on.signal({ sdp: sdp.toJSON() as RTCSessionDescriptionInit, link: this.name });
  }

  private checkOpen(force = false): void {
    if (this.opened || this.closed) return;
    if (!force && (this.reliable.readyState !== 'open' || this.fast.readyState !== 'open')) return;
    this.opened = true;
    clearTimeout(this.connectTimer);
    const took = this.age();
    this.pc.getStats().then(
      (report) => this.log(`open after=${took}ms ${routeOf(report as unknown as Iterable<[string, unknown]>)}`),
      () => this.log(`open after=${took}ms route unknown`),
    );
    this.on.open();
  }

  private age(): number {
    return Math.round(performance.now() - this.madeAt);
  }
}

/** Direct WebRTC links to the peers of one room, introduced through the signaling server. */
export class WebRtcTransport implements Transport {
  private readonly links = new Map<string, Link>();
  private readonly waiting = new Map<string, { resolve(): void; reject(err: Error): void }>();
  private listener: TransportListener | null = null;
  private closed = false;
  private readonly onPageHide = (): void => this.close();

  constructor(
    private readonly signal: SignalClient,
    private readonly stunUrls: string[],
    private readonly log: Log = silent,
  ) {
    signal.handlers = { onSignal: (from, data) => this.onSignal(from, data as SignalData) };
    // Tell the others at once when the window closes, instead of leaving them to time out.
    globalThis.addEventListener?.('pagehide', this.onPageHide);
  }

  get selfId(): string {
    return this.signal.id;
  }
  get online(): boolean {
    return this.signal.online;
  }
  get pass(): RoomPass {
    return this.signal.pass;
  }
  get peers(): readonly string[] {
    return [...this.signal.peers];
  }
  inRoom(peerId: string): boolean {
    return this.signal.peers.has(peerId);
  }
  get waitingBytes(): number {
    let most = 0;
    for (const link of this.links.values()) most = Math.max(most, link.waitingBytes);
    return most;
  }
  linked(peerId: string): boolean {
    return this.links.get(peerId)?.opened ?? false;
  }
  listen(listener: TransportListener): void {
    this.listener = listener;
  }
  lock(): void {
    this.signal.send({ t: 'lock' });
  }
  kick(peerId: string): void {
    this.signal.send({ t: 'kick', id: peerId });
  }

  connect(peerId: string): Promise<void> {
    if (this.closed) return Promise.reject(new Error(CANNOT_CONNECT));
    if (this.linked(peerId)) return Promise.resolve();
    return new Promise((resolve, reject) => {
      this.waiting.set(peerId, { resolve, reject });
      // Already on its way from the other side: share that link.
      if (this.links.has(peerId)) return;
      const link = this.newLink(peerId, crypto.randomUUID(), true);
      link.offer().catch(() => link.close('offer failed'));
    });
  }

  send(to: string | null, data: Uint8Array<ArrayBuffer>, reliable: boolean): void {
    if (to !== null) {
      this.links.get(to)?.send(data, reliable);
      return;
    }
    for (const link of this.links.values()) if (link.opened) link.send(data, reliable);
  }

  disconnect(peerId: string): void {
    const link = this.links.get(peerId);
    this.links.delete(peerId);
    link?.close('dropped by us');
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    globalThis.removeEventListener?.('pagehide', this.onPageHide);
    for (const id of [...this.links.keys()]) this.disconnect(id);
    this.signal.close();
  }

  private newLink(peerId: string, name: string, offering: boolean): Link {
    const link: Link = new Link(name, offering, this.stunUrls, {
      signal: (data) => this.signal.send({ t: 'signal', to: peerId, data }),
      open: () => {
        this.listener?.onJoin(peerId);
        this.waiting.get(peerId)?.resolve();
        this.waiting.delete(peerId);
      },
      message: (data) => this.listener?.onMessage(peerId, data),
      close: (wasOpen) => {
        const current = this.links.get(peerId) === link;
        // Replaced by a newer link to the same peer: that one now answers for it.
        if (!current && this.links.has(peerId)) return;
        if (current) this.links.delete(peerId);
        this.waiting.get(peerId)?.reject(new Error(CANNOT_CONNECT));
        this.waiting.delete(peerId);
        if (current && wasOpen) this.listener?.onLeave(peerId);
      },
    }, (text) => this.log(`link ${peerId} ${text}`));
    this.links.set(peerId, link);
    return link;
  }

  private onSignal(from: string, data: SignalData): void {
    if (this.closed || typeof data !== 'object' || data === null) return;
    let link = this.links.get(from);
    if (link?.name !== data.link) {
      if (!('sdp' in data) || data.sdp.type !== 'offer') return;
      // Both called at once: the call of the lower id stands.
      if (link && link.offering && !link.opened && this.selfId < from) return;
      const old = link;
      link = this.newLink(from, data.link, false);
      // The peer starts over, so the old link is dead even if we did not notice yet.
      if (old?.opened) this.listener?.onLeave(from);
      old?.close('replaced');
    }
    const current = link;
    current.take(data).catch(() => current.close('bad signal'));
  }
}

/** Rooms on the signaling Worker. */
export function webRtcRooms(config: RtcConfig): Rooms {
  const enter = async (code: string, create: boolean): Promise<SignalClient> => {
    const signal = new SignalClient(config.signalUrl, code, config.log);
    await signal.open(create);
    return signal;
  };
  return {
    async create() {
      for (let tries = 0; ; tries++) {
        try {
          const signal = await enter(newCode(), true);
          return { code: showCode(signal.code), transport: new WebRtcTransport(signal, config.stunUrls, config.log) };
        } catch (err) {
          // Someone else holds this code: roll another.
          if (!(err instanceof SignalError && err.code === 'taken' && tries < 4)) throw err;
        }
      }
    },
    async join(typed) {
      const signal = await enter(parseCode(typed), false);
      return { code: showCode(signal.code), hostId: signal.hostId, transport: new WebRtcTransport(signal, config.stunUrls, config.log) };
    },
    async rejoin({ code, id, token }) {
      const signal = new SignalClient(config.signalUrl, parseCode(code), config.log);
      try {
        await signal.reopen(id, token);
      } catch (err) {
        throw err instanceof SignalError && err.code === 'not-found' ? new RoomGone('That match is over.') : err;
      }
      return { code: showCode(signal.code), hostId: signal.hostId, transport: new WebRtcTransport(signal, config.stunUrls, config.log) };
    },
  };
}
