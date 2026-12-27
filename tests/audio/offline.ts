// A small WebAudio renderer for Node, so the music can be measured in a test and
// without a browser. It covers only the nodes src/audio uses. Filters update once
// per 128 samples and the compressor follows the spec's outline, so levels agree
// with a browser to about a decibel, not to the sample.

import { fft } from '../../src/audio/analysis';

const Q = 128;

/** One render quantum. The same array twice means mono. */
type Block = readonly [Float32Array, Float32Array];

interface Event {
  kind: 'set' | 'lin' | 'exp' | 'target';
  t: number;
  v: number;
  tau: number;
  from?: number;
}

class Param {
  readonly inputs = new Set<Node>();
  private events: Event[] = [];
  private i = -1;
  private readonly out = new Float32Array(Q);
  constructor(private readonly ctx: Offline, private base: number) {}

  get value(): number {
    return this.at(this.ctx.currentTime);
  }
  set value(v: number) {
    this.base = v;
    if (this.events.length) this.push('set', v, this.ctx.currentTime);
  }

  private push(kind: Event['kind'], v: number, t: number, tau = 0): this {
    if (!Number.isFinite(v) || !Number.isFinite(t) || t < 0) throw new Error(`bad automation ${kind} ${v} at ${t}`);
    if (kind === 'exp' && v === 0) throw new Error('exponential ramp to zero');
    if ((kind === 'lin' || kind === 'exp') && !this.events.length) this.events.push({ kind: 'set', t: this.ctx.currentTime, v: this.base, tau: 0 });
    let k = this.events.length;
    while (k > 0 && this.events[k - 1]!.t > t) k--;
    this.events.splice(k, 0, { kind, t, v, tau });
    return this;
  }
  setValueAtTime(v: number, t: number): this { return this.push('set', v, t); }
  linearRampToValueAtTime(v: number, t: number): this { return this.push('lin', v, t); }
  exponentialRampToValueAtTime(v: number, t: number): this { return this.push('exp', v, t); }
  setTargetAtTime(v: number, t: number, tau: number): this { return this.push('target', v, t, tau); }
  cancelScheduledValues(t: number): this {
    this.events = this.events.filter((e) => e.t < t);
    this.i = Math.min(this.i, this.events.length - 1);
    return this;
  }

  /** Times only move forward. */
  private at(t: number): number {
    const ev = this.events;
    while (this.i + 1 < ev.length && ev[this.i + 1]!.t <= t) {
      const next = ev[this.i + 1]!;
      if (next.kind === 'target') next.from = this.i < 0 ? this.base : this.held(this.i, next.t);
      this.i++;
    }
    const now = this.i < 0 ? this.base : this.held(this.i, t);
    const next = ev[this.i + 1];
    if (!next || this.i < 0 || next.kind === 'set' || next.kind === 'target') return now;
    const start = ev[this.i]!.t;
    const from = this.held(this.i, start);
    const k = (t - start) / (next.t - start);
    return next.kind === 'lin' ? from + (next.v - from) * k : from * next.v > 0 ? from * (next.v / from) ** k : from;
  }
  private held(i: number, t: number): number {
    const e = this.events[i]!;
    return e.kind === 'target' ? e.v + ((e.from ?? this.base) - e.v) * Math.exp(-(t - e.t) / e.tau) : e.v;
  }

  /** True when one value is enough for the whole block. */
  get still(): boolean {
    if (this.inputs.size) return false;
    const e = this.events[this.i];
    return !this.events[this.i + 1] && e?.kind !== 'target';
  }
  block(n: number): Float32Array {
    const t = this.ctx.currentTime;
    if (this.still) return this.out.fill(this.at(t));
    // Every 8 samples, with straight lines between.
    let a = this.at(t);
    for (let s = 0; s < Q; s += 8) {
      const b = this.at(t + (s + 8) / this.ctx.sampleRate);
      for (let k = 0; k < 8; k++) this.out[s + k] = a + ((b - a) * k) / 8;
      a = b;
    }
    for (const node of this.inputs) {
      const b = node.pull(n);
      if (b) for (let s = 0; s < Q; s++) this.out[s] = this.out[s]! + b[0][s]!;
      if (node.done) this.inputs.delete(node);
    }
    return this.out;
  }
}

