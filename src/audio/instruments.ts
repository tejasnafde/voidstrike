// The synthesizer rack: every instrument is rendered once per few semitones, then
// played back pitched to the note, like a sampler whose samples are written in code.
//
// Two kinds. Loops hold a steady sound with no envelope of its own; the player
// shapes them, so a pad or a brass swell can last as long as the score asks.
// Hits have their whole shape in the recipe. No recipe has a room of its own: the
// player sends everything to one shared hall and echo.

import { renderJobs, type RenderJob } from './render';
import type { Instrument } from './score';
import { hz, type Env, type Patch } from './synth';

interface Voice {
  /** Notes to render; drums have one entry per take. */
  roots: readonly number[];
  pitched: boolean;
  dur: number;
  peak: number;
  /** Seconds of crossfade that make it loop. */
  loop?: number;
  /** Final tone in dB, below 170 Hz and above 2.2 kHz. */
  low?: number;
  high?: number;
  build(p: Patch, midi: number): void;
}

const span = (from: number, to: number, step: number): number[] => {
  const out: number[] = [];
  for (let m = from; m <= to; m += step) out.push(m);
  return out;
};

const takes = (n: number): number[] => Array.from({ length: n }, (_, i) => i);

/** Level all the way, for loops. Long enough for the longest one and its crossfade. */
const HOLD: Env = [[0, 1], [12, 1]];
/** Late enough that the phases of stacked waves have nothing to do with each other. */
const LOOSE = 0.05;

