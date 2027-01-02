import { LAST_LIGHT, TICK_DT } from '../shared/constants';
import { acos, hypot, sin } from '../shared/dmath';
import { CAPITALS, CAPITAL_HARDPOINTS, HANGAR, REACTOR } from '../shared/map';
import { FEEL, FLARE, LASER, MISSILE, SHIP_STATS, shipRadius } from '../shared/ships';
import type { CapitalState, HardpointState, InputCmd, ProjectileKind, ProjectileState, ShipState, Team, Vec3 } from '../shared/types';
import { type Assist, NO_ASSIST } from './flight';
import { waveKill } from './lastlight';
import { attackerOf, momentumKill, underAttack } from './momentum';
import { countKill, statsOf } from './stats';
import { capitalAt, clearSight, segmentHit } from './terrain';
import { clamp, dist, dot, forward, normalize, rotate, lookAlong, unrotate } from './vec';
import { type Ctx, HARDPOINTS, REACTOR_POS, enemyOf, hardpointOpen, hardpointState, isTarget, leadPoint, rand, shipById, targetPos, targetVel } from './world';

const DT = TICK_DT;

/** Points on the scoreboard. In Dogfight a kill is 1, so the score is the kill count. */
export const POINTS = { kill: 10, turret: 5, shieldgen: 40, engine: 40, bridge: 60 } as const;
/** Last Wing scores rounds, not kills. */
const KILL_POINTS = { fleet: POINTS.kill, dogfight: 1, lastwing: 0, lastlight: POINTS.kill } as const;
export const RESPAWN_TIME = 5;
const SPAWN_PROTECT = 2.5;
export const CAPITAL_HULL_HP = 4000;
/** Share of the capital's hull that goes with an engine or the bridge. */
const HARDPOINT_HULL_SHARE = { engine: 0.12, bridge: 0.2 } as const;
/** A crash counts as a kill for whoever hit you this recently. */
const CREDIT_WINDOW = 8;

/** Guns of every ship bend toward the lead point inside this cone, growing to the full bend over `fade` radians. Assist widens it. */
const GUN_BEND = { cone: 0.075, fade: 0.04 } as const;

const FLAK = { speed: 560, range: 1150, interval: 1.25, spread: 0.034, burstRadius: 32, damage: 9 } as const;
const HEAT_RESUME = 0.35;
const COOL_PAUSE = 0.22;

const fwd: Vec3 = [0, 0, 0];
const aim: Vec3 = [0, 0, 0];
const toT: Vec3 = [0, 0, 0];
const muzzle: Vec3 = [0, 0, 0];
const aimErr: Vec3 = [0, 0, 0];

// ------------------------------------------------------------------- damage

function award(ctx: Ctx, team: Team, points: number): void {
  ctx.state.score[team] += points;
}

/** team that owns a ship or hardpoint id, or null. */
const teamOf = (ctx: Ctx, id: number): Team | null => shipById(ctx.state, id)?.team ?? HARDPOINTS.get(id)?.team ?? null;

export function damageShip(ctx: Ctx, ship: ShipState, amount: number, byId: number, pos: Vec3): void {
  if (!ship.alive || amount <= 0 || ctx.state.phase !== 'battle' || (ship.spawnProtect ?? 0) > 0) return;
  if (ship.scale) amount *= LAST_LIGHT.boss.armour;
  const onShield = ship.shield > 0;
  if (byId !== ship.id) {
    ship.lastHitBy = byId;
    ship.lastHitAge = 0;
  }
  ship.shieldDelay = SHIP_STATS[ship.cls].shieldDelay;
  const soaked = Math.min(ship.shield, amount);
  const by = shipById(ctx.state, byId);
  if (by && by.team !== ship.team) statsOf(ctx.state, byId)!.shipDamage += Math.min(amount, soaked + ship.hull);
  ship.shield -= soaked;
  ship.hull = Math.max(0, ship.hull - (amount - soaked));
  ctx.events.push({ type: 'hit', targetId: ship.id, byId, pos: [pos[0], pos[1], pos[2]], onShield, damage: amount });
  if (ship.hull > 0) return;

  const credited = byId === ship.id && ship.lastHitBy !== undefined && (ship.lastHitAge ?? Infinity) < CREDIT_WINDOW ? ship.lastHitBy : byId;
  ship.alive = false;
  ship.respawnIn = RESPAWN_TIME;
  ship.deaths++;
  ship.boosting = false;
  ship.lockTargetId = -1;
  ship.lockProgress = 0;
  waveKill(ctx.state, ship);
  ctx.events.push({ type: 'explode', what: 'ship', id: ship.id, pos: [...ship.pos], team: ship.team });
  ctx.events.push({ type: 'kill', killerId: credited, victimId: ship.id });
  const killer = shipById(ctx.state, credited);
  const earned = killer && killer.team !== ship.team ? killer : undefined;
  if (earned) earned.kills++;
  countKill(ctx.state, ship, earned);
  const side = teamOf(ctx, credited);
  if (side === null || side === ship.team) return;
  award(ctx, side, KILL_POINTS[ctx.mode]);
  momentumKill(ctx.state, side);
}

