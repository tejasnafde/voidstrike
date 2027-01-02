import { TICK_DT } from '../shared/constants';
import { acos, atan2, cos, exp, sin } from '../shared/dmath';
import { ASTEROIDS, CAPITALS, HANGAR, MOON, MOON_FRAME, STATION, canyonCrossV, canyonLongU, moonHeight } from '../shared/map';
import { FLARE, LASER, SHIP_STATS, shipRadius } from '../shared/ships';
import type { InputCmd, ShipState, Vec3 } from '../shared/types';
import { sightTo } from './combat';
import { turnFactor } from './flight';
import { attackerOf, underAttack } from './momentum';
import { capitalPoint, freePath } from './terrain';
import { clamp, dist, dot, forward, len, normalize, rotate, unrotate } from './vec';
import { type Ctx, HARDPOINTS, NEUTRAL, REACTOR_POS, enemyOf, hardpointState, isTarget, leadPoint, rand, shipById, targetPos } from './world';

// Bots fly through the same InputCmd as people: no hidden speed, and less of the
// turn rate. What makes one better is aim error, reaction time and nerve.

const DT = TICK_DT;

/**
 * Share of the stick a bot uses. The ships turn 1.75 times as fast as when the bots
 * were tuned, and no longer slower at idle or in boost; this keeps bots at the old
 * rates, so the faster ships are the players' gain. Change it with SHIP_STATS.
 */
const BOT_TURN = { share: 1 / 1.75, floor: 0.85 } as const;

export const CALL_SIGNS = [
  ['Marrow', 'Tinder', 'Oriole', 'Pascal', 'Quill', 'Saffron', 'Brisket', 'Juniper'],
  ['Hex', 'Mandible', 'Sable', 'Rook', 'Thistle', 'Vesper', 'Gristle', 'Nettle'],
] as const;

type Mode = 'launch' | 'hunt' | 'strike' | 'extend' | 'jink' | 'cover' | 'run';

/** Plain data, so it travels in a snapshot. */
export interface BotBrain {
  mode: Mode;
  /** Seconds left in the current mode; hunt and strike have no limit. */
  modeLeft: number;
  target: number;
  /** Seconds until it looks for a better target. */
  rethink: number;
  /** Where extend, jink and cover steer to (a direction for jink, else a point). */
  goal: Vec3;
  /** Route index, point index and step for 'run'. */
  route: [number, number, number];
  /** Detour chosen by the terrain check, and seconds until the next check. */
  detour: Vec3 | null;
  probe: number;
  /** Seconds spent circling something solid with the target behind it. */
  boxed: number;
  /** Metres of free path off the nose at the last check. */
  room: number;
  /** Aim error now, and where it drifts to. */
  err: [number, number];
  errGoal: [number, number];
  errLeft: number;
  /** Seconds since it picked this target: aim settles with time. */
  settled: number;
  /** Target velocity as last noticed; a turn is seen a reaction time late. */
  seenVel: Vec3;
  seenLeft: number;
  sight: boolean;
  /** Seconds left firing (positive) or resting (negative). */
  trigger: number;
  missileWait: number;
  /** Missile it has already decided about, and the distance at which it will dodge (0 = did not notice). */
  missileId: number;
  dodgeAt: number;
  /** 0..1, fixed per seat: how close it presses and how late it breaks. */
  nerve: number;
  /** Seconds until it may break off or hide again, so it does not only run. */
  calm: number;
}

export function newBrain(ctx: Ctx, ship: ShipState): BotBrain {
  const r = (): number => rand(ctx.state);
  return {
    mode: dist(ship.pos, CAPITALS[ship.team].pos) < 160 ? 'launch' : 'hunt',
    modeLeft: 4,
    target: -1,
    rethink: 0,
    goal: [0, 0, 0],
    route: [0, 0, 1],
    detour: null,
    probe: 0,
    boxed: 0,
    room: 400,
    err: [0, 0],
    errGoal: [0, 0],
    errLeft: 0,
    settled: 0,
    seenVel: [0, 0, 0],
    seenLeft: 0,
    sight: false,
    trigger: 0,
    missileWait: 2 + 3 * r(),
    missileId: -1,
    dodgeAt: 0,
    nerve: r(),
    calm: 0,
  };
}

// ------------------------------------------------------- places worth flying

/** Lines through tight ground, used to shake a pursuer. */
const ROUTES: readonly Vec3[][] = buildRoutes();

function buildRoutes(): Vec3[][] {
  const ground = (u: number, v: number, above: number): Vec3 => {
    const r = MOON.radius + moonHeight(u, v) + above;
    // (u, v) are the direction's sideways parts scaled to the radius.
    const a = u / MOON.radius;
    const b = v / MOON.radius;
    const c = Math.sqrt(1 - a * a - b * b);
    const f = MOON_FRAME;
    return [
      MOON.center[0] + r * (f.u[0] * a + f.pole[0] * c),
      MOON.center[1] + r * (f.u[1] * a + f.pole[1] * c),
      MOON.center[2] + r * b,
    ];
  };
  const line = (n: number, at: (i: number) => Vec3): Vec3[] => Array.from({ length: n }, (_, i) => at(i));
  const long = line(29, (i) => {
    const v = -3500 + i * 250;
    return ground(canyonLongU(v), v, 95);
  });
  const crossNear = line(25, (i) => {
    const u = -3000 + i * 250;
    return ground(u, -canyonCrossV(u), 95);
  });
  const crossFar = crossNear.map(([x, y, z]): Vec3 => [x, y, -z]);
  // In at one torn end of the hollow arc and out at the other.
  const tunnel = line(16, (i) => {
    const a = ((104 + i * 6.1) * Math.PI) / 180;
    return [cos(a) * STATION.ringRadius, sin(a) * STATION.ringRadius, 0];
  });
  const hub = line(7, (i): Vec3 => [0, 0, -480 + i * 160]);
  return [long, crossNear, crossFar, tunnel, hub];
}

