import { TICK_DT } from '../shared/constants';
import type { CapitalState, Phase, ProjectileKind, ProjectileState, ShipState, Team, Vec3, WorldState } from '../shared/types';
import { along, dist, lerp3 } from './math';
import { CLASS, CLASSES, type Codec, COUNT, ID, INPUT, POINTS, POS, ROT, Reader, SECONDS, SHOT_VEL, SPIN, UNIT, UNIT8, VEL, Writer, ufixed } from './wire';

// World snapshot codec.
//
// Every snapshot stands alone for ships, capital ships and the score, so a lost
// one costs nothing. Shots fly straight, so each is sent only when it appears
// (in SHOT_REPEATS snapshots in a row, against loss) and when it dies; the
// client flies it in between. A missile turns, so it goes out every time.
//
// What never changes in a match (hardpoint layout, maximum hp) comes from the
// template: the first state of a sim built from the same MatchConfig. Names and
// pilots come from the reliable roster message.

type OptionalKey<T> = { [K in keyof T]-?: undefined extends T[K] ? K : never }[keyof T];
type Packed = 'team' | 'cls' | 'boosting' | 'alive';
type Roster = 'pilotId' | 'name';

/** Fields every ship sends, in wire order. */
const SHIP_CORE: { [K in Exclude<keyof ShipState, OptionalKey<ShipState> | Packed | Roster>]: Codec<ShipState[K]> } = {
  id: ID,
  pos: POS,
  rot: ROT,
  vel: VEL,
  throttle: UNIT,
  hull: POINTS,
  hullMax: POINTS,
  shield: POINTS,
  shieldMax: POINTS,
  energy: UNIT,
  heat: UNIT,
  missiles: COUNT,
  lockTargetId: ID,
  lockProgress: UNIT8,
  respawnIn: SECONDS,
  kills: COUNT,
  deaths: COUNT,
};

interface Extra<T> {
  codec: Codec<T>;
  /** Not sent when this is true; the reader then leaves the field out. */
  atRest: (v: T, ship: ShipState) => boolean;
}
const num = (codec: Codec<number>, rest?: number): Extra<number> => ({ codec, atRest: (v) => v === rest });
const FLAG: Extra<boolean> = { codec: { write() {}, read: () => true }, atRest: (v) => !v };

/**
 * Optional ship fields, in wire order. A new optional field on ShipState is one
 * new line here (the compiler asks for it); at rest it costs nothing.
 */
const SHIP_EXTRA: { [K in OptionalKey<ShipState>]-?: Extra<NonNullable<ShipState[K]>> } = {
  angVel: { codec: SPIN, atRest: (v) => v[0] === 0 && v[1] === 0 && v[2] === 0 },
  evadeTime: num(SECONDS, 0),
  evadeDir: { codec: { write: (o, v) => o.u8(v + 1), read: (i) => (i.u8() - 1) as -1 | 0 | 1 }, atRest: (v) => v === 0 },
  evadeCooldown: num(SECONDS, 0),
  boostLock: FLAG,
  fireCooldown: num(SECONDS, 0),
  muzzle: num(COUNT, 0),
  coolDelay: num(SECONDS, 0),
  overheated: FLAG,
  missileCooldown: num(SECONDS, 0),
  missileReload: num(SECONDS),
  shieldDelay: num(SECONDS, 0),
  spawnProtect: num(SECONDS, 0),
  // Its seq tells the pilot which inputs the host has flown. Bots think afresh, so theirs stays home.
  lastInput: { codec: INPUT, atRest: (_, ship) => ship.pilotId === null },
  nextCls: { codec: CLASS, atRest: () => false },
  lastHitBy: num(ID, -1),
  lastHitAge: num(SECONDS),
};

const CORE = Object.entries(SHIP_CORE) as [keyof ShipState, Codec<unknown>][];
const EXTRA = Object.entries(SHIP_EXTRA) as [keyof ShipState, Extra<unknown>][];

