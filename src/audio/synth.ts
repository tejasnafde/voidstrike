// Building blocks for sound design: envelopes, noise, detuned and FM voices,
// saturation, debris grains and generated reverb. A Patch writes one sound into
// any BaseAudioContext, so the same recipe runs live and offline.

import { runNow, runSliced, type Work } from './slices';

/**
 * Breakpoints as [seconds, value]; segments are exponential unless marked 'lin'.
 * A last value of 0.0001 means "die away": it falls to 2% by that time, then to
 * silence over a further quarter of the segment. A straight exponential to nothing
 * would spend most of its length below hearing.
 */
export type Env = readonly (readonly [t: number, v: number, shape?: 'lin'])[];
export type NoiseColor = 'white' | 'pink' | 'brown';

/** Small seeded generator (mulberry32), so every build of the game sounds the same. */
export interface Rng {
  (): number;
  /** Jumps over the next n numbers. Returns a seed that starts at the first of them. */
  skip(n: number): number;
}

export function makeRng(seed: number): Rng {
  let a = seed >>> 0;
  const next = (): number => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return Object.assign(next, {
    skip(n: number) {
      const from = a;
      a = (a + Math.imul(0x6d2b79f5, n)) >>> 0;
      return from;
    },
  });
}

export const hz = (midi: number): number => 440 * 2 ** ((midi - 69) / 12);

const FLOOR = 1e-4;

const DIE = 0.02;
const EXTRA = 0.25;
const diesAway = (env: Env): boolean => env.length > 1 && env[env.length - 1]![1] <= FLOOR;

export function applyEnv(param: AudioParam, at: number, env: Env, scale = 1): void {
  env.forEach(([t, v, shape], i) => {
    const value = Math.max(FLOOR, v * scale);
    if (i === 0) param.setValueAtTime(value, at + t);
    else if (i === env.length - 1 && diesAway(env)) {
      param.exponentialRampToValueAtTime(Math.max(FLOOR, env[i - 1]![1] * scale * DIE), at + t);
      param.linearRampToValueAtTime(0, at + endOf(env));
    } else if (shape === 'lin') param.linearRampToValueAtTime(value, at + t);
    else param.exponentialRampToValueAtTime(value, at + t);
  });
}

function endOf(env: Env): number {
  const end = env[env.length - 1]![0];
  return diesAway(env) ? end + (end - env[env.length - 2]![0]) * EXTRA : end;
}

/** Samples a fill writes between two points where it may be interrupted. */
export const STRETCH = 8192;

/** A buffer and the work that fills it. */
interface Filling {
  buffer: AudioBuffer;
  work: Work;
}

function filled(f: Filling): AudioBuffer {
  runNow(f.work);
  return f.buffer;
}

const noiseCache = new Map<string, Filling>();

function noiseFilling(color: NoiseColor, sampleRate: number): Filling {
  const key = `${color}${sampleRate}`;
  let f = noiseCache.get(key);
  if (!f) {
    const buffer = new AudioBuffer({ length: sampleRate * 4, numberOfChannels: 2, sampleRate });
    noiseCache.set(key, (f = { buffer, work: fillNoise(buffer, color) }));
  }
  return f;
}

/** Four seconds of noise with a fairly equal level for every colour. */
export const noiseBuffer = (color: NoiseColor, sampleRate: number): AudioBuffer => filled(noiseFilling(color, sampleRate));

function* fillNoise(buffer: AudioBuffer, color: NoiseColor): Work {
  const { length, sampleRate } = buffer;
  for (let c = 0; c < 2; c++) {
    const rng = makeRng(77 + c * 13 + color.length);
    const out = buffer.getChannelData(c);
    let b0 = 0, b1 = 0, b2 = 0, brown = 0;
    for (let i = 0; i < length; i++) {
      if (i % STRETCH === 0) yield;
      const w = rng() * 2 - 1;
      if (color === 'white') out[i] = w * 0.6;
      else if (color === 'pink') {
        b0 = 0.99765 * b0 + w * 0.099046;
        b1 = 0.963 * b1 + w * 0.2965164;
        b2 = 0.57 * b2 + w * 1.0526913;
        out[i] = (b0 + b1 + b2 + w * 0.1848) * 0.22;
      } else {
        brown = brown * 0.996 + w * 0.06;
        out[i] = brown * 1.6;
      }
    }
    // Crossfade the ends so a loop has no click.
    const fade = Math.floor(sampleRate * 0.05);
    for (let i = 0; i < fade; i++) {
      const k = i / fade;
      out[length - fade + i] = out[length - fade + i]! * (1 - k) + out[i]! * k;
    }
  }
}