abstract class Node {
  readonly inputs = new Set<Node>();
  readonly outputs = new Set<Node | Param>();
  done = false;
  private stamp = -1;
  private last: Block | null = null;
  protected readonly l = new Float32Array(Q);
  protected readonly r = new Float32Array(Q);
  private readonly ml = new Float32Array(Q);
  private readonly mr = new Float32Array(Q);
  constructor(readonly context: Offline) {}

  connect<T extends Node | Param>(to: T): T {
    this.outputs.add(to);
    to.inputs.add(this);
    if (to instanceof Node) to.wake();
    return to;
  }
  disconnect(from?: Node | Param): void {
    for (const o of from ? [from] : [...this.outputs]) {
      o.inputs.delete(this);
      this.outputs.delete(o);
    }
  }
  /** A finished node was dropped from the graph; a new input brings it back. */
  wake(): void {
    if (!this.done) return;
    this.done = false;
    for (const o of this.outputs) {
      o.inputs.add(this);
      if (o instanceof Node) o.wake();
    }
  }
  pull(n: number): Block | null {
    if (this.stamp !== n) {
      this.stamp = n;
      this.last = this.process(n);
    }
    return this.last;
  }
  protected abstract process(n: number): Block | null;

  protected mix(n: number): Block | null {
    let out: Block | null = null;
    let owned = false;
    const any = this.inputs.size > 0;
    for (const node of this.inputs) {
      const b = node.pull(n);
      if (node.done) this.inputs.delete(node);
      if (!b) continue;
      if (!out) out = b;
      else {
        const mono: boolean = out[0] === out[1] && b[0] === b[1];
        if (!owned) {
          this.ml.set(out[0]);
          if (!mono) this.mr.set(out[1]);
        } else if (!mono && out[0] === out[1]) this.mr.set(out[0]);
        for (let i = 0; i < Q; i++) this.ml[i] = this.ml[i]! + b[0][i]!;
        if (!mono) for (let i = 0; i < Q; i++) this.mr[i] = this.mr[i]! + b[1][i]!;
        out = [this.ml, mono ? this.ml : this.mr];
        owned = true;
      }
    }
    if (any && !this.inputs.size) this.drained = true;
    else if (this.inputs.size) this.drained = false;
    return out;
  }
  protected drained = false;
}

class Gain extends Node {
  readonly gain = new Param(this.context, 1);
  protected process(n: number): Block | null {
    const x = this.mix(n);
    if (this.drained) this.done = true;
    if (!x) return null;
    const g = this.gain.block(n);
    for (let i = 0; i < Q; i++) this.l[i] = x[0][i]! * g[i]!;
    if (x[0] === x[1]) return [this.l, this.l];
    for (let i = 0; i < Q; i++) this.r[i] = x[1][i]! * g[i]!;
    return [this.l, this.r];
  }
}

class Panner extends Node {
  readonly pan = new Param(this.context, 0);
  protected process(n: number): Block | null {
    const x = this.mix(n);
    if (this.drained) this.done = true;
    if (!x) return null;
    const p = Math.max(-1, Math.min(1, this.pan.block(n)[0]!));
    const mono = x[0] === x[1];
    const a = ((mono ? (p + 1) / 2 : p <= 0 ? p + 1 : p) * Math.PI) / 2;
    const [c, s] = [Math.cos(a), Math.sin(a)];
    for (let i = 0; i < Q; i++) {
      const [l, r] = [x[0][i]!, x[1][i]!];
      this.l[i] = mono ? l * c : p <= 0 ? l + r * c : l * c;
      this.r[i] = mono ? l * s : p <= 0 ? r * s : r + l * s;
    }
    return [this.l, this.r];
  }
}