function damageHardpoint(ctx: Ctx, cap: CapitalState, h: HardpointState, amount: number, byId: number, pos: Vec3): void {
  const open = ctx.state.phase === 'battle' && underAttack(ctx.state, cap) && hardpointOpen(cap, h);
  ctx.events.push({ type: 'hit', targetId: h.id, byId, pos: [...pos], onShield: !open, damage: open ? amount : 0 });
  if (!open) return;
  const stats = statsOf(ctx.state, byId);
  if (stats) stats.flagshipDamage += Math.min(h.hp, amount);
  h.hp = Math.max(0, h.hp - amount);
  if (h.hp > 0) return;
  h.alive = false;
  if (stats && h.kind === 'shieldgen') stats.generators++;
  ctx.events.push({ type: 'explode', what: 'hardpoint', id: h.id, pos: [...HARDPOINTS.get(h.id)!.pos], team: cap.team });
  award(ctx, enemyOf(cap.team), POINTS[h.kind]);
  if (h.kind === 'shieldgen') cap.shielded = cap.hardpoints.some((o) => o.kind === 'shieldgen' && o.alive);
  if (h.kind === 'engine' || h.kind === 'bridge') hurtHull(ctx, cap, cap.hullMax * HARDPOINT_HULL_SHARE[h.kind]);
}

function damageCapital(ctx: Ctx, cap: CapitalState, amount: number, byId: number, pos: Vec3): void {
  const open = ctx.state.phase === 'battle' && underAttack(ctx.state, cap) && !cap.shielded;
  ctx.events.push({ type: 'hit', targetId: cap.id, byId, pos: [...pos], onShield: !open, damage: open ? amount : 0 });
  if (!open) return;
  const stats = statsOf(ctx.state, byId);
  if (stats) stats.flagshipDamage += Math.min(cap.hull, amount);
  hurtHull(ctx, cap, amount);
}

function hurtHull(ctx: Ctx, cap: CapitalState, amount: number): void {
  cap.hull = Math.max(0, cap.hull - amount);
  if (cap.hull > 0 || !cap.alive) return;
  cap.alive = false;
  ctx.events.push({ type: 'explode', what: 'capital', id: cap.id, pos: [...cap.pos], team: cap.team });
}

/** How far outside its mouths a pilot already counts as in the hangar. */
const BAY_LIP = 40;

/** Is the shooter flying through the hangar of this flagship? From outside the reactor cannot be hurt. */
function inHangar(cap: CapitalState, ship: ShipState): boolean {
  const at = REACTOR_POS[cap.team];
  unrotate(cap.rot, [ship.pos[0] - at[0], ship.pos[1] - at[1], ship.pos[2] - at[2]], toT);
  return Math.abs(toT[0]) < HANGAR.half[0] + BAY_LIP && Math.abs(toT[1]) < HANGAR.half[1] && Math.abs(toT[2]) < HANGAR.half[2];
}

function damageReactor(ctx: Ctx, cap: CapitalState, byId: number, pos: Vec3): void {
  const shooter = shipById(ctx.state, byId);
  const open = ctx.state.phase === 'battle' && !!shooter?.alive && inHangar(cap, shooter);
  ctx.events.push({ type: 'hit', targetId: cap.id, byId, pos: [...pos], onShield: !open, damage: open ? cap.hull : 0 });
  if (!open) return;
  statsOf(ctx.state, byId)!.flagshipDamage += cap.hull;
  hurtHull(ctx, cap, cap.hull);
}

// ------------------------------------------------------------------ spawning

/** Put a ship on its hangar slot, whole and armed. Speed 0 holds it there until the match starts. */
export function launch(ctx: Ctx, ship: ShipState, speed: number): void {
  if (ship.nextCls) {
    ship.cls = ship.nextCls;
    delete ship.nextCls;
  }
  const st = SHIP_STATS[ship.cls];
  const cap = CAPITALS[ship.team];
  const slot = HANGAR.slots[ship.id % HANGAR.slots.length]!;
  const out = rotate(cap.rot, [cap.launchSide, 0, 0], [0, 0, 0]);
  const at = rotate(cap.rot, [slot[0] * cap.launchSide, slot[1], slot[2]], [0, 0, 0]);
  ship.pos = [cap.pos[0] + at[0], cap.pos[1] + at[1], cap.pos[2] + at[2]];
  ship.rot = lookAlong(out);
  ship.vel = [out[0] * speed, out[1] * speed, out[2] * speed];
  ship.angVel = [0, 0, 0];
  ship.throttle = 0.6;
  ship.boosting = false;
  ship.hull = ship.hullMax = st.hull;
  ship.shield = ship.shieldMax = st.shield;
  ship.energy = 1;
  ship.heat = 0;
  ship.missiles = st.missiles;
  ship.lockTargetId = -1;
  ship.lockProgress = 0;
  ship.alive = true;
  ship.respawnIn = 0;
  ship.evadeTime = 0;
  ship.evadeDir = 0;
  ship.evadeCooldown = 0;
  ship.boostLock = false;
  ship.fireCooldown = 0;
  ship.muzzle = 0;
  ship.coolDelay = 0;
  ship.overheated = false;
  ship.missileCooldown = 0;
  ship.missileReload = st.missileReload;
  ship.flares = st.flares;
  ship.flareReload = 0;
  ship.flareCooldown = 0;
  ship.shieldDelay = 0;
  ship.spawnProtect = SPAWN_PROTECT;
  ship.lastHitBy = -1;
  ship.lastHitAge = CREDIT_WINDOW;
  ctx.events.push({ type: 'spawn', shipId: ship.id });
}

