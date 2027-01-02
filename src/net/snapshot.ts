import { LAST_LIGHT, TICK_DT } from '../shared/constants';
import type { CapitalState, MomentumState, Phase, ProjectileKind, ProjectileState, RoundState, ShipState, Team, Vec3, WaveState, WorldState } from '../shared/types';
import { along, lerp3 } from './math';
import { CLASS, CLASSES, type Codec, COUNT, ID, INPUT, POINTS, POS, ROT, Reader, SECONDS, SHIP_POINTS, SHOT_VEL, SPIN, UNIT, UNIT8, VEL, Writer, ufixed } from './wire';

// World snapshot codec.
//
// Every snapshot stands alone for ships, capital ships and the score, so a lost
// one costs nothing. Shots fly straight, so each is sent only when it appears
// (in SHOT_REPEATS snapshots in a row, against loss) and when it dies; the
// client flies it in between. A missile turns, so it goes out every time.
//
// What never changes in a match (hardpoint layout, maximum hp) comes from the
// template: the first state of a sim built from the same MatchConfig. Names and
// pilots come from the reliable roster message, bot brains from the 'minds' one.

type OptionalKey<T> = { [K in keyof T]-?: undefined extends T[K] ? K : never }[keyof T];

interface Extra<T> {
  codec: Codec<T>;
  /** Not sent when this is true; the reader then leaves the field out. */
  atRest: (v: T, ship: ShipState) => boolean;
}
const num = (codec: Codec<number>, rest?: number): Extra<number> => ({ codec, atRest: (v) => v === rest });
const FLAG: Extra<boolean> = { codec: { write() {}, read: () => true }, atRest: (v) => !v };

/** In tenths. Anything else would draw and hit a ship of another size than the host's. */
const SCALE: Codec<number> = {
  write: (o, v) => o.u8(Math.round(v * 10)),
  read: (i) => {
    const v = i.u8() / 10;
    if (!(v >= 1 && v <= 5)) throw new RangeError('bad scale');
    return v;
  },
};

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
  scale: { codec: SCALE, atRest: () => false },
  flares: num(COUNT, 0),
  flareReload: num(SECONDS, 0),
  flareCooldown: num(SECONDS, 0),
};

const EXTRA = Object.entries(SHIP_EXTRA) as [keyof ShipState, Extra<unknown>][];

function writeShip(o: Writer, s: ShipState, base: ShipState | undefined): void {
  const customMax = !base || s.hullMax !== base.hullMax || s.shieldMax !== base.shieldMax;
  const locked = s.alive && s.lockTargetId >= 0;
  const fullPrec = s.pilotId !== null;
  o.u8(
    s.team |
      (CLASSES.indexOf(s.cls) << 1) |
      (s.boosting ? 8 : 0) |
      (s.alive ? 16 : 0) |
      (customMax ? 32 : 0) |
      (locked ? 64 : 0) |
      (fullPrec ? 128 : 0),
  );
  ID.write(o, s.id);
  POS.write(o, s.pos);
  ROT.write(o, s.rot);
  // Always send velocity (even when dead) so death camera drift and explosion momentum match host/offline.
  VEL.write(o, s.vel);
  if (s.alive) {
    UNIT.write(o, s.throttle);
    SHIP_POINTS.write(o, s.hull);
    SHIP_POINTS.write(o, s.shield);
    // Human ships get full UNIT precision on energy and heat so client prediction agrees near thresholds.
    if (fullPrec) {
      UNIT.write(o, s.energy);
      UNIT.write(o, s.heat);
    } else {
      UNIT8.write(o, s.energy);
      UNIT8.write(o, s.heat);
    }
    COUNT.write(o, s.missiles);
    if (locked) {
      ID.write(o, s.lockTargetId);
      UNIT8.write(o, s.lockProgress);
    }
  } else {
    SECONDS.write(o, s.respawnIn);
    COUNT.write(o, s.missiles);
  }
  if (customMax) {
    SHIP_POINTS.write(o, s.hullMax);
    SHIP_POINTS.write(o, s.shieldMax);
  }
  COUNT.write(o, s.kills);
  COUNT.write(o, s.deaths);

  let mask = 0;
  for (let n = 0; n < EXTRA.length; n++) {
    const [key, x] = EXTRA[n]!;
    const v = s[key];
    if (v !== undefined && !x.atRest(v, s)) mask |= 1 << n;
  }
  o.varint(mask >>> 0);
  if (mask !== 0) {
    for (let n = 0; n < EXTRA.length; n++) {
      if ((mask & (1 << n)) !== 0) EXTRA[n]![1].codec.write(o, s[EXTRA[n]![0]]);
    }
  }
}