export const INSTRUMENTS: Record<Instrument, Voice> = {
  // Two stacks of detuned saws, wide apart, with a hollow octave under them.
  pad: {
    roots: span(46, 76, 5), pitched: true, dur: 7, loop: 1.5, peak: 0.5, low: -4,
    build(p, m) {
      const f = hz(m);
      const top = Math.min(5200, 500 + f * 5);
      for (const cents of [8, 19]) {
        p.tone({ wave: 'sawtooth', f, env: HOLD, voices: 5, cents, width: 1, drift: LOOSE, gain: 0.5, filters: [{ type: 'lowpass', f: top, q: 0.5 }] });
      }
      p.tone({ wave: 'triangle', f: f / 2, env: HOLD, voices: 2, cents: 5, width: 0.5, drift: LOOSE, gain: 0.35 });
      p.noise({ color: 'white', env: HOLD, gain: 0.05, filters: [{ type: 'bandpass', f: Math.min(6000, f * 6), q: 1.5 }] });
    },
  },
  // The floor: a deep sine, with just enough edge above it for small speakers.
  drone: {
    roots: span(25, 37, 4), pitched: true, dur: 7, loop: 1.5, peak: 0.6,
    build(p, m) {
      const f = hz(m);
      p.tone({ wave: 'sine', f, env: HOLD });
      p.tone({ wave: 'sine', f: f * 2, env: HOLD, voices: 2, cents: 4, width: 0.3, drift: LOOSE, gain: 0.5 });
      p.tone({ wave: 'sawtooth', f: f * 2, env: HOLD, voices: 3, cents: 11, width: 0.7, drift: LOOSE, gain: 0.3, filters: [{ type: 'lowpass', f: 330, q: 1 }] });
    },
  },
  // Shimmer: thin glass high up, beating slowly against itself.
  air: {
    roots: span(74, 94, 5), pitched: true, dur: 6, loop: 1.5, peak: 0.4,
    build(p, m) {
      const f = hz(m);
      p.tone({ wave: 'sine', f, env: HOLD, voices: 4, cents: 13, width: 1, drift: LOOSE });
      p.tone({ wave: 'sine', f: f * 2, env: HOLD, voices: 4, cents: 9, width: 1, drift: LOOSE, gain: 0.3 });
      p.noise({ color: 'white', env: HOLD, gain: 0.5, filters: [{ type: 'bandpass', f, q: 30 }] });
      p.noise({ color: 'white', env: HOLD, gain: 0.04, filters: [{ type: 'highpass', f: 5000 }] });
    },
  },
  // The theme: a hollow, slightly unsteady tone, more signal than flute.
  lead: {
    roots: span(62, 82, 5), pitched: true, dur: 4, loop: 1, peak: 0.5,
    build(p, m) {
      const f = hz(m);
      const vibrato = { rate: 4.3, cents: 7 };
      p.tone({ wave: 'triangle', f, env: HOLD, voices: 3, cents: 6, width: 0.6, drift: LOOSE, vibrato });
      p.tone({ wave: 'square', f, env: HOLD, voices: 2, cents: 10, width: 0.9, drift: LOOSE, gain: 0.22, vibrato, filters: [{ type: 'lowpass', f: Math.min(5000, f * 3.5), q: 1 }] });
      p.tone({ wave: 'sine', f: f / 2, env: HOLD, gain: 0.2 });
    },
  },
  // A beacon a very long way off.
  ping: {
    roots: span(86, 98, 6), pitched: true, dur: 0.7, peak: 0.4,
    build(p, m) {
      const f = hz(m);
      p.tone({ wave: 'sine', f: [[0, f * 1.03], [0.02, f]], env: [[0, 0.001], [0.006, 1], [0.09, 0.7], [0.4, 0.0001]] });
      p.tone({ wave: 'sine', f: f * 2.01, env: [[0, 0.001], [0.004, 0.24], [0.1, 0.0001]] });
      p.noise({ color: 'white', env: [[0, 0.001], [0.01, 0.6], [0.1, 0.0001]], filters: [{ type: 'bandpass', f: f * 1.5, q: 6 }] });
    },
  },
  // Sequencer pluck, rendered bright: the player's filter decides how much is heard.
  arp: {
    roots: span(44, 84, 5), pitched: true, dur: 0.6, peak: 0.55, low: -4, high: 5,
    build(p, m) {
      const f = hz(m);
      const env: Env = [[0, 0.001], [0.004, 1], [0.09, 0.5], [0.34, 0.0001]];
      const filters = [{ type: 'lowpass', f: [[0, Math.min(11000, 900 + f * 16)], [0.16, Math.min(4000, 300 + f * 4)]], q: 5 }] as const;
      p.tone({ wave: 'sawtooth', f, env, voices: 3, cents: 9, width: 0.7, drift: 0.004, filters });
      p.tone({ wave: 'square', f, env, gain: 0.4, filters });
    },
  },
  // Gritty bass: saws and a sub driven hard, cut off short.
  pulse: {
    roots: span(31, 51, 4), pitched: true, dur: 0.6, peak: 0.6, low: -3, high: 6,
    build(p, m) {
      const f = hz(m);
      const hot = p.drive(4.5);
      const env: Env = [[0, 0.001], [0.006, 0.9], [0.1, 0.6], [0.2, 0.0001]];
      p.tone({ wave: 'sawtooth', f, env, voices: 3, cents: 13, width: 0.5, drift: 0.004, filters: [{ type: 'lowpass', f: [[0, 2600], [0.13, 380]], q: 6 }], to: hot });
      p.tone({ wave: 'sine', f, env, gain: 0.8, to: hot });
    },
  },
  // Horns made of saws. Raw here: the player opens a filter over each note, and that is what makes it speak.
  brass: {
    roots: span(38, 78, 5), pitched: true, dur: 5, loop: 1.2, peak: 0.5, high: 6,
    build(p, m) {
      const f = hz(m);
      const horn = p.filter({ type: 'peaking', f: 520, q: 1, gain: 5 }, p.filter({ type: 'peaking', f: 1350, q: 1.3, gain: 3 }));
      p.tone({ wave: 'sawtooth', f, env: HOLD, voices: 7, cents: 12, width: 0.75, drift: LOOSE, vibrato: { rate: 4.6, cents: 4 }, to: horn });
      p.tone({ wave: 'sawtooth', f: f / 2, env: HOLD, voices: 2, cents: 7, width: 0.4, drift: LOOSE, gain: 0.35, to: horn });
    },
  },

  kick: {
    roots: takes(2), pitched: false, dur: 0.7, peak: 0.9, high: 3,
    build(p) {
      const hot = p.drive(2.6);
      p.tone({ wave: 'sine', f: [[0, 190], [0.035, 78], [0.2, 48 * p.vary(0.02)]], env: [[0, 0.001], [0.002, 1.2], [0.14, 0.75], [0.42, 0.0001]], to: hot });
      p.noise({ color: 'pink', env: [[0, 0.7], [0.018, 0.0001]], filters: [{ type: 'bandpass', f: 1900, q: 0.7 }], to: hot });
    },
  },
  // The floor drops: a long falling sub under a dark burst.
  boom: {
    roots: takes(2), pitched: false, dur: 3.2, peak: 0.9,
    build(p) {
      const hot = p.drive(2);
      p.tone({ wave: 'sine', f: [[0, 120], [0.1, 55], [1.8, 36]], env: [[0, 0.001], [0.006, 1.2], [0.4, 0.6], [2, 0.0001]], to: hot });
      p.noise({ color: 'brown', env: [[0, 0.001], [0.008, 0.9], [0.7, 0.0001]], filters: [{ type: 'lowpass', f: [[0, 1100 * p.vary(0.1)], [0.6, 130]] }], to: hot });
    },
  },
  // Big synthetic skins, tuned around D and A.
  tom: {
    roots: takes(4), pitched: false, dur: 1.2, peak: 0.8, high: 4,
    build(p, take) {
      const f = [73.4, 98, 82.4, 110][take]! * p.vary(0.01);
      const hot = p.drive(2.4);
      p.tone({ wave: 'sine', f: [[0, f * 2], [0.045, f * 1.12], [0.4, f]], env: [[0, 0.001], [0.003, 1], [0.12, 0.6], [0.6, 0.0001]], to: hot });
      p.tone({ wave: 'triangle', f: [[0, f * 2.9], [0.05, f * 1.9]], env: [[0, 0.4], [0.16, 0.0001]], to: hot });
      p.noise({ color: 'pink', env: [[0, 0.9], [0.06, 0.0001]], filters: [{ type: 'bandpass', f: 850 * p.vary(0.12), q: 0.6 }], to: hot });
    },
  },
  // Not a snare: a hull plate, half noise and half thud.
  crack: {
    roots: takes(3), pitched: false, dur: 0.9, peak: 0.75, low: -6, high: 5,
    build(p) {
      const hot = p.drive(3);
      p.tone({ wave: 'triangle', f: [[0, 260], [0.04, 150 * p.vary(0.03)]], env: [[0, 0.9], [0.16, 0.0001]], to: hot });
      p.noise({ color: 'white', env: [[0, 1], [0.05, 0.6], [0.13, 0.3], [0.32, 0.0001]], filters: [{ type: 'bandpass', f: [[0, 2600], [0.3, 900]], q: 0.6 }], to: hot });
    },
  },
  tick: {
    roots: takes(4), pitched: false, dur: 0.18, peak: 0.4,
    build(p) {
      p.noise({ color: 'white', env: [[0, 0.001], [0.003, 1], [0.05, 0.0001]], filters: [{ type: 'bandpass', f: 6200 * p.vary(0.12), q: 1.6 }] });
    },
  },
  // Something very large being struck: sub, body and a falling cloud of noise.
  impact: {
    roots: takes(2), pitched: false, dur: 3.6, peak: 0.9,
    build(p) {
      const hot = p.drive(2.4);
      p.tone({ wave: 'sine', f: [[0, 150], [0.08, 58], [1.2, 34]], env: [[0, 0.001], [0.004, 1.2], [0.3, 0.6], [1.6, 0.0001]], to: hot });
      p.noise({ color: 'pink', env: [[0, 0.001], [0.004, 1.3], [0.12, 0.4], [2.6, 0.0001]], filters: [{ type: 'lowpass', f: [[0, 7000], [0.3, 1800], [2.4, 260]], q: 1 }], to: hot });
      for (let i = 0; i < 6; i++) {
        p.tone({ wave: 'triangle', f: 147 * 5 ** p.rng(), env: [[0, 0.16], [0.5 + p.rng(), 0.0001]], pan: p.rng() * 1.4 - 0.7, to: hot });
      }
    },
  },
  // A hit played backwards. Its loudest point is SWELL_PEAK seconds in.
  swell: {
    roots: takes(1), pitched: false, dur: 2.7, peak: 0.6,
    build(p) {
      const env: Env = [[0, 0.001], [1.2, 0.09], [2.2, 1], [2.3, 0.0001]];
      p.noise({ color: 'pink', env, filters: [{ type: 'bandpass', f: [[0, 240], [2.2, 3600]], q: 0.9 }] });
      p.tone({ wave: 'sawtooth', f: hz(50), env, gain: 0.5, voices: 6, cents: 22, width: 1, drift: LOOSE, filters: [{ type: 'lowpass', f: [[0, 160], [2.2, 2600]], q: 2 }] });
      p.tone({ wave: 'sawtooth', f: hz(57), env, gain: 0.35, voices: 4, cents: 22, width: 1, drift: LOOSE, filters: [{ type: 'lowpass', f: [[0, 160], [2.2, 2600]], q: 2 }] });
    },
  },
};

