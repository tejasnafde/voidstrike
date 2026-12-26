import { TICK_DT } from '../../shared/constants';
import type { FrameResult, InputCmd, SimEvent, WorldState } from '../../shared/types';
import { createSim } from '../../sim';

const NO_INPUT: ReadonlyMap<number, InputCmd> = new Map();

/** A match played by ten bots in the real sim, for judging the renderer on true flight and gunnery. */
export class SimMatch {
  private readonly sim;
  private events: SimEvent[] = [];
  private owed = 0;

  constructor(readonly seed = 7, durationSec = 600) {
    this.sim = createSim({ seed, players: [], durationSec, botSkill: 0.75 });
    // The warm-up only holds the ships in their hangars.
    while (this.sim.state.phase === 'warmup') this.sim.step(NO_INPUT);
  }

  get state(): WorldState {
    return this.sim.state;
  }

  step(dt: number): void {
    // The small allowance keeps a 60 Hz screen at exactly one tick per frame.
    this.owed += dt;
    while (this.owed > TICK_DT * 0.9) {
      this.owed -= TICK_DT;
      for (const e of this.sim.step(NO_INPUT)) this.events.push(e);
    }
  }

  frame(): FrameResult {
    const events = this.events;
    this.events = [];
    return { state: this.sim.state, events };
  }
}
