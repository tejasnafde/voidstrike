// The orchestra: every instrument is synthesized once per few semitones, then
// played back pitched to the note, like a sampler whose samples are written in code.

import { renderJobs, type RenderJob } from './render';
import type { Instrument } from './score';
import { hz, type Patch } from './synth';

interface Voice {
  /** Notes to render; drums have one entry per take. */
  roots: readonly number[];
  pitched: boolean;
  dur: number;
  peak: number;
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

export const INSTRUMENTS: Record<Instrument, Voice> = {
  // A string section: two desks of detuned saws, each player with an own vibrato,
  // through the resonances of a wooden body, in a hall.
  strings: {
    roots: span(38, 88, 5), pitched: true, dur: 5.2, peak: 0.5, low: -5, high: 5,
    build(p, m) {
      const f = hz(m);
      const hall = p.reverb(2.4, 0.4, 0.55);
      const body = p.bus(1);
      body.connect(hall);
      const wood = p.filter({ type: 'peaking', f: 290, q: 1.2, gain: 4 }, p.filter({ type: 'peaking', f: 1150, q: 1, gain: -3 }, p.filter({ type: 'peaking', f: 2700, q: 1.2, gain: 3 }, body)));
      const env = [[0, 0.001], [0.12, 0.35], [0.42, 1, 'lin'], [3.9, 0.92, 'lin'], [4.6, 0.0001]] as const;
      const top = Math.min(11000, 1700 + f * 7);
      for (const cents of [7, 15]) {
        p.tone({
          wave: 'sawtooth', f, env, gain: 0.5, voices: 4, cents, width: 0.85, vibrato: { rate: 5.4, cents: 9 },
          filters: [{ type: 'lowpass', f: [[0, top * 0.35], [0.5, top], [4.5, top * 0.6]], q: 0.6 }, { type: 'highpass', f: Math.max(60, f * 0.7) }], to: wood,
        });
      }
      // Rosin.
      p.noise({ color: 'white', env, gain: 0.018, filters: [{ type: 'bandpass', f: Math.min(7000, f * 7), q: 0.8 }], to: body });
    },
  },
  // Short bowed notes for the ostinato: a scrape, a snap and a woody stop.
  spicc: {
    roots: span(44, 80, 4), pitched: true, dur: 0.95, peak: 0.6, low: -5, high: 5,
    build(p, m) {
      const f = hz(m);
      const body = p.bus(1);
      body.connect(p.reverb(0.8, 0.4, 0.4));
      const wood = p.filter({ type: 'peaking', f: 300, q: 1.1, gain: 5 }, p.filter({ type: 'peaking', f: 2100, q: 0.9, gain: 3 }, body));
      p.tone({
        wave: 'sawtooth', f: [[0, f * 1.012], [0.03, f]], env: [[0, 0.001], [0.012, 1], [0.07, 0.5], [0.24, 0.0001]], voices: 6, cents: 14, width: 0.8,
        filters: [{ type: 'lowpass', f: [[0, Math.min(9500, f * 14)], [0.2, Math.min(3000, f * 4)]], q: 0.8 }], to: wood,
      });
      p.noise({ color: 'white', env: [[0, 0.001], [0.006, 0.5], [0.05, 0.0001]], filters: [{ type: 'bandpass', f: Math.min(6500, 1400 + f * 4), q: 0.9 }], gain: 0.5, to: body });
      p.tone({ wave: 'triangle', f, env: [[0, 0.7], [0.12, 0.0001]], to: wood });
    },
  },
  // Horns and trombones: the filter opens after the note starts, which is what makes brass speak.
  brass: {
    roots: span(38, 80, 6), pitched: true, dur: 3.8, peak: 0.62, low: -4, high: 7,
    build(p, m) {
      const f = hz(m);
      const hall = p.reverb(2, 0.35, 0.45);
      const hot = p.drive(2.2);
      hot.connect(hall);
      p.tone({
        wave: 'sawtooth', f: [[0, f * 0.985], [0.05, f]], env: [[0, 0.001], [0.05, 0.75], [0.16, 1, 'lin'], [0.5, 0.72, 'lin'], [2.7, 0.62, 'lin'], [3.2, 0.0001]],
        voices: 5, cents: 9, width: 0.55, vibrato: { rate: 4.8, cents: 5 },
        filters: [{ type: 'lowpass', f: [[0, f * 1.4], [0.09, Math.min(8000, f * 9)], [0.5, Math.min(5000, f * 5)], [3, f * 2.5]], q: 1.1 }, { type: 'peaking', f: 620, q: 1, gain: 4 }], to: hot,
      });
      p.tone({ wave: 'sine', f, env: [[0, 0.001], [0.06, 0.5], [2.7, 0.35], [3.2, 0.0001]], to: hot });
      p.noise({ color: 'white', env: [[0, 0.001], [0.03, 0.16], [0.13, 0.0001]], filters: [{ type: 'bandpass', f: Math.min(5000, f * 4), q: 1 }], to: hot });
    },
  },
  // Wordless voices: a buzz through the vowel formants of "ah", plus breath.
  choir: {
    roots: span(48, 78, 5), pitched: true, dur: 5.2, peak: 0.45, low: -4, high: 5,
    build(p, m) {
      const f = hz(m);
      const hall = p.reverb(3, 0.35, 0.8);
      const env = [[0, 0.001], [0.2, 0.4], [0.6, 1, 'lin'], [3.8, 0.9, 'lin'], [4.6, 0.0001]] as const;
      const high = m > 62;
      const formants = high ? [[850, 1], [1200, 0.55], [2900, 0.22]] : [[650, 1], [1080, 0.5], [2600, 0.16]];
      for (const [freq, level] of formants) {
        const band = p.filter({ type: 'bandpass', f: freq!, q: 5 }, p.bus(level! * 2.4, hall));
        band.connect(p.bus(level! * 1.1));
        p.tone({ wave: 'sawtooth', f, env, voices: 6, cents: 19, width: 0.95, vibrato: { rate: 5, cents: 16 }, to: band });
        p.noise({ color: 'white', env, gain: 0.05, to: band });
      }
      p.tone({ wave: 'sine', f, env, gain: 0.22, voices: 3, cents: 12, width: 0.7, vibrato: { rate: 5, cents: 14 }, to: hall });
    },
  },
  // Felted piano: slightly stretched partials that die faster the higher they are, and a soft hammer.
  piano: {
    roots: span(36, 90, 6), pitched: true, dur: 4.6, peak: 0.6, low: -3, high: 8,
    build(p, m) {
      const f = hz(m);
      const body = p.bus(1);
      body.connect(p.reverb(2.6, 0.35, 0.4));
      const ring = 4.2 * 2 ** ((48 - m) / 30);
      for (let n = 1; n <= 9; n++) {
        const partial = f * n * Math.sqrt(1 + 0.0004 * n * n);
        if (partial > 9000) break;
        const life = Math.min(4, Math.max(0.25, ring / n ** 0.75));
        p.tone({ wave: 'sine', f: partial, env: [[0, 0.001], [0.006, 0.9 / n ** 1.5], [life * 0.25, 0.4 / n ** 1.6], [life, 0.0001]], voices: 2, cents: 1.8, width: 0.45, to: body });
      }
      p.noise({ color: 'brown', env: [[0, 0.5], [0.05, 0.0001]], filters: [{ type: 'bandpass', f: 380, q: 0.8 }], to: body });
      p.noise({ color: 'white', env: [[0, 0.09], [0.02, 0.0001]], filters: [{ type: 'lowpass', f: 2600 }], to: body });
    },
  },
  // A glass bell with a long echo tail: starlight, used sparingly.
  pluck: {
    roots: span(62, 92, 6), pitched: true, dur: 3, peak: 0.45,
    build(p, m) {
      const f = hz(m);
      const wet = p.bus(1, p.reverb(2.2, 0.5, 0.6));
      const echo = p.comb(0.357, 0.42, 0.35, 3200, wet);
      for (const to of [p.out, wet, echo]) {
        p.tone({ wave: 'sine', f, env: [[0, 0.001], [0.004, 0.7], [0.3, 0.26], [1.3, 0.0001]], voices: 2, cents: 5, width: 0.6, fm: { ratio: 3.503, index: [[0, f * 1.4], [0.09, f * 0.25], [1, f * 0.01]] }, to });
      }
    },
  },
  // Analog-style bass: detuned saws with a biting filter over a clean sub.
  bass: {
    roots: span(26, 52, 5), pitched: true, dur: 4.4, peak: 0.62, low: -3, high: 6,
    build(p, m) {
      const f = hz(m);
      const hot = p.drive(2.6);
      p.tone({
        wave: 'sawtooth', f, env: [[0, 0.001], [0.008, 0.7], [0.4, 0.5], [3.6, 0.35], [4.2, 0.0001]], voices: 3, cents: 11, width: 0.4,
        filters: [{ type: 'lowpass', f: [[0, 1500], [0.22, 420], [3.6, 240]], q: 2.6 }], to: hot,
      });
      p.tone({ wave: 'sine', f, env: [[0, 0.001], [0.01, 0.8], [3.6, 0.6], [4.2, 0.0001]], to: hot });
    },
  },

  taiko: {
    roots: takes(4), pitched: false, dur: 1.9, peak: 0.9, low: -5, high: 7,
    build(p) {
      const k = p.vary(0.03);
      const hot = p.drive(2.4);
      hot.connect(p.reverb(1.6, 0.25, 0.4));
      p.tone({ wave: 'sine', f: [[0, 128 * k], [0.05, 74 * k], [0.5, 60 * k]], env: [[0, 0.001], [0.004, 1.2], [0.1, 0.7], [0.75, 0.0001]], to: hot });
      // Membrane modes above the fundamental.
      for (const [r, v, d] of [[1.59, 0.4, 0.3], [2.14, 0.28, 0.2], [2.92, 0.16, 0.12]] as const) {
        p.tone({ wave: 'sine', f: [[0, 105 * r * k], [0.05, 74 * r * k]], env: [[0, v], [d, 0.0001]], to: hot });
      }
      p.noise({ color: 'pink', env: [[0, 1], [0.02, 0.4], [0.09, 0.0001]], filters: [{ type: 'bandpass', f: 900 * p.vary(0.15), q: 0.6 }], to: hot });
      p.noise({ color: 'white', env: [[0, 0.45], [0.01, 0.0001]], filters: [{ type: 'highpass', f: 2000 }], to: hot });
    },
  },
  tom: {
    roots: takes(3), pitched: false, dur: 1.2, peak: 0.75, low: -7, high: 7,
    build(p, take) {
      const k = [1, 1.12, 0.9][take]! * p.vary(0.02);
      const hot = p.drive(2);
      hot.connect(p.reverb(1, 0.3, 0.35));
      p.tone({ wave: 'sine', f: [[0, 230 * k], [0.04, 142 * k], [0.3, 120 * k]], env: [[0, 0.001], [0.003, 1], [0.08, 0.5], [0.36, 0.0001]], to: hot });
      p.tone({ wave: 'sine', f: 228 * k, env: [[0, 0.3], [0.14, 0.0001]], to: hot });
      p.noise({ color: 'pink', env: [[0, 0.8], [0.05, 0.0001]], filters: [{ type: 'bandpass', f: 1500, q: 0.7 }], to: hot });
    },
  },
  boom: {
    roots: takes(1), pitched: false, dur: 4, peak: 0.9,
    build(p) {
      const hot = p.drive(1.8);
      hot.connect(p.reverb(3, 0.18, 0.5));
      p.tone({ wave: 'sine', f: [[0, 96], [0.12, 48], [2.4, 33]], env: [[0, 0.001], [0.01, 1.2], [0.5, 0.6], [2.6, 0.0001]], to: hot });
      p.noise({ color: 'brown', env: [[0, 0.001], [0.01, 0.8], [0.8, 0.0001]], filters: [{ type: 'lowpass', f: [[0, 900], [0.7, 120]] }], to: hot });
    },
  },
  snare: {
    roots: takes(3), pitched: false, dur: 1.2, peak: 0.75, low: -9, high: 5,
    build(p) {
      const hot = p.drive(2.2);
      hot.connect(p.reverb(1.1, 0.45, 0.4));
      p.tone({ wave: 'triangle', f: [[0, 245], [0.03, 188 * p.vary(0.02)]], env: [[0, 0.8], [0.12, 0.0001]], to: hot });
      p.tone({ wave: 'triangle', f: 331, env: [[0, 0.35], [0.07, 0.0001]], to: hot });
      p.noise({ color: 'white', env: [[0, 1], [0.03, 0.55], [0.2, 0.0001]], filters: [{ type: 'bandpass', f: 3100, q: 0.5 }, { type: 'highpass', f: 700 }], to: hot });
    },
  },
  metal: {
    roots: takes(3), pitched: false, dur: 1.6, peak: 0.55,
    build(p) {
      const wet = p.reverb(1.5, 0.45, 0.5);
      const hot = p.drive(2.6);
      hot.connect(wet);
      const k = p.vary(0.03);
      [417, 673, 1009, 1571, 2333, 3301].forEach((f, i) => p.tone({
        wave: 'triangle', f: f * k, env: [[0, 0.4 / (1 + i * 0.25)], [0.05, 0.16 / (1 + i * 0.25)], [0.55 - i * 0.06, 0.0001]], voices: 2, cents: 9, width: 0.8, to: hot,
      }));
      p.noise({ color: 'white', env: [[0, 0.9], [0.02, 0.0001]], filters: [{ type: 'bandpass', f: 2600, q: 0.8 }], to: hot });
    },
  },
  shaker: {
    roots: takes(4), pitched: false, dur: 0.22, peak: 0.4,
    build(p) {
      p.noise({ color: 'white', env: [[0, 0.001], [0.012 * p.vary(0.4), 1], [0.03, 0.4], [0.09, 0.0001]], filters: [{ type: 'bandpass', f: 7200 * p.vary(0.06), q: 0.9 }, { type: 'highpass', f: 3500 }] });
    },
  },
  crash: {
    roots: takes(2), pitched: false, dur: 4, peak: 0.6,
    build(p) {
      const wet = p.reverb(2.4, 0.6, 0.35);
      const bus = p.bus(1);
      bus.connect(wet);
      p.noise({ color: 'white', env: [[0, 0.001], [0.008, 1], [0.25, 0.45], [3, 0.0001]], filters: [{ type: 'highpass', f: [[0, 2600], [2.8, 5200]] }, { type: 'peaking', f: 6100, q: 1, gain: 4 }], to: bus });
      // A cloud of clashing partials gives the wash its bronze.
      for (let i = 0; i < 14; i++) {
        const f = 1100 * 6.5 ** p.rng();
        p.tone({ wave: 'square', f, env: [[0, 0.001], [0.01, 0.07], [0.9 + p.rng() * 1.6, 0.0001]], pan: p.rng() * 1.6 - 0.8, filters: [{ type: 'highpass', f: 1500 }], to: bus });
      }
    },
  },
  // Four beats of rising air into a downbeat (rendered for 126 bpm, 1.9 s).
  riser: {
    roots: takes(1), pitched: false, dur: 2.2, peak: 0.6,
    build(p) {
      const wet = p.reverb(1.2, 0.5, 0.3);
      const bus = p.bus(1);
      bus.connect(wet);
      p.noise({ color: 'pink', env: [[0, 0.001], [1.88, 1], [1.92, 0.0001]], filters: [{ type: 'bandpass', f: [[0, 260], [1.88, 5200]], q: 1.4 }], to: bus });
      p.noise({ color: 'white', env: [[0, 0.001], [1.88, 0.5], [1.92, 0.0001]], filters: [{ type: 'highpass', f: 5000 }], to: bus });
      p.tone({ wave: 'sawtooth', f: [[0, 73.4], [1.88, 293.7]], env: [[0, 0.001], [1.88, 0.2], [1.92, 0.0001]], voices: 4, cents: 25, width: 0.9, filters: [{ type: 'lowpass', f: [[0, 200], [1.88, 3000]] }], to: bus });
    },
  },
};

export interface Sample {
  buffer: AudioBuffer;
  root: number;
}

export type SampleSet = Map<Instrument, Sample[]>;

/** 32 kHz is plenty for the tonal parts and saves a third of the memory. */
const rateOf = (inst: Instrument): number => (['shaker', 'crash', 'snare', 'metal', 'riser'].includes(inst) ? 44100 : 32000);

/** Menu instruments first: they are heard first. */
export const RENDER_ORDER: readonly [Instrument, Instrument, ...Instrument[]] = [
  'piano', 'strings', 'bass', 'pluck', 'choir', 'boom', 'riser', 'taiko', 'spicc', 'shaker', 'brass', 'tom', 'snare', 'crash', 'metal',
];

export async function renderInstrument(inst: Instrument): Promise<Sample[]> {
  const v = INSTRUMENTS[inst];
  const jobs: RenderJob[] = v.roots.map((root, i) => ({ dur: v.dur, peak: v.peak, low: v.low, high: v.high, seed: 5000 + i * 31 + inst.charCodeAt(0) * 7, build: (p) => v.build(p, root) }));
  const buffers = await renderJobs(jobs, rateOf(inst));
  return buffers.map((buffer, i) => ({ buffer, root: v.roots[i]! }));
}