function writeShip(o: Writer, s: ShipState): void {
  o.u8(s.team | (CLASSES.indexOf(s.cls) << 1) | (s.boosting ? 8 : 0) | (s.alive ? 16 : 0));
  for (const [key, codec] of CORE) codec.write(o, s[key]);
  let mask = 0;
  EXTRA.forEach(([key, x], n) => {
    if (s[key] !== undefined && !x.atRest(s[key], s)) mask += 2 ** n;
  });
  o.varint(mask);
  EXTRA.forEach(([key, x], n) => {
    if (Math.floor(mask / 2 ** n) % 2) x.codec.write(o, s[key]);
  });
}

function readShip(i: Reader, roster: ReadonlyMap<number, Seat>): ShipState {
  const b = i.u8();
  const s: Record<string, unknown> = {
    pilotId: null,
    name: '',
    team: b & 1,
    cls: CLASSES[(b >> 1) & 3] ?? 'fighter',
    boosting: (b & 8) !== 0,
    alive: (b & 16) !== 0,
  };
  for (const [key, codec] of CORE) s[key] = codec.read(i);
  const mask = i.varint();
  EXTRA.forEach(([key, x], n) => {
    if (Math.floor(mask / 2 ** n) % 2) s[key] = x.codec.read(i);
  });
  const seat = roster.get(s.id as number);
  if (seat) {
    s.pilotId = seat.pilotId;
    s.name = seat.name;
  }
  return s as unknown as ShipState;
}

function writeCapital(o: Writer, c: CapitalState, base: CapitalState): void {
  const moved = c.pos.some((v, k) => v !== base.pos[k]) || c.rot.some((v, k) => v !== base.rot[k]);
  o.u8((c.shielded ? 1 : 0) | (c.alive ? 2 : 0) | (moved ? 4 : 0));
  POINTS.write(o, c.hull);
  if (moved) {
    POS.write(o, c.pos);
    ROT.write(o, c.rot);
  }
  let hurt = 0;
  let dead = 0;
  c.hardpoints.forEach((h, n) => {
    if (h.hp !== h.hpMax) hurt += 2 ** n;
    if (!h.alive) dead += 2 ** n;
  });
  o.varint(hurt);
  o.varint(dead);
  for (const h of c.hardpoints) if (h.hp !== h.hpMax) POINTS.write(o, h.hp);
}

function readCapital(i: Reader, base: CapitalState): CapitalState {
  const b = i.u8();
  const hull = POINTS.read(i);
  const moved = (b & 4) !== 0;
  const pos = moved ? POS.read(i) : base.pos;
  const rot = moved ? ROT.read(i) : base.rot;
  const hurt = i.varint();
  const dead = i.varint();
  return {
    ...base,
    pos: [...pos],
    rot: [...rot],
    hull,
    shielded: (b & 1) !== 0,
    alive: (b & 2) !== 0,
    // Turret cooldowns stay home: after a host change every turret is simply ready.
    hardpoints: base.hardpoints.map((h, n) => ({
      ...h,
      hp: Math.floor(hurt / 2 ** n) % 2 ? POINTS.read(i) : h.hpMax,
      alive: Math.floor(dead / 2 ** n) % 2 === 0,
      cooldown: 0,
    })),
  };
}

// ------------------------------------------------------------------- shots

const SHOT_REPEATS = 3;
const KINDS: readonly ProjectileKind[] = ['laser', 'missile', 'flak'];
const PHASES: readonly Phase[] = ['warmup', 'battle', 'ended'];
const CAPITAL_DAMAGE = ufixed(2, 100);

interface Sighting {
  /** The tick it was seen like this; it flies straight from here. */
  tick: number;
  shot: ProjectileState;
  sent: number;
  seen: number;
}

function writeShot(o: Writer, r: Sighting, tick: number): void {
  const p = r.shot;
  ID.write(o, p.id);
  o.u8(
    KINDS.indexOf(p.kind) |
      (p.team << 2) |
      (p.targetId >= 0 ? 8 : 0) |
      (p.life !== undefined ? 16 : 0) |
      (p.damage !== undefined ? 32 : 0) |
      (p.capitalDamage !== undefined ? 64 : 0),
  );
  ID.write(o, p.ownerId);
  o.varint(tick - r.tick);
  POS.write(o, p.pos);
  SHOT_VEL.write(o, p.vel);
  if (p.targetId >= 0) ID.write(o, p.targetId);
  if (p.life !== undefined) SECONDS.write(o, p.life);
  if (p.damage !== undefined) POINTS.write(o, p.damage);
  if (p.capitalDamage !== undefined) CAPITAL_DAMAGE.write(o, p.capitalDamage);
}