// ------------------------------------------------------------- ship weapons

/** Ids stay from 1000 to 65535: clear of ships and hardpoints, and 16 bits on the wire. */
const FIRST_SHOT_ID = 1000;
function nextShotId(state: Ctx['state']): number {
  const n = state.nextProjectileId ?? 0;
  state.nextProjectileId = (n + 1) % 60000;
  return FIRST_SHOT_ID + n;
}

function addProjectile(ctx: Ctx, kind: ProjectileKind, ownerId: number, team: Team, pos: Vec3, dir: Vec3, speed: number, life: number, damage: number, capitalDamage: number, targetId: number): void {
  ctx.state.projectiles.push({
    id: nextShotId(ctx.state),
    kind,
    ownerId,
    team,
    pos: [pos[0], pos[1], pos[2]],
    vel: [dir[0] * speed, dir[1] * speed, dir[2] * speed],
    targetId,
    life,
    damage,
    capitalDamage,
  });
  ctx.events.push({ type: 'fire', ownerId, kind, pos: [pos[0], pos[1], pos[2]], dir: [dir[0], dir[1], dir[2]], team });
}

/** Shield, heat and restock timers, targeting, then the triggers. */
export function stepWeapons(ctx: Ctx, ship: ShipState, cmd: InputCmd): void {
  const st = SHIP_STATS[ship.cls];
  ship.spawnProtect = Math.max(0, (ship.spawnProtect ?? 0) - DT);
  ship.lastHitAge = Math.min(CREDIT_WINDOW, (ship.lastHitAge ?? CREDIT_WINDOW) + DT);
  ship.shieldDelay = Math.max(0, (ship.shieldDelay ?? 0) - DT);
  if (ship.shieldDelay === 0) ship.shield = Math.min(ship.shieldMax, ship.shield + st.shieldRegen * DT);

  if (ship.missiles < st.missiles) {
    ship.missileReload = (ship.missileReload ?? st.missileReload) - DT;
    if (ship.missileReload <= 0) {
      ship.missiles++;
      ship.missileReload = st.missileReload;
    }
  } else {
    ship.missileReload = st.missileReload;
  }

  // A boss carries none.
  if ((ship.flares ?? 0) < st.flares && !ship.scale) {
    ship.flareReload = (ship.flareReload || st.flareReload) - DT;
    if (ship.flareReload <= 0) {
      ship.flares = (ship.flares ?? 0) + 1;
      ship.flareReload = 0;
    }
  }

  forward(ship.rot, fwd);
  stepLock(ctx, ship, cmd, st.lockTime);

  ship.coolDelay = Math.max(0, (ship.coolDelay ?? 0) - DT);
  if (ship.coolDelay === 0) ship.heat = Math.max(0, ship.heat - st.coolRate * DT);
  if (ship.overheated && ship.heat <= HEAT_RESUME) ship.overheated = false;
  ship.fireCooldown = Math.max(0, (ship.fireCooldown ?? 0) - DT);
  ship.missileCooldown = Math.max(0, (ship.missileCooldown ?? 0) - DT);
  ship.flareCooldown = Math.max(0, (ship.flareCooldown ?? 0) - DT);
  if (ctx.state.phase !== 'battle') return;

  if (cmd.flare && !ship.lastInput?.flare && (ship.flares ?? 0) > 0 && ship.flareCooldown === 0) dropFlares(ctx, ship);

  if (cmd.firePrimary && !ship.overheated && ship.fireCooldown === 0) {
    fireLaser(ctx, ship, cmd.assist ?? 0);
    ship.spawnProtect = 0;
    ship.fireCooldown = st.laserInterval;
    ship.coolDelay = COOL_PAUSE;
    ship.heat = Math.min(1, ship.heat + st.heatPerShot);
    if (ship.heat === 1) ship.overheated = true;
  }
  if (cmd.fireSecondary && ship.missiles > 0 && ship.lockProgress >= 1 && ship.missileCooldown === 0) {
    ship.missiles--;
    ship.spawnProtect = 0;
    ship.missileCooldown = 0.7;
    ship.lockProgress = 0.3;
    muzzle[0] = 0;
    muzzle[1] = -2.5;
    muzzle[2] = (-st.length / 2) * (ship.scale ?? 1);
    rotate(ship.rot, muzzle, muzzle);
    for (let i = 0; i < 3; i++) muzzle[i]! += ship.pos[i]!;
    addProjectile(ctx, 'missile', ship.id, ship.team, muzzle, fwd, MISSILE.speed, MISSILE.life, st.missileDamage, st.capitalDamage, ship.lockTargetId);
  }
}

