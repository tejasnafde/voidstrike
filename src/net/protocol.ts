import type { GameMode, InputCmd, LobbyPlayer, MatchConfig } from '../shared/types';
import type { Seat } from './snapshot';
import { INPUT, Reader, Writer } from './wire';

/** Raise on any change to the wire format or to how ships fly: peers with another number are turned away. */
export const PROTOCOL = 5;

/** First byte of every packet between peers. */
export const KIND = { control: 0, snapshot: 1, inputs: 2, events: 3, ping: 4, pong: 5 } as const;

export type PlayerPatch = Partial<Pick<LobbyPlayer, 'name' | 'team' | 'cls' | 'ready'>>;
export type StartOptions = { durationSec: number; botSkill: number; mode?: GameMode; killLimit?: number };
/** What the host has picked in the lobby so far, shown to the guests before the start. */
export type LobbyOptions = { mode: GameMode; durationSec: number; botSkill: number; killLimit?: number };

/** Reliable JSON messages. */
export type Control =
  // Lobby, client to host
  | { t: 'hello'; protocol: number; name: string }
  | { t: 'set'; patch: PlayerPatch }
  // Lobby, host to client
  | { t: 'reject'; reason: string }
  | { t: 'lobby'; players: LobbyPlayer[]; options?: LobbyOptions }
  /** order: peer ids in join order, the host first. The next one takes over when it is lost. */
  | { t: 'start'; config: MatchConfig; order: string[] }
  // Match, host to client
  | { t: 'roster'; order: string[]; seats: Seat[] }
  | { t: 'resume'; tick: number; order: string[]; seats: Seat[] }
  /** Bot brains (WorldState.bots), so whoever takes over goes on with the same bots. */
  | { t: 'minds'; bots: unknown }
  /** Answer to a rejoin while the old host is still fine from here. */
  | { t: 'host-alive' }
  // Match, client to the peer it expects to be the new host
  | { t: 'rejoin' };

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
export const minds = (bots: unknown): Uint8Array<ArrayBuffer> => control({ t: 'minds', bots: JSON.parse(JSON.stringify(bots, rounded)) });

/** Null for anything that is not a control message. */
export function readControl(data: Uint8Array): Control | null {
  if (data[0] !== KIND.control) return null;
  try {
    const msg: unknown = JSON.parse(new Reader(data.subarray(1)).text());
    return typeof msg === 'object' && msg !== null && 't' in msg ? (msg as Control) : null;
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