function readShot(i: Reader, tick: number): { tick: number; shot: ProjectileState } {
  const id = ID.read(i);
  const b = i.u8();
  const ownerId = ID.read(i);
  const seenAt = tick - i.varint();
  const shot: ProjectileState = {
    id,
    kind: KINDS[b & 3] ?? 'laser',
    ownerId,
    team: ((b >> 2) & 1) as Team,
    pos: POS.read(i),
    vel: SHOT_VEL.read(i),
    targetId: b & 8 ? ID.read(i) : -1,
  };
  if (b & 16) shot.life = SECONDS.read(i);
  if (b & 32) shot.damage = POINTS.read(i);
  if (b & 64) shot.capitalDamage = CAPITAL_DAMAGE.read(i);
  return { tick: seenAt, shot };
}

/** Host side. Call observe() after every tick and encode() when a snapshot is due. */
export class SnapshotEncoder {
  private readonly shots = new Map<number, Sighting>();
  private gone: { id: number; tick: number; sent: number }[] = [];

  constructor(private readonly template: WorldState) {}

  observe(state: WorldState): void {
    const { tick } = state;
    for (const p of state.projectiles) {
      const r = this.shots.get(p.id);
      if (r && sameLine(r, p, tick)) {
        r.seen = tick;
      } else {
        this.shots.set(p.id, { tick, shot: { ...p, pos: [...p.pos], vel: [...p.vel] }, sent: 0, seen: tick });
      }
    }
    for (const [id, r] of this.shots) {
      if (r.seen === tick) continue;
      this.shots.delete(id);
      this.gone.push({ id, tick, sent: 0 });
    }
  }

  /** Send every live shot again, for a client that starts from nothing. */
  resend(): void {
    for (const r of this.shots.values()) r.sent = 0;
  }

  encode(state: WorldState): Uint8Array<ArrayBuffer> {
    const o = new Writer();
    o.uint(state.tick, 4);
    o.u8(PHASES.indexOf(state.phase) | ((state.winner === null ? 0 : state.winner + 1) << 2));
    o.f32(state.timeLeft);
    COUNT.write(o, state.score[0]);
    COUNT.write(o, state.score[1]);
    o.varint(state.ships.length);
    for (const s of state.ships) writeShip(o, s);
    state.capitals.forEach((c, n) => writeCapital(o, c, this.template.capitals[n]!));

    const fresh = [...this.shots.values()].filter((r) => r.sent < SHOT_REPEATS);
    o.varint(fresh.length);
    for (const r of fresh) {
      writeShot(o, r, state.tick);
      r.sent++;
    }
    o.varint(this.gone.length);
    for (const g of this.gone) {
      ID.write(o, g.id);
      o.varint(state.tick - g.tick);
      g.sent++;
    }
    this.gone = this.gone.filter((g) => g.sent < SHOT_REPEATS);
    return o.done();
  }
}

function sameLine(r: Sighting, p: ProjectileState, tick: number): boolean {
  if (p.kind === 'missile') return false;
  const v = r.shot.vel;
  return dist(v, p.vel) < 0.05 && dist(along(r.shot.pos, v, (tick - r.tick) * TICK_DT), p.pos) < 0.25;
}

interface Track {
  /** Where it was known to be, oldest first. A straight shot has one entry. */
  marks: { tick: number; shot: ProjectileState }[];
  /** Tick it vanished, or Infinity. */
  end: number;
}

/** Who sits in a ship: the slow-changing part of ShipState. */
export interface Seat {
  shipId: number;
  pilotId: string | null;
  name: string;
}

export const seatsOf = (state: WorldState): Seat[] => state.ships.map((s) => ({ shipId: s.id, pilotId: s.pilotId, name: s.name }));

/** How long past ticks can still be sampled. */
const KEEP_TICKS = 90;
/** A missile is in every snapshot. Silent this long, its end was lost. */
const MISSILE_SILENCE = 15;

