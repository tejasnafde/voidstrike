import { MAX_PLAYERS, TEAM_SIZE } from '../shared/constants';
import type { GameMode, InputCmd, LobbyPlayer, MatchConfig, ShipStats } from '../shared/types';
import type { Seat } from './snapshot';
import { CLASSES, INPUT, Reader, Writer } from './wire';

/** Raise on any change to the wire format or to how ships fly: peers with another number are turned away. */
export const PROTOCOL = 13;

/** First byte of every packet between peers. */
export const KIND = { control: 0, snapshot: 1, inputs: 2, events: 3, ping: 4, pong: 5 } as const;

export type PlayerPatch = Partial<Pick<LobbyPlayer, 'name' | 'team' | 'cls' | 'ready'>>;
export type StartOptions = { durationSec: number; botSkill: number; mode?: GameMode; killLimit?: number };
/** What the host has picked in the lobby so far, shown to the guests before the start. */
export type LobbyOptions = { mode: GameMode; durationSec: number; botSkill: number; killLimit?: number };

/** Reliable JSON messages. */
export type Control =
  // Lobby, client to host
  /** build: commit the game was built from, for the log only. */
  /** patch: the seat to keep, from a player who comes back from a match. */
  | { t: 'hello'; protocol: number; name: string; build?: string; patch?: PlayerPatch }
  | { t: 'set'; patch: PlayerPatch }
  // Lobby, host to client
  | { t: 'reject'; reason: string }
  | { t: 'lobby'; players: LobbyPlayer[]; options?: LobbyOptions }
  /** order: peer ids in join order, the host first. The next one takes over when it is lost. */
  | { t: 'start'; config: MatchConfig; order: string[] }
  // Match, host to client
  | { t: 'roster'; order: string[]; seats: Seat[] }
  | { t: 'resume'; tick: number; order: string[]; seats: Seat[] }
  /** Bot brains (WorldState.bots) and stats, so whoever takes over goes on with them. The last one comes with the end of the match. */
  | { t: 'minds'; bots: unknown; stats?: ShipStats[] }
  /** Answer to a rejoin while the old host is still fine from here. */
  | { t: 'host-alive' }
  /** Answer to 'back': the whole match, for a peer that kept nothing but its seat. */
  | { t: 'match'; config: MatchConfig; order: string[]; seats: Seat[] }
  /** To an old host that was cut off and plays on alone: the others went on here. */
  | { t: 'moved' }
  /** Who has the match loaded. The first snapshot says that it has started. */
  | { t: 'loading'; ready: string[] }
  // Match, client to host
  /** The match is loaded here: this player can fly. */
  | { t: 'ready' }
  // Match, client to the peer it expects to be the new host
  | { t: 'rejoin' }
  // Match, from a peer whose game was restarted to anyone in the room
  | { t: 'back'; protocol: number }
  /** Answer to 'back' or 'hello' from a peer that does not host: who does. */
  | { t: 'host'; id: string };

const SCRATCH_WRITER = new Writer();

export const packet = (kind: number, body: (o: Writer) => void): Uint8Array<ArrayBuffer> => {
  SCRATCH_WRITER.reset();
  SCRATCH_WRITER.u8(kind);
  body(SCRATCH_WRITER);
  return SCRATCH_WRITER.done();
};

export const control = (msg: Control): Uint8Array<ArrayBuffer> => packet(KIND.control, (o) => o.text(JSON.stringify(msg)));

const rounded = (_: string, v: unknown): unknown => (typeof v === 'number' ? Math.round(v * 1000) / 1000 : v);

/** Rounded: raw floats would make it two thirds bigger. */
export const minds = (bots: unknown, stats?: readonly ShipStats[]): Uint8Array<ArrayBuffer> =>
  control(JSON.parse(JSON.stringify({ t: 'minds', bots, stats }, rounded)) as Control);

type Fields = Readonly<Record<string, unknown>>;
type Check = (v: unknown) => boolean;

