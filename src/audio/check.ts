// Offline takes of the music for the soundboard page and the tests: the same mixer
// and player as the game, rendered faster than real time.

import { CueTracker } from './cues';
import { Engine, engineParams } from './engine';
import type { SampleSet } from './instruments';
import { Mixer, type Bank } from './mixer';
import { MusicPlayer } from './player';
import type { Theme } from './score';
import { Skirmish } from './skirmish';

/** The states the owner can pick on the soundboard, with the intensity each stands for. */
export const STATES = {
  menu: { label: 'Menu', theme: 'menu', intensity: 0 },
  cruise: { label: 'Cruise', theme: 'battle', intensity: 0.1 },
  low: { label: 'Combat low', theme: 'battle', intensity: 0.36 },
  medium: { label: 'Combat medium', theme: 'battle', intensity: 0.6 },
  high: { label: 'Combat high', theme: 'battle', intensity: 0.95 },
} as const satisfies Record<string, { label: string; theme: Theme; intensity: number }>;
export type StateId = keyof typeof STATES;

/** From this second on, this theme at this intensity. */
export type Step = readonly [at: number, theme: Theme, intensity: number];

export interface Take {
  seconds: number;
  steps: readonly Step[];
  samples: SampleSet;
  /** With a bank, the scripted dogfight's effects and engine play on top. */
  bank?: Bank;
  /** Leave the music out, to measure the effects alone. */
  noMusic?: boolean;
  sampleRate?: number;
}

/** Volume settings a new player has. */
export const VOLUMES = [0.894, 1, 0.6] as const;

/** Where the fight in the skirmish script is at its thickest. */
export const FURBALL = 20;

export async function renderMusic({ seconds, steps, samples, bank, noMusic, sampleRate = 48000 }: Take): Promise<AudioBuffer> {
  const off = new OfflineAudioContext(2, Math.ceil(seconds * sampleRate), sampleRate);
  const mix = new Mixer(off, bank ?? new Map());
  mix.setVolumes(...VOLUMES);
  const player = new MusicPlayer(off, mix.music, samples);
  const sim = new Skirmish();
  const cues = new CueTracker();
  const engine = bank ? new Engine(off, mix.engine) : null;
  if (bank) for (let i = 0; i < FURBALL * 60; i++) cues.step(sim.step(1 / 60), 0, 1 / 60);

  const second = (s: number): void => {
    for (let i = 0; i < 60 && s + i / 60 < seconds; i++) {
      const t = s + i / 60;
      const step = steps.filter(([at]) => at <= t).at(-1);
      if (bank) {
        const f = sim.step(1 / 60);
        const me = f.state.ships[0]!;
        for (const cue of cues.step(f, 0, 1 / 60)) mix.play(cue, { pos: me.pos, rot: me.rot }, t);
        engine!.set(engineParams(me), t);
      }
      if (step && !noMusic) {
        player.play(step[1], t);
        player.intensity = step[2];
        player.schedule(t + 0.1);
      }
    }
  };
  second(0);
  // One second at a time, so finished notes are let go as they are in live play.
  for (let s = 1; s < seconds; s++) {
    void off.suspend(s).then(() => {
      second(s);
      return off.resume();
    });
  }
  return off.startRendering();
}