/** Client side. */
export class SnapshotDecoder {
  private readonly tracks = new Map<number, Track>();
  private roster: Map<number, Seat>;
  private last = -1;

  constructor(private readonly template: WorldState) {
    this.roster = new Map(seatsOf(template).map((s) => [s.shipId, s]));
  }

  setRoster(seats: readonly Seat[]): void {
    this.roster = new Map(seats.map((s) => [s.shipId, s]));
  }

  /** Returns null for a snapshot older than one already read. Throws RangeError on a bad packet. */
  decode(bytes: Uint8Array): WorldState | null {
    const i = new Reader(bytes);
    const tick = i.uint(4);
    if (tick <= this.last) return null;
    const b = i.u8();
    const timeLeft = i.f32();
    const score: [number, number] = [COUNT.read(i), COUNT.read(i)];
    const ships: ShipState[] = [];
    for (let n = i.varint(); n > 0; n--) ships.push(readShip(i, this.roster));
    const capitals = this.template.capitals.map((c) => readCapital(i, c));
    const seen: { tick: number; shot: ProjectileState }[] = [];
    for (let n = i.varint(); n > 0; n--) seen.push(readShot(i, tick));
    const gone: [id: number, tick: number][] = [];
    for (let n = i.varint(); n > 0; n--) gone.push([ID.read(i), tick - i.varint()]);

    // Read in full: only now does it count.
    this.last = tick;
    for (const mark of seen) this.mark(mark);
    for (const [id, at] of gone) {
      const t = this.tracks.get(id);
      // An id can be used again: an old end must not kill a newer shot.
      if (t && t.marks[0]!.tick <= at) t.end = Math.min(t.end, at);
    }
    this.prune(tick);
    return {
      tick,
      phase: PHASES[b & 3] ?? 'battle',
      timeLeft,
      score,
      winner: ((b >> 2) & 3) === 0 ? null : ((((b >> 2) & 3) - 1) as Team),
      ships,
      projectiles: this.shotsAt(tick),
      capitals,
    };
  }

  /** Every shot in the air at a tick, whole or not, up to KEEP_TICKS back. */
  shotsAt(tick: number): ProjectileState[] {
    const out: ProjectileState[] = [];
    for (const { marks, end } of this.tracks.values()) {
      if (tick >= end || tick < marks[0]!.tick) continue;
      let n = marks.length - 1;
      while (marks[n]!.tick > tick) n--;
      const from = marks[n]!;
      const to = marks[n + 1];
      const sec = (tick - from.tick) * TICK_DT;
      const shot = { ...from.shot };
      if (shot.life !== undefined) {
        // Half a tick of grace: rounding must not end a shot the host still flies.
        if (shot.life - sec < -TICK_DT / 2) continue;
        shot.life = Math.max(0, shot.life - sec);
      }
      shot.pos = to ? lerp3(from.shot.pos, to.shot.pos, (tick - from.tick) / (to.tick - from.tick)) : along(from.shot.pos, from.shot.vel, sec);
      shot.vel = [...from.shot.vel] as Vec3;
      out.push(shot);
    }
    return out;
  }

  private mark(m: { tick: number; shot: ProjectileState }): void {
    const t = this.tracks.get(m.shot.id);
    const newest = t?.marks.at(-1);
    if (!t || !newest || (m.tick > newest.tick && (m.tick >= t.end || newest.shot.ownerId !== m.shot.ownerId || newest.shot.kind !== m.shot.kind))) {
      this.tracks.set(m.shot.id, { marks: [m], end: Infinity });
    } else if (m.tick > newest.tick) {
      t.marks.push(m);
    }
  }

  private prune(tick: number): void {
    for (const [id, t] of this.tracks) {
      const newest = t.marks.at(-1)!;
      if (t.end === Infinity && newest.shot.kind === 'missile' && tick - newest.tick > MISSILE_SILENCE) t.end = newest.tick + 1;
      if (newest.shot.life !== undefined) t.end = Math.min(t.end, newest.tick + Math.ceil(newest.shot.life / TICK_DT) + 1);
      if (t.end < tick - KEEP_TICKS) this.tracks.delete(id);
      while (t.marks.length > 2 && t.marks[1]!.tick < tick - KEEP_TICKS) t.marks.shift();
    }
  }
}