export const SWELL_PEAK = 2.2;

export interface Sample {
  buffer: AudioBuffer;
  root: number;
}

export type SampleSet = Map<Instrument, Sample[]>;

/** 32 kHz is plenty for the tonal parts and saves a third of the memory. */
const rateOf = (inst: Instrument): number => (['tick', 'crack', 'impact', 'swell'].includes(inst) ? 44100 : 32000);

/** In the order they are heard: the menu first, then cruise, then combat. */
export const RENDER_ORDER: readonly [Instrument, Instrument, ...Instrument[]] = [
  'pad', 'drone', 'lead', 'air', 'ping', 'arp', 'boom', 'kick', 'tom', 'pulse', 'swell', 'impact', 'brass', 'crack', 'tick',
];

export async function renderInstrument(inst: Instrument): Promise<Sample[]> {
  const v = INSTRUMENTS[inst];
  const jobs: RenderJob[] = v.roots.map((root, i) => ({ dur: v.dur, peak: v.peak, loop: v.loop, low: v.low, high: v.high, seed: 5000 + i * 31 + inst.charCodeAt(0) * 7, build: (p) => v.build(p, root) }));
  const buffers = await renderJobs(jobs, rateOf(inst));
  return buffers.map((buffer, i) => ({ buffer, root: v.roots[i]! }));
}
