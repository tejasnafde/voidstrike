import { DurableObject } from 'cloudflare:workers';
import { CODE_PATTERN, type FromServer, MAX_SIGNAL_CHARS, PING, PONG, type SignalErrorCode, type ToServer } from '../../src/net/signal-protocol';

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
/** Per socket: a burst of ICE candidates fits, a flood does not. */
const BURST = 200;
const REFILL_PER_SEC = 10;

export default {
  fetch(request, env): Response | Promise<Response> {
    const url = new URL(request.url);
    const code = /^\/room\/([^/]+)$/.exec(url.pathname)?.[1];
    if (code === undefined) return new Response('Voidstrike signaling', { status: url.pathname === '/' ? 200 : 404 });
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return new Response('Expected a WebSocket', { status: 426 });
    if (!CODE_PATTERN.test(code)) return refuse('bad-code');
    return env.ROOMS.get(env.ROOMS.idFromName(code)).fetch(request);
  },
} satisfies ExportedHandler<Env>;

/** A browser cannot read the status of a refused upgrade, so say it over the socket. */
function refuse(code: SignalErrorCode): Response {
  const { 0: client, 1: server } = new WebSocketPair();
  server.accept();
  server.send(JSON.stringify({ t: 'error', code } satisfies FromServer));
  server.close(4000, code);
  return new Response(null, { status: 101, webSocket: client });
}

interface RoomInfo {
  hostId: string;
  locked: boolean;
  expires: number;
  /** Everyone who was ever let in, with the secret that lets them come back. */
  tokens: Record<string, string>;
}

/** Kept on the socket, so it survives hibernation. */
interface Seat {
  id: string;
  budget: number;
  at: number;
}

export class Room extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(PING, PONG));
  }

  override async fetch(request: Request): Promise<Response> {
    const query = new URL(request.url).searchParams;
    let room = await this.info();
    const present = this.sockets();

    let id = query.get('id') ?? '';
    if (query.has('create')) {
      if (room) return refuse('taken');
      id = newId();
      room = { hostId: id, locked: false, expires: Date.now() + ROOM_LIFE, tokens: {} };
    } else if (!room) {
      return refuse('not-found');
    } else if (id) {
      if (!Object.hasOwn(room.tokens, id) || room.tokens[id] !== query.get('token')) return refuse('not-found');
    } else {
      if (room.locked) return refuse('locked');
      if (present.length >= MAX_PEERS) return refuse('full');
      id = newId();
    }

    // Coming back replaces the old socket, which may not know yet that it is dead.
    for (const old of present) {
      if (seatOf(old).id !== id) continue;
      old.serializeAttachment(null);
      old.close(4001, 'replaced');
    }
    const token = (room.tokens[id] ??= crypto.randomUUID());
    await this.ctx.storage.put('room', room);
    await this.ctx.storage.setAlarm(room.expires);

    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ id, budget: BURST, at: Date.now() } satisfies Seat);
    const others = this.sockets().filter((s) => s !== server);
    say(server, { t: 'welcome', id, token, hostId: room.hostId, peers: others.map((s) => seatOf(s).id) });
    for (const s of others) say(s, { t: 'joined', id });
    return new Response(null, { status: 101, webSocket: client });
  }

  override async webSocketMessage(socket: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    const seat = socket.deserializeAttachment() as Seat | null;
    if (!seat) return;
    const now = Date.now();
    seat.budget = Math.min(BURST, seat.budget + ((now - seat.at) / 1000) * REFILL_PER_SEC) - 1;
    seat.at = now;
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
    }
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