function fireLaser(ctx: Ctx, ship: ShipState, assist: number): void {
  const st = SHIP_STATS[ship.cls];
  const m = st.muzzles[(ship.muzzle ?? 0) % st.muzzles.length]!;
  ship.muzzle = ((ship.muzzle ?? 0) + 1) % st.muzzles.length;
  muzzle[0] = m[0];
  muzzle[1] = m[1];
  muzzle[2] = m[2];
  if (ship.scale) for (let i = 0; i < 3; i++) muzzle[i]! *= ship.scale;
  rotate(ship.rot, muzzle, muzzle);

  // The guns converge ahead, bent a little toward the lead point of the locked target when the nose is nearly on it.
  let range = 700;
  aim[0] = fwd[0];
  aim[1] = fwd[1];
  aim[2] = fwd[2];
  const tp = ship.lockTargetId >= 0 ? targetPos(ctx.state, ship.lockTargetId) : undefined;
  if (tp && dist(tp, ship.pos) < LASER.range) {
    leadPoint(ship.pos, tp, targetVel(ctx.state, ship.lockTargetId), LASER.speed, toT);
    for (let i = 0; i < 3; i++) toT[i]! -= ship.pos[i]!;
    const d = hypot(toT[0], toT[1], toT[2]);
    normalize(toT);
    const off = acos(clamp(dot(fwd, toT), -1, 1));
    const cone = GUN_BEND.cone + (FEEL.assistCone - GUN_BEND.cone) * assist;
    const fade = GUN_BEND.fade + (Math.max(1e-3, FEEL.assistCone - FEEL.assistFull) - GUN_BEND.fade) * assist;
    const pull = 0.85 * clamp((cone - off) / fade, 0, 1);
    if (pull > 0) {
      range = d;
      for (let i = 0; i < 3; i++) aim[i]! += (toT[i]! - aim[i]!) * pull;
    }
  }
  const [ex, ey] = ctx.aimError(ship.id);
  if (ex !== 0 || ey !== 0) {
    aimErr[0] = ex;
    aimErr[1] = ey;
    aimErr[2] = 0;
    rotate(ship.rot, aimErr, aimErr);
    for (let i = 0; i < 3; i++) aim[i]! += aimErr[i]!;
  }
  normalize(aim);
  for (let i = 0; i < 3; i++) aim[i] = aim[i]! * range - muzzle[i]!;
  normalize(aim);
  for (let i = 0; i < 3; i++) muzzle[i]! += ship.pos[i]!;
  addProjectile(ctx, 'laser', ship.id, ship.team, muzzle, aim, LASER.speed, LASER.range / LASER.speed, st.laserDamage * (ship.scale ? LAST_LIGHT.boss.guns : 1), st.capitalDamage, -1);
}

/** The pull fades out between these stick outputs (0..1 after the curve): about 70% and 90% of the stick's travel. */
const PULL_FADE = { from: 0.48, to: 0.9 } as const;
/** Pull per radian off the lead point, so it eases in and does not swing past. */
const PULL_GAIN = 10;
const assistOut: Assist = { slow: 1, pull: 0, to: [0, 0, 0] };

/**
 * Aim assist on the turn, for a pilot whose input asks for it. Near the lead point
 * of the locked target the ship turns slower, so the crosshair stays on it, and the
 * nose follows the point by itself unless the stick is pushed far over.
 */
export function aimAssist(ctx: Ctx, ship: ShipState, cmd: InputCmd): Readonly<Assist> {
  if (!cmd.assist || ship.lockTargetId < 0) return NO_ASSIST;
  const tp = targetPos(ctx.state, ship.lockTargetId);
  if (!tp || !isTarget(ctx, ship.team, ship.lockTargetId) || dist(tp, ship.pos) > LASER.range) return NO_ASSIST;
  forward(ship.rot, fwd);
  leadPoint(ship.pos, tp, targetVel(ctx.state, ship.lockTargetId), LASER.speed, toT);
  const off = offNose(ship, toT);
  const x = clamp(1 - off / FEEL.assistCone, 0, 1);
  if (x === 0 || !sightToTarget(ship.pos, ship.lockTargetId, tp)) return NO_ASSIST;
  // Eased at both ends: no jolt at the edge, and a wide sticky middle.
  const near = cmd.assist * x * x * (3 - 2 * x);
  const stick = Math.sqrt(cmd.pitch * cmd.pitch + cmd.yaw * cmd.yaw);
  const free = clamp((PULL_FADE.to - stick) / (PULL_FADE.to - PULL_FADE.from), 0, 1);
  assistOut.slow = 1 - (1 - FEEL.assistSlow) * near;
  assistOut.pull = Math.min(FEEL.assistPull * near, off * PULL_GAIN) * free;
  for (let i = 0; i < 3; i++) assistOut.to[i] = toT[i]! - ship.pos[i]!;
  normalize(assistOut.to);
  return assistOut;
}

/** Angle between the nose (fwd) and a point. */
function offNose(ship: ShipState, p: Vec3): number {
  const x = p[0] - ship.pos[0];
  const y = p[1] - ship.pos[1];
  const z = p[2] - ship.pos[2];
  const l = Math.sqrt(x * x + y * y + z * z);
  return l < 1 ? 0 : acos(clamp((x * fwd[0] + y * fwd[1] + z * fwd[2]) / l, -1, 1));
}

/** In sight, or for a generator also when only its top shows over a wing or the hull. */
const sightToTarget = (from: Vec3, id: number, p: Vec3): boolean => sightTo(from, p) || (GENERATOR_TOPS.has(id) && sightTo(from, GENERATOR_TOPS.get(id)!));
const GENERATOR_TOPS: ReadonlyMap<number, Vec3> = new Map(
  [...HARDPOINTS].filter(([, h]) => CAPITAL_HARDPOINTS[h.index]!.kind === 'shieldgen').map(([id, h]) => {
    const r = CAPITAL_HARDPOINTS[h.index]!.radius;
    return [id, [h.pos[0] + h.up[0] * r, h.pos[1] + h.up[1] * r, h.pos[2] + h.up[2] * r]];
  }),
);

