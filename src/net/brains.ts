// Bot brains reach a new host from the old one, and the sim trusts them: a wrong
// route index throws on every step. The shape is BotBrain in src/sim/bots.ts.
// tests/net/brains.test.ts fails when that shape or a route length changes.

import { TEAM_SIZE } from '../shared/constants';

const MODES: readonly unknown[] = ['launch', 'hunt', 'strike', 'extend', 'jink', 'cover', 'run'];
/** Points on each line of ROUTES in src/sim/bots.ts. */
export const ROUTE_POINTS: readonly number[] = [29, 25, 25, 16, 7];

type Check = (v: unknown) => boolean;
const finite: Check = (v) => Number.isFinite(v);
/** A ship, hardpoint or projectile id, or -1 for none. The sim looks it up and copes with one it does not know. */
const id: Check = (v) => Number.isInteger(v) && (v as number) >= -1;
const numbers = (n: number): Check => (v) => Array.isArray(v) && v.length === n && v.every(finite);
/** On 'run' the sim reads this point at once. In other modes it is a leftover, often one past the end. */
const onRoute = (route: unknown): boolean => {
  const [line, point, step] = route as unknown[];
  const points = Number.isInteger(line) ? ROUTE_POINTS[line as number] : undefined;
  return points !== undefined && Number.isInteger(point) && (point as number) >= 0 && (point as number) < points && (step === 1 || step === -1);
};

const BRAIN: Readonly<Record<string, Check>> = {
  mode: (v) => MODES.includes(v),
  modeLeft: finite,
  target: id,
  rethink: finite,
  goal: numbers(3),
  route: numbers(3),
  detour: (v) => v === null || numbers(3)(v),
  probe: finite,
  boxed: finite,
  room: finite,
  err: numbers(2),
  errGoal: numbers(2),
  errLeft: finite,
  settled: finite,
  seenVel: numbers(3),
  seenLeft: finite,
  sight: (v) => typeof v === 'boolean',
  trigger: finite,
  missileWait: finite,
  missileId: id,
  dodgeAt: finite,
  nerve: finite,
  calm: finite,
};
const FIELDS = Object.entries(BRAIN);

function isBrain(v: unknown): boolean {
  if (typeof v !== 'object' || v === null) return false;
  const b = v as Record<string, unknown>;
  return FIELDS.every(([key, ok]) => ok(b[key])) && (b.mode !== 'run' || onRoute(b.route));
}

/** The brains if the sim can go on with them, else undefined: its bots then think afresh. */
export function checkedBrains(bots: unknown): unknown {
  return Array.isArray(bots) && bots.length === TEAM_SIZE * 2 && bots.every((b) => b === null || isBrain(b)) ? bots : undefined;
}