class Biquad extends Node {
  type: BiquadFilterType = 'lowpass';
  readonly frequency = new Param(this.context, 350);
  readonly detune = new Param(this.context, 0);
  readonly Q = new Param(this.context, 1);
  readonly gain = new Param(this.context, 0);
  private readonly z = new Float64Array(4);
  private c = [1, 0, 0, 0, 0];
  private key = '';

  private design(f: number, q: number, db: number): void {
    const key = `${f}|${q}|${db}`;
    if (key === this.key) return;
    this.key = key;
    const nyquist = this.context.sampleRate / 2;
    const w = (Math.PI * Math.max(0, Math.min(nyquist * 0.9999, f))) / nyquist;
    const [cos, sin] = [Math.cos(w), Math.sin(w)];
    const A = 10 ** (db / 40);
    const res = sin / (2 * 10 ** (q / 20));
    const al = sin / (2 * Math.max(1e-4, q));
    const sh = (sin / 2) * Math.SQRT2;
    const k = 2 * Math.sqrt(A) * sh;
    let b: number[], a: number[];
    switch (this.type) {
      case 'lowpass': b = [(1 - cos) / 2, 1 - cos, (1 - cos) / 2]; a = [1 + res, -2 * cos, 1 - res]; break;
      case 'highpass': b = [(1 + cos) / 2, -1 - cos, (1 + cos) / 2]; a = [1 + res, -2 * cos, 1 - res]; break;
      case 'bandpass': b = [al, 0, -al]; a = [1 + al, -2 * cos, 1 - al]; break;
      case 'peaking': b = [1 + al * A, -2 * cos, 1 - al * A]; a = [1 + al / A, -2 * cos, 1 - al / A]; break;
      case 'lowshelf':
        b = [A * (A + 1 - (A - 1) * cos + k), 2 * A * (A - 1 - (A + 1) * cos), A * (A + 1 - (A - 1) * cos - k)];
        a = [A + 1 + (A - 1) * cos + k, -2 * (A - 1 + (A + 1) * cos), A + 1 + (A - 1) * cos - k];
        break;
      case 'highshelf':
        b = [A * (A + 1 + (A - 1) * cos + k), -2 * A * (A - 1 + (A + 1) * cos), A * (A + 1 + (A - 1) * cos - k)];
        a = [A + 1 - (A - 1) * cos + k, 2 * (A - 1 - (A + 1) * cos), A + 1 - (A - 1) * cos - k];
        break;
      default: throw new Error(`filter type ${this.type} is not covered`);
    }
    this.c = [b[0]! / a[0]!, b[1]! / a[0]!, b[2]! / a[0]!, a[1]! / a[0]!, a[2]! / a[0]!];
  }

  protected process(n: number): Block | null {
    const x = this.mix(n);
    const z = this.z;
    if (!x && Math.abs(z[0]!) + Math.abs(z[1]!) + Math.abs(z[2]!) + Math.abs(z[3]!) < 1e-7) {
      if (this.drained) this.done = true;
      return null;
    }
    this.design(this.frequency.block(n)[0]! * 2 ** (this.detune.block(n)[0]! / 1200), this.Q.block(n)[0]!, this.gain.block(n)[0]!);
    const [b0, b1, b2, a1, a2] = this.c as [number, number, number, number, number];
    const mono = x ? x[0] === x[1] && z[0] === z[2] && z[1] === z[3] : false;
    for (let c = 0; c < (mono ? 1 : 2); c++) {
      const out = c ? this.r : this.l;
      const src = x?.[c];
      let p = z[c * 2]!, q = z[c * 2 + 1]!;
      for (let i = 0; i < Q; i++) {
        const v = src ? src[i]! : 0;
        const y = b0 * v + p;
        p = b1 * v - a1 * y + q;
        q = b2 * v - a2 * y;
        out[i] = y;
      }
      z[c * 2] = p;
      z[c * 2 + 1] = q;
    }
    if (mono) {
      z[2] = z[0]!;
      z[3] = z[1]!;
      return [this.l, this.l];
    }
    return [this.l, this.r];
  }
}

