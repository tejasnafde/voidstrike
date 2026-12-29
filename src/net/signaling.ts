import { type Log, seconds, silent } from './log';
import { CODE_ALPHABET, CODE_LENGTH, CODE_PATTERN, type FromServer, PING, PONG, REPLACED, type SignalErrorCode, type ToServer } from './signal-protocol';
import type { RoomPass } from './transport';

const MESSAGES: Record<SignalErrorCode, string> = {
  'bad-code': 'That is not a room code. It looks like KX7-M2Q.',
  taken: 'Could not open a room. Try again.',
  'not-found': 'No room with that code. Check it with the host.',
  locked: 'That match has already started.',
  full: 'That room is full.',
  expired: 'That room has closed.',
  flood: 'Too many messages. Try again in a moment.',
  kicked: 'The host removed you from that room.',
  'too-many': 'Too many tries. Wait a minute, then try again.',
};
const UNREACHABLE = 'Cannot reach the lobby server. Check your internet connection.';

const OPEN_TIMEOUT_MS = 10_000;
const PING_EVERY_MS = 20_000;
const RETRY_MS = [500, 1000, 2000, 4000, 8000];

export function newCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(CODE_LENGTH));
  // 256 is not a multiple of the alphabet: the slight bias does not matter for a room code.
  return Array.from(bytes, (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('');
}

/** "kx7 m2q" or "KX7-M2Q" to "KX7M2Q"; throws with a message for the player. */
export function parseCode(typed: string): string {
  const code = typed.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!CODE_PATTERN.test(code)) throw new Error(MESSAGES['bad-code']);
  return code;
}

export const showCode = (code: string): string => `${code.slice(0, 3)}-${code.slice(3)}`;

/** A refused socket: `code` says why. */
export class SignalError extends Error {
  constructor(readonly code: SignalErrorCode | 'unreachable') {
    super(code === 'unreachable' ? UNREACHABLE : MESSAGES[code]);
  }
}

export interface SignalHandlers {
  onSignal(from: string, data: unknown): void;
}

/** One peer's seat in a room on the signaling server. Comes back by itself when the socket drops. */
export class SignalClient {
  id = '';
  hostId = '';
  online = false;
  readonly peers = new Set<string>();
  handlers: SignalHandlers = { onSignal() {} };
  private token = '';
  private socket: WebSocket | null = null;
  private pinger: ReturnType<typeof setInterval> | undefined;
  private retry: ReturnType<typeof setTimeout> | undefined;
  private attempts = 0;
  private closed = false;
  private heard = true;
  private backlog: string[] = [];

  constructor(
    private readonly baseUrl: string,
    readonly code: string,
    private readonly log: Log = silent,
  ) {}

  open(create: boolean): Promise<void> {
    return this.dial(create ? '?create=1' : '');
  }

  /** Take back the seat an earlier run of the game held. */
  reopen(id: string, token: string): Promise<void> {
    return this.dial(`?${new URLSearchParams({ id, token })}`);
  }

  get pass(): RoomPass {
    return { code: showCode(this.code), id: this.id, token: this.token };
  }

  send(msg: ToServer): void {
    const text = JSON.stringify(msg);
    // A closing socket swallows data without a word, before its close event says so.
    if (this.online && this.socket?.readyState === WebSocket.OPEN) this.socket.send(text);
    // Sent once the socket is back; offers older than that are useless anyway.
    else if (this.backlog.length < 50) this.backlog.push(text);
  }

  close(): void {
    this.closed = true;
    clearTimeout(this.retry);
    this.drop();
  }

  private drop(): void {
    clearInterval(this.pinger);
    this.online = false;
    const s = this.socket;
    this.socket = null;
    s?.close(1000);
  }

  private dial(query: string): Promise<void> {
    return new Promise((resolve, reject) => {
      let socket: WebSocket;
      try {
        socket = new WebSocket(`${this.baseUrl.replace(/\/$/, '')}/room/${this.code}${query}`);
      } catch {
        reject(new SignalError('unreachable'));
        return;
      }
      this.socket = socket;
      const dialed = performance.now();
      const timer = setTimeout(() => socket.close(), OPEN_TIMEOUT_MS);
      let refused: SignalErrorCode | null = null;
      socket.onmessage = (e) => {
        if (this.socket !== socket) return;
        this.heard = true;
        if (e.data === PONG) return;
        const msg = JSON.parse(String(e.data)) as FromServer;
        if (msg.t === 'error') {
          refused = msg.code;
        } else if (msg.t === 'welcome') {
          clearTimeout(timer);
          this.welcome(socket, msg);
          this.log(`signal open room=${showCode(this.code)} self=${this.id} host=${this.hostId} peers=${this.peers.size} after=${Math.round(performance.now() - dialed)}ms`);
          resolve();
        } else {
          this.onMessage(msg);
        }
      };
      socket.onclose = (e) => {
        clearTimeout(timer);
        const wasMine = this.socket === socket;
        this.log(`signal close room=${showCode(this.code)} code=${e.code} refused=${refused ?? 'no'} after=${seconds(performance.now() - dialed)}`);
        reject(new SignalError(refused ?? 'unreachable'));
        if (!wasMine || this.closed) return;
        clearInterval(this.pinger);
        this.online = false;
        // Only a peer that was in the room once tries to come back, and not when
        // another window of this player has taken the seat: they would fight over it.
        if (this.token && !refused && e.code !== REPLACED) this.redial();
      };
    });
  }

  private welcome(socket: WebSocket, msg: Extract<FromServer, { t: 'welcome' }>): void {
    this.id = msg.id;
    this.token = msg.token;
    this.hostId = msg.hostId;
    this.peers.clear();
    for (const p of msg.peers) this.peers.add(p);
    this.online = true;
    this.attempts = 0;
    for (const text of this.backlog.splice(0)) socket.send(text);
    clearInterval(this.pinger);
    this.heard = true;
    this.pinger = setInterval(() => {
      // Nothing back since the last ping: the socket is dead even if nobody said so.
      if (!this.heard) {
        socket.close();
        return;
      }
      this.heard = false;
      socket.send(PING);
    }, PING_EVERY_MS);
  }

  private onMessage(msg: FromServer): void {
    if (msg.t === 'joined') this.peers.add(msg.id);
    else if (msg.t === 'left') this.peers.delete(msg.id);
    else if (msg.t === 'signal') this.handlers.onSignal(msg.from, msg.data);
  }

  private redial(): void {
    const wait = RETRY_MS[Math.min(this.attempts++, RETRY_MS.length - 1)]!;
    this.retry = setTimeout(() => {
      this.dial(`?id=${this.id}&token=${this.token}`).catch(() => {});
    }, wait);
  }
}