/** Lumps big enough to hide behind: centre and radius. */
const COVER: readonly { pos: Vec3; r: number }[] = [
  ...ASTEROIDS.filter((a) => a.radius > 60).map((a) => ({ pos: a.pos, r: a.radius })),
  ...[30, 60, 90, 215, 240, 260, 300, 330].map((deg) => {
    const a = (deg * Math.PI) / 180;
    return { pos: [cos(a) * STATION.ringRadius, sin(a) * STATION.ringRadius, 0] as Vec3, r: 85 };
  }),
  { pos: [0, 0, 0], r: 250 },
];

// ----------------------------------------------------------------- decisions

const nose: Vec3 = [0, 0, 0];
const dir: Vec3 = [0, 0, 0];
const lead: Vec3 = [0, 0, 0];
const local: Vec3 = [0, 0, 0];
const tmp: Vec3 = [0, 0, 0];
const ZERO_VEC: Vec3 = [0, 0, 0];
const launchAxis: Vec3 = [0, 0, 0];
const breakOutVec: Vec3 = [0, 0, 0];
const PROBE_RINGS = [0.35, 0.75, 1.2, 1.9] as const;

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

function setMode(b: BotBrain, mode: Mode, seconds: number): void {
  b.mode = mode;
  b.modeLeft = seconds;
  b.detour = null;
  b.probe = 0;
}

/** Modes in which a flagship can be lost. */
const siege = (ctx: Ctx): boolean => ctx.mode === 'fleet' || ctx.mode === 'lastlight';

/** Lower is better. */
function shipScore(ctx: Ctx, ship: ShipState, b: BotBrain, e: ShipState, claimed: number): number {
  const d = dist(e.pos, ship.pos);
  tmp[0] = (e.pos[0] - ship.pos[0]) / d;
  tmp[1] = (e.pos[1] - ship.pos[1]) / d;
  tmp[2] = (e.pos[2] - ship.pos[2]) / d;
  let s = d + 450 * (1 - dot(tmp, nose)) + claimed * 900;
  if (e.pilotId !== null && claimed >= (ctx.skill < 0.35 ? 1 : 2)) s += 2500;
  s -= 350 * (1 - (e.hull + e.shield) / (e.hullMax + e.shieldMax));
  if (e.id === b.target) s -= 450;
  if (e.id === ship.lastHitBy && (ship.lastHitAge ?? 9) < 4) s -= 500;
  if ((e.spawnProtect ?? 0) > 0) s += 1500;
  if (siege(ctx)) {
    const attacker = attackerOf(ctx.state);
    if (attacker === ship.team) {
      // Escort: whoever is on our strikers comes first.
      for (const m of ctx.state.ships) {
        if (m.alive && m.team === ship.team && m.id !== ship.id && isStriker(m) && dist(m.pos, e.pos) < 900) s -= 900;
      }
    } else if (attacker !== null) {
      // Our flagship is open: pull back on whoever is near it, its strikers first.
      if (dist(e.pos, CAPITALS[ship.team].pos) < 1700) s -= isDefender(ship) ? 2600 : 900;
      if (isStriker(e)) s -= 400;
    }
    // Chasing into the other side's flak costs more than it wins.
    if (dist(e.pos, CAPITALS[enemyOf(ship.team)].pos) < 1000) s += 700;
  } else if (dist(e.pos, CAPITALS[enemyOf(ship.team)].pos) < 1100) {
    s += 1800;
  }
  return s;
}

/** Seat 1 of each team is the first to go home when its flagship is attacked. Seats 0 and 4 and any bomber work on the enemy one; the rest escort them. */
const isDefender = (ship: ShipState): boolean => ship.id % 5 === 1;
const isStriker = (ship: ShipState): boolean => ship.cls === 'bomber' || ship.id % 5 === 0 || ship.id % 5 === 4;