class Shaper extends Node {
  curve: Float32Array | null = null;
  oversample = 'none';
  protected process(n: number): Block | null {
    const x = this.mix(n);
    if (this.drained) this.done = true;
    if (!x || !this.curve) return x;
    const curve = this.curve;
    const top = curve.length - 1;
    const mono = x[0] === x[1];
    for (let c = 0; c < (mono ? 1 : 2); c++) {
      const out = c ? this.r : this.l;
      for (let i = 0; i < Q; i++) {
        const p = Math.max(0, Math.min(top, ((x[c]![i]! + 1) / 2) * top));
        const k = Math.min(top - 1, Math.floor(p));
        out[i] = curve[k]! + (curve[k + 1]! - curve[k]!) * (p - k);
      }
    }
    return [this.l, mono ? this.l : this.r];
  }
}

class Delay extends Node {
  readonly delayTime = new Param(this.context, 0);
  private readonly ring: [Float32Array, Float32Array];
  private w = 0;
  private quiet = 0;
  constructor(ctx: Offline, max: number) {
    super(ctx);
    const size = Math.ceil(max * ctx.sampleRate) + Q * 2;
    this.ring = [new Float32Array(size), new Float32Array(size)];
  }
  /** Reads first and takes its input after the block, so loops through it work. */
  protected process(n: number): Block | null {
    this.context.late.push(() => this.write(n));
    const size = this.ring[0].length;
    const d = Math.max(Q, this.delayTime.block(n)[0]! * this.context.sampleRate);
    for (let c = 0; c < 2; c++) {
      const out = c ? this.r : this.l;
      for (let i = 0; i < Q; i++) {
        const p = this.w + i - d + size;
        const k = Math.floor(p);
        const a = this.ring[c]![k % size]!;
        out[i] = a + (this.ring[c]![(k + 1) % size]! - a) * (p - k);
      }
    }
    return this.quiet > size ? null : [this.l, this.r];
  }
  private write(n: number): void {
    const x = this.mix(n);
    const size = this.ring[0].length;
    let loud = 0;
    for (let i = 0; i < Q; i++) {
      const k = (this.w + i) % size;
      this.ring[0][k] = x ? x[0][i]! : 0;
      this.ring[1][k] = x ? x[1][i]! : 0;
      loud = Math.max(loud, Math.abs(this.ring[0][k]!), Math.abs(this.ring[1][k]!));
    }
    this.quiet = loud < 1e-6 ? this.quiet + Q : 0;
    this.w = (this.w + Q) % size;
  }
}

/** One uniformly partitioned FFT convolution. */
class Partitions {
  private readonly parts: [Float32Array, Float32Array][] = [];
  private readonly past: [Float32Array, Float32Array][] = [];
  private readonly input: Float32Array;
  readonly output: Float32Array;
  private head = 0;
  constructor(ir: Float32Array, readonly size: number) {
    for (let from = 0; from < ir.length; from += size) {
      const re = new Float32Array(size * 2);
      re.set(ir.subarray(from, from + size));
      const im = new Float32Array(size * 2);
      fft(re, im);
      this.parts.push([re, im]);
      this.past.push([new Float32Array(size * 2), new Float32Array(size * 2)]);
    }
    this.input = new Float32Array(size * 2);
    this.output = new Float32Array(size);
  }
  run(x: Float32Array): void {
    const N = this.size;
    this.input.copyWithin(0, N);
    this.input.set(x, N);
    const count = this.parts.length;
    if (!count) return;
    this.head = (this.head + count - 1) % count;
    const [xr, xi] = this.past[this.head]!;
    xr.set(this.input);
    xi.fill(0);
    fft(xr, xi);
    const re = new Float32Array(N * 2);
    const im = new Float32Array(N * 2);
    // The signals are real, so half the bins carry everything.
    for (let p = 0; p < count; p++) {
      const [ar, ai] = this.past[(this.head + p) % count]!;
      const [br, bi] = this.parts[p]!;
      for (let k = 0; k <= N; k++) {
        re[k] = re[k]! + ar[k]! * br[k]! - ai[k]! * bi[k]!;
        im[k] = im[k]! + ar[k]! * bi[k]! + ai[k]! * br[k]!;
      }
    }
    for (let k = 1; k < N; k++) {
      re[2 * N - k] = re[k]!;
      im[2 * N - k] = -im[k]!;
    }
    // Inverse by conjugation; the result is real, so its imaginary part is dropped.
    for (let k = 0; k < 2 * N; k++) im[k] = -im[k]!;
    fft(re, im);
    for (let i = 0; i < N; i++) this.output[i] = re[N + i]! / (2 * N);
  }
}

