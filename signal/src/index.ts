import { DurableObject } from 'cloudflare:workers';
import { CODE_PATTERN, type FromServer, MAX_SIGNAL_CHARS, PING, PONG, REPLACED, type SignalErrorCode, type ToServer } from '../../src/net/signal-protocol';

// Introduces the peers of a room to each other: it relays WebRTC offers,
// answers and ICE candidates, and says who is here. Game data never passes
// through. One Durable Object per room code; it sleeps between messages.

interface Env {
  ROOMS: DurableObjectNamespace<Room>;
}

const MAX_PEERS = 10;
/** A room never outlives this, in ms. */
const ROOM_LIFE = 6 * 60 * 60 * 1000;
/** An empty room waits this long for someone to come back. */
const EMPTY_GRACE = 2 * 60 * 1000;
/** Per peer, whatever socket it is on: a burst of ICE candidates fits, a flood does not. */
const BURST = 200;
const REFILL_PER_SEC = 10;
/** Coming back wakes the room, writes storage and tells everyone, so it costs as much as this many messages. */
const RETURN_COST = 10;

/** Per network and minute. Ten friends behind one router can all mistype a code. */
const MAX_CREATED = 10;
const MAX_MISSED = 20;
const WINDOW_MS = 60_000;
const MAX_TRACKED = 10_000;
const REFUSED = 'x-refused';

/**
 * Counts in this isolate's memory only. Cloudflare runs many isolates and drops
 * them at will, so this slows one visitor down; it does not stop a crowd.
 */
class Tally {
  private readonly seen = new Map<string, { n: number; until: number }>();

  constructor(private readonly max: number) {}

  full(ip: string): boolean {
    const e = this.seen.get(ip);
    return e !== undefined && e.until > Date.now() && e.n >= this.max;
  }
  add(ip: string): void {
    const now = Date.now();
    const e = this.seen.get(ip);
    if (e && e.until > now) {
      e.n++;
      return;
    }
    if (this.seen.size >= MAX_TRACKED) for (const [key, old] of this.seen) if (old.until <= now) this.seen.delete(key);
    // Still full of live entries: forget everyone rather than grow without end.
    if (this.seen.size >= MAX_TRACKED) this.seen.clear();
    this.seen.set(ip, { n: 1, until: now + WINDOW_MS });
  }
}

const created = new Tally(MAX_CREATED);
const missed = new Tally(MAX_MISSED);

/** One visitor's network. An IPv6 home holds a whole /64, so only that part counts. */
function networkOf(request: Request): string {
  const ip = request.headers.get('CF-Connecting-IP') ?? '';
  if (!ip.includes(':')) return ip;
  const [head = '', tail = ''] = ip.split('::');
  const left = head.split(':').filter(Boolean);
  const right = tail.split(':').filter(Boolean);
  const groups = ip.includes('::') ? [...left, ...Array<string>(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right] : left;
  return groups.slice(0, 4).map((g) => g.toLowerCase().replace(/^0+(?=.)/, '')).join(':');
}

export default {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url);
    const code = /^\/room\/([^/]+)$/.exec(url.pathname)?.[1];
    if (code === undefined) return new Response('Voidstrike signaling', { status: url.pathname === '/' ? 200 : 404 });
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return new Response('Expected a WebSocket', { status: 426 });
    if (!CODE_PATTERN.test(code)) return refuse('bad-code');
    const ip = networkOf(request);
    if (url.searchParams.has('create')) {
      if (created.full(ip)) return refuse('too-many');
      created.add(ip);
    } else if (!url.searchParams.has('id') && missed.full(ip)) {
      // A player on the way back to its seat is never held up by a neighbour's guesses.
      return refuse('too-many');
    }
    const answer = await env.ROOMS.get(env.ROOMS.idFromName(code)).fetch(request);
    // 'locked' and 'full' count too: they tell a guesser that the room exists.
    if (['not-found', 'locked', 'full'].includes(answer.headers.get(REFUSED) ?? '')) missed.add(ip);
    return answer;
  },
} satisfies ExportedHandler<Env>;

/** A browser cannot read the status of a refused upgrade, so say it over the socket. */
function refuse(code: SignalErrorCode): Response {
  const { 0: client, 1: server } = new WebSocketPair();
  server.accept();
  server.send(JSON.stringify({ t: 'error', code } satisfies FromServer));
  server.close(4000, code);
  return new Response(null, { status: 101, webSocket: client, headers: { [REFUSED]: code } });
}

interface RoomInfo {
  hostId: string;
  locked: boolean;
  expires: number;
  /** Everyone who was ever let in, with the secret that lets them come back. */
  tokens: Record<string, string>;
  /** Networks of the players the host removed. */
  banned?: string[];
}

/** Kept on the socket, so it survives hibernation. */
interface Seat extends Budget {
  id: string;
  ip: string;
}

/** Messages this peer may still send, as of a moment. Also stored by peer id while it is away. */
interface Budget {
  budget: number;
  at: number;
}

const spend = (b: Budget, cost: number, now = Date.now()): Budget => ({
  budget: Math.min(BURST, b.budget + ((now - b.at) / 1000) * REFILL_PER_SEC) - cost,
  at: now,
});
const budgetKey = (id: string): string => `budget:${id}`;