function pickTarget(ctx: Ctx, ship: ShipState, b: BotBrain): void {
  const { state } = ctx;
  b.rethink = lerp(3.2, 1.6, ctx.skill) * (0.8 + 0.4 * rand(state));
  const before = b.target;
  let best = Infinity;
  let pick = -1;
  for (const e of state.ships) {
    if (!e.alive || e.team === ship.team) continue;
    let claimed = 0;
    for (const m of state.ships) if (m.id !== ship.id && m.alive && m.team === ship.team && m.lockTargetId === e.id) claimed++;
    const s = shipScore(ctx, ship, b, e, claimed);
    if (s < best) {
      best = s;
      pick = e.id;
    }
  }
  if (siege(ctx) && (isStriker(ship) || !isDefender(ship))) {
    const appetite = isStriker(ship) ? 2600 : 200;
    for (const [id, h] of HARDPOINTS) {
      if (h.team === ship.team || !isTarget(ctx, ship.team, id)) continue;
      const hp = hardpointState(state, id)!;
      // An attack is short: turrets only in passing.
      const worth = hp.kind === 'turret' ? 0 : 1600;
      const s = dist(h.pos, ship.pos) - appetite - worth + (hp.hp / hp.hpMax) * 700 - (id === b.target ? 500 : 0);
      if (s < best) {
        best = s;
        pick = id;
      }
    }
  }
  const hull = CAPITALS[enemyOf(ship.team)];
  if (hullOpen(ctx, ship, hull.id) && !isDefender(ship)) {
    const s = dist(hull.pos, ship.pos) - (isStriker(ship) ? 3000 : 1100) - (b.target === hull.id ? 500 : 0);
    // With the reactor open nothing else on the ship is worth a pass.
    if (s < best || (isStriker(ship) && ctx.state.momentum?.finale)) pick = hull.id;
  }
  b.target = pick;
  if (pick !== before) {
    b.settled = 0;
    b.seenLeft = 0;
    if (b.mode === 'hunt' || b.mode === 'strike') setMode(b, pick >= 100 ? 'strike' : 'hunt', 0);
  }
}

/** The capital ship itself, once its shield is down. */
function hullOpen(ctx: Ctx, ship: ShipState, id: number): boolean {
  if (!siege(ctx) || id !== CAPITALS[enemyOf(ship.team)].id) return false;
  const cap = ctx.state.capitals[enemyOf(ship.team)];
  return !!cap && underAttack(ctx.state, cap) && !cap.shielded;
}

const rel: Vec3 = [0, 0, 0];
const relVel: Vec3 = [0, 0, 0];

/** The bay run starts this far out from the reactor, on the line straight through the hangar. */
const BAY_START = 600;

/**
 * Steer for a run through the enemy hangar: to a point straight out from the nearer
 * mouth, then down the middle and out at the far side. Worked out from position and
 * course alone, so there is no state to lose. Returns true once it is on the line.
 */
function bayRun(ship: ShipState): boolean {
  const cap = CAPITALS[enemyOf(ship.team)];
  const core = REACTOR_POS[cap.team];
  for (let i = 0; i < 3; i++) tmp[i] = ship.pos[i]! - core[i]!;
  unrotate(cap.rot, tmp, rel);
  unrotate(cap.rot, ship.vel, relVel);
  const out = Math.abs(rel[0]);
  const wide = Math.sqrt(rel[1] * rel[1] + rel[2] * rel[2]);
  const inside = out < HANGAR.half[0] + 50 && wide < HANGAR.half[1];
  const lined = wide < 10 + Math.max(0, out - HANGAR.half[0]) * 0.25 && out < 1100 && (out > 450 || rel[0] * relVel[0] < 0);
  if (inside || lined) {
    // Inside, keep going the way it came; outside, head in.
    const way = inside ? Math.sign(relVel[0]) || 1 : -Math.sign(rel[0]);
    tmp[0] = way * (inside ? 130 : 200);
    tmp[1] = -rel[1];
    tmp[2] = -rel[2];
  } else {
    tmp[0] = (rel[0] >= 0 ? BAY_START : -BAY_START) - rel[0];
    tmp[1] = -rel[1];
    tmp[2] = -rel[2];
  }
  rotate(cap.rot, tmp, dir);
  normalize(dir);
  return inside || lined;
}

/** Points on top of each hull to shoot at. */
const HULL_SPOTS = CAPITALS.map((c) =>
  [-190, 40, 250].map((z) => capitalPoint(c.pos, c.rot, [0, z < 0 ? 48 : z < 100 ? 72 : 62, z], [0, 0, 0])),
) as [Vec3[], Vec3[]];

/** Nearest route entry or rock that puts something solid between the bot and its hunter. */
function takeCover(ctx: Ctx, ship: ShipState, b: BotBrain, from: Vec3): boolean {
  let best = 3400;
  let route = -1;
  let point = 0;
  let rock = -1;
  const fromDist = dist(from, ship.pos);
  // Now and then a long dive for the canyons beats the nearest rock.
  const dive = rand(ctx.state) < 0.3 ? 1500 : 0;
  for (let i = 0; i < ROUTES.length; i++) {
    const r = ROUTES[i]!;
    const bold = i < 3 ? dive : 0;
    // Pipes only from their mouths; canyons from anywhere along the rim.
    const step = i >= 3 ? r.length - 1 : 3;
    for (let j = 0; j < r.length; j += step) {
      const p = r[j]!;
      const d = dist(p, ship.pos);
      const toward = ((p[0] - ship.pos[0]) * (from[0] - ship.pos[0]) + (p[1] - ship.pos[1]) * (from[1] - ship.pos[1]) + (p[2] - ship.pos[2]) * (from[2] - ship.pos[2])) / Math.max(1, d * fromDist);
      const s = d + 900 * Math.max(0, toward) + 500 * rand(ctx.state) - 500 - bold;
      if (s < best) {
        best = s;
        route = i;
        point = j;
      }
    }
  }
  for (let i = 0; i < COVER.length; i++) {
    const p = COVER[i]!.pos;
    const d = dist(p, ship.pos);
    const toward = ((p[0] - ship.pos[0]) * (from[0] - ship.pos[0]) + (p[1] - ship.pos[1]) * (from[1] - ship.pos[1]) + (p[2] - ship.pos[2]) * (from[2] - ship.pos[2])) / Math.max(1, d * fromDist);
    const s = d + 900 * Math.max(0, toward) + 500 * rand(ctx.state);
    if (s < best) {
      best = s;
      rock = i;
      route = -1;
    }
  }
  if (route >= 0) {
    const r = ROUTES[route]!;
    let step = point < r.length / 2 ? 1 : -1;
    // Mid-canyon: run the way the nose already points.
    if (point > 2 && point < r.length - 3) {
      const n = r[point + 1]!;
      const p = r[point]!;
      step = (n[0] - p[0]) * ship.vel[0] + (n[1] - p[1]) * ship.vel[1] + (n[2] - p[2]) * ship.vel[2] >= 0 ? 1 : -1;
    }
    b.route = [route, point, step];
    setMode(b, 'run', 14);
    return true;
  }
  if (rock >= 0) {
    const c = COVER[rock]!;
    for (let i = 0; i < 3; i++) tmp[i] = c.pos[i]! - from[i]!;
    normalize(tmp);
    for (let i = 0; i < 3; i++) b.goal[i] = c.pos[i]! + tmp[i]! * (c.r + 90);
    setMode(b, 'cover', 7);
    return true;
  }
  return false;
}

