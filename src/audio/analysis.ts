// Measurements for the soundboard page and its checks: level, spectrum, spectrogram.

const twiddles = new Map<number, Float64Array>();

/** cos and sin, in turn, for the first half turn of a transform of n points. */
function twiddle(n: number): Float64Array {
  let t = twiddles.get(n);
  if (!t) {
    t = new Float64Array(n);
    for (let k = 0; k < n / 2; k++) {
      t[k * 2] = Math.cos((-2 * Math.PI * k) / n);
      t[k * 2 + 1] = Math.sin((-2 * Math.PI * k) / n);
    }
    twiddles.set(n, t);
  }
  return t;
}

/** In-place radix-2 FFT. Lengths must be a power of two. */
export function fft(re: Float32Array, im: Float32Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j]!, re[i]!];
      [im[i], im[j]] = [im[j]!, im[i]!];
    }
  }
  const turn = twiddle(n);
  for (let len = 2; len <= n; len <<= 1) {
    const stride = (n / len) * 2;
    for (let i = 0; i < n; i += len) {
      for (let k = 0; k < len / 2; k++) {
        const c = turn[k * stride]!;
        const s = turn[k * stride + 1]!;
        const a = i + k;
        const b = a + len / 2;
        const xr = re[b]! * c - im[b]! * s;
        const xi = re[b]! * s + im[b]! * c;
        re[b] = re[a]! - xr;
        im[b] = im[a]! - xi;
        re[a] = re[a]! + xr;
        im[a] = im[a]! + xi;
      }
    }
  }
}

export const BANDS = [[20, 60], [60, 200], [200, 800], [800, 2500], [2500, 8000], [8000, 16000]] as const;

export interface Metrics {
  seconds: number;
  peak: number;
  rmsDb: number;
  /** Share of the energy in each of BANDS, in percent. */
  bands: number[];
  /** Mean frequency weighted by energy and by the ear (A-weighting). */
  centroid: number;
  /** RMS in dB in eight equal time slices. */
  shape: number[];
  /** Correlation of left and right: 1 is mono. */
  width: number;
}

/** Power gain of the A-weighting curve. */
export const aWeight = (f: number): number => {
  const f2 = f * f;
  const a = (12194 ** 2 * f2 * f2) / ((f2 + 20.6 ** 2) * Math.sqrt((f2 + 107.7 ** 2) * (f2 + 737.9 ** 2)) * (f2 + 12194 ** 2));
  return (a * 1.2589) ** 2;
};

const db = (x: number): number => Math.round(200 * Math.log10(Math.max(x, 1e-6))) / 10;

/** Power per bin for successive windows of the mono sum. */
export function spectrogram(buffer: AudioBuffer, size = 2048, hop = size): Float32Array[] {
  const l = buffer.getChannelData(0);
  const r = buffer.getChannelData(buffer.numberOfChannels - 1);
  const out: Float32Array[] = [];
  for (let from = 0; from < l.length; from += hop) {
    const re = new Float32Array(size);
    const im = new Float32Array(size);
    for (let i = 0; i < size && from + i < l.length; i++) {
      re[i] = (l[from + i]! + r[from + i]!) * 0.5 * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (size - 1)));
    }
    fft(re, im);
    const power = new Float32Array(size / 2);
    for (let i = 0; i < size / 2; i++) power[i] = re[i]! ** 2 + im[i]! ** 2;
    out.push(power);
  }
  return out;
}

export function measure(buffer: AudioBuffer): Metrics {
  const l = buffer.getChannelData(0);
  const r = buffer.getChannelData(buffer.numberOfChannels - 1);
  let peak = 0, ll = 0, rr = 0, lr = 0;
  const slices = new Array<number>(8).fill(0);
  for (let i = 0; i < l.length; i++) {
    const a = l[i]!;
    const b = r[i]!;
    peak = Math.max(peak, Math.abs(a), Math.abs(b));
    ll += a * a;
    rr += b * b;
    lr += a * b;
    const s = Math.min(7, Math.floor((i / l.length) * 8));
    slices[s] = slices[s]! + (a * a + b * b) / 2;
  }
  const size = 4096;
  const bands = BANDS.map(() => 0);
  let total = 0, weighted = 0, heard = 0;
  for (const frame of spectrogram(buffer, size)) {
    frame.forEach((p, i) => {
      const f = (i * buffer.sampleRate) / size;
      const k = BANDS.findIndex(([lo, hi]) => f >= lo && f < hi);
      if (k < 0) return;
      bands[k] = bands[k]! + p;
      total += p;
      const h = p * aWeight(f);
      heard += h;
      weighted += h * f;
    });
  }
  return {
    seconds: buffer.duration,
    peak: Math.round(peak * 1000) / 1000,
    rmsDb: db(Math.sqrt((ll + rr) / 2 / l.length)),
    bands: bands.map((b) => Math.round((1000 * b) / (total || 1)) / 10),
    centroid: Math.round(weighted / (heard || 1)),
    shape: slices.map((s) => db(Math.sqrt((s * 8) / l.length))),
    width: Math.round((100 * lr) / (Math.sqrt(ll * rr) || 1)) / 100,
  };
}

/** RMS level in dB of each frequency range over the whole buffer, so takes can be compared with each other. */
export function levels(buffer: AudioBuffer, ranges: readonly (readonly [lo: number, hi: number])[]): number[] {
  const size = 4096;
  const frames = spectrogram(buffer, size);
  // Sum of squares of the window, times the half of the spectrum that is left out.
  const scale = 2 / (size * size * 0.375 * frames.length);
  return ranges.map(([lo, hi]) => {
    let sum = 0;
    for (const f of frames) {
      const to = Math.min(f.length - 1, Math.ceil((hi * size) / buffer.sampleRate) - 1);
      for (let i = Math.ceil((lo * size) / buffer.sampleRate); i <= to; i++) sum += f[i]!;
    }
    return db(Math.sqrt(sum * scale));
  });
}

/** Deep, middle and bright: the three ranges the soundtrack is balanced in. */
export const BALANCE = [[20, 120], [120, 2000], [2000, 16000]] as const;

/** Largest step from one sample to the next in [from, to) seconds. A click shows up as one far above its surroundings. */
export function largestStep(buffer: AudioBuffer, from = 0, to = buffer.duration): number {
  let most = 0;
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const d = buffer.getChannelData(c);
    const end = Math.min(d.length, Math.floor(to * buffer.sampleRate));
    for (let i = Math.max(1, Math.floor(from * buffer.sampleRate)); i < end; i++) most = Math.max(most, Math.abs(d[i]! - d[i - 1]!));
  }
  return Math.round(most * 1000) / 1000;
}