const text: Check = (v) => typeof v === 'string';
const flag: Check = (v) => typeof v === 'boolean';
const finite: Check = (v) => Number.isFinite(v);
const optional = (ok: Check): Check => (v) => v === undefined || ok(v);
const oneOf = (...list: readonly unknown[]): Check => (v) => list.includes(v);
const shape = (fields: Record<string, Check>): Check => {
  const all = Object.entries(fields);
  return (v) => typeof v === 'object' && v !== null && !Array.isArray(v) && all.every(([key, ok]) => ok((v as Fields)[key]));
};
const list = (ok: Check, min: number, max: number): Check => (v) => Array.isArray(v) && v.length >= min && v.length <= max && v.every(ok);

const SHIPS = TEAM_SIZE * 2;
const mode = oneOf('fleet', 'dogfight', 'lastwing', 'lastlight');
const slot = { pilotId: text, name: text, team: oneOf(0, 1), cls: oneOf(...CLASSES) };
const order: Check = (v) => list(text, 1, MAX_PLAYERS)(v) && new Set(v as string[]).size === (v as string[]).length;
const seats = list(shape({ shipId: (v) => Number.isInteger(v) && (v as number) >= 0 && (v as number) < SHIPS, pilotId: (v) => v === null || text(v), name: text }), 0, SHIPS);

const matchConfig = shape({ seed: finite, mode: optional(mode), killLimit: optional(finite), players: list(shape(slot), 1, MAX_PLAYERS), durationSec: finite, botSkill: finite });

/** What each message must look like: they come from other machines. A new kind of message does not compile without its line. */
const CONTROL: { readonly [T in Control['t']]: Check } = {
  // Roster.patch() looks at each field of a patch by itself.
  hello: shape({ protocol: finite, name: text, build: optional(text), patch: optional(shape({})) }),
  set: shape({ patch: shape({}) }),
  reject: shape({ reason: text }),
  lobby: shape({
    players: list(shape({ ...slot, isHost: flag, ready: flag }), 0, MAX_PLAYERS),
    options: optional(shape({ mode, durationSec: finite, botSkill: finite, killLimit: optional(finite) })),
  }),
  start: shape({ config: matchConfig, order }),
  roster: shape({ order, seats }),
  resume: shape({ tick: (v) => Number.isInteger(v) && (v as number) >= 0, order, seats }),
  // The brains are checked in brains.ts when they are needed.
  minds: shape({ stats: optional(list(shape({ shipDamage: finite, flagshipDamage: finite, generators: finite, missileHits: finite, bestStreak: finite, streak: finite }), SHIPS, SHIPS)) }),
  'host-alive': () => true,
  rejoin: () => true,
  match: shape({ config: matchConfig, order, seats }),
  moved: () => true,
  loading: shape({ ready: list(text, 0, MAX_PLAYERS) }),
  ready: () => true,
  back: shape({ protocol: finite }),
  host: shape({ id: text }),
};

/** Null for anything that is not a complete control message. */
export function readControl(data: Uint8Array): Control | null {
  if (data[0] !== KIND.control) return null;
  try {
    const msg: unknown = JSON.parse(new Reader(data.subarray(1)).text());
    if (typeof msg !== 'object' || msg === null) return null;
    const { t } = msg as Fields;
    return typeof t === 'string' && Object.hasOwn(CONTROL, t) && CONTROL[t as Control['t']](msg) ? (msg as Control) : null;
  } catch {
    return null;
  }
}

export function framed(kind: number, body: Uint8Array): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(body.length + 1);
  out[0] = kind;
  out.set(body, 1);
  return out;
}

/** Every input the host has not confirmed yet, newest last, so one lost packet costs nothing. */
export const inputs = (cmds: readonly InputCmd[]): Uint8Array<ArrayBuffer> =>
  packet(KIND.inputs, (o) => {
    o.u8(cmds.length);
    for (const c of cmds) INPUT.write(o, c);
  });

export function readInputs(i: Reader): InputCmd[] {
  const out: InputCmd[] = [];
  for (let n = i.u8(); n > 0; n--) out.push(INPUT.read(i));
  return out;
}