/** A random direction square to the nose, bent a little forward. */
function sideways(ctx: Ctx, out: Vec3, ahead: number): Vec3 {
  for (let i = 0; i < 3; i++) out[i] = rand(ctx.state) - 0.5;
  const along = dot(out, nose);
  for (let i = 0; i < 3; i++) out[i] = out[i]! - nose[i]! * along;
  normalize(out);
  for (let i = 0; i < 3; i++) out[i] = out[i]! + nose[i]! * ahead;
  return normalize(out);
}

/** The enemy ship on this one's tail, if any. */
function pursuer(ctx: Ctx, ship: ShipState): ShipState | undefined {
  for (const e of ctx.state.ships) {
    if (!e.alive || e.team === ship.team) continue;
    const d = dist(e.pos, ship.pos);
    if (d > 750) continue;
    for (let i = 0; i < 3; i++) tmp[i] = (ship.pos[i]! - e.pos[i]!) / d;
    if (dot(tmp, nose) < 0.2) continue;
    forward(e.rot, local);
    if (dot(tmp, local) > 0.94) return e;
  }
  return undefined;
}

/** Two ships either side of a wall would circle it for ever: leave by the most open way and come back. */
function breakOut(ctx: Ctx, ship: ShipState, b: BotBrain): void {
  let best = -1;
  breakOutVec[0] = breakOutVec[1] = breakOutVec[2] = 0;
  for (let i = 0; i < 14; i++) {
    for (let k = 0; k < 3; k++) tmp[k] = rand(ctx.state) - 0.5 + nose[k]! * 0.25;
    normalize(tmp);
    const free = freePath(ship.pos, tmp[0], tmp[1], tmp[2], 900, 22);
    if (free <= best) continue;
    best = free;
    breakOutVec[0] = tmp[0];
    breakOutVec[1] = tmp[1];
    breakOutVec[2] = tmp[2];
  }
  const reach = Math.max(best, 200);
  b.goal[0] = ship.pos[0] + breakOutVec[0] * reach;
  b.goal[1] = ship.pos[1] + breakOutVec[1] * reach;
  b.goal[2] = ship.pos[2] + breakOutVec[2] * reach;
  b.boxed = 0;
  setMode(b, 'extend', lerp(2, 3.4, rand(ctx.state)));
}

const axisOut: Vec3 = [0, 0, 0];

/** Direction an attack run comes in from: off the hull, and outward for parts at its edges. */
function attackAxis(id: number, pos: Vec3): Vec3 {
  const info = HARDPOINTS.get(id);
  if (!info) {
    axisOut[0] = axisOut[2] = 0;
    axisOut[1] = 1;
    return axisOut;
  }
  const c = CAPITALS[info.team].pos;
  for (let i = 0; i < 3; i++) axisOut[i] = (pos[i]! - c[i]!) / 220 + info.up[i]! * 1.2;
  return normalize(axisOut);
}

/** When the way to goal passes near centre, move goal to the edge of that ball. */
function skirt(from: Vec3, goal: Vec3, centre: Vec3, radius: number): void {
  for (let i = 0; i < 3; i++) tmp[i] = goal[i]! - from[i]!;
  const l2 = dot(tmp, tmp);
  let t = 0;
  for (let i = 0; i < 3; i++) t += (centre[i]! - from[i]!) * tmp[i]!;
  t /= Math.max(1, l2);
  if (t <= 0 || t >= 1 || dist(from, centre) < radius * 0.8) return;
  for (let i = 0; i < 3; i++) tmp[i] = from[i]! + tmp[i]! * t - centre[i]!;
  if (len(tmp) > radius * 0.75) return;
  // Straight through the middle: lean toward where the goal is instead.
  for (let i = 0; i < 3; i++) tmp[i]! += (goal[i]! - centre[i]!) * 0.2;
  normalize(tmp);
  for (let i = 0; i < 3; i++) goal[i] = centre[i]! + tmp[i]! * radius;
}

// ------------------------------------------------------------------ steering