/** A pilot this close to dead on a generator means the generator, unless the current target is nearly as close to the nose. */
const INTENT = { generator: 0.1, other: 0.15 } as const;

/** The open generator a human points at while the lock is still on something off to the side, or -1. */
function meantGenerator(ctx: Ctx, ship: ShipState): number {
  if (ship.pilotId === null || ship.lockProgress >= 1 || attackerOf(ctx.state) !== ship.team || GENERATOR_TOPS.has(ship.lockTargetId)) return -1;
  if (offNose(ship, targetPos(ctx.state, ship.lockTargetId)!) < INTENT.other) return -1;
  for (const id of GENERATOR_TOPS.keys()) {
    const p = HARDPOINTS.get(id)!.pos;
    if (isTarget(ctx, ship.team, id) && offNose(ship, p) < INTENT.generator && dist(p, ship.pos) < MISSILE.lockRange && sightToTarget(ship.pos, id, p)) return id;
  }
  return -1;
}

const isTurret = (state: Ctx['state'], id: number): boolean => hardpointState(state, id)?.kind === 'turret';

function stepLock(ctx: Ctx, ship: ShipState, cmd: InputCmd, lockTime: number): void {
  const { state } = ctx;
  const before = ship.lockTargetId;
  let meant = -1;
  if (before >= 0 && (!isTarget(ctx, ship.team, before) || dist(targetPos(state, before)!, ship.pos) > 4500)) ship.lockTargetId = -1;

  if (cmd.cycleTarget && !ship.lastInput?.cycleTarget) {
    // Nearest the crosshair first (ships and objective hardpoints before turrets); pressing again walks outward and wraps.
    const list: { id: number; off: number; rank: number }[] = [];
    const consider = (id: number, p: Vec3, penalty = 0): void => {
      const off = offNose(ship, p);
      if (off < 0.9 && dist(p, ship.pos) < 4000) list.push({ id, off, rank: off + penalty });
    };
    for (const s of state.ships) if (s.alive && s.team !== ship.team) consider(s.id, s.pos);
    for (const [id, h] of HARDPOINTS) {
      if (h.team !== ship.team && isTarget(ctx, ship.team, id)) consider(id, h.pos, isTurret(state, id) ? 0.25 : 0);
    }
    list.sort((a, b) => a.rank - b.rank || a.id - b.id);
    const at = list.findIndex((t) => t.id === ship.lockTargetId);
    // If the current target is well off the nose, snap straight to what sits under the crosshair.
    const next = at < 0 || list[at]!.off > 0.45 ? list[0] : list[(at + 1) % Math.max(1, list.length)];
    if (next) ship.lockTargetId = next.id;
  } else if (ship.lockTargetId < 0) {
    // Nothing chosen: take the enemy ship or visible open hardpoint nearest the crosshair (objectives before turrets).
    let best = 0.45;
    for (const s of state.ships) {
      if (!s.alive || s.team === ship.team || dist(s.pos, ship.pos) > 2500) continue;
      const off = offNose(ship, s.pos);
      if (off < best) {
        best = off;
        ship.lockTargetId = s.id;
      }
    }
    for (const [id, h] of HARDPOINTS) {
      if (h.team === ship.team || !isTarget(ctx, ship.team, id) || dist(h.pos, ship.pos) > 2500) continue;
      const off = offNose(ship, h.pos);
      const rank = off + (isTurret(state, id) ? 0.2 : 0);
      if (rank < best && sightToTarget(ship.pos, id, h.pos)) {
        best = rank;
        ship.lockTargetId = id;
      }
    }
  } else if ((meant = meantGenerator(ctx, ship)) >= 0) {
    ship.lockTargetId = meant;
  } else if (ship.pilotId !== null && ship.lockProgress === 0) {
    // Human whose current target is out of lock view/range: acquire a visible enemy ship or objective hardpoint under the nose.
    const curPos = targetPos(state, ship.lockTargetId)!;
    // In a fleet battle the objectives need it sooner: as soon as the target cannot be locked any more.
    if (offNose(ship, curPos) > (state.momentum ? MISSILE.lockCone : 0.65) || dist(curPos, ship.pos) > MISSILE.lockRange || !sightToTarget(ship.pos, ship.lockTargetId, curPos)) {
      let best = 0.24;
      let pick = -1;
      for (const s of state.ships) {
        if (!s.alive || s.team === ship.team || dist(s.pos, ship.pos) > MISSILE.lockRange) continue;
        const off = offNose(ship, s.pos);
        if (off < best && sightTo(ship.pos, s.pos)) {
          best = off;
          pick = s.id;
        }
      }
      for (const [id, h] of HARDPOINTS) {
        if (h.team === ship.team || !isTarget(ctx, ship.team, id) || isTurret(state, id) || dist(h.pos, ship.pos) > MISSILE.lockRange) continue;
        const off = offNose(ship, h.pos);
        if (off < best && sightToTarget(ship.pos, id, h.pos)) {
          best = off;
          pick = id;
        }
      }
      if (pick >= 0) ship.lockTargetId = pick;
    }
  }
  if (ship.lockTargetId !== before) ship.lockProgress = 0;
  if (ship.lockTargetId < 0) return;

  const p = targetPos(state, ship.lockTargetId)!;
  const was = ship.lockProgress;
  const target = shipById(state, ship.lockTargetId);
  const seen = offNose(ship, p) < MISSILE.lockCone && dist(p, ship.pos) < MISSILE.lockRange && !((target?.evadeTime ?? 0) > 0) && sightToTarget(ship.pos, ship.lockTargetId, p);
  if (seen) ship.lockProgress = Math.min(1, was + DT / lockTime);
  else ship.lockProgress = Math.max(0, was - DT * MISSILE.lockDecay);
  if (ship.lockProgress >= 1 && was < 1) ctx.events.push({ type: 'lock', shipId: ship.id, targetId: ship.lockTargetId });
}

