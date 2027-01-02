import type { ShipState, ShipStats, WorldState } from '../shared/types';

const NONE: ShipStats = { shipDamage: 0, flagshipDamage: 0, generators: 0, missileHits: 0, bestStreak: 0, streak: 0 };

/** The numbers of this ship, or null for anything that is not one (a turret). */
export function statsOf(state: WorldState, id: number): ShipStats | null {
  if (!state.ships[id]) return null;
  state.stats ??= state.ships.map(() => ({ ...NONE }));
  return state.stats[id] ?? null;
}

/** killer: undefined for a crash or a turret's kill. */
export function countKill(state: WorldState, victim: ShipState, killer: ShipState | undefined): void {
  statsOf(state, victim.id)!.streak = 0;
  const s = killer && statsOf(state, killer.id);
  if (s) s.bestStreak = Math.max(s.bestStreak, ++s.streak);
}
