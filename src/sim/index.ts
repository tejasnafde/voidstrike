import type { MatchConfig, Sim, WorldState } from '../shared/types';

// STUB. The sim module replaces this file's body and keeps the signature.
export function createSim(config: MatchConfig): Sim {
  let state: WorldState = {
    tick: 0,
    phase: 'warmup',
    timeLeft: config.durationSec,
    score: [0, 0],
    winner: null,
    ships: [],
    projectiles: [],
    capitals: [],
  };
  return {
    get state() {
      return state;
    },
    step() {
      state.tick++;
      return [];
    },
    shipIdForPilot: () => null,
    setPilot() {},
    snapshot: () => structuredClone(state),
    restore(next) {
      state = structuredClone(next);
    },
  };
}
