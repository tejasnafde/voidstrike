import { TICK_DT } from '../shared/constants';
import { exp, sin } from '../shared/dmath';
import { BOUNDARY, CAPITAL_HARDPOINTS } from '../shared/map';
import { EVADE, FEEL, SHIP_STATS } from '../shared/ships';
import type { CapitalState, InputCmd, ShipState, Vec3 } from '../shared/types';
import { worldDistance, worldNormal } from './terrain';
import { clamp, dot, forward, len, normalize, spinLocal, turnToward, unrotate } from './vec';
import { HARDPOINTS } from './world';

// Moves one ship by one tick from its own state and one input. No randomness and
// no look at other ships, so a client can replay it exactly.

const DT = TICK_DT;

const fwd: Vec3 = [0, 0, 0];
const side: Vec3 = [0, 0, 0];
const normal: Vec3 = [0, 0, 0];
const slide: Vec3 = [0, 0, 0];
const pullDir: Vec3 = [0, 0, 0];

/** What aim assist does to the turn this tick. */
export interface Assist {
  /** Share of the pilot's own turn rate that is left. */
  slow: number;
  /** Radians per second to turn toward `to` on top of that. */
  pull: number;
  /** Unit direction to the lead point, in the world. */
  to: Vec3;
}
export const NO_ASSIST: Readonly<Assist> = { slow: 1, pull: 0, to: [0, 0, 0] };

/** Share of the full turn rate at a speed: best at mid throttle, down to `floor` when slow, flat out or in boost. */
export function turnFactor(speed: number, min: number, max: number, floor = FEEL.turnFloor): number {
  const s = (speed - min) / (max - min);
  return 1 - (1 - floor) * Math.min(1, Math.abs(s - 0.5) * 2);
}

/** Total roll of an evade, 0..1 of a turn, at t seconds before its end. */
function evadeRoll(left: number): number {
  const p = 1 - left / EVADE.time;
  return p * p * (3 - 2 * p);
}

/** Returns true on the tick an evade starts. */
export function stepFlight(ship: ShipState, cmd: InputCmd, assist: Readonly<Assist> = NO_ASSIST): boolean {
  const st = SHIP_STATS[ship.cls];
  const av = (ship.angVel ??= [0, 0, 0]);

  ship.evadeCooldown = Math.max(0, (ship.evadeCooldown ?? 0) - DT);
  let evadeStarted = false;
  if (cmd.evade !== 0 && (ship.lastInput?.evade ?? 0) === 0 && ship.evadeCooldown === 0) {
    ship.evadeTime = EVADE.time;
    ship.evadeDir = cmd.evade;
    ship.evadeCooldown = st.evadeCooldown;
    evadeStarted = true;
  }

  if (!cmd.boost) ship.boostLock = false;
  ship.boosting = cmd.boost && !ship.boostLock && ship.energy > 0;
  if (ship.boosting) {
    ship.energy = Math.max(0, ship.energy - st.boostDrain * DT);
    if (ship.energy === 0) ship.boostLock = true;
  } else {
    ship.energy = Math.min(1, ship.energy + st.boostRegen * DT);
  }
  ship.throttle = cmd.throttle;
  const braking = cmd.brake && !ship.boosting;

  // Unwind the evade roll, steer, then wind it back on: the stick keeps its meaning mid-roll.
  const left = ship.evadeTime ?? 0;
  const dir = ship.evadeDir ?? 0;
  if (left > 0) spinLocal(ship.rot, 0, 0, dir * evadeRoll(left) * Math.PI * 2);

  forward(ship.rot, fwd);
  let along = dot(ship.vel, fwd);

  const agility = turnFactor(along, st.minSpeed, st.maxSpeed) * (braking ? 1.3 : 1) * assist.slow;
  let pullPitch = 0;
  let pullYaw = 0;
  if (assist.pull > 0) {
    unrotate(ship.rot, assist.to, pullDir);
    const flat = Math.sqrt(pullDir[0] * pullDir[0] + pullDir[1] * pullDir[1]);
    if (flat > 1e-6) {
      pullPitch = (assist.pull * pullDir[1]) / flat;
      pullYaw = (-assist.pull * pullDir[0]) / flat;
    }
  }
  const k = 1 - exp(-FEEL.response * DT);
  av[0] += (cmd.pitch * st.pitchRate * FEEL.pitch * agility + pullPitch - av[0]) * k;
  av[1] += (-cmd.yaw * st.yawRate * FEEL.yaw * agility + pullYaw - av[1]) * k;
  av[2] += (-cmd.roll * st.rollRate * FEEL.roll - av[2]) * k;
  spinLocal(ship.rot, av[0] * DT, av[1] * DT, av[2] * DT);

  holdBoundary(ship);
  forward(ship.rot, fwd);

  // Speed along the nose chases the throttle; drift across it dies off with grip.
  const want = ship.boosting ? st.boostSpeed : braking ? st.minSpeed * 0.6 : st.minSpeed + (st.maxSpeed - st.minSpeed) * cmd.throttle;
  along = dot(ship.vel, fwd);
  const v = ship.vel;
  const keep = exp(-st.grip * FEEL.grip * (ship.boosting ? 0.7 : 1) * DT);
  let dx = (v[0] - fwd[0] * along) * keep;
  let dy = (v[1] - fwd[1] * along) * keep;
  let dz = (v[2] - fwd[2] * along) * keep;
  const push = st.accel * (ship.boosting ? 1.7 : braking ? 1.5 : 1) * DT;
  along += clamp(want - along, -push, push);

  if (left > 0) {
    // Local +X of the unwound ship.
    const [x, y, z, w] = ship.rot;
    side[0] = 1 - 2 * (y * y + z * z);
    side[1] = 2 * (x * y + w * z);
    side[2] = 2 * (x * z - w * y);
    const goal = dir * EVADE.dash * sin(Math.PI * (1 - left / EVADE.time));
    const gap = (goal - (dx * side[0] + dy * side[1] + dz * side[2])) * 0.25;
    dx += side[0] * gap;
    dy += side[1] * gap;
    dz += side[2] * gap;
    const next = Math.max(0, left - DT);
    ship.evadeTime = next;
    if (next > 0) spinLocal(ship.rot, 0, 0, -dir * evadeRoll(next) * Math.PI * 2);
    else ship.evadeDir = 0;
  }

  v[0] = fwd[0] * along + dx;
  v[1] = fwd[1] * along + dy;
  v[2] = fwd[2] * along + dz;
  ship.pos[0] += v[0] * DT;
  ship.pos[1] += v[1] * DT;
  ship.pos[2] += v[2] * DT;
  return evadeStarted;
}