function readShip(i: Reader, roster: ReadonlyMap<number, Seat>, templateShips: readonly ShipState[]): ShipState {
  const b = i.u8();
  const team = (b & 1) as Team;
  const cls = CLASSES[(b >> 1) & 3] ?? 'fighter';
  const boosting = (b & 8) !== 0;
  const alive = (b & 16) !== 0;
  const customMax = (b & 32) !== 0;
  const locked = (b & 64) !== 0;
  const fullPrec = (b & 128) !== 0;

  const id = ID.read(i);
  const pos = POS.read(i);
  const rot = ROT.read(i);
  const vel = VEL.read(i);
  let throttle: number;
  let hull: number;
  let shield: number;
  let energy: number;
  let heat: number;
  let missiles: number;
  let lockTargetId = -1;
  let lockProgress = 0;
  let respawnIn = 0;
  if (alive) {
    throttle = UNIT.read(i);
    hull = SHIP_POINTS.read(i);
    shield = SHIP_POINTS.read(i);
    energy = fullPrec ? UNIT.read(i) : UNIT8.read(i);
    heat = fullPrec ? UNIT.read(i) : UNIT8.read(i);
    missiles = COUNT.read(i);
    if (locked) {
      lockTargetId = ID.read(i);
      lockProgress = UNIT8.read(i);
    }
  } else {
    throttle = 0;
    hull = 0;
    shield = 0;
    energy = 0;
    heat = 0;
    respawnIn = SECONDS.read(i);
    missiles = COUNT.read(i);
  }
  const base = templateShips[id];
  const hullMax = customMax ? SHIP_POINTS.read(i) : (base?.hullMax ?? 100);
  const shieldMax = customMax ? SHIP_POINTS.read(i) : (base?.shieldMax ?? 80);
  const kills = COUNT.read(i);
  const deaths = COUNT.read(i);

  const seat = roster.get(id);
  const s: Record<string, unknown> = {
    id,
    pilotId: seat ? seat.pilotId : null,
    name: seat ? seat.name : '',
    team,
    cls,
    pos,
    rot,
    vel,
    throttle,
    boosting,
    hull,
    hullMax,
    shield,
    shieldMax,
    energy,
    heat,
    missiles,
    lockTargetId,
    lockProgress,
    alive,
    respawnIn,
    kills,
    deaths,
  };
  const mask = i.varint();
  if (mask !== 0) {
    for (let n = 0; n < EXTRA.length; n++) {
      if ((mask & (1 << n)) !== 0) {
        const [key, x] = EXTRA[n]!;
        s[key] = x.codec.read(i);
      }
    }
  }
  return s as unknown as ShipState;
}

function writeCapital(o: Writer, c: CapitalState, base: CapitalState): void {
  const moved =
    c.pos[0] !== base.pos[0] || c.pos[1] !== base.pos[1] || c.pos[2] !== base.pos[2] ||
    c.rot[0] !== base.rot[0] || c.rot[1] !== base.rot[1] || c.rot[2] !== base.rot[2] || c.rot[3] !== base.rot[3];
  o.u8((c.shielded ? 1 : 0) | (c.alive ? 2 : 0) | (moved ? 4 : 0));
  POINTS.write(o, c.hull);
  if (moved) {
    POS.write(o, c.pos);
    ROT.write(o, c.rot);
  }
  let hurt = 0;
  let dead = 0;
  const hps = c.hardpoints;
  for (let n = 0; n < hps.length; n++) {
    const h = hps[n]!;
    if (h.hp !== h.hpMax) hurt |= 1 << n;
    if (!h.alive) dead |= 1 << n;
  }
  o.varint(hurt >>> 0);
  o.varint(dead >>> 0);
  if (hurt !== 0) {
    for (let n = 0; n < hps.length; n++) {
      const h = hps[n]!;
      if (h.hp !== h.hpMax) POINTS.write(o, h.hp);
    }
  }
}