const sightEnd: Vec3 = [0, 0, 0];
/** Clear view of a target centre, stopping 30 m short so a hardpoint's own hull does not count. */
export function sightTo(from: Vec3, to: Vec3): boolean {
  const d = dist(from, to);
  if (d < 40) return true;
  const f = (d - 30) / d;
  for (let i = 0; i < 3; i++) sightEnd[i] = from[i]! + (to[i]! - from[i]!) * f;
  return clearSight(from, sightEnd);
}

/** An evade drops every lock on the ship and shakes off missiles that are already close. */
export function breakLocks(ctx: Ctx, ship: ShipState): void {
  for (const s of ctx.state.ships) if (s.lockTargetId === ship.id) s.lockProgress = 0;
  for (const p of ctx.state.projectiles) {
    if (p.kind === 'missile' && p.targetId === ship.id && dist(p.pos, ship.pos) < MISSILE.evadeRange) p.targetId = -1;
  }
}

/**
 * One flare to each side, falling behind. Every missile that chases this ship and sees
 * one goes for it, and enemy locks start again from nothing. Uses nothing but the ship
 * for the flares themselves, so a client predicts its own burst as the host makes it.
 */
function dropFlares(ctx: Ctx, ship: ShipState): void {
  const { state } = ctx;
  ship.flares = (ship.flares ?? 0) - 1;
  ship.flareCooldown = FLARE.cooldown;
  const pair = [-1, 1].map((side): ProjectileState => {
    const at = rotate(ship.rot, [side * 3, -1, SHIP_STATS[ship.cls].length / 2], [0, 0, 0]);
    const out = rotate(ship.rot, [side * FLARE.kick, -FLARE.kick / 4, 0], [0, 0, 0]);
    return {
      id: nextShotId(state),
      kind: 'flare',
      ownerId: ship.id,
      team: ship.team,
      pos: [ship.pos[0] + at[0], ship.pos[1] + at[1], ship.pos[2] + at[2]],
      vel: [ship.vel[0] * FLARE.carry + out[0], ship.vel[1] * FLARE.carry + out[1], ship.vel[2] * FLARE.carry + out[2]],
      targetId: -1,
      // One burns a tick longer: a client tells its own flares apart by when they end.
      life: FLARE.life + (side > 0 ? DT : 0),
    };
  });
  for (const s of state.ships) if (s.lockTargetId === ship.id) s.lockProgress = 0;
  for (const p of state.projectiles) {
    if (p.kind !== 'missile' || p.targetId !== ship.id) continue;
    const d = dist(p.pos, ship.pos);
    if (d < FLARE.tooClose || d > FLARE.range) continue;
    // The nearer one, so that it does not fly through the ship on its way.
    const flare = dist(p.pos, pair[0]!.pos) < dist(p.pos, pair[1]!.pos) ? pair[0]! : pair[1]!;
    for (let i = 0; i < 3; i++) toT[i] = flare.pos[i]! - p.pos[i]!;
    if (dot(p.vel, toT) > 0 && sightTo(p.pos, flare.pos)) p.targetId = flare.id;
  }
  state.projectiles.push(...pair);
  ctx.events.push({ type: 'flare', shipId: ship.id, pos: [...pair[0]!.pos] });
}

// ------------------------------------------------------------------- turrets

export function stepTurrets(ctx: Ctx): void {
  const { state } = ctx;
  for (const cap of state.capitals) {
    if (!cap.alive) continue;
    const calm = cap.hardpoints[cap.hardpoints.length - 1]?.alive ? 1 : 1.8;
    for (const h of cap.hardpoints) {
      if (h.kind !== 'turret' || !h.alive) continue;
      h.cooldown = (h.cooldown ?? 0) - DT;
      if (h.cooldown > 0) continue;
      const info = HARDPOINTS.get(h.id)!;
      let best: ShipState | undefined;
      let bestD: number = FLAK.range;
      for (const s of state.ships) {
        if (!s.alive || s.team === cap.team || (s.spawnProtect ?? 0) > 0) continue;
        const d = dist(s.pos, info.pos);
        if (d >= bestD) continue;
        const rise = (s.pos[0] - info.pos[0]) * info.up[0] + (s.pos[1] - info.pos[1]) * info.up[1] + (s.pos[2] - info.pos[2]) * info.up[2];
        if (rise < d * 0.08) continue;
        best = s;
        bestD = d;
      }
      if (!best) {
        h.cooldown = 0.2;
        continue;
      }
      for (let i = 0; i < 3; i++) muzzle[i] = info.pos[i]! + info.up[i]! * 13;
      if (!sightTo(muzzle, best.pos)) {
        h.cooldown = 0.3;
        continue;
      }
      h.cooldown = FLAK.interval * calm * (0.8 + 0.4 * rand(state));
      leadPoint(muzzle, best.pos, best.vel, FLAK.speed, aim);
      const reach = dist(aim, muzzle);
      for (let i = 0; i < 3; i++) aim[i] = aim[i]! - muzzle[i]!;
      normalize(aim);
      for (let i = 0; i < 3; i++) aim[i]! += (rand(state) - 0.5) * 2 * FLAK.spread;
      normalize(aim);
      // Timed fuse: the shell bursts at the range the gunner expected.
      addProjectile(ctx, 'flak', h.id, cap.team, muzzle, aim, FLAK.speed, reach / FLAK.speed + 0.04, FLAK.damage, 1, best.id);
    }
  }
}