/** Stick input that turns the nose to a world direction the way a pilot would: roll, then pull. */
function steer(ship: ShipState, want: Vec3, cmd: InputCmd): number {
  unrotate(ship.rot, want, local);
  const av = ship.angVel ?? ZERO_VEC;
  const flat = Math.sqrt(local[0] * local[0] + local[1] * local[1]);
  const off = atan2(flat, -local[2]);
  if (off > 0.45) {
    const nx = flat > 1e-3 ? local[0] / flat : 0;
    const ny = flat > 1e-3 ? local[1] / flat : 1;
    cmd.pitch = clamp(ny * 1.4, -1, 1);
    cmd.yaw = clamp(nx * 1.2, -1, 1);
    cmd.roll = clamp(atan2(nx, ny) * 1.1 + av[2] * 0.12, -1, 1);
    return off;
  }
  cmd.pitch = clamp(atan2(local[1], -local[2]) * 5.5 - av[0] * 0.3, -1, 1);
  cmd.yaw = clamp(atan2(local[0], -local[2]) * 5.5 + av[1] * 0.3, -1, 1);
  // Bank with the turn, else drift back to level.
  const upX = 2 * (ship.rot[0] * ship.rot[1] + ship.rot[3] * ship.rot[2]);
  const upY = 1 - 2 * (ship.rot[0] * ship.rot[0] + ship.rot[2] * ship.rot[2]);
  cmd.roll = clamp(atan2(upX, upY) * 0.5 + cmd.yaw * 0.5 + av[2] * 0.1, -0.7, 0.7);
  return off;
}

const probeDir: Vec3 = [0, 0, 0];

/** Check the way ahead and choose a detour when it is blocked. */
function probeTerrain(ship: ShipState, b: BotBrain, want: Vec3, reach: number): void {
  const speed = len(ship.vel);
  const clear = shipRadius(ship) + 12;
  const look = Math.min(clamp(speed * 1.9, 180, 520), reach);
  b.detour = null;
  b.room = 600;
  // The nose first: where the ship is really going for the next second.
  const straight = freePath(ship.pos, nose[0], nose[1], nose[2], Math.min(speed * 1.2, 420), clear);
  if (straight < speed * 1.15) b.room = straight;
  if (look < 40) return;
  const direct = freePath(ship.pos, want[0], want[1], want[2], look, clear);
  if (direct >= look) return;

  // Fan out around the wanted direction and take the first ring with an open way.
  let ax = want[1];
  let ay = -want[0];
  let az = 0;
  if (Math.abs(want[2]) > 0.9) {
    ax = 0;
    ay = want[2];
    az = -want[1];
  }
  const al = Math.sqrt(ax * ax + ay * ay + az * az);
  ax /= al;
  ay /= al;
  az /= al;
  const bx = want[1] * az - want[2] * ay;
  const by = want[2] * ax - want[0] * az;
  const bz = want[0] * ay - want[1] * ax;
  let bestScore = -Infinity;
  const best: Vec3 = [0, 0, 0];
  for (let rIdx = 0; rIdx < PROBE_RINGS.length; rIdx++) {
    const ring = PROBE_RINGS[rIdx]!;
    const c = cos(ring);
    const s = sin(ring);
    let open = false;
    for (let i = 0; i < 8; i++) {
      const p = (i * Math.PI) / 4;
      const u = cos(p) * s;
      const v = sin(p) * s;
      probeDir[0] = want[0] * c + ax * u + bx * v;
      probeDir[1] = want[1] * c + ay * u + by * v;
      probeDir[2] = want[2] * c + az * u + bz * v;
      const free = freePath(ship.pos, probeDir[0], probeDir[1], probeDir[2], look, clear);
      if (free >= look) open = true;
      const score = free / look + 0.35 * dot(probeDir, nose) - ring * 0.1;
      if (score > bestScore) {
        bestScore = score;
        best[0] = probeDir[0];
        best[1] = probeDir[1];
        best[2] = probeDir[2];
      }
    }
    if (open) break;
  }
  b.detour = best;
}

// ------------------------------------------------------------------ the pilot

