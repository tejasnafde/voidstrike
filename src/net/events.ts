import type { ProjectileKind, SimEvent, Team } from '../shared/types';
import { type Codec, DIR, ID, POINTS, POS, Reader, Writer, ufixed } from './wire';

// SimEvents, batched on the reliable channel. The frequent ones get a compact
// form; every other variant, including ones added later, travels as JSON.

export interface TimedEvent {
  tick: number;
  event: SimEvent;
}

const KINDS: readonly ProjectileKind[] = ['laser', 'missile', 'flak', 'flare'];
const KIND: Codec<ProjectileKind> = { write: (o, v) => o.u8(KINDS.indexOf(v)), read: (i) => KINDS[i.u8()] ?? 'laser' };
const TEAM: Codec<Team> = { write: (o, v) => o.u8(v), read: (i) => (i.u8() & 1) as Team };
const BOOL: Codec<boolean> = { write: (o, v) => o.u8(v ? 1 : 0), read: (i) => i.u8() !== 0 };
const SPEED = ufixed(2, 40);

type Hot = 'fire' | 'hit' | 'impact' | 'flakburst' | 'scrape';
type Of<T extends Hot> = Extract<SimEvent, { type: T }>;
type Table = { [T in Hot]: { [K in Exclude<keyof Of<T>, 'type'>]-?: Codec<Of<T>[K]> } };

const TABLE: Table = {
  fire: { ownerId: ID, kind: KIND, pos: POS, dir: DIR, team: TEAM },
  hit: { targetId: ID, byId: ID, pos: POS, onShield: BOOL, damage: POINTS },
  impact: { kind: KIND, pos: POS },
  flakburst: { pos: POS, team: TEAM },
  scrape: { shipId: ID, pos: POS, speed: SPEED },
};
const HOT = Object.entries(TABLE).map(([type, fields]) => ({ type, fields: Object.entries(fields) as [string, Codec<unknown>][] }));
const HOT_BY_TYPE = new Map(HOT.map((h, i) => [h.type, i]));
const AS_JSON = 255;

/** seq counts batches from 1, so a reader can prove it missed or repeated none. */
export function writeEvents(o: Writer, seq: number, list: readonly TimedEvent[]): void {
  const base = list[0]?.tick ?? 0;
  o.varint(seq);
  o.varint(base);
  o.varint(list.length);
  for (let idx = 0; idx < list.length; idx++) {
    const { tick, event } = list[idx]!;
    o.varint(tick - base);
    const code = HOT_BY_TYPE.get(event.type);
    if (code !== undefined) {
      const hot = HOT[code]!;
      o.u8(code);
      for (let f = 0; f < hot.fields.length; f++) {
        const [key, codec] = hot.fields[f]!;
        codec.write(o, (event as unknown as Record<string, unknown>)[key]);
      }
    } else {
      o.u8(AS_JSON);
      o.text(JSON.stringify(event));
    }
  }
}

export function readEvents(i: Reader): { seq: number; list: TimedEvent[] } {
  const seq = i.varint();
  const base = i.varint();
  const list: TimedEvent[] = [];
  for (let n = i.varint(); n > 0; n--) {
    const tick = base + i.varint();
    const code = i.u8();
    if (code === AS_JSON) {
      list.push({ tick, event: JSON.parse(i.text()) as SimEvent });
      continue;
    }
    const hot = HOT[code];
    if (!hot) throw new RangeError('unknown event');
    const event: Record<string, unknown> = { type: hot.type };
    for (const [key, codec] of hot.fields) event[key] = codec.read(i);
    list.push({ tick, event: event as unknown as SimEvent });
  }
  return { seq, list };
}
