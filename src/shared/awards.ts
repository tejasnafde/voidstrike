import type { ShipState, ShipStats, WorldState } from './types';

export type AwardKind = 'generators' | 'flagship' | 'streak' | 'missiles' | 'damage' | 'losses';

export interface Award {
  shipId: number;
  kind: AwardKind;
  /** The number it was won with. For losses, fewer is better. */
  value: number;
}

/** Most telling first. Below `least` nobody gets it. */
const KINDS: readonly { kind: AwardKind; least: number; of(s: ShipStats): number }[] = [
  { kind: 'generators', least: 1, of: (s) => s.generators },
  { kind: 'flagship', least: 500, of: (s) => Math.round(s.flagshipDamage) },
  { kind: 'streak', least: 3, of: (s) => s.bestStreak },
  { kind: 'missiles', least: 3, of: (s) => s.missileHits },
  { kind: 'damage', least: 200, of: (s) => Math.round(s.shipDamage) },
];

/**
 * What a finished match is remembered for: each award once, and no ship gets two.
 * An award always goes to a ship that really was the best at it. When the only
 * such ship has one already, this one is not given. Equal ships: more kills first.
 */
export function awardsOf(state: WorldState): Award[] {
  const { stats, wave } = state;
  // Against waves of bots the awards are for the players' side.
  const ships = wave ? state.ships.filter((s) => s.team === wave.side) : state.ships;
  const awards: Award[] = [];
  const give = (kind: AwardKind, value: number, best: ShipState[]): void => {
    const free = best.filter((s) => !awards.some((a) => a.shipId === s.id));
    const to = free.sort((a, b) => b.kills - a.kills || a.id - b.id)[0];
    if (to) awards.push({ shipId: to.id, kind, value });
  };
  for (const { kind, least, of } of KINDS) {
    const value = (s: ShipState): number => (stats?.[s.id] ? of(stats[s.id]!) : 0);
    const top = Math.max(...ships.map(value));
    if (top >= least) give(kind, top, ships.filter((s) => value(s) === top));
  }
  const lost = ships.map((s) => s.deaths);
  const fewest = Math.min(...lost);
  if (fewest < Math.max(...lost)) give('losses', fewest, ships.filter((s) => s.deaths === fewest));
  return awards;
}