export class Room extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(PING, PONG));
  }

  override async fetch(request: Request): Promise<Response> {
    const query = new URL(request.url).searchParams;
    let room = await this.info();
    const present = this.sockets();

    const ip = networkOf(request);
    let id = query.get('id') ?? '';
    let purse: Budget = { budget: BURST, at: Date.now() };
    if (query.has('create')) {
      if (room) return refuse('taken');
      id = newId();
      room = { hostId: id, locked: false, expires: Date.now() + ROOM_LIFE, tokens: {} };
    } else if (!room) {
      return refuse('not-found');
    } else if (id) {
      if (!Object.hasOwn(room.tokens, id) || room.tokens[id] !== query.get('token')) return refuse('not-found');
      const old = present.find((s) => seatOf(s).id === id);
      const left = old ? seatOf(old) : await this.ctx.storage.get<Budget>(budgetKey(id));
      if (left) purse = spend(left, RETURN_COST);
      if (purse.budget < 0) return refuse('flood');
    } else {
      if (room.locked) return refuse('locked');
      if (room.banned?.includes(ip)) return refuse('kicked');
      if (present.length >= MAX_PEERS) return refuse('full');
      id = newId();
    }

    // Coming back replaces the old socket, which may not know yet that it is dead.
    for (const old of present) {
      if (seatOf(old).id !== id) continue;
      old.serializeAttachment(null);
      old.close(REPLACED, 'replaced');
    }
    const token = (room.tokens[id] ??= crypto.randomUUID());
    await this.ctx.storage.put('room', room);
    await this.ctx.storage.setAlarm(room.expires);

    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ id, ip, budget: purse.budget, at: purse.at } satisfies Seat);
    const others = this.sockets().filter((s) => s !== server);
    say(server, { t: 'welcome', id, token, hostId: room.hostId, peers: others.map((s) => seatOf(s).id) });
    for (const s of others) say(s, { t: 'joined', id });
    return new Response(null, { status: 101, webSocket: client });
  }

  override async webSocketMessage(socket: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    const seat = socket.deserializeAttachment() as Seat | null;
    if (!seat) return;
    Object.assign(seat, spend(seat, 1));
    socket.serializeAttachment(seat);
    if (seat.budget < 0 || typeof raw !== 'string' || raw.length > MAX_SIGNAL_CHARS) {
      say(socket, { t: 'error', code: 'flood' });
      socket.close(4000, 'flood');
      await this.gone(socket);
      return;
    }
    const msg = parse(raw);
    if (msg?.t === 'signal') {
      const to = this.sockets().find((s) => seatOf(s).id === msg.to);
      if (to) say(to, { t: 'signal', from: seat.id, data: msg.data });
    } else if (msg?.t === 'lock') {
      const room = await this.info();
      if (!room || room.hostId !== seat.id || room.locked) return;
      room.locked = true;
      await this.ctx.storage.put('room', room);
    } else if (msg?.t === 'kick') {
      await this.kick(seat, msg.id);
    }
  }

  private async kick(host: Seat, id: string): Promise<void> {
    const room = await this.info();
    if (!room || room.hostId !== host.id || room.locked || id === host.id || typeof id !== 'string' || !Object.hasOwn(room.tokens, id)) return;
    delete room.tokens[id];
    const socket = this.sockets().find((s) => seatOf(s).id === id);
    const ip = socket && seatOf(socket).ip;
    // Not the host's own network: that would shut out everyone else at home.
    if (ip && ip !== host.ip) room.banned = [...new Set([...(room.banned ?? []), ip])];
    await this.ctx.storage.put('room', room);
    if (!socket) return;
    say(socket, { t: 'error', code: 'kicked' });
    socket.close(4000, 'kicked');
    await this.gone(socket);
    await this.ctx.storage.delete(budgetKey(id));
  }

  override async webSocketClose(socket: WebSocket): Promise<void> {
    await this.gone(socket);
  }

  override async webSocketError(socket: WebSocket): Promise<void> {
    await this.gone(socket);
  }

  /** Too old, or empty for too long: forget everything. */
  override async alarm(): Promise<void> {
    const room = await this.info();
    const present = this.sockets();
    if (room && present.length > 0 && Date.now() < room.expires) {
      await this.ctx.storage.setAlarm(room.expires);
      return;
    }
    for (const s of present) {
      say(s, { t: 'error', code: 'expired' });
      s.close(4000, 'expired');
    }
    await this.ctx.storage.deleteAll();
  }

  private info(): Promise<RoomInfo | undefined> {
    return this.ctx.storage.get<RoomInfo>('room');
  }

  /** Sockets that hold a seat. */
  private sockets(): WebSocket[] {
    return this.ctx.getWebSockets().filter((s) => s.deserializeAttachment() !== null);
  }

  private async gone(socket: WebSocket): Promise<void> {
    const seat = socket.deserializeAttachment() as Seat | null;
    if (!seat) return;
    socket.serializeAttachment(null);
    // A new socket goes on with what this one had left.
    await this.ctx.storage.put(budgetKey(seat.id), { budget: seat.budget, at: seat.at } satisfies Budget);
    const left = this.sockets();
    for (const s of left) say(s, { t: 'left', id: seat.id });
    if (left.length === 0) await this.ctx.storage.setAlarm(Date.now() + EMPTY_GRACE);
  }
}

const seatOf = (s: WebSocket): Seat => s.deserializeAttachment() as Seat;

const newId = (): string => crypto.randomUUID().slice(0, 8);

function say(socket: WebSocket, msg: FromServer): void {
  try {
    socket.send(JSON.stringify(msg));
  } catch {
    // Closing right now: its close event tells the others.
  }
}

function parse(raw: string): ToServer | null {
  try {
    const msg: unknown = JSON.parse(raw);
    return typeof msg === 'object' && msg !== null && 't' in msg ? (msg as ToServer) : null;
  } catch {
    return null;
  }
}