function readCapital(i: Reader, base: CapitalState): CapitalState {
  const b = i.u8();
  const hull = POINTS.read(i);
  const moved = (b & 4) !== 0;
  const pos: Vec3 = moved ? POS.read(i) : [base.pos[0], base.pos[1], base.pos[2]];
  const rot = moved ? ROT.read(i) : ([base.rot[0], base.rot[1], base.rot[2], base.rot[3]] as CapitalState['rot']);
  const hurt = i.varint();
  const dead = i.varint();
  const baseHps = base.hardpoints;
  const hardpoints = new Array(baseHps.length);
  for (let n = 0; n < baseHps.length; n++) {
    const h = baseHps[n]!;
    hardpoints[n] = {
      id: h.id,
      kind: h.kind,
      localPos: h.localPos,
      hp: (hurt & (1 << n)) !== 0 ? POINTS.read(i) : h.hpMax,
      hpMax: h.hpMax,
      alive: (dead & (1 << n)) === 0,
      cooldown: 0,
    };
  }
  return {
    id: base.id,
    team: base.team,
    pos,
    rot,
    hull,
    hullMax: base.hullMax,
    shielded: (b & 1) !== 0,
    alive: (b & 2) !== 0,
    // Turret cooldowns stay home: after a host change every turret is simply ready.
    hardpoints,
  };
}

// -------------------------------------------------------------- mode state

/** Bits of the byte after the capital ships: which mode's blocks follow, in this order. */
const MODE_BLOCK = { momentum: 1, round: 2, wave: 4 } as const;

function writeMomentum(o: Writer, m: MomentumState): void {
  o.u8((m.attacker === null ? 0 : m.attacker + 1) | (m.finale ? 4 : 0));
  o.f32(m.bar);
  o.f32(m.strength);
}

function readMomentum(i: Reader): MomentumState {
  const b = i.u8();
  const bar = i.f32();
  const strength = i.f32();
  // Written so that NaN fails too.
  if (b > 7 || (b & 3) === 3 || !(Math.abs(bar) <= 1) || !(strength >= 0 && strength <= 1)) throw new RangeError('bad momentum');
  return { bar, attacker: (b & 3) === 0 ? null : (((b & 3) - 1) as Team), strength, finale: (b & 4) !== 0 };
}

function writeRound(o: Writer, r: RoundState): void {
  o.u8(r.n);
  o.u8(r.winner === null ? 0 : r.winner + 1);
}

function readRound(i: Reader): RoundState {
  const n = i.u8();
  const winner = i.u8();
  if (n < 1 || winner > 2) throw new RangeError('bad round');
  return { n, winner: winner === 0 ? null : ((winner - 1) as Team) };
}

function writeWave(o: Writer, w: WaveState): void {
  o.u8(w.n);
  o.u8(w.side);
  o.u8(w.left);
  o.u8(w.lives);
  o.f32(w.pause);
}

function readWave(i: Reader): WaveState {
  const n = i.u8();
  const side = i.u8();
  const left = i.u8();
  const lives = i.u8();
  const pause = i.f32();
  // Written so that NaN fails too.
  if (n < 1 || n > LAST_LIGHT.waves || side > 1 || !(pause >= 0 && pause <= LAST_LIGHT.pauseSec)) throw new RangeError('bad wave');
  return { n, side: side as Team, left, lives, pause };
}

// ------------------------------------------------------------------- shots

