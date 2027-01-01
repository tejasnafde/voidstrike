import type { LoadingState, WorldState } from '../shared/types';

/** The host waits this long for slow machines, then starts without them. */
export const LOADING_MS = 20_000;

/** The host's start decision. humans: those still linked, so one who drops holds up nobody. */
export const shouldStart = (humans: readonly string[], ready: ReadonlySet<string>, leftMs: number): boolean =>
  leftMs <= 0 || humans.every((id) => ready.has(id));

/** Every seat for the loading screen. first: the state the match starts from, which names every human. */
export const crewOf = (first: WorldState, humans: readonly string[], ready: ReadonlySet<string>, selfId: string): LoadingState['crew'] =>
  first.ships.map(({ pilotId, name, team, cls }) =>
    pilotId !== null && humans.includes(pilotId)
      ? { name, team, cls, ready: ready.has(pilotId), self: pilotId === selfId }
      : { name: null, team, cls, ready: true, self: false },
  );