const TAIL = 2048;

class Convolver extends Node {
  normalize = true;
  private sides: { near: Partitions; far: Partitions; gather: Float32Array }[] = [];
  private fill = 0;
  private length = 0;
  private quiet = 0;
  private fresh = true;
  set buffer(b: Buffer) {
    let power = 0;
    for (const d of b.data) for (const v of d) power += v * v;
    const scale = this.normalize ? (0.00125 / Math.max(0.000125, Math.sqrt(power / (b.data.length * b.length)))) * (44100 / b.sampleRate) : 1;
    this.length = b.length;
    this.sides = [0, 1].map((c) => {
      const ir = (b.data[c] ?? b.data[0]!).map((v) => v * scale);
      return { near: new Partitions(ir.subarray(0, TAIL), Q), far: new Partitions(ir.subarray(TAIL), TAIL), gather: new Float32Array(TAIL) };
    });
  }
  protected process(n: number): Block | null {
    const x = this.mix(n);
    if (x) {
      this.quiet = 0;
      this.fresh = false;
    } else if (this.fresh) return null;
    else if ((this.quiet += Q) > this.length + TAIL * 2) {
      if (this.drained) this.done = true;
      return null;
    }
    const silence = new Float32Array(Q);
    this.sides.forEach((s, c) => {
      const src = x?.[c] ?? silence;
      const out = c ? this.r : this.l;
      s.near.run(src);
      for (let i = 0; i < Q; i++) out[i] = s.near.output[i]! + s.far.output[this.fill + i]!;
      s.gather.set(src, this.fill);
    });
    this.fill += Q;
    if (this.fill === TAIL) {
      this.fill = 0;
      for (const s of this.sides) s.far.run(s.gather);
    }
    return [this.l, this.r];
  }
}

class Compressor extends Node {
  readonly threshold = new Param(this.context, -24);
  readonly knee = new Param(this.context, 30);
  readonly ratio = new Param(this.context, 12);
  readonly attack = new Param(this.context, 0.003);
  readonly release = new Param(this.context, 0.25);
  private env = 1;
  private readonly ahead = [new Float32Array(1024), new Float32Array(1024)] as const;
  private w = 0;