const SHOT_REPEATS = 3;
/** Far more than ten ships and all turrets can have in the air: a larger count is a damaged packet. */
export const MAX_SHOTS = 4096;
const KINDS: readonly ProjectileKind[] = ['laser', 'missile', 'flak', 'flare'];
const PHASES: readonly Phase[] = ['warmup', 'battle', 'ended', 'roundover'];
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
  private readonly gone: { id: number; tick: number; sent: number }[] = [];
  private readonly writer = new Writer();

  constructor(private readonly template: WorldState) {}

  observe(state: WorldState): void {
    const { tick } = state;
    const list = state.projectiles;
    for (let i = 0; i < list.length; i++) {
      const p = list[i]!;
      const r = this.shots.get(p.id);
      if (r && sameLine(r, p, tick)) {
        r.seen = tick;
      } else {
        this.shots.set(p.id, { tick, shot: { ...p, pos: [p.pos[0], p.pos[1], p.pos[2]], vel: [p.vel[0], p.vel[1], p.vel[2]] }, sent: 0, seen: tick });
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
    const o = this.writer;
    o.reset();
    o.uint(state.tick, 4);
    const { rng, nextProjectileId } = state;
    o.u8(
      PHASES.indexOf(state.phase) |
        ((state.winner === null ? 0 : state.winner + 1) << 2) |
        (rng !== undefined ? 16 : 0) |
        (nextProjectileId !== undefined ? 32 : 0),
    );
    // For a takeover: both must belong to exactly this tick.
    if (rng !== undefined) o.uint(rng, 4);
    if (nextProjectileId !== undefined) COUNT.write(o, nextProjectileId);
    o.f32(state.timeLeft);
    COUNT.write(o, state.score[0]);
    COUNT.write(o, state.score[1]);
    const ships = state.ships;
    const baseShips = this.template.ships;
    o.varint(ships.length);
    for (let i = 0; i < ships.length; i++) {
      const s = ships[i]!;
      writeShip(o, s, baseShips[s.id]);
    }
    for (let n = 0; n < state.capitals.length; n++) {
      writeCapital(o, state.capitals[n]!, this.template.capitals[n]!);
    }
    o.u8((state.momentum ? MODE_BLOCK.momentum : 0) | (state.round ? MODE_BLOCK.round : 0) | (state.wave ? MODE_BLOCK.wave : 0));
    if (state.momentum) writeMomentum(o, state.momentum);
    if (state.round) writeRound(o, state.round);
    if (state.wave) writeWave(o, state.wave);

    let freshCount = 0;
    for (const r of this.shots.values()) if (r.sent < SHOT_REPEATS) freshCount++;
    o.varint(freshCount);
    if (freshCount > 0) {
      for (const r of this.shots.values()) {
        if (r.sent < SHOT_REPEATS) {
          writeShot(o, r, state.tick);
          r.sent++;
        }
      }
    }
    o.varint(this.gone.length);
    let keepGone = 0;
    for (let i = 0; i < this.gone.length; i++) {
      const g = this.gone[i]!;
      ID.write(o, g.id);
      o.varint(state.tick - g.tick);
      g.sent++;
      if (g.sent < SHOT_REPEATS) this.gone[keepGone++] = g;
    }
    this.gone.length = keepGone;
    return o.done();
  }
}

function sameLine(r: Sighting, p: ProjectileState, tick: number): boolean {
  if (p.kind === 'missile') return false;
  const v = r.shot.vel;
  const dvx = v[0] - p.vel[0];
  const dvy = v[1] - p.vel[1];
  const dvz = v[2] - p.vel[2];
  if (dvx * dvx + dvy * dvy + dvz * dvz >= 0.0025) return false;
  const dt = (tick - r.tick) * TICK_DT;
  const dpx = r.shot.pos[0] + v[0] * dt - p.pos[0];
  const dpy = r.shot.pos[1] + v[1] * dt - p.pos[1];
  const dpz = r.shot.pos[2] + v[2] * dt - p.pos[2];
  return dpx * dpx + dpy * dpy + dpz * dpz < 0.0625;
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
    const rng = b & 16 ? i.uint(4) : undefined;
    const nextProjectileId = b & 32 ? COUNT.read(i) : undefined;
    const timeLeft = i.f32();
    const score: [number, number] = [COUNT.read(i), COUNT.read(i)];
    const shipCount = i.varint();
    const baseShips = this.template.ships;
    if (shipCount !== baseShips.length) throw new RangeError('wrong number of ships');
    const ships: ShipState[] = new Array(shipCount);
    for (let n = 0; n < shipCount; n++) {
      const ship = readShip(i, this.roster, baseShips);
      if (ship.id !== n) throw new RangeError('ships out of order');
      ships[n] = ship;
    }
    const baseCaps = this.template.capitals;
    const capitals: CapitalState[] = new Array(baseCaps.length);
    for (let n = 0; n < baseCaps.length; n++) capitals[n] = readCapital(i, baseCaps[n]!);
    const blocks = i.u8();
    const momentum = blocks & MODE_BLOCK.momentum ? readMomentum(i) : undefined;
    const round = blocks & MODE_BLOCK.round ? readRound(i) : undefined;
    const wave = blocks & MODE_BLOCK.wave ? readWave(i) : undefined;
    const seenCount = i.varint();
    if (seenCount > MAX_SHOTS) throw new RangeError('too many shots');
    // Grown as they are read: a short packet must not reserve room for what it only claims.
    const seen: { tick: number; shot: ProjectileState }[] = [];
    for (let n = 0; n < seenCount; n++) seen.push(readShot(i, tick));
    const goneCount = i.varint();
    if (goneCount > MAX_SHOTS) throw new RangeError('too many ended shots');
    const gone: [id: number, tick: number][] = [];
    for (let n = 0; n < goneCount; n++) gone.push([ID.read(i), tick - i.varint()]);

    // Read in full: only now does it count.
    this.last = tick;
    for (let n = 0; n < seenCount; n++) this.mark(seen[n]!);
    for (let n = 0; n < goneCount; n++) {
      const [id, at] = gone[n]!;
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
      ...(momentum && { momentum }),
      rng,
      nextProjectileId,
      ...(round && { round }),
      ...(wave && { wave }),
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
      const src = from.shot;
      let life = src.life;
      if (life !== undefined) {
        // Half a tick of grace: rounding must not end a shot the host still flies.
        if (life - sec < -TICK_DT / 2) continue;
        life = Math.max(0, life - sec);
      }
      const pos = to ? lerp3(src.pos, to.shot.pos, (tick - from.tick) / (to.tick - from.tick)) : along(src.pos, src.vel, sec);
      const shot: ProjectileState = {
        id: src.id,
        kind: src.kind,
        ownerId: src.ownerId,
        team: src.team,
        pos,
        vel: [src.vel[0], src.vel[1], src.vel[2]],
        targetId: src.targetId,
      };
      if (life !== undefined) shot.life = life;
      if (src.damage !== undefined) shot.damage = src.damage;
      if (src.capitalDamage !== undefined) shot.capitalDamage = src.capitalDamage;
      out.push(shot);
    }
    return out;
  }

  private mark(m: { tick: number; shot: ProjectileState }): void {
    const t = this.tracks.get(m.shot.id);
    const newest = t?.marks[t.marks.length - 1];
    if (!t || !newest || (m.tick > newest.tick && (m.tick >= t.end || newest.shot.ownerId !== m.shot.ownerId || newest.shot.kind !== m.shot.kind))) {
      this.tracks.set(m.shot.id, { marks: [m], end: Infinity });
    } else if (m.tick > newest.tick) {
      t.marks.push(m);
    }
  }

  private prune(tick: number): void {
    for (const [id, t] of this.tracks) {
      const newest = t.marks[t.marks.length - 1]!;
      if (t.end === Infinity && newest.shot.kind === 'missile' && tick - newest.tick > MISSILE_SILENCE) t.end = newest.tick + 1;
      if (newest.shot.life !== undefined) t.end = Math.min(t.end, newest.tick + Math.ceil(newest.shot.life / TICK_DT) + 1);
      if (t.end < tick - KEEP_TICKS) this.tracks.delete(id);
      while (t.marks.length > 2 && t.marks[1]!.tick < tick - KEEP_TICKS) t.marks.shift();
    }
  }
}
