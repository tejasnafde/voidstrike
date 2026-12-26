// Renders recipes to buffers once, off the main thread. A fight has dozens of
// sounds a second; playing buffers keeps that cheap however rich a recipe is.

import { makeRng, Patch } from './synth';

export interface RenderJob {
  dur: number;
  /** Peak level after rendering, 0..1. */
  peak: number;
  seed: number;
  /** Final tone in dB: a shelf below 170 Hz and one above 2.2 kHz. */
  low?: number;
  high?: number;
  /** Soft clipping on the finished sound, 1 = none. Trades a sharp peak for body. */
  dense?: number;
  build(p: Patch): void;
}

export const canRender = (): boolean => typeof OfflineAudioContext === 'function' && typeof AudioBuffer === 'function';

/** Every offline context has its own thread. Three keep a loading game responsive. */
const LANES = 3;
let busy = 0;
const waiting: (() => void)[] = [];

async function render(job: RenderJob, sampleRate: number): Promise<AudioBuffer> {
  if (busy >= LANES) await new Promise<void>((go) => waiting.push(go));
  else busy++;
  try {
    const ctx = new OfflineAudioContext(2, Math.ceil(job.dur * sampleRate), sampleRate);
    const shelf = (type: BiquadFilterType, f: number, gain: number): BiquadFilterNode => {
      const n = ctx.createBiquadFilter();
      n.type = type;
      n.frequency.value = f;
      n.gain.value = gain;
      return n;
    };
    const fade = ctx.createGain();
    fade.gain.setValueAtTime(1, job.dur * 0.85);
    fade.gain.linearRampToValueAtTime(0, job.dur);
    // Below 30 Hz speakers only waste headroom.
    const clean = shelf('highpass', 30, 0);
    clean.connect(shelf('lowshelf', 170, job.low ?? 0)).connect(shelf('highshelf', 2200, job.high ?? 0)).connect(fade).connect(ctx.destination);
    job.build(new Patch(ctx, clean, 0, makeRng(job.seed)));
    const out = await ctx.startRendering();
    const sides = [out.getChannelData(0), out.getChannelData(1)];
    let peak = 0;
    for (const d of sides) for (let i = 0; i < d.length; i++) peak = Math.max(peak, Math.abs(d[i]!));
    if (peak > 0) {
      const push = job.dense ?? 1;
      const top = push > 1 ? job.peak / Math.tanh(push) : job.peak;
      for (const d of sides) {
        for (let i = 0; i < d.length; i++) {
          const x = d[i]! / peak;
          d[i] = top * (push > 1 ? Math.tanh(push * x) : x);
        }
      }
    }
    return out;
  } finally {
    // Hand the lane to the next job, or free it.
    const next = waiting.shift();
    if (next) next();
    else busy--;
  }
}

/** One context per job: a shared one keeps every node of every job alive for the whole pass, which is far slower. */
export const renderJobs = (jobs: readonly RenderJob[], sampleRate = 48000): Promise<AudioBuffer[]> =>
  Promise.all(jobs.map((j) => render(j, sampleRate)));