  protected process(n: number): Block | null {
    const x = this.mix(n);
    const [th, knee, ratio] = [this.threshold.value, this.knee.value, this.ratio.value];
    /** Output level in dB for an input level in dB. */
    const curve = (d: number): number => {
      if (d <= th) return d;
      if (d >= th + knee) return th + knee / 2 + knee / (2 * ratio) + (d - th - knee) / ratio;
      return d + ((1 / ratio - 1) * (d - th) ** 2) / (2 * knee);
    };
    const makeup = 10 ** ((-curve(0) * 0.6) / 20);
    const rate = this.context.sampleRate;
    const up = 1 - Math.exp(-1 / (this.attack.value * rate));
    const down = 1 - Math.exp(-1 / (this.release.value * rate));
    // Both the spec and browsers look ahead by about 6 ms.
    const wait = Math.floor(0.006 * rate);
    for (let i = 0; i < Q; i++) {
      const l = x ? x[0][i]! : 0;
      const r = x ? x[1][i]! : 0;
      const d = 20 * Math.log10(Math.max(1e-6, Math.abs(l), Math.abs(r)));
      const want = 10 ** ((curve(d) - d) / 20);
      this.env += (want - this.env) * (want < this.env ? up : down);
      this.ahead[0][this.w] = l;
      this.ahead[1][this.w] = r;
      const k = (this.w - wait + 1024) % 1024;
      const g = Math.sin((Math.PI / 2) * this.env) * makeup;
      this.l[i] = this.ahead[0][k]! * g;
      this.r[i] = this.ahead[1][k]! * g;
      this.w = (this.w + 1) % 1024;
    }
    return [this.l, this.r];
  }
}

abstract class Source extends Node {
  onended: (() => void) | null = null;
  protected from = Infinity;
  protected to = Infinity;
  stop(at = 0): void {
    this.to = Math.max(at, this.context.currentTime);
  }
  protected end(): null {
    this.done = true;
    this.onended?.();
    return null;
  }
}

class Osc extends Source {
  type: OscillatorType = 'sine';
  readonly frequency = new Param(this.context, 440);
  readonly detune = new Param(this.context, 0);
  private phase = 0;
  start(at = 0): void {
    this.from = Math.max(at, this.context.currentTime);
  }
  protected process(n: number): Block | null {
    const { sampleRate, currentTime: t } = this.context;
    if (t >= this.to) return this.end();
    if (t + Q / sampleRate <= this.from) return null;
    const f = this.frequency.block(n);
    const still = this.detune.still;
    const d = this.detune.block(n);
    const fixed = still ? 2 ** (d[0]! / 1200) : 1;
    for (let i = 0; i < Q; i++) {
      const now = t + i / sampleRate;
      if (now < this.from || now >= this.to) {
        this.l[i] = 0;
        continue;
      }
      const step = (f[i]! * (still ? fixed : 2 ** (d[i]! / 1200))) / sampleRate;
      const p = this.phase;
      let v: number;
      if (this.type === 'sine') v = Math.sin(2 * Math.PI * p);
      else if (this.type === 'triangle') v = p < 0.25 ? 4 * p : p < 0.75 ? 2 - 4 * p : 4 * p - 4;
      else {
        const s = Math.abs(step);
        const saw = 2 * ((p + 0.5) % 1) - 1 - blep((p + 0.5) % 1, s);
        v = this.type === 'sawtooth' ? saw : (p < 0.5 ? 1 : -1) + blep(p, s) - blep((p + 0.5) % 1, s);
      }
      this.l[i] = Math.abs(step) >= 0.5 ? 0 : v;
      this.phase = (((p + step) % 1) + 1) % 1;
    }
    return [this.l, this.l];
  }
}

/** Rounds a waveform's jump, which keeps the overtones below half the sample rate. */
function blep(p: number, step: number): number {
  if (p < step) return 2 * (p / step) - (p / step) ** 2 - 1;
  if (p > 1 - step) return ((p - 1) / step) ** 2 + 2 * ((p - 1) / step) + 1;
  return 0;
}