const irCache = new Map<string, Filling>();

function impulseFilling(sampleRate: number, seconds: number, brightness: number): Filling {
  const key = `${sampleRate}:${seconds}:${brightness}`;
  let f = irCache.get(key);
  if (!f) {
    const buffer = new AudioBuffer({ length: Math.ceil(sampleRate * seconds), numberOfChannels: 2, sampleRate });
    irCache.set(key, (f = { buffer, work: fillImpulse(buffer, seconds, brightness) }));
  }
  return f;
}

/** Stereo impulse response: sparse early reflections, then a tail that gets darker as it decays. */
export const impulse = (sampleRate: number, seconds: number, brightness: number): AudioBuffer => filled(impulseFilling(sampleRate, seconds, brightness));

/** The same ahead of time and in small pieces, so asking for it later costs nothing. */
export async function prepareImpulse(sampleRate: number, seconds: number, brightness: number): Promise<void> {
  await runSliced(impulseFilling(sampleRate, seconds, brightness).work);
}
export async function prepareNoise(color: NoiseColor, sampleRate: number): Promise<void> {
  await runSliced(noiseFilling(color, sampleRate).work);
}

function* fillImpulse(buffer: AudioBuffer, seconds: number, brightness: number): Work {
  const { length, sampleRate } = buffer;
  for (let c = 0; c < 2; c++) {
    const rng = makeRng(901 + c * 57 + Math.round(seconds * 10));
    const out = buffer.getChannelData(c);
    let low = 0;
    for (let i = 0; i < length; i++) {
      if (i % STRETCH === 0) yield;
      const t = i / length;
      const open = brightness * (1 - t) ** 2 + 0.03;
      low += (rng() * 2 - 1 - low) * open;
      // Dense tail fades in over the first 20 ms so the direct sound keeps its edge.
      const build = Math.min(1, i / (sampleRate * 0.02));
      out[i] = (low / Math.sqrt(open)) * build * Math.exp(-6.5 * t) * (1 - t);
    }
    for (let n = 0; n < 9; n++) {
      const at = Math.floor(sampleRate * (0.006 + 0.07 * rng() ** 1.4));
      if (at < length) out[at] = out[at]! + (rng() < 0.5 ? -1 : 1) * (1.6 - n * 0.13);
    }
  }
}

const curveCache = new Map<number, Float32Array<ArrayBuffer>>();

/** Soft saturation with a little asymmetry, which adds the even harmonics of real gear. */
export function driveCurve(amount: number): Float32Array<ArrayBuffer> {
  let curve = curveCache.get(amount);
  if (!curve) {
    const n = 2049;
    curve = new Float32Array(n);
    const bias = 0.12;
    const zero = Math.tanh(bias * amount);
    const norm = Math.tanh(amount * (1 + bias)) - zero;
    for (let i = 0; i < n; i++) {
      const x = (i / (n - 1)) * 2 - 1;
      curve[i] = (Math.tanh(amount * (x + bias)) - zero) / norm;
    }
    curveCache.set(amount, curve);
  }
  return curve;
}

export interface FilterSpec {
  type: BiquadFilterType;
  f: number | Env;
  q?: number;
  gain?: number;
}

interface Common {
  /** Start offset in seconds. */
  t?: number;
  env: Env;
  gain?: number;
  filters?: readonly FilterSpec[];
  pan?: number;
  to?: AudioNode;
}

export interface NoiseLayer extends Common {
  color: NoiseColor;
  /** Playback rate of the noise: below 1 is coarser and darker. */
  rate?: number;
}

export interface ToneLayer extends Common {
  wave: OscillatorType;
  f: number | Env;
  /** Detuned copies, their spread in cents and in the stereo field. */
  voices?: number;
  cents?: number;
  width?: number;
  /** Largest random late start of a copy, so stacked waves do not begin in step. */
  drift?: number;
  fm?: { ratio: number; index: Env; wave?: OscillatorType };
  vibrato?: { rate: number; cents: number };
}

