// Renders recipes to buffers once, off the main thread. A fight has dozens of
// sounds a second; playing buffers keeps that cheap however rich a recipe is.

import { breathe, runSliced, type Work } from './slices';
import { makeRng, Patch, STRETCH } from './synth';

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
  /** Seconds of crossfade that turn the sound into a seamless loop of `dur`. The recipe must keep sounding for dur + loop. */
  loop?: number;
  build(p: Patch): void;
}

export const canRender = (): boolean => typeof OfflineAudioContext === 'function' && typeof AudioBuffer === 'function';

/** Every offline context has its own thread. Three keep a loading game responsive. */
const LANES = 3;
let busy = 0;
const waiting: (() => void)[] = [];

/** Blends what follows the loop point into the start, so the last sample leads into the first. */
function* seamless(raw: AudioBuffer, out: AudioBuffer, extra: number): Work {
  const { length } = out;
  for (let c = 0; c < 2; c++) {
    const from = raw.getChannelData(c);
    const to = out.getChannelData(c);
    to.set(from.subarray(0, length));
    for (let i = 0; i < extra; i++) {
      if (i % STRETCH === 0) yield;
      // Equal power: detuned voices half a loop apart have nothing in common.
      const a = ((i / extra) * Math.PI) / 2;
      to[i] = from[length + i]! * Math.cos(a) + from[i]! * Math.sin(a);
    }
  }
}

/** Brings the loudest sample to the job's peak, bending the rest upward if the job is dense. */
function* level(out: AudioBuffer, job: RenderJob): Work {
  const sides = [out.getChannelData(0), out.getChannelData(1)];
  let peak = 0;
  for (const d of sides) {
    for (let i = 0; i < d.length; i++) {
      if (i % STRETCH === 0) yield;
      peak = Math.max(peak, Math.abs(d[i]!));
    }
  }
  if (peak <= 0) return;
  const push = job.dense ?? 1;
  const top = push > 1 ? job.peak / Math.tanh(push) : job.peak;
  for (const d of sides) {
    for (let i = 0; i < d.length; i++) {
      if (i % STRETCH === 0) yield;
      const x = d[i]! / peak;
      d[i] = top * (push > 1 ? Math.tanh(push * x) : x);
    }
  }
}

async function render(job: RenderJob, sampleRate: number): Promise<AudioBuffer> {
  if (busy >= LANES) await new Promise<void>((go) => waiting.push(go));
  else busy++;
  try {
    await breathe();
    const extra = Math.ceil((job.loop ?? 0) * sampleRate);
    const length = Math.ceil(job.dur * sampleRate);
    const ctx = new OfflineAudioContext(2, length + extra, sampleRate);
    const shelf = (type: BiquadFilterType, f: number, gain: number): BiquadFilterNode => {
      const n = ctx.createBiquadFilter();
      n.type = type;
      n.frequency.value = f;
      n.gain.value = gain;
      return n;
    };
    const fade = ctx.createGain();
    if (!extra) {
      fade.gain.setValueAtTime(1, job.dur * 0.85);
      fade.gain.linearRampToValueAtTime(0, job.dur);
    }
    // Below 30 Hz speakers only waste headroom.
    const clean = shelf('highpass', 30, 0);
    clean.connect(shelf('lowshelf', 170, job.low ?? 0)).connect(shelf('highshelf', 2200, job.high ?? 0)).connect(fade).connect(ctx.destination);
    const patch = new Patch(ctx, clean, 0, makeRng(job.seed));
    job.build(patch);
    await patch.finish();
    const raw = await ctx.startRendering();
    let out = raw;
    if (extra) {
      out = new AudioBuffer({ length, numberOfChannels: 2, sampleRate });
      await runSliced(seamless(raw, out, extra));
    }
    await runSliced(level(out, job));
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