// --------------------------------------------------------------- projectiles

const heading: Vec3 = [0, 0, 0];
const want: Vec3 = [0, 0, 0];

function steerMissile(vel: Vec3, pos: Vec3, tp: Vec3, tv: Vec3): void {
  leadPoint(pos, tp, tv, MISSILE.speed, want);
  for (let i = 0; i < 3; i++) {
    want[i]! -= pos[i]!;
    heading[i] = vel[i]! / MISSILE.speed;
  }
  normalize(want);
  const cos = clamp(dot(heading, want), -1, 1);
  const angle = acos(cos);
  if (angle < 1e-4) return;
  const t = Math.min(1, (MISSILE.turnRate * DT) / angle);
  // Slerp between two unit vectors.
  const s = sin(angle);
  if (s < 1e-4) return;
  const a = sin((1 - t) * angle) / s;
  const b = sin(t * angle) / s;
  for (let i = 0; i < 3; i++) vel[i] = (heading[i]! * a + want[i]! * b) * MISSILE.speed;
}

/** Where a segment enters a sphere, 0..1, or 2 when it misses. */
function sphereHit(p: Vec3, dx: number, dy: number, dz: number, c: Vec3, r: number): number {
  const mx = p[0] - c[0];
  const my = p[1] - c[1];
  const mz = p[2] - c[2];
  const cc = mx * mx + my * my + mz * mz - r * r;
  if (cc <= 0) return 0;
  const a = dx * dx + dy * dy + dz * dz;
  const b = mx * dx + my * dy + mz * dz;
  if (b >= 0) return 2;
  const disc = b * b - a * cc;
  if (disc < 0) return 2;
  const t = (-b - Math.sqrt(disc)) / a;
  return t <= 1 ? t : 2;
}

const at: Vec3 = [0, 0, 0];
const MAX_RADIUS = Math.max(...Object.values(SHIP_STATS).map((s) => s.radius));