interface Tick { from: number; ring: number; span: number; amp: number; pan: number; noisy: number; step: number; seed: number }

function* fillGrains(buffer: AudioBuffer, ticks: readonly Tick[]): Work {
  const rate = buffer.sampleRate;
  const left = buffer.getChannelData(0);
  const right = buffer.getChannelData(1);
  for (const { from, ring, span, amp, pan, noisy, step, seed } of ticks) {
    yield;
    const rng = makeRng(seed);
    for (let i = 0; i < span; i++) {
      const v = amp * Math.exp(-i / (ring * rate)) * (Math.sin(i * step) * (1 - noisy) + (rng() * 2 - 1) * noisy);
      left[from + i] = left[from + i]! + v * Math.sqrt(1 - pan);
      right[from + i] = right[from + i]! + v * Math.sqrt(pan);
    }
  }
}

export class Patch {
  private readonly pending: (Filling & { use: (buffer: AudioBuffer) => void })[] = [];

  constructor(
    readonly ctx: BaseAudioContext,
    readonly out: AudioNode,
    readonly at: number,
    readonly rng: Rng,
  ) {}

  /** Fills what the recipe asked for. The sound is not ready to render before this is done. */
  async finish(): Promise<void> {
    for (const { buffer, work, use } of this.pending) {
      await runSliced(work);
      // A node may copy its buffer when it gets it, so it must be full by then.
      use(buffer);
    }
  }

  /** Random value around 1, for small differences between variants. */
  vary(amount: number): number {
    return 1 + (this.rng() * 2 - 1) * amount;
  }

  bus(gain = 1, to: AudioNode = this.out): GainNode {
    const g = this.ctx.createGain();
    g.gain.value = gain;
    g.connect(to);
    return g;
  }

  drive(amount: number, to: AudioNode = this.out, level = 1): AudioNode {
    const shaper = this.ctx.createWaveShaper();
    shaper.curve = driveCurve(amount);
    shaper.oversample = '4x';
    shaper.connect(this.bus(level, to));
    return shaper;
  }

  filter(spec: FilterSpec, to: AudioNode = this.out, t = 0): BiquadFilterNode {
    const f = this.ctx.createBiquadFilter();
    f.type = spec.type;
    f.Q.value = spec.q ?? 0.7;
    f.gain.value = spec.gain ?? 0;
    if (typeof spec.f === 'number') f.frequency.value = spec.f;
    else applyEnv(f.frequency, this.at + t, spec.f);
    f.connect(to);
    return f;
  }

  reverb(seconds: number, brightness: number, level: number, to: AudioNode = this.out): AudioNode {
    const c = this.ctx.createConvolver();
    this.pending.push({ ...impulseFilling(this.ctx.sampleRate, seconds, brightness), use: (b) => { c.buffer = b; } });
    c.connect(this.bus(level, to));
    return c;
  }

  /** Feedback delay: a metallic ring when short, an echo when long. Returns its input. */
  comb(delay: number, feedback: number, level: number, damp: number, to: AudioNode = this.out): AudioNode {
    const input = this.ctx.createGain();
    const d = this.ctx.createDelay(1);
    d.delayTime.value = delay;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = damp;
    // No resonance at the corner, or the loop would ring on by itself.
    lp.Q.value = -3;
    input.connect(d).connect(lp);
    lp.connect(this.bus(feedback, d));
    lp.connect(this.bus(level, to));
    return input;
  }

  private chain(o: Common): GainNode {
    const t = o.t ?? 0;
    let to: AudioNode = o.to ?? this.out;
    if (o.pan) {
      const p = this.ctx.createStereoPanner();
      p.pan.value = o.pan;
      p.connect(to);
      to = p;
    }
    const amp = this.ctx.createGain();
    applyEnv(amp.gain, this.at + t, o.env, o.gain ?? 1);
    let head: AudioNode = to;
    for (const spec of [...(o.filters ?? [])].reverse()) head = this.filter(spec, head, t);
    amp.connect(head);
    return amp;
  }

