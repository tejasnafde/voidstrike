import { TICK_DT } from '../shared/constants';
import type { GameSession, InputCmd, MatchConfig, NetApi, SimEvent } from '../shared/types';
import { createSim } from '../sim';

// STUB. The net module replaces this file's body and keeps the export.
function createOfflineSession(config: MatchConfig): GameSession {
  const sim = createSim(config);
  let acc = 0;
  let seq = 0;
  return {
    role: 'offline',
    get localShipId() {
      return sim.shipIdForPilot(config.players[0]?.pilotId ?? '');
    },
    pingMs: 0,
    update(dtSec: number, input: InputCmd) {
      acc += Math.min(dtSec, 0.25);
      const events: SimEvent[] = [];
      const inputs = new Map<number, InputCmd>();
      while (acc >= TICK_DT) {
        acc -= TICK_DT;
        const id = this.localShipId;
        if (id !== null) inputs.set(id, { ...input, seq: seq++ });
        events.push(...sim.step(inputs));
      }
      return { state: sim.state, events };
    },
    dispose() {},
  };
}

export const net: NetApi = {
  createOfflineSession,
  hostLobby: () => Promise.reject(new Error('net: not implemented')),
  joinLobby: () => Promise.reject(new Error('net: not implemented')),
};