export function stepProjectiles(ctx: Ctx): void {
  const { state } = ctx;
  const list = state.projectiles;
  let kept = 0;
  for (let i = 0; i < list.length; i++) {
    const p = list[i]!;
    const life = (p.life = (p.life ?? 1) - DT);
    let flare: ProjectileState | undefined;
    if (p.kind === 'missile' && p.targetId >= 0) {
      if (p.targetId >= FIRST_SHOT_ID) flare = list.find((f) => f.id === p.targetId && f.kind === 'flare' && f.life! > 0);
      if (flare) steerMissile(p.vel, p.pos, flare.pos, flare.vel);
      else if (isTarget(ctx, p.team, p.targetId)) steerMissile(p.vel, p.pos, targetPos(state, p.targetId)!, targetVel(state, p.targetId));
      else p.targetId = -1;
    }
    const dx = p.vel[0] * DT;
    const dy = p.vel[1] * DT;
    const dz = p.vel[2] * DT;
    if (p.kind === 'flare') {
      if (life <= 0 || segmentHit(p.pos[0], p.pos[1], p.pos[2], dx, dy, dz) >= 0) continue;
      p.pos[0] += dx;
      p.pos[1] += dy;
      p.pos[2] += dz;
      list[kept++] = p;
      continue;
    }

    let t = 2;
    let ship: ShipState | undefined;
    const pad = p.kind === 'laser' ? 1.5 : p.kind === 'missile' ? 7 : FLAK.burstRadius * 0.6;
    const half = p.kind === 'laser' ? 10 : 5;
    const mx = p.pos[0] + dx / 2;
    const my = p.pos[1] + dy / 2;
    const mz = p.pos[2] + dz / 2;
    for (let j = 0; j < state.ships.length; j++) {
      const s = state.ships[j]!;
      // Most shots are nowhere near most ships: settle that with one cheap distance.
      const x = s.pos[0] - mx;
      const y = s.pos[1] - my;
      const z = s.pos[2] - mz;
      const near = (s.scale ? shipRadius(s) : MAX_RADIUS) + pad + half;
      if (x * x + y * y + z * z > near * near || !s.alive || s.team === p.team) continue;
      const e = sphereHit(p.pos, dx, dy, dz, s.pos, shipRadius(s) + pad);
      if (e < t) {
        t = e;
        ship = s;
      }
    }
    let cap: CapitalState | undefined;
    let hard: HardpointState | undefined;
    let core = false;
    if (p.kind !== 'flak') {
      const other = state.capitals[enemyOf(p.team)];
      if (other && Math.abs(p.pos[0] - other.pos[0]) < 480 && Math.abs(p.pos[1] - other.pos[1]) < 260 && Math.abs(p.pos[2] - other.pos[2]) < 280) {
        for (const h of other.hardpoints) {
          if (!h.alive) continue;
          const info = HARDPOINTS.get(h.id)!;
          const e = sphereHit(p.pos, dx, dy, dz, info.pos, CAPITAL_HARDPOINTS[info.index]!.radius + 2);
          if (e < t) {
            t = e;
            ship = undefined;
            cap = other;
            hard = h;
          }
        }
        if (state.momentum?.finale && underAttack(state, other)) {
          const e = sphereHit(p.pos, dx, dy, dz, REACTOR_POS[other.team], REACTOR.radius);
          if (e < t) {
            t = e;
            ship = undefined;
            cap = other;
            core = true;
          }
        }
      }
    }
    const wall = segmentHit(p.pos[0], p.pos[1], p.pos[2], dx, dy, dz);
    const blocked = wall >= 0 && wall < t;
    if (blocked) t = wall;
    if (flare) {
      const e = sphereHit(p.pos, dx, dy, dz, flare.pos, FLARE.fuse);
      if (e < t) {
        for (let k = 0; k < 3; k++) at[k] = p.pos[k]! + p.vel[k]! * DT * e;
        burst(ctx, p.kind, p.id, p.team, at, p.ownerId, p.damage ?? 0, undefined);
        continue;
      }
    }

    if (t > 1) {
      p.pos[0] += dx;
      p.pos[1] += dy;
      p.pos[2] += dz;
      if (life > 0) {
        list[kept++] = p;
        continue;
      }
      if (p.kind === 'laser') continue;
      burst(ctx, p.kind, p.id, p.team, p.pos, p.ownerId, p.damage ?? 0, undefined);
      continue;
    }

    at[0] = p.pos[0] + dx * t;
    at[1] = p.pos[1] + dy * t;
    at[2] = p.pos[2] + dz * t;
    const damage = p.damage ?? 0;
    if (blocked) {
      const capId = p.kind === 'flak' ? -1 : capitalAt(at[0], at[1], at[2]);
      let hull: CapitalState | undefined;
      if (capId >= 0) {
        for (let ci = 0; ci < state.capitals.length; ci++) {
          if (state.capitals[ci]!.id === capId) {
            hull = state.capitals[ci];
            break;
          }
        }
      }
      const was = hull?.hull;
      if (hull && hull.team !== p.team) damageCapital(ctx, hull, damage * (p.capitalDamage ?? 1), p.ownerId, at);
      else ctx.events.push({ type: 'impact', kind: p.kind, pos: [...at] });
      if (p.kind === 'missile' && hull && hull.hull !== was) countMissile(ctx, p.ownerId);
      if (p.kind !== 'laser') burst(ctx, p.kind, p.id, p.team, at, p.ownerId, damage, undefined);
    } else if (core && cap) {
      damageReactor(ctx, cap, p.ownerId, at);
      if (p.kind === 'missile') {
        if (!cap.alive) countMissile(ctx, p.ownerId);
        burst(ctx, p.kind, p.id, p.team, at, p.ownerId, damage, undefined);
      }
    } else if (hard && cap) {
      const was = hard.hp;
      damageHardpoint(ctx, cap, hard, damage * (p.capitalDamage ?? 1), p.ownerId, at);
      if (p.kind === 'missile') {
        if (hard.hp !== was) countMissile(ctx, p.ownerId);
        burst(ctx, p.kind, p.id, p.team, at, p.ownerId, damage, undefined);
      }
    } else if (ship) {
      if (p.kind === 'laser') damageShip(ctx, ship, damage, p.ownerId, at);
      else burst(ctx, p.kind, p.id, p.team, at, p.ownerId, damage, ship);
    }
  }
  list.length = kept;
}

/** A missile took something off what it hit. */
function countMissile(ctx: Ctx, ownerId: number): void {
  const stats = statsOf(ctx.state, ownerId);
  if (stats) stats.missileHits++;
}

/** A missile or flak shell goes off. Missiles hurt what they hit; flak hurts every enemy near it. */
function burst(ctx: Ctx, kind: ProjectileKind, id: number, team: Team, pos: Vec3, ownerId: number, damage: number, direct: ShipState | undefined): void {
  if (kind === 'missile') {
    ctx.events.push({ type: 'explode', what: 'missile', id, pos: [...pos], team });
    if (!direct) return;
    const was = direct.hull + direct.shield;
    damageShip(ctx, direct, damage, ownerId, pos);
    if (direct.hull + direct.shield !== was) countMissile(ctx, ownerId);
    return;
  }
  ctx.events.push({ type: 'flakburst', pos: [...pos], team });
  for (const s of ctx.state.ships) {
    if (!s.alive || s.team === team) continue;
    const gap = dist(s.pos, pos) - shipRadius(s);
    if (gap < FLAK.burstRadius) damageShip(ctx, s, damage * (1 - 0.5 * Math.max(0, gap / FLAK.burstRadius)), ownerId, pos);
  }
}