/** One tick of a bot. Writes ship.lockTargetId directly: bots do not need the cycle button. */
export function thinkBot(ctx: Ctx, ship: ShipState, b: BotBrain, out?: InputCmd): InputCmd {
  const { state, skill } = ctx;
  const st = SHIP_STATS[ship.cls];
  const cmd: InputCmd = out ?? { ...NEUTRAL, seq: state.tick };
  if (out) {
    cmd.seq = state.tick;
    cmd.pitch = 0;
    cmd.yaw = 0;
    cmd.roll = 0;
    cmd.throttle = NEUTRAL.throttle;
    cmd.boost = false;
    cmd.brake = false;
    cmd.firePrimary = false;
    cmd.fireSecondary = false;
    cmd.evade = 0;
    cmd.cycleTarget = false;
    cmd.flare = undefined;
    // The slot may have been a controller pilot's before this bot took the seat.
    cmd.assist = undefined;
  }
  forward(ship.rot, nose);

  b.modeLeft -= DT;
  b.rethink -= DT;
  b.settled += DT;
  b.calm = Math.max(0, b.calm - DT);
  b.missileWait -= DT;

  if (b.rethink <= 0 || !(isTarget(ctx, ship.team, b.target) || hullOpen(ctx, ship, b.target))) pickTarget(ctx, ship, b);
  // The bare hull is a target for the guns only: there is nothing on it to lock.
  if (ship.lockTargetId !== b.target && isTarget(ctx, ship.team, b.target)) {
    ship.lockTargetId = b.target;
    ship.lockProgress = 0;
  }
  drift(ctx, b);

  const tp = hullOpen(ctx, ship, b.target) ? HULL_SPOTS[enemyOf(ship.team)][ship.id % 3]! : targetPos(state, b.target);
  const foe = shipById(state, b.target);
  const range = tp ? dist(tp, ship.pos) : Infinity;
  noticeTarget(ctx, ship, b, tp, foe);
  const running = state.momentum?.finale === true && isStriker(ship) && hullOpen(ctx, ship, b.target);
  const onLine = running && bayRun(ship);
  dodgeMissile(ctx, ship, b, cmd);
  // On the line through a hangar any swerve is a crash, and on the way there the one chance is to be quick.
  if (!(running && b.mode === 'strike')) react(ctx, ship, b);

  if (b.modeLeft <= 0 && b.mode !== 'hunt' && b.mode !== 'strike') setMode(b, b.target >= 100 ? 'strike' : 'hunt', 0);

  let throttle = 0.8;
  let boost = false;
  /** How far the terrain check may look: not past a goal that sits on a hull. */
  let reach = Infinity;
  let aiming = false;

  switch (b.mode) {
    case 'launch': {
      const cap = CAPITALS[ship.team];
      launchAxis[0] = cap.launchSide;
      launchAxis[1] = 0;
      launchAxis[2] = 0;
      rotate(cap.rot, launchAxis, dir);
      const rel = (ship.pos[0] - cap.pos[0]) * dir[0] + (ship.pos[1] - cap.pos[1]) * dir[1] + (ship.pos[2] - cap.pos[2]) * dir[2];
      if (rel > 230) setMode(b, b.target >= 100 ? 'strike' : 'hunt', 0);
      throttle = 1;
      reach = 0;
      break;
    }
    case 'hunt': {
      if (!tp || !foe) {
        // Nobody left to chase for now: hold near the middle.
        for (let i = 0; i < 3; i++) dir[i] = -ship.pos[i]! + (i === 1 ? 400 : 0);
        normalize(dir);
        break;
      }
      leadPoint(ship.pos, tp, b.seenVel, LASER.speed, lead);
      for (let i = 0; i < 3; i++) dir[i] = lead[i]! - ship.pos[i]!;
      normalize(dir);
      aiming = true;
      // Ground behind the target is no concern yet.
      reach = Math.max(150, range);
      const facing = dot(dir, nose);
      const chase = dot(foe.vel, nose);
      if (range > 1000) {
        throttle = 1;
        boost = facing > 0.9 && ship.energy > 0.45;
      } else if (facing < 0.6) {
        // Out of position: slow to the best turning speed.
        throttle = 0.45;
        cmd.brake = facing < -0.1 && range < 500 && skill > 0.4;
      } else {
        // On the tail: hold a gun distance by matching speed.
        const gap = lerp(330, 210, b.nerve);
        throttle = clamp((chase + (range - gap) * 0.55 - st.minSpeed) / (st.maxSpeed - st.minSpeed), 0, 1);
      }
      const closing = (dot(ship.vel, dir) - dot(foe.vel, dir)) / 1;
      const breakAt = lerp(210, 120, b.nerve);
      if (range < breakAt && closing > 60) {
        // Pass him, open the range, then come round again.
        sideways(ctx, tmp, 1.1);
        for (let i = 0; i < 3; i++) b.goal[i] = ship.pos[i]! + tmp[i]! * 1500;
        setMode(b, 'extend', lerp(1.3, 2.4, rand(state)));
      }
      break;
    }
    case 'strike': {
      if (!tp) break;
      if (running) {
        bayRun(ship);
        if (!onLine) {
          throttle = 1;
          boost = dist(ship.pos, REACTOR_POS[enemyOf(ship.team)]) > 1200 && ship.energy > 0.3 && dot(dir, nose) > 0.9;
          break;
        }
        reach = 0;
        for (let i = 0; i < 3; i++) tmp[i] = REACTOR_POS[enemyOf(ship.team)][i]! - ship.pos[i]!;
        const left = len(tmp);
        throttle = left > 350 ? 1 : 0.8;
        cmd.firePrimary = left < HANGAR.half[0] + 30 && dot(tmp, nose) > left * 0.98;
        break;
      }
      const axis = attackAxis(b.target, tp);
      for (let i = 0; i < 3; i++) dir[i] = ship.pos[i]! - tp[i]!;
      aiming = dot(dir, axis) > range * 0.3 && range < 1700 && b.sight;
      if (aiming) {
        for (let i = 0; i < 3; i++) dir[i] = tp[i]! - ship.pos[i]!;
        reach = Math.max(0, range - 90);
      } else {
        // Get to the side the hardpoint faces before running in, going round the flak, not through it.
        for (let i = 0; i < 3; i++) lead[i] = tp[i]! + axis[i]! * 1100;
        skirt(ship.pos, lead, CAPITALS[enemyOf(ship.team)].pos, 1250);
        for (let i = 0; i < 3; i++) dir[i] = lead[i]! - ship.pos[i]!;
      }
      normalize(dir);
      throttle = range < 900 ? 0.55 : 1;
      boost = range > 1500 && ship.energy > 0.4 && dot(dir, nose) > 0.9;
      if (range < lerp(330, 230, b.nerve)) {
        for (let i = 0; i < 3; i++) tmp[i] = axis[i]! * 0.9 + nose[i]! * 0.6 + (rand(state) - 0.5) * 1.1;
        normalize(tmp);
        for (let i = 0; i < 3; i++) b.goal[i] = ship.pos[i]! + tmp[i]! * 1400;
        setMode(b, 'extend', lerp(2, 3.2, rand(state)));
      }
      break;
    }
    case 'extend':
    case 'cover': {
      for (let i = 0; i < 3; i++) dir[i] = b.goal[i]! - ship.pos[i]!;
      const left = len(dir);
      normalize(dir);
      throttle = 1;
      boost = ship.energy > 0.3 && dot(dir, nose) > 0.7;
      if (left < 150) b.modeLeft = Math.min(b.modeLeft, 0.1);
      break;
    }
    case 'jink': {
      dir[0] = b.goal[0];
      dir[1] = b.goal[1];
      dir[2] = b.goal[2];
      throttle = 0.6;
      break;
    }
    case 'run': {
      const r = ROUTES[b.route[0]]!;
      let p = r[b.route[1]]!;
      if (dist(p, ship.pos) < 190) {
        b.route[1] += b.route[2];
        const next = r[b.route[1]];
        if (next) p = next;
        else setMode(b, 'hunt', 0);
      }
      for (let i = 0; i < 3; i++) dir[i] = p[i]! - ship.pos[i]!;
      const left = len(dir);
      normalize(dir);
      reach = left + 60;
      const pipe = b.route[0] >= 3;
      throttle = pipe ? 0.6 : 0.85;
      boost = left > 600 && ship.energy > 0.3 && dot(dir, nose) > 0.9;
      break;
    }
  }

  // Terrain first, then other ships.
  b.probe -= DT;
  if (b.mode !== 'launch' && b.probe <= 0) {
    probeTerrain(ship, b, dir, reach);
    b.probe = b.room < 400 || b.detour ? 0.05 : 0.12;
  }
  b.boxed = Math.max(0, b.boxed + (b.mode === 'hunt' && range < 900 && (b.detour || !b.sight) ? DT : -DT));
  if (b.boxed > 1.6) breakOut(ctx, ship, b);
  if (b.detour && b.mode !== 'launch') {
    dir[0] = b.detour[0];
    dir[1] = b.detour[1];
    dir[2] = b.detour[2];
    aiming = false;
  }
  if (b.room < 300 && b.mode !== 'launch') {
    boost = false;
    throttle = Math.min(throttle, 0.45);
    if (b.room < 130) cmd.brake = true;
  }
  if (b.mode !== 'launch') keepApart(ctx, ship);

  const off = steer(ship, dir, cmd);
  const share = BOT_TURN.share * turnFactor(dot(ship.vel, nose), st.minSpeed, st.maxSpeed, BOT_TURN.floor);
  cmd.pitch *= share;
  cmd.yaw *= share;
  cmd.throttle = off > 0.9 ? Math.min(throttle, 0.5) : throttle;
  cmd.boost = boost;
  if (aiming && tp) shoot(ctx, ship, b, cmd, tp, range, foe);
  return cmd;
}

