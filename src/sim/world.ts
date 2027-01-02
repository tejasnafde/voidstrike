import { CAPITALS, CAPITAL_HARDPOINTS, REACTOR } from '../shared/map';
import type { GameMode, HardpointState, CapitalState, InputCmd, ShipState, SimEvent, Team, Vec3, WorldState } from '../shared/types';
import { underAttack } from './momentum';
import { capitalPoint } from './terrain';

/** What one tick of the sim passes between its parts. */
export interface Ctx {
  state: WorldState;
  events: SimEvent[];
  mode: GameMode;
  killLimit: number;
  /** 0..1 from the match config. */
  skill: number;
  /** Bot aim error per ship id, as (right, up) radians. Humans have none. */
  aimError(shipId: number): readonly [number, number];
}

export const NEUTRAL: Readonly<InputCmd> = {
  seq: 0,
  pitch: 0,
  yaw: 0,
  roll: 0,
  throttle: 0.6,
  boost: false,
  brake: false,
  firePrimary: false,
  fireSecondary: false,
  evade: 0,
  cycleTarget: false,
};

/** Next number in 0..1 from the match's own stream (mulberry32). */
export function rand(state: WorldState): number {
  const s = ((state.rng ?? 1) + 0x6d2b79f5) >>> 0;
  state.rng = s;
  let t = Math.imul(s ^ (s >>> 15), 1 | s);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

export const enemyOf = (team: Team): Team => (team === 0 ? 1 : 0);

interface HardpointInfo {
  team: Team;
  capital: 0 | 1;
  index: number;
  /** World position; capital ships do not move. */
  pos: Vec3;
  up: Vec3;
}

/** Fixed facts about every hardpoint, by id. */
export const HARDPOINTS: ReadonlyMap<number, HardpointInfo> = new Map(
  CAPITALS.flatMap((cap, c) =>
    CAPITAL_HARDPOINTS.map((h, index): [number, HardpointInfo] => [
      cap.id + 1 + index,
      {
        team: cap.team,
        capital: c as 0 | 1,
        index,
        pos: capitalPoint(cap.pos, cap.rot, h.localPos, [0, 0, 0]),
        up: capitalPoint([0, 0, 0], cap.rot, h.up, [0, 0, 0]),
      },
    ]),
  ),
);

/** World position of the reactor in each team's flagship. */
export const REACTOR_POS = CAPITALS.map((c) => capitalPoint(c.pos, c.rot, REACTOR.localPos, [0, 0, 0])) as [Vec3, Vec3];

export function hardpointState(state: WorldState, id: number): HardpointState | undefined {
  const info = HARDPOINTS.get(id);
  return info && state.capitals[info.capital]?.hardpoints[info.index];
}

/** Ship ids are their index in state.ships. */
export const shipById = (state: WorldState, id: number): ShipState | undefined => state.ships[id];

/** Engines and the bridge sit behind the shield; generators and turrets are exposed whenever the ship is under attack. */
export function hardpointOpen(cap: CapitalState, h: HardpointState): boolean {
  return h.alive && cap.alive && (!cap.shielded || h.kind === 'shieldgen' || h.kind === 'turret');
}

/** Can a ship of this team lock and hurt this id right now? */
export function isTarget(ctx: Ctx, team: Team, id: number): boolean {
  if (id < 0) return false;
  const ship = shipById(ctx.state, id);
  if (ship) return ship.alive && ship.team !== team;
  const info = HARDPOINTS.get(id);
  if (!info || info.team === team) return false;
  const cap = ctx.state.capitals[info.capital];
  const h = cap?.hardpoints[info.index];
  return !!cap && !!h && underAttack(ctx.state, cap) && hardpointOpen(cap, h);
}

const STILL: Vec3 = [0, 0, 0];

export const targetPos = (state: WorldState, id: number): Vec3 | undefined => shipById(state, id)?.pos ?? HARDPOINTS.get(id)?.pos;
export const targetVel = (state: WorldState, id: number): Vec3 => shipById(state, id)?.vel ?? STILL;

/** Where to aim so a shot of this speed meets a target that holds its course. */
export function leadPoint(from: Vec3, pos: Vec3, vel: Vec3, speed: number, out: Vec3): Vec3 {
  let t = 0;
  for (let i = 0; i < 2; i++) {
    const x = pos[0] + vel[0] * t - from[0];
    const y = pos[1] + vel[1] * t - from[1];
    const z = pos[2] + vel[2] * t - from[2];
    t = Math.sqrt(x * x + y * y + z * z) / speed;
  }
  out[0] = pos[0] + vel[0] * t;
  out[1] = pos[1] + vel[1] * t;
  out[2] = pos[2] + vel[2] * t;
  return out;
}