/** Past the soft edge the nose is pulled round toward the middle, harder the further out. */
function holdBoundary(ship: ShipState): void {
  const r = len(ship.pos);
  if (r < BOUNDARY.soft) return;
  const depth = (r - BOUNDARY.soft) / (BOUNDARY.hard - BOUNDARY.soft);
  slide[0] = -ship.pos[0] / r;
  slide[1] = -ship.pos[1] / r;
  slide[2] = -ship.pos[2] / r;
  forward(ship.rot, fwd);
  // Already heading in: leave the pilot alone.
  if (dot(fwd, slide) > 0.3) return;
  turnToward(ship.rot, fwd, slide, Math.min(2.6, 0.5 + 2.4 * depth) * DT);
}

/** Push a ship out of alive capital hardpoints (shield generators, turrets, engine nozzles, bridge). */
export function collideHardpoints(capitals: readonly CapitalState[], ship: ShipState): number {
  const p = ship.pos;
  const shipRadius = SHIP_STATS[ship.cls].radius;
  let worst = -1;
  for (let ci = 0; ci < capitals.length; ci++) {
    const cap = capitals[ci]!;
    if (!cap.alive) continue;
    if (Math.abs(p[0] - cap.pos[0]) > 480 || Math.abs(p[1] - cap.pos[1]) > 260 || Math.abs(p[2] - cap.pos[2]) > 280) continue;
    for (let hi = 0; hi < cap.hardpoints.length; hi++) {
      const h = cap.hardpoints[hi]!;
      if (!h.alive) continue;
      const info = HARDPOINTS.get(h.id)!;
      const need = shipRadius + CAPITAL_HARDPOINTS[info.index]!.radius;
      const dx = p[0] - info.pos[0];
      const dy = p[1] - info.pos[1];
      const dz = p[2] - info.pos[2];
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 >= need * need) continue;
      const d = Math.sqrt(d2);
      if (d > 1e-4) {
        normal[0] = dx / d;
        normal[1] = dy / d;
        normal[2] = dz / d;
      } else {
        normal[0] = info.up[0];
        normal[1] = info.up[1];
        normal[2] = info.up[2];
      }
      const push = need - d;
      p[0] += normal[0] * push;
      p[1] += normal[1] * push;
      p[2] += normal[2] * push;
      const hit = bounce(ship, normal, 0.35);
      if (hit > worst) worst = hit;
    }
  }
  return worst;
}

/** Push a ship out of solid ground. Returns the speed it hit with, or -1 when it touched nothing. */
export function collideTerrain(ship: ShipState): number {
  const p = ship.pos;
  const radius = SHIP_STATS[ship.cls].radius;
  const d = worldDistance(p[0], p[1], p[2]);
  if (d >= radius) return -1;
  worldNormal(p[0], p[1], p[2], normal);
  for (let i = 0; i < 3; i++) p[i]! += normal[i]! * (radius - d);
  return bounce(ship, normal, 0.35);
}

/** Take the speed into a surface out of a ship and swing its nose along the surface. */
export function bounce(ship: ShipState, n: Vec3, spring: number): number {
  const into = -dot(ship.vel, n);
  if (into > 0) {
    for (let i = 0; i < 3; i++) ship.vel[i]! += n[i]! * into * (1 + spring);
  }
  forward(ship.rot, fwd);
  const facing = dot(fwd, n);
  if (facing < 0) {
    for (let i = 0; i < 3; i++) slide[i] = fwd[i]! - n[i]! * facing * 1.25;
    if (len(slide) < 0.05) slide[1] += 1;
    turnToward(ship.rot, fwd, normalize(slide), 0.12);
  }
  return Math.max(0, into);
}