/** Aim error wanders between random goals, wide at first and settling on a held target. */
function drift(ctx: Ctx, b: BotBrain): void {
  b.errLeft -= DT;
  if (b.errLeft <= 0) {
    const size = lerp(0.06, 0.009, ctx.skill) * (1 + 1.4 * exp(-b.settled * 0.9));
    b.errGoal[0] = (rand(ctx.state) + rand(ctx.state) - 1) * 1.6 * size;
    b.errGoal[1] = (rand(ctx.state) + rand(ctx.state) - 1) * 1.6 * size;
    b.errLeft = 0.25 + 0.35 * rand(ctx.state);
  }
  b.err[0] += (b.errGoal[0] - b.err[0]) * 0.08;
  b.err[1] += (b.errGoal[1] - b.err[1]) * 0.08;
}

function noticeTarget(ctx: Ctx, ship: ShipState, b: BotBrain, tp: Vec3 | undefined, foe: ShipState | undefined): void {
  b.seenLeft -= DT;
  if (b.seenLeft > 0 || !tp) return;
  b.seenLeft = lerp(0.42, 0.1, ctx.skill);
  for (let i = 0; i < 3; i++) b.seenVel[i] = foe ? foe.vel[i]! : 0;
  b.sight = dist(tp, ship.pos) < 1700 && sightTo(ship.pos, tp);
}

/** How fast a missile comes up on a ship that flies away from it, m/s: for judging whether the roll is ready in time. */
const CHASE_SPEED = 260;

/**
 * Notice an incoming missile once, and dodge it at a distance that depends on skill.
 * The roll is free, so it comes first. Flares are for when it will not be ready in
 * time, and for a run on a target that a roll would spoil. They use no random
 * number, so bots without flares fly exactly as if there were none.
 */
