import { LAST_WING } from '../shared/constants';
import type { Team, WorldState } from '../shared/types';

// Last Wing: nobody respawns inside a round, and the first side to win enough
// rounds takes the match. state.score holds the rounds won. Only who won is
// decided here; src/sim/index.ts moves the ships and the clock.

const sideWith = (a: number, b: number): Team | null => (a === b ? null : a > b ? 0 : 1);

/** Who has won the round: undefined while it is still fought, null for a draw. */
export function roundWinner(state: WorldState): Team | null | undefined {
  const alive: [number, number] = [0, 0];
  const health: [number, number] = [0, 0];
  for (const s of state.ships) {
    if (!s.alive) continue;
    alive[s.team]++;
    health[s.team] += s.hull + s.shield;
  }
  if (alive[0] === 0 || alive[1] === 0) return sideWith(alive[0], alive[1]);
  if (state.timeLeft > 0) return undefined;
  return sideWith(alive[0], alive[1]) ?? sideWith(health[0], health[1]);
}

/** Writes the round down. Returns who has won the match, null for a draw, undefined when another round follows. */
export function endRound(state: WorldState, winner: Team | null): Team | null | undefined {
  const round = (state.round ??= { n: 1, winner: null });
  round.winner = winner;
  if (winner !== null) state.score[winner]++;
  const [a, b] = state.score;
  return Math.max(a, b) >= LAST_WING.wins || round.n >= LAST_WING.maxRounds ? sideWith(a, b) : undefined;
}