  noise(o: NoiseLayer): void {
    const src = this.ctx.createBufferSource();
    src.loop = true;
    src.playbackRate.value = o.rate ?? 1;
    // Amplitude first, filter after: the filter then rings on past the burst like a real body.
    src.connect(this.chain(o));
    const start = this.at + (o.t ?? 0);
    const offset = this.rng() * 3;
    this.pending.push({
      ...noiseFilling(o.color, this.ctx.sampleRate),
      use(b) {
        // Chromium forgets the offset of a source that starts before it has its buffer.
        src.buffer = b;
        src.start(start, offset);
        src.stop(start + endOf(o.env) + 0.02);
      },
    });
  }

  tone(o: ToneLayer): void {
    const amp = this.chain(o);
    const start = this.at + (o.t ?? 0);
    const stop = start + endOf(o.env) + 0.02;
    const voices = o.voices ?? 1;
    for (let i = 0; i < voices; i++) {
      const spread = voices > 1 ? (i / (voices - 1)) * 2 - 1 : 0;
      const osc = this.ctx.createOscillator();
      osc.type = o.wave;
      osc.detune.value = spread * (o.cents ?? 0) + (voices > 1 ? (this.rng() - 0.5) * 3 : 0);
      if (typeof o.f === 'number') osc.frequency.value = o.f;
      else applyEnv(osc.frequency, start, o.f);
      let to: AudioNode = this.bus(1 / Math.sqrt(voices), amp);
      if (o.width && voices > 1) {
        const p = this.ctx.createStereoPanner();
        // Alternate sides so pitch order and place do not line up.
        p.pan.value = (i % 2 ? 1 : -1) * Math.abs(spread) * o.width;
        p.connect(to);
        to = p;
      }
      osc.connect(to);
      if (o.fm) {
        const mod = this.ctx.createOscillator();
        mod.type = o.fm.wave ?? 'sine';
        if (typeof o.f === 'number') mod.frequency.value = o.f * o.fm.ratio;
        else applyEnv(mod.frequency, start, o.f, o.fm.ratio);
        const depth = this.ctx.createGain();
        applyEnv(depth.gain, start, o.fm.index);
        mod.connect(depth).connect(osc.frequency);
        mod.start(start);
        mod.stop(stop);
      }
      if (o.vibrato) {
        const lfo = this.ctx.createOscillator();
        lfo.frequency.value = o.vibrato.rate * this.vary(0.14);
        const depth = this.ctx.createGain();
        depth.gain.setValueAtTime(0, start);
        depth.gain.linearRampToValueAtTime(o.vibrato.cents * this.vary(0.3), start + 0.7);
        lfo.connect(depth).connect(osc.detune);
        lfo.start(start);
        lfo.stop(stop);
      }
      osc.start(start + this.rngDrift(o.drift));
      osc.stop(stop);
    }
  }

  /** Draws no random number without a drift, so sounds that do not use it stay as they are. */
  private rngDrift(most = 0): number {
    return most && this.rng() * most;
  }

  /**
   * Debris: many tiny resonant ticks, dense at first and thinning out. Written
   * sample by sample, because hundreds of nodes would cost far more.
   */
  grains(o: {
    t?: number; dur: number; count: number; low: number; high: number; gain: number; ring?: number; thin?: number; to?: AudioNode;
  }): void {
    const rate = this.ctx.sampleRate;
    const length = Math.ceil(o.dur * rate);
    const buffer = new AudioBuffer({ length, numberOfChannels: 2, sampleRate: rate });
    // Only the random numbers are drawn now, in the order the recipe counts on.
    const ticks = Array.from({ length: o.count }, () => {
      const when = this.rng() ** (o.thin ?? 2.2);
      const from = Math.floor(when * length * 0.96);
      const f = o.low * (o.high / o.low) ** this.rng();
      const ring = (o.ring ?? 0.006) * (0.4 + this.rng() * 1.6);
      const span = Math.min(length - from, Math.ceil(ring * 6 * rate));
      const amp = (1 - when) ** 1.2 * this.rng() ** 2.5;
      const pan = this.rng();
      const noisy = 0.3 + this.rng() * 0.6;
      return { from, ring, span, amp, pan, noisy, step: (2 * Math.PI * f) / rate, seed: this.rng.skip(span) };
    });
    const src = this.ctx.createBufferSource();
    src.connect(this.bus(o.gain, o.to ?? this.out));
    const start = this.at + (o.t ?? 0);
    this.pending.push({ buffer, work: fillGrains(buffer, ticks), use: (b) => { src.buffer = b; src.start(start); } });
  }
}