class Player extends Source {
  buffer: Buffer | null = null;
  loop = false;
  loopStart = 0;
  loopEnd = 0;
  readonly playbackRate = new Param(this.context, 1);
  private pos = 0;
  start(at = 0, offset = 0): void {
    this.from = Math.max(at, this.context.currentTime);
    this.pos = offset * (this.buffer?.sampleRate ?? 0);
  }
  protected process(n: number): Block | null {
    const { sampleRate, currentTime: t } = this.context;
    const b = this.buffer;
    if (!b || t >= this.to) return this.end();
    if (t + Q / sampleRate <= this.from) return null;
    const step = (this.playbackRate.block(n)[0]! * b.sampleRate) / sampleRate;
    const [dl, dr] = [b.data[0]!, b.data[1] ?? b.data[0]!];
    if (!this.loop && this.pos >= b.length) return this.end();
    for (let i = 0; i < Q; i++) {
      const now = t + i / sampleRate;
      if (now < this.from || now >= this.to || (!this.loop && this.pos >= b.length)) {
        this.l[i] = this.r[i] = 0;
        continue;
      }
      if (this.loop) this.pos %= b.length;
      const k = Math.floor(this.pos);
      const j = k + 1 < b.length ? k + 1 : this.loop ? 0 : k;
      const u = this.pos - k;
      this.l[i] = dl[k]! + (dl[j]! - dl[k]!) * u;
      this.r[i] = dr[k]! + (dr[j]! - dr[k]!) * u;
      this.pos += step;
    }
    return [this.l, dl === dr ? this.l : this.r];
  }
}

class Sink extends Node {
  protected process(n: number): Block | null {
    return this.mix(n);
  }
}

export class Buffer {
  readonly length: number;
  readonly sampleRate: number;
  readonly numberOfChannels: number;
  readonly data: Float32Array[];
  constructor(o: { length: number; numberOfChannels?: number; sampleRate: number }) {
    this.length = o.length;
    this.sampleRate = o.sampleRate;
    this.numberOfChannels = o.numberOfChannels ?? 1;
    this.data = Array.from({ length: this.numberOfChannels }, () => new Float32Array(o.length));
  }
  get duration(): number {
    return this.length / this.sampleRate;
  }
  getChannelData(c: number): Float32Array {
    return this.data[c]!;
  }
}

export class Offline {
  currentTime = 0;
  readonly late: (() => void)[] = [];
  readonly destination: Node = new Sink(this);
  private readonly stops = new Map<number, () => void>();
  private go: (() => void) | null = null;
  constructor(private readonly channels: number, readonly length: number, readonly sampleRate: number) {}

  createGain(): Gain { return new Gain(this); }
  createStereoPanner(): Panner { return new Panner(this); }
  createBiquadFilter(): Biquad { return new Biquad(this); }
  createWaveShaper(): Shaper { return new Shaper(this); }
  createDelay(max = 1): Delay { return new Delay(this, max); }
  createConvolver(): Convolver { return new Convolver(this); }
  createDynamicsCompressor(): Compressor { return new Compressor(this); }
  createOscillator(): Osc { return new Osc(this); }
  createBufferSource(): Player { return new Player(this); }

  suspend(at: number): Promise<void> {
    return new Promise((stop) => this.stops.set(Math.ceil((at * this.sampleRate) / Q), stop));
  }
  resume(): Promise<void> {
    this.go?.();
    return Promise.resolve();
  }
  async startRendering(): Promise<Buffer> {
    const out = new Buffer({ length: this.length, numberOfChannels: this.channels, sampleRate: this.sampleRate });
    for (let n = 0; n * Q < this.length; n++) {
      this.currentTime = (n * Q) / this.sampleRate;
      const stop = this.stops.get(n);
      if (stop) {
        const resumed = new Promise<void>((go) => (this.go = go));
        stop();
        await resumed;
      }
      const b = this.destination.pull(n);
      // Delays take their input now; pulling it can reach further delays.
      for (let i = 0; i < this.late.length; i++) this.late[i]!();
      this.late.length = 0;
      if (!b) continue;
      const room = this.length - n * Q;
      for (let c = 0; c < this.channels; c++) out.data[c]!.set(room < Q ? b[c]!.subarray(0, room) : b[c]!, n * Q);
    }
    return out;
  }
}

/** Puts the renderer where src/audio looks for WebAudio. */
export function installOffline(): void {
  Object.assign(globalThis, { OfflineAudioContext: Offline, AudioBuffer: Buffer, AudioParam: Param });
}