function dodgeMissile(ctx: Ctx, ship: ShipState, b: BotBrain, cmd: InputCmd): void {
  if (ship.scale) return; // too heavy to roll away
  let near = Infinity;
  let id = -1;
  let from: Vec3 | undefined;
  for (const p of ctx.state.projectiles) {
    if (p.kind !== 'missile' || p.targetId !== ship.id) continue;
    const d = dist(p.pos, ship.pos);
    if (d < near) {
      near = d;
      id = p.id;
      from = p.vel;
    }
  }
  if (id < 0) return;
  if (id !== b.missileId) {
    b.missileId = id;
    b.dodgeAt = rand(ctx.state) < lerp(0.4, 0.92, ctx.skill) ? lerp(160, 420, rand(ctx.state)) : 0;
  }
  if (b.dodgeAt === 0 || !from) return;
  // A beginner drops them late, often too late, or does not think of it.
  const recalls = (id * 0.618034) % 1 < lerp(0.4, 1, ctx.skill);
  const rollIn = ship.evadeCooldown ?? 0;
  if (recalls && (ship.flares ?? 0) > 0 && ship.flareCooldown === 0 && near < b.dodgeAt * lerp(0.4, 1.3, ctx.skill) && near < FLARE.range && (b.mode === 'strike' || rollIn > near / CHASE_SPEED)) {
    cmd.flare = true;
  } else if (near < b.dodgeAt && rollIn === 0) {
    cmd.evade = rand(ctx.state) < 0.5 ? -1 : 1;
  } else if (near < 900 && b.mode === 'hunt' && b.calm === 0) {
    sideways(ctx, b.goal, 0.3);
    b.calm = 2.5;
    setMode(b, 'jink', 1.4);
  }
}

/** Being shot at: jink, roll away, or run for cover when hurt. */
function react(ctx: Ctx, ship: ShipState, b: BotBrain): void {
  // A boss does not turn away.
  if (ship.scale || b.calm > 0 || (ship.lastHitAge ?? 9) > 0.6 || b.mode === 'launch' || b.mode === 'run' || b.mode === 'cover') return;
  const attacker = pursuer(ctx, ship);
  const health = (ship.hull + ship.shield) / (ship.hullMax + ship.shieldMax);
  const { state, skill } = ctx;
  const shy = 1 - 0.5 * b.nerve - 0.3 * skill;
  if (health < 0.42 && rand(state) < 0.35 + 0.5 * shy) {
    const by = attacker?.pos ?? targetPos(state, ship.lastHitBy ?? -1);
    b.calm = 9;
    if (by && takeCover(ctx, ship, b, by)) return;
  }
  if (!attacker) {
    b.calm = 0.5;
    return;
  }
  b.calm = lerp(2.6, 1.2, skill);
  // A striker on its run presses on more often than not.
  if (b.mode === 'strike' && rand(state) < 0.55 + 0.3 * b.nerve) return;
  sideways(ctx, b.goal, lerp(0.7, 0.1, rand(state)));
  setMode(b, 'jink', lerp(0.9, 1.9, rand(state)));
}

/** Bend dir away from any ship on a collision course. */
function keepApart(ctx: Ctx, ship: ShipState): void {
  for (const o of ctx.state.ships) {
    if (o.id === ship.id || !o.alive) continue;
    const x = o.pos[0] - ship.pos[0];
    const y = o.pos[1] - ship.pos[1];
    const z = o.pos[2] - ship.pos[2];
    const d2 = x * x + y * y + z * z;
    if (d2 > 260 * 260) continue;
    const rx = o.vel[0] - ship.vel[0];
    const ry = o.vel[1] - ship.vel[1];
    const rz = o.vel[2] - ship.vel[2];
    const v2 = rx * rx + ry * ry + rz * rz;
    // Time and miss distance of the closest pass.
    const t = v2 > 1 ? clamp(-(x * rx + y * ry + z * rz) / v2, 0, 1.2) : 0;
    const mx = x + rx * t;
    const my = y + ry * t;
    const mz = z + rz * t;
    const miss = Math.sqrt(mx * mx + my * my + mz * mz);
    const room = 42 + (ship.scale ? shipRadius(ship) : 0) + (o.scale ? shipRadius(o) : 0);
    if (miss > room) continue;
    const push = (1 - miss / room) * 1.3;
    const inv = miss > 1 ? push / miss : 0;
    // A dead-on course has no side to pick: go up over it.
    dir[0] -= mx * inv;
    dir[1] -= miss > 1 ? my * inv : -push;
    dir[2] -= mz * inv;
  }
  normalize(dir);
}

function shoot(ctx: Ctx, ship: ShipState, b: BotBrain, cmd: InputCmd, tp: Vec3, range: number, foe: ShipState | undefined): void {
  const { state, skill } = ctx;
  if (!b.sight) return;
  leadPoint(ship.pos, tp, b.seenVel, LASER.speed, lead);
  for (let i = 0; i < 3; i++) lead[i]! -= ship.pos[i]!;
  normalize(lead);
  const off = acos(clamp(dot(lead, nose), -1, 1));

  b.trigger -= DT;
  // The counter runs down through a burst (above 0) and then a rest (below 0).
  const rest = lerp(1.1, 0.25, skill);
  const good = off < Math.max(0.045, 18 / range) && range < lerp(800, 1100, skill);
  if (b.trigger < -rest && good) b.trigger = lerp(0.5, 1.3, rand(state)) * lerp(0.8, 1.3, skill);
  cmd.firePrimary = b.trigger > 0 && good && ship.heat < 0.94;

  if (ship.lockTargetId === b.target && ship.lockProgress >= 1 && b.missileWait <= 0 && range > 260 && range < 1500 && off < 0.25) {
    cmd.fireSecondary = true;
    b.missileWait = (foe ? lerp(8, 3.5, skill) : 1.4) * (0.7 + 0.6 * rand(state));
  }
}
