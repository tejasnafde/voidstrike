import { LAST_LIGHT, TEAM_SIZE, TICK_DT } from '../shared/constants';
import { CAPITALS, CAPITAL_HARDPOINTS } from '../shared/map';
import type { ShipClassId, ShipState, Team, WaveState, WorldState } from '../shared/types';
import { launch } from './combat';
import { rotate } from './vec';
import { type Ctx, enemyOf } from './world';

// Last Light: one side holds its flagship against waves of bots. A wave is a
// number of enemies to destroy; five fly at once and the rest take the place of
// the fallen. Who flies, who waits and how it ends is decided here;
// src/sim/index.ts moves the ships.

const LAUNCH_SPEED = 150;
/** What the enemy flies, in launch order, over and over. Bombers work on the flagship. */
const MIX: readonly (readonly ShipClassId[])[] = [
  ['interceptor', 'fighter'],
  ['fighter', 'interceptor', 'bomber'],
  ['bomber', 'fighter', 'interceptor', 'fighter'],
  ['bomber', 'fighter', 'bomber', 'interceptor'],
];

export const newWave = (side: Team, humans: number): WaveState => ({
  n: 1,
  side,
  left: waveSize(1, humans),
  lives: LAST_LIGHT.lives + LAST_LIGHT.livesPerPilot * humans,
  pause: 0,
});

export const isBossWave = (n: number): boolean => n % LAST_LIGHT.bossEvery === 0;

/** Enemies to destroy in wave n, its boss included. */
export function waveSize(n: number, humans: number): number {
  const { first, perWave, perPilot, escorts } = LAST_LIGHT;
  const all = (first + perWave * (n - 1)) * (isBossWave(n) ? escorts : 1);
  return Math.round(all * (1 + perPilot * (humans - 1))) + (isBossWave(n) ? 1 : 0);
}

/** How good the bots of this side are now. The wing is the same at every setting; the enemy gets better with each wave. */
export function waveSkill(wave: WaveState, team: Team, base: number): number {
  const { wingSkill, skillFrom, skillTo } = LAST_LIGHT;
  if (team === wave.side) return wingSkill;
  const t = (wave.n - 1) / (LAST_LIGHT.waves - 1);
  return Math.max(0, Math.min(1, base + skillFrom + (skillTo - skillFrom) * t));
}

const flying = (state: WorldState, team: Team): number => state.ships.filter((s) => s.team === team && s.alive).length;

/** Lives are for pilots: a bot of the wing waits for the next wave. Without any pilot the bots spend them. */
const spendsLives = (state: WorldState, ship: ShipState): boolean =>
  ship.pilotId !== null || !state.ships.some((s) => s.team === ship.team && s.pilotId !== null);

/** A ship was destroyed. */
export function waveKill(state: WorldState, victim: ShipState): void {
  const w = state.wave;
  if (w && victim.team !== w.side && w.left > 0) w.left--;
}

/** May this destroyed ship launch now? A yes to a defender costs a life. */
export function mayReturn(state: WorldState, ship: ShipState): boolean {
  const w = state.wave!;
  if (ship.team !== w.side) return w.pause === 0 && flying(state, ship.team) < w.left;
  if (w.lives === 0 || !spendsLives(state, ship)) return false;
  w.lives--;
  return true;
}

/** Launch one enemy of the running wave. The first of a boss wave is the boss. */
export function launchEnemy(ctx: Ctx, ship: ShipState, humans: number): void {
  const { state } = ctx;
  const w = state.wave!;
  const nth = waveSize(w.n, humans) - w.left + flying(state, ship.team);
  const mix = MIX[Math.min(MIX.length - 1, Math.floor((w.n - 1) / 2))]!;
  const boss = nth === 0 && isBossWave(w.n);
  ship.cls = boss ? 'bomber' : mix[nth % mix.length]!;
  delete ship.scale;
  launch(ctx, ship, LAUNCH_SPEED);
  if (!boss) return;
  ship.scale = LAST_LIGHT.boss.scale;
  ship.hull = ship.hullMax = LAST_LIGHT.boss.hull;
  ship.shield = ship.shieldMax = LAST_LIGHT.boss.shield;
  // Too big for the hangar: it waits outside, above the way the others take.
  const cap = CAPITALS[ship.team];
  const at = rotate(cap.rot, [cap.launchSide * 260, 90, -40], [0, 0, 0]);
  for (let i = 0; i < 3; i++) ship.pos[i] = cap.pos[i]! + at[i]!;
}

/** At the start of the battle every ship is in the air, so this also cuts the enemy down to the wave. */
export function launchWave(ctx: Ctx, humans: number): void {
  const { state } = ctx;
  const w = state.wave!;
  const enemies = state.ships.filter((s) => s.team !== w.side);
  for (const s of enemies) {
    s.alive = false;
    s.respawnIn = 0;
  }
  for (const s of enemies.slice(0, w.left)) {
    launchEnemy(ctx, s, humans);
    (state.bots as unknown[] | undefined)?.fill(null, s.id, s.id + 1);
  }
  ctx.events.push({ type: 'wave', n: w.n, cleared: false });
}

/** The wing is whole again and the flagship gets a little back. */
function repair(ctx: Ctx): void {
  const { state } = ctx;
  const { side } = state.wave!;
  for (const s of state.ships) {
    if (s.team !== side) continue;
    if (s.alive) {
      s.hull = s.hullMax;
      continue;
    }
    launch(ctx, s, LAUNCH_SPEED);
    (state.bots as unknown[] | undefined)?.fill(null, s.id, s.id + 1);
  }
  const cap = state.capitals[side]!;
  const broken = cap.hardpoints.find((h, i) => CAPITAL_HARDPOINTS[i]!.kind === 'shieldgen' && !h.alive);
  if (broken) {
    broken.alive = true;
    broken.hp = broken.hpMax;
    cap.shielded = true;
  }
  cap.hull = Math.min(cap.hullMax, cap.hull + cap.hullMax * LAST_LIGHT.repairHull);
}

/** Once per tick of the battle. Returns who has won, or undefined while it goes on. */
export function stepWave(ctx: Ctx, humans: number): Team | undefined {
  const { state } = ctx;
  const w = state.wave!;
  const enemy = enemyOf(w.side);
  if (!state.capitals[w.side]!.alive) return enemy;
  if (w.pause > 0) {
    w.pause = Math.max(0, w.pause - TICK_DT);
    if (w.pause > 0) return undefined;
    w.n++;
    w.left = waveSize(w.n, humans);
    launchWave(ctx, humans);
    return undefined;
  }
  if (w.left === 0) {
    if (w.n >= LAST_LIGHT.waves) return w.side;
    ctx.events.push({ type: 'wave', n: w.n, cleared: true });
    w.pause = LAST_LIGHT.pauseSec;
    w.lives = Math.min(LAST_LIGHT.maxLives, w.lives + LAST_LIGHT.livesPerWave);
    repair(ctx);
    return undefined;
  }
  return w.lives === 0 && flying(state, w.side) === 0 ? enemy : undefined;
}

/** The side to hold: that of the players. Everybody is on it. */
export const defendersOf = (players: readonly { team: Team }[]): Team => players[0]?.team ?? 0;
export const pilotsOf = (players: readonly unknown[]): number => Math.max(1, Math.min(TEAM_SIZE, players.length));
