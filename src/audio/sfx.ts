// Every sound effect as a recipe. Each one is built from parts with a job: an
// attack to place it, a body to name it, low end for weight and a tail for space.

import type { Patch } from './synth';

export type SfxGroup = 'Weapons' | 'Impacts' | 'Explosions' | 'Flight' | 'Warnings' | 'Interface';

interface Recipe {
  label: string;
  group: SfxGroup;
  dur: number;
  /** Different renders of the same sound, so repeats do not sound stamped. */
  variants: number;
  peak: number;
  /** Final tone in dB, below 170 Hz and above 2.2 kHz. */
  low?: number;
  high?: number;
  /** Soft clipping on the finished sound, default 2.4. */
  dense?: number;
  build(p: Patch, variant: number): void;
}

const recipe = <T extends Record<string, Recipe>>(r: T): T => r;

/** The shared start of every explosion: a crack, a pitched-down thump and a rolling body. */
function blast(p: Patch, o: { t?: number; size: number; body: number; to?: AudioNode }): void {
  const t = o.t ?? 0;
  const to = o.to ?? p.out;
  const hot = p.drive(3.2, to, 0.8);
  const low = p.drive(1.8, to, 0.95);
  const s = o.size;
  p.noise({ color: 'white', t, env: [[0, 1], [0.012, 0.8], [0.09, 0.0001]], gain: 0.8, filters: [{ type: 'highpass', f: 1400 }], to: hot });
  p.tone({ wave: 'sine', t, f: [[0, 150 / s], [0.07, 74 / s ** 0.5], [o.body * 0.8, 31]], env: [[0, 0.001], [0.006, 1.1], [0.16, 0.75], [o.body * 0.95, 0.0001]], to: low });
  p.noise({
    color: 'brown', t, env: [[0, 0.001], [0.015, 1.3], [0.2, 0.9], [o.body, 0.0001]], gain: 1.1,
    filters: [{ type: 'lowpass', f: [[0, 5200], [0.18, 1500 / s], [o.body, 110]], q: 0.9 }], to: hot,
  });
  p.noise({
    color: 'pink', t: t + 0.02, env: [[0, 0.001], [0.04, 1.3], [o.body * 0.3, 0.7], [o.body, 0.0001]], rate: 0.7,
    filters: [{ type: 'bandpass', f: [[0, 1500 / s ** 0.4], [o.body * 0.8, 300]], q: 0.6 }], to: hot,
  });
}

export const SFX = recipe({
  // Helios Vanguard: a tight, bright coil gun. Hard click, falling glassy chirp, clean tail.
  laserHelios: {
    label: 'Helios laser', group: 'Weapons', dur: 0.8, variants: 5, peak: 0.85, low: -11, high: 7,
    build(p) {
      const k = p.vary(0.05);
      const verb = p.reverb(0.7, 0.55, 0.32);
      const hot = p.drive(2.4);
      hot.connect(verb);
      p.noise({ color: 'white', env: [[0, 1], [0.004, 0.9], [0.022, 0.0001]], gain: 0.7, filters: [{ type: 'highpass', f: 2600 }], to: hot });
      p.tone({
        wave: 'triangle', f: [[0, 2300 * k], [0.035, 1050 * k], [0.15, 330 * k]], env: [[0, 0.001], [0.002, 0.85], [0.05, 0.6], [0.2, 0.0001]],
        voices: 3, cents: 13, width: 0.6, fm: { ratio: 1.414, index: [[0, 1900], [0.05, 520], [0.18, 12]] }, to: hot,
      });
      p.tone({ wave: 'sine', f: [[0, 260], [0.05, 118 * k], [0.16, 62]], env: [[0, 0.001], [0.003, 0.7], [0.05, 0.3], [0.15, 0.0001]], to: hot });
      p.noise({ color: 'white', t: 0.004, env: [[0, 0.5], [0.13, 0.0001]], gain: 0.55, filters: [{ type: 'bandpass', f: [[0, 7200], [0.12, 1500]], q: 1.3 }], to: hot });
      const ring = p.comb(0.0061 * k, 0.8, 0.22, 4200, verb);
      p.noise({ color: 'white', env: [[0, 0.6], [0.03, 0.0001]], filters: [{ type: 'bandpass', f: 3100, q: 1 }], to: ring });
    },
  },
  // Umbra Syndicate: a ragged plasma thrower. Lower, slower, with a torn edge.
  laserUmbra: {
    label: 'Umbra laser', group: 'Weapons', dur: 0.95, variants: 5, peak: 0.88, low: -8, high: 7,
    build(p) {
      const k = p.vary(0.05);
      const verb = p.reverb(0.9, 0.3, 0.34);
      const hot = p.drive(4);
      hot.connect(verb);
      const torn = p.bus(0.55, hot);
      // Fast amplitude ripple is what makes it snarl.
      const rip = p.ctx.createOscillator();
      rip.type = 'sawtooth';
      rip.frequency.setValueAtTime(96 * k, p.at);
      rip.frequency.exponentialRampToValueAtTime(41, p.at + 0.25);
      const ripDepth = p.ctx.createGain();
      ripDepth.gain.value = 0.5;
      rip.connect(ripDepth).connect(torn.gain);
      rip.start(p.at);
      rip.stop(p.at + 0.4);
      p.noise({ color: 'white', env: [[0, 1], [0.03, 0.0001]], gain: 0.5, filters: [{ type: 'bandpass', f: 1900, q: 0.7 }], to: hot });
      p.tone({
        wave: 'sawtooth', f: [[0, 1150 * k], [0.05, 420 * k], [0.24, 105]], env: [[0, 0.001], [0.004, 1], [0.08, 0.7], [0.27, 0.0001]],
        voices: 3, cents: 24, width: 0.7, fm: { ratio: 0.503, index: [[0, 700], [0.24, 40]], wave: 'square' },
        filters: [{ type: 'lowpass', f: [[0, 5600], [0.25, 520]], q: 3 }], to: torn,
      });
      p.tone({ wave: 'sine', f: [[0, 190], [0.06, 84 * k], [0.24, 44]], env: [[0, 0.001], [0.004, 0.7], [0.09, 0.4], [0.24, 0.0001]], to: hot });
      p.noise({ color: 'pink', env: [[0, 0.001], [0.01, 0.8], [0.22, 0.0001]], filters: [{ type: 'bandpass', f: [[0, 1300], [0.2, 260]], q: 1.6 }], to: torn });
    },
  },
  turret: {
    label: 'Capital turret', group: 'Weapons', dur: 1.5, variants: 3, peak: 0.9, low: -6, high: 9,
    build(p) {
      const verb = p.reverb(1.4, 0.25, 0.4);
      const hot = p.drive(3);
      hot.connect(verb);
      p.noise({ color: 'white', env: [[0, 1], [0.02, 0.4], [0.07, 0.0001]], filters: [{ type: 'bandpass', f: 1500, q: 0.6 }], to: hot });
      p.tone({ wave: 'sine', f: [[0, 210], [0.05, 88], [0.4, 36]], env: [[0, 0.001], [0.004, 0.9], [0.12, 0.45], [0.4, 0.0001]], to: hot });
      p.tone({
        wave: 'sawtooth', f: [[0, 640 * p.vary(0.04)], [0.3, 92]], env: [[0, 0.001], [0.006, 0.8], [0.36, 0.0001]], voices: 4, cents: 30, width: 0.7,
        filters: [{ type: 'lowpass', f: [[0, 3400], [0.3, 380]], q: 2 }], to: hot,
      });
      // The breech slides back after the shot.
      p.noise({ color: 'white', t: 0.24, env: [[0, 0.001], [0.015, 0.16], [0.09, 0.0001]], filters: [{ type: 'bandpass', f: 1150, q: 5 }], to: verb });
      p.noise({ color: 'white', t: 0.37, env: [[0, 0.22], [0.04, 0.0001]], filters: [{ type: 'bandpass', f: 620, q: 6 }], to: verb });
    },
  },
  missileLaunch: {
    label: 'Missile launch', group: 'Weapons', dur: 2.4, variants: 3, peak: 0.88, low: -5, high: 2,
    build(p) {
      const verb = p.reverb(1.3, 0.4, 0.25);
      const hot = p.drive(2.6);
      hot.connect(verb);
      // Release clamp, a short drop, then the motor lights.
      p.noise({ color: 'white', env: [[0, 0.7], [0.03, 0.0001]], filters: [{ type: 'bandpass', f: 780, q: 4 }], to: hot });
      p.tone({ wave: 'sine', f: [[0, 130], [0.12, 55]], env: [[0, 0.8], [0.14, 0.0001]], to: hot });
      const t = 0.09;
      p.tone({ wave: 'sine', t, f: [[0, 120], [0.1, 62], [0.6, 38]], env: [[0, 0.001], [0.01, 1], [0.7, 0.0001]], to: hot });
      p.noise({
        color: 'pink', t, env: [[0, 0.001], [0.02, 1.3], [0.35, 0.8], [1.1, 0.22], [2, 0.0001]],
        filters: [{ type: 'bandpass', f: [[0, 420], [0.16, 2600], [0.7, 1300], [2, 420]], q: 0.7 }], to: hot,
      });
      p.noise({ color: 'white', t, env: [[0, 0.001], [0.03, 0.5], [0.8, 0.0001]], filters: [{ type: 'highpass', f: [[0, 2500], [0.8, 6000]] }], to: hot });
      p.tone({
        wave: 'sawtooth', t, f: [[0, 160], [0.25, 420 * p.vary(0.05)], [1.6, 190]], env: [[0, 0.001], [0.08, 0.2], [1.6, 0.0001]], voices: 3, cents: 35, width: 0.8,
        filters: [{ type: 'lowpass', f: 1400, q: 2 }], to: hot,
      });
    },
  },
  flak: {
    label: 'Flak gun', group: 'Weapons', dur: 1.1, variants: 3, peak: 0.82, low: -5, high: 10,
    build(p) {
      const verb = p.reverb(1, 0.25, 0.35);
      const hot = p.drive(3.4);
      hot.connect(verb);
      p.noise({ color: 'white', env: [[0, 1], [0.05, 0.0001]], filters: [{ type: 'lowpass', f: 2600 }], to: hot });
      p.tone({ wave: 'sine', f: [[0, 240 * p.vary(0.06)], [0.04, 110], [0.2, 52]], env: [[0, 0.7], [0.18, 0.0001]], to: hot });
      p.noise({ color: 'pink', env: [[0, 0.001], [0.004, 1.6], [0.2, 0.0001]], filters: [{ type: 'bandpass', f: [[0, 2200], [0.16, 600]], q: 0.8 }], to: hot });
      p.noise({ color: 'brown', env: [[0, 0.001], [0.01, 0.9], [0.24, 0.0001]], filters: [{ type: 'lowpass', f: [[0, 1800], [0.2, 200]] }], to: hot });
    },
  },

  shieldHit: {
    label: 'Shield hit', group: 'Impacts', dur: 1.1, variants: 4, peak: 0.7, low: -15, high: 5,
    build(p) {
      const verb = p.reverb(0.9, 0.6, 0.4);
      const k = p.vary(0.07);
      p.noise({ color: 'white', env: [[0, 0.8], [0.04, 0.0001]], filters: [{ type: 'bandpass', f: 2400, q: 0.8 }] });
      p.tone({ wave: 'sine', f: [[0, 210], [0.12, 92]], env: [[0, 0.55], [0.13, 0.0001]] });
      // A struck field: inharmonic partials that shimmer as they die.
      [1, 1.53, 2.31, 3.17, 4.42].forEach((r, i) => p.tone({
        wave: 'sine', f: [[0, 610 * k * r * 1.18], [0.09, 610 * k * r]], env: [[0, 0.001], [0.003, 0.5 / (1 + i * 0.35)], [0.65 - i * 0.09, 0.0001]],
        voices: 2, cents: 16, width: 0.9, fm: { ratio: 0.11, index: [[0, 90], [0.5, 8]] }, to: verb,
      }));
      p.noise({ color: 'white', env: [[0, 0.001], [0.02, 0.4], [0.35, 0.0001]], filters: [{ type: 'bandpass', f: [[0, 5400], [0.3, 1700]], q: 3 }], to: verb });
    },
  },
  hullHit: {
    label: 'Hull hit', group: 'Impacts', dur: 1.2, variants: 4, peak: 0.88, low: -10, high: 8,
    build(p) {
      const verb = p.reverb(0.7, 0.3, 0.3);
      const hot = p.drive(3.4);
      hot.connect(verb);
      const k = p.vary(0.1);
      p.noise({ color: 'white', env: [[0, 1], [0.045, 0.0001]], filters: [{ type: 'lowpass', f: 4200 }], to: hot });
      p.tone({ wave: 'sine', f: [[0, 175], [0.08, 68]], env: [[0, 0.9], [0.18, 0.0001]], to: hot });
      // Plate metal: low, close, inharmonic modes.
      [212, 341, 487, 733, 1180].forEach((f, i) => p.tone({
        wave: 'triangle', f: f * k, env: [[0, 0.001], [0.002, 0.45 / (1 + i * 0.25)], [0.34 - i * 0.045, 0.0001]], voices: 2, cents: 18, width: 0.6, to: hot,
      }));
      p.grains({ t: 0.03, dur: 0.75, count: 46, low: 900, high: 6500, gain: 0.55, ring: 0.005 });
    },
  },
  hitMarker: {
    label: 'Your shot lands', group: 'Impacts', dur: 0.28, variants: 3, peak: 0.5, low: -3, high: 5,
    build(p) {
      const k = p.vary(0.02);
      p.noise({ color: 'white', env: [[0, 0.8], [0.012, 0.0001]], filters: [{ type: 'bandpass', f: 4300, q: 1.6 }] });
      p.tone({ wave: 'triangle', f: [[0, 1850 * k], [0.03, 1320 * k]], env: [[0, 0.6], [0.075, 0.0001]], fm: { ratio: 2.76, index: [[0, 1500], [0.05, 30]] } });
      p.tone({ wave: 'sine', f: [[0, 330], [0.05, 190]], env: [[0, 0.6], [0.07, 0.0001]] });
    },
  },
  killMarker: {
    label: 'Kill confirmed', group: 'Impacts', dur: 1.3, variants: 1, peak: 0.6, low: -10, high: 4,
    build(p) {
      const verb = p.reverb(1.1, 0.45, 0.4);
      p.tone({ wave: 'sine', f: [[0, 170], [0.1, 61]], env: [[0, 0.7], [0.2, 0.0001]] });
      // Two struck-metal notes a fifth apart, the second a moment later.
      [[0, 587.3], [0.085, 880]].forEach(([t, f]) => {
        p.tone({ wave: 'triangle', t, f: f!, env: [[0, 0.001], [0.003, 0.5], [0.12, 0.2], [0.55, 0.0001]], voices: 3, cents: 7, width: 0.6, fm: { ratio: 3.51, index: [[0, 1400], [0.12, 60], [0.5, 4]] }, to: verb });
        p.tone({ wave: 'triangle', t, f: f!, env: [[0, 0.4], [0.2, 0.0001]], fm: { ratio: 3.51, index: [[0, 900], [0.1, 20]] } });
        p.noise({ color: 'white', t, env: [[0, 0.4], [0.014, 0.0001]], filters: [{ type: 'highpass', f: 3000 }] });
      });
    },
  },
  rockImpact: {
    label: 'Shot into rock', group: 'Impacts', dur: 0.9, variants: 3, peak: 0.7, low: -9, high: 6,
    build(p) {
      const hot = p.drive(2.4);
      hot.connect(p.reverb(0.7, 0.2, 0.25));
      p.noise({ color: 'white', env: [[0, 1], [0.05, 0.0001]], filters: [{ type: 'bandpass', f: 1300 * p.vary(0.2), q: 0.6 }], to: hot });
      p.noise({ color: 'brown', env: [[0, 0.001], [0.006, 1], [0.2, 0.0001]], filters: [{ type: 'lowpass', f: 700 }], to: hot });
      p.grains({ t: 0.03, dur: 0.6, count: 60, low: 300, high: 2600, gain: 0.7, ring: 0.004 });
    },
  },
  scrape: {
    label: 'Scrape', group: 'Impacts', dur: 1.2, variants: 3, peak: 0.85, low: -10, high: 5,
    build(p) {
      const hot = p.drive(4.5, p.out, 0.8);
      hot.connect(p.reverb(0.8, 0.35, 0.25));
      p.tone({ wave: 'sine', f: [[0, 120], [0.15, 48]], env: [[0, 1.1], [0.28, 0.0001]], to: hot });
      [310, 467, 798, 1290].forEach((f, i) => p.noise({
        color: 'white', env: [[0, 0.001], [0.03, 0.9 / (1 + i * 0.3)], [0.3, 0.5 / (1 + i * 0.3)], [0.8, 0.0001]],
        filters: [{ type: 'bandpass', f: [[0, f * 1.3], [0.35, f * p.vary(0.12)], [0.8, f * 0.8]], q: 14 }], gain: 2.4, to: hot,
      }));
      p.grains({ dur: 0.9, count: 120, low: 700, high: 5200, gain: 0.8, ring: 0.003, thin: 1.4 });
    },
  },
  flakBurst: {
    label: 'Flak burst', group: 'Impacts', dur: 1.4, variants: 3, peak: 0.8, low: -6, high: 8,
    build(p) {
      const wet = p.reverb(1.2, 0.3, 0.35);
      const bus = p.bus(1);
      bus.connect(wet);
      blast(p, { size: 1.15, body: 0.5, to: bus });
      p.grains({ t: 0.04, dur: 0.8, count: 80, low: 1200, high: 7000, gain: 0.6, ring: 0.003 });
    },
  },

  boomMissile: {
    label: 'Missile blast', group: 'Explosions', dur: 2.2, variants: 3, peak: 0.92, low: -6, high: 9,
    build(p) {
      const bus = p.bus(1);
      bus.connect(p.reverb(1.8, 0.35, 0.35));
      blast(p, { size: 1.1, body: 0.9, to: bus });
      p.grains({ t: 0.06, dur: 1.4, count: 130, low: 700, high: 7500, gain: 0.55, to: bus });
    },
  },
  boomShip: {
    label: 'Fighter destroyed', group: 'Explosions', dur: 4, variants: 3, peak: 0.96, low: -6, high: 10,
    build(p) {
      const bus = p.bus(1);
      bus.connect(p.reverb(2.8, 0.35, 0.42));
      blast(p, { size: 1.35, body: 1.5, to: bus });
      // The reactor goes a beat after the hull: two events read as a machine dying.
      blast(p, { t: 0.13 + p.rng() * 0.05, size: 1.7, body: 1.7, to: p.bus(0.75, bus) });
      p.tone({
        wave: 'sawtooth', t: 0.1, f: [[0, 340], [1.1, 58]], env: [[0, 0.001], [0.05, 0.2], [1.2, 0.0001]], voices: 4, cents: 60, width: 0.9,
        fm: { ratio: 1.37, index: [[0, 420], [1, 20]] }, filters: [{ type: 'lowpass', f: [[0, 2400], [1.1, 260]], q: 3 }], to: bus,
      });
      p.grains({ t: 0.1, dur: 3, count: 300, low: 500, high: 7000, gain: 0.6, ring: 0.006, thin: 2, to: bus });
      p.grains({ t: 0.35, dur: 2.4, count: 24, low: 240, high: 1100, gain: 0.5, ring: 0.045, thin: 1.5, to: bus });
    },
  },
  boomHardpoint: {
    label: 'Hardpoint destroyed', group: 'Explosions', dur: 5, variants: 2, peak: 0.96, low: -6, high: 9,
    build(p) {
      const bus = p.bus(1);
      bus.connect(p.reverb(3.6, 0.25, 0.5));
      blast(p, { size: 1.7, body: 1.9, to: bus });
      blast(p, { t: 0.22, size: 1.4, body: 1.2, to: p.bus(0.6, bus) });
      blast(p, { t: 0.61, size: 2, body: 2, to: p.bus(0.5, bus) });
      // Hull plate groans as it bends.
      [73, 109, 158].forEach((f, i) => p.tone({
        wave: 'sawtooth', t: 0.4 + i * 0.13, f: [[0, f * 1.4], [0.7, f], [2.4, f * 0.72]], env: [[0, 0.001], [0.35, 0.2], [2.4, 0.0001]], voices: 2, cents: 22, width: 0.8,
        fm: { ratio: 2.41, index: [[0, 40], [1, 190], [2.4, 10]] }, filters: [{ type: 'bandpass', f: 420 + i * 260, q: 2.5 }], to: bus,
      }));
      p.grains({ t: 0.2, dur: 4, count: 330, low: 300, high: 5200, gain: 0.55, ring: 0.008, thin: 1.8, to: bus });
    },
  },
  boomCapital: {
    label: 'Capital ship destroyed', group: 'Explosions', dur: 11, variants: 1, peak: 0.98, low: -5, high: 10,
    build(p) {
      const bus = p.bus(1);
      bus.connect(p.reverb(6, 0.22, 0.6));
      // The reactor pulls everything in before it lets go.
      p.noise({ color: 'pink', env: [[0, 0.001], [1.05, 0.55], [1.12, 0.0001]], filters: [{ type: 'bandpass', f: [[0, 160], [1.05, 3200]], q: 1.6 }], to: bus });
      p.tone({ wave: 'sawtooth', f: [[0, 38], [1.05, 210]], env: [[0, 0.001], [1.05, 0.32], [1.12, 0.0001]], voices: 5, cents: 40, width: 1, filters: [{ type: 'lowpass', f: [[0, 200], [1.05, 2600]], q: 2 }], to: bus });
      const t = 1.18;
      blast(p, { t, size: 2.4, body: 4.6, to: p.bus(1.35, bus) });
      p.tone({ wave: 'sine', t, f: [[0, 92], [0.5, 44], [4.5, 25]], env: [[0, 0.001], [0.012, 1.3], [1.6, 0.7], [5, 0.0001]], to: p.drive(2.2, bus) });
      for (const [at, size, gain] of [[0.35, 1.5, 0.5], [0.82, 1.9, 0.6], [1.3, 1.3, 0.42], [2.05, 2.1, 0.55], [2.7, 1.5, 0.34], [3.7, 1.9, 0.3]] as const) {
        blast(p, { t: t + at + p.rng() * 0.1, size, body: 1.8, to: p.bus(gain, bus) });
      }
      [41, 58, 87, 131].forEach((f, i) => p.tone({
        wave: 'sawtooth', t: t + 0.9 + i * 0.5, f: [[0, f * 1.5], [1.4, f], [4.5, f * 0.6]], env: [[0, 0.001], [0.9, 0.24], [4.5, 0.0001]], voices: 3, cents: 25, width: 1,
        fm: { ratio: 1.73, index: [[0, 30], [1.6, 160], [4.5, 10]] }, filters: [{ type: 'bandpass', f: 260 + i * 210, q: 2.2 }], to: bus,
      }));
      p.grains({ t: t + 0.1, dur: 8, count: 900, low: 220, high: 5600, gain: 0.55, ring: 0.01, thin: 1.7, to: bus });
    },
  },

  evade: {
    label: 'Evade roll', group: 'Flight', dur: 1.1, variants: 3, peak: 0.75, low: -13, high: 3,
    build(p) {
      const wet = p.reverb(0.8, 0.45, 0.25);
      const hot = p.drive(1.8);
      hot.connect(wet);
      // Thrusters bang, then air tears past and drops in pitch.
      p.noise({ color: 'white', env: [[0, 0.9], [0.06, 0.0001]], filters: [{ type: 'bandpass', f: 900, q: 0.7 }], to: hot });
      p.tone({ wave: 'sine', f: [[0, 105], [0.3, 46]], env: [[0, 0.5], [0.25, 0.0001]], to: hot });
      p.noise({ color: 'pink', env: [[0, 0.001], [0.16, 1.4], [0.62, 0.0001]], filters: [{ type: 'bandpass', f: [[0, 420], [0.18, 2500 * p.vary(0.08)], [0.62, 380]], q: 1.8 }], to: hot });
      p.noise({ color: 'white', t: 0.05, env: [[0, 0.001], [0.14, 0.35], [0.45, 0.0001]], filters: [{ type: 'bandpass', f: [[0, 2600], [0.14, 7600], [0.45, 2200]], q: 1.5 }], to: hot });
    },
  },
  boostOn: {
    label: 'Boost ignites', group: 'Flight', dur: 1.7, variants: 2, peak: 0.85, low: -6, high: 8,
    build(p) {
      const hot = p.drive(2.8);
      hot.connect(p.reverb(1.1, 0.35, 0.25));
      p.noise({ color: 'pink', env: [[0, 0.001], [0.11, 0.5], [0.13, 0.05]], filters: [{ type: 'bandpass', f: [[0, 300], [0.12, 2100]], q: 1.4 }], to: hot });
      const t = 0.12;
      p.tone({ wave: 'sine', t, f: [[0, 135], [0.1, 58], [0.8, 38]], env: [[0, 0.001], [0.008, 1.3], [0.85, 0.0001]], to: hot });
      p.noise({ color: 'brown', t, env: [[0, 0.001], [0.015, 1.4], [0.4, 0.7], [1.4, 0.0001]], filters: [{ type: 'lowpass', f: [[0, 4200], [0.5, 1200], [1.4, 300]], q: 1.1 }], to: hot });
      p.noise({ color: 'white', t, env: [[0, 0.001], [0.02, 0.35], [0.7, 0.0001]], filters: [{ type: 'bandpass', f: [[0, 3800], [0.7, 1700]], q: 0.9 }], to: hot });
    },
  },
  boostOff: {
    label: 'Boost empty', group: 'Flight', dur: 1, variants: 1, peak: 0.55, low: -6, high: 4,
    build(p) {
      const hot = p.drive(2);
      p.tone({ wave: 'sawtooth', f: [[0, 210], [0.55, 48]], env: [[0, 0.001], [0.02, 0.5], [0.6, 0.0001]], voices: 3, cents: 30, width: 0.6, filters: [{ type: 'lowpass', f: [[0, 1700], [0.55, 210]], q: 3 }], to: hot });
      p.noise({ color: 'white', env: [[0, 0.001], [0.05, 0.4], [0.75, 0.0001]], filters: [{ type: 'bandpass', f: [[0, 3600], [0.7, 900]], q: 1.4 }], to: hot });
      // Two dry coughs from a starved chamber.
      for (const t of [0.13, 0.27]) p.noise({ color: 'brown', t, env: [[0, 1], [0.07, 0.0001]], filters: [{ type: 'lowpass', f: 900 }], to: hot });
    },
  },
  launch: {
    label: 'Hangar launch', group: 'Flight', dur: 3, variants: 1, peak: 0.85, low: -10, high: 4,
    build(p) {
      const bus = p.drive(2.2);
      bus.connect(p.reverb(2.2, 0.3, 0.4));
      p.noise({ color: 'white', env: [[0, 0.8], [0.05, 0.0001]], filters: [{ type: 'bandpass', f: 520, q: 3 }], to: bus });
      p.tone({ wave: 'sine', f: [[0, 90], [0.2, 44]], env: [[0, 1], [0.3, 0.0001]], to: bus });
      p.tone({
        wave: 'sawtooth', t: 0.1, f: [[0, 46], [1.1, 196], [2.2, 130]], env: [[0, 0.001], [0.9, 0.42], [2.4, 0.0001]], voices: 5, cents: 28, width: 0.9,
        filters: [{ type: 'lowpass', f: [[0, 240], [1.1, 3000], [2.3, 480]], q: 2.4 }], to: bus,
      });
      p.noise({ color: 'pink', t: 0.1, env: [[0, 0.001], [1, 1], [2.5, 0.0001]], filters: [{ type: 'bandpass', f: [[0, 200], [1.05, 2700], [2.5, 330]], q: 1 }], to: bus });
      p.tone({ wave: 'sine', t: 1.05, f: [[0, 125], [0.5, 42]], env: [[0, 0.001], [0.01, 1], [0.8, 0.0001]], to: bus });
    },
  },
  passby: {
    label: 'Enemy fly-by', group: 'Flight', dur: 1.8, variants: 3, peak: 0.85, low: -8, high: 4,
    build(p) {
      const hot = p.drive(2.2);
      hot.connect(p.reverb(1.2, 0.35, 0.3));
      const k = p.vary(0.08);
      // Doppler: everything falls by about a third as it crosses.
      p.tone({
        wave: 'sawtooth', f: [[0, 235 * k], [0.55, 220 * k], [0.8, 142 * k], [1.6, 128 * k]], env: [[0, 0.001], [0.62, 0.65], [0.85, 0.4], [1.6, 0.0001]], voices: 5, cents: 32, width: 0.9,
        fm: { ratio: 2.02, index: [[0, 60], [0.65, 380], [1.6, 30]] }, filters: [{ type: 'lowpass', f: [[0, 500], [0.62, 4600], [1.6, 380]], q: 1.6 }], to: hot,
      });
      p.noise({ color: 'pink', env: [[0, 0.001], [0.64, 1.3], [1.5, 0.0001]], filters: [{ type: 'bandpass', f: [[0, 480], [0.64, 2300], [1.5, 300]], q: 1.1 }], to: hot });
      p.tone({ wave: 'sine', t: 0.45, f: [[0, 96], [0.7, 44]], env: [[0, 0.001], [0.2, 0.8], [0.9, 0.0001]], to: hot });
    },
  },
  whizz: {
    label: 'Near miss', group: 'Flight', dur: 0.55, variants: 4, peak: 0.6,
    build(p) {
      const k = p.vary(0.12);
      const verb = p.reverb(0.5, 0.5, 0.25);
      const bus = p.bus(1);
      bus.connect(verb);
      p.noise({ color: 'white', env: [[0, 0.001], [0.07, 1], [0.3, 0.0001]], filters: [{ type: 'bandpass', f: [[0, 5200 * k], [0.09, 3600 * k], [0.3, 750]], q: 3.2 }], to: bus });
      p.tone({ wave: 'triangle', f: [[0, 1500 * k], [0.08, 1100 * k], [0.28, 260]], env: [[0, 0.001], [0.07, 0.35], [0.28, 0.0001]], fm: { ratio: 1.41, index: [[0, 500], [0.25, 20]] }, to: bus });
    },
  },

  // Warnings share one voice: a struck glass-and-metal tone, never a bare beep.
  lockTick: {
    label: 'Lock building', group: 'Warnings', dur: 0.22, variants: 1, peak: 0.4,
    build(p) {
      p.noise({ color: 'white', env: [[0, 0.5], [0.006, 0.0001]], filters: [{ type: 'bandpass', f: 5200, q: 2 }] });
      p.tone({ wave: 'triangle', f: 1174.7, env: [[0, 0.001], [0.002, 0.6], [0.09, 0.0001]], voices: 2, cents: 6, width: 0.4, fm: { ratio: 2.005, index: [[0, 1300], [0.05, 60]] }, filters: [{ type: 'highpass', f: 500 }] });
    },
  },
  lockOn: {
    label: 'Lock acquired', group: 'Warnings', dur: 0.8, variants: 1, peak: 0.55,
    build(p) {
      const verb = p.reverb(0.6, 0.5, 0.3);
      for (const [t, f] of [[0, 1174.7], [0.07, 1174.7], [0.14, 1760]] as const) {
        const long = t > 0.1 ? 0.42 : 0.06;
        for (const to of [p.out, verb]) {
          p.tone({ wave: 'triangle', t, f, env: [[0, 0.001], [0.003, 0.6], [long * 0.5, 0.4], [long, 0.0001]], voices: 3, cents: 8, width: 0.5, fm: { ratio: 2.005, index: [[0, 1500], [long, 160]] }, to });
        }
        p.noise({ color: 'white', t, env: [[0, 0.35], [0.008, 0.0001]], filters: [{ type: 'highpass', f: 4000 }] });
      }
      p.tone({ wave: 'sine', t: 0.14, f: [[0, 300], [0.1, 147]], env: [[0, 0.5], [0.2, 0.0001]] });
    },
  },
  missileWarn: {
    label: 'Missile incoming', group: 'Warnings', dur: 0.32, variants: 1, peak: 0.6,
    build(p) {
      const hot = p.drive(2.2);
      p.tone({
        wave: 'sawtooth', f: [[0, 932], [0.05, 784], [0.16, 740]], env: [[0, 0.001], [0.004, 0.6], [0.11, 0.45], [0.17, 0.0001]], voices: 4, cents: 14, width: 0.6,
        fm: { ratio: 1.5, index: [[0, 700], [0.16, 260]] }, filters: [{ type: 'bandpass', f: 1700, q: 0.8 }], to: hot,
      });
      p.tone({ wave: 'sine', f: [[0, 260], [0.12, 180]], env: [[0, 0.6], [0.15, 0.0001]], to: hot });
      p.noise({ color: 'white', env: [[0, 0.5], [0.01, 0.0001]], filters: [{ type: 'highpass', f: 2500 }], to: hot });
    },
  },
  shieldDown: {
    label: 'Shields down', group: 'Warnings', dur: 1.8, variants: 1, peak: 0.75, low: -9, high: 5,
    build(p) {
      const verb = p.reverb(1.4, 0.45, 0.4);
      const hot = p.drive(2.4);
      hot.connect(verb);
      // The field collapses: a glassy chord sliding down into a thud.
      [523, 659, 988, 1397].forEach((f, i) => p.tone({
        wave: 'triangle', f: [[0, f], [0.12, f * 0.96], [0.75, f * 0.22]], env: [[0, 0.001], [0.01, 0.35 / (1 + i * 0.3)], [0.8, 0.0001]], voices: 2, cents: 20, width: 0.9,
        fm: { ratio: 1.19, index: [[0, 90], [0.3, 420], [0.8, 30]] }, to: hot,
      }));
      p.noise({ color: 'white', env: [[0, 0.8], [0.02, 0.3], [0.7, 0.0001]], filters: [{ type: 'bandpass', f: [[0, 6800], [0.7, 420]], q: 2 }], to: hot });
      p.tone({ wave: 'sine', t: 0.42, f: [[0, 140], [0.4, 40]], env: [[0, 0.001], [0.02, 1], [0.6, 0.0001]], to: hot });
      p.grains({ t: 0.02, dur: 0.8, count: 60, low: 2200, high: 9000, gain: 0.3, ring: 0.012 });
    },
  },
  lowHull: {
    label: 'Hull critical', group: 'Warnings', dur: 0.75, variants: 1, peak: 0.6, low: 0, high: 6,
    build(p) {
      const hot = p.drive(2.6);
      hot.connect(p.reverb(0.6, 0.25, 0.3));
      // A low two-note horn, minor third down: urgent but under the guns.
      for (const [t, f] of [[0, 349.2], [0.17, 293.7]] as const) {
        p.tone({
          wave: 'sawtooth', t, f, env: [[0, 0.001], [0.012, 0.6], [0.1, 0.45], [0.19, 0.0001]], voices: 4, cents: 16, width: 0.5, fm: { ratio: 1, index: [[0, 180], [0.15, 40]] },
          filters: [{ type: 'lowpass', f: [[0, 700], [0.03, 2300], [0.19, 800]], q: 2.5 }], to: hot,
        });
        p.tone({ wave: 'sine', t, f: f / 2, env: [[0, 0.001], [0.01, 0.5], [0.18, 0.0001]], to: hot });
      }
    },
  },
  overheat: {
    label: 'Guns overheat', group: 'Warnings', dur: 1.6, variants: 1, peak: 0.75,
    build(p) {
      const hot = p.drive(2.4);
      hot.connect(p.reverb(0.8, 0.45, 0.2));
      p.noise({ color: 'white', env: [[0, 1], [0.03, 0.0001]], filters: [{ type: 'bandpass', f: 1500, q: 5 }], to: hot });
      p.tone({ wave: 'sawtooth', f: [[0, 520], [0.22, 118]], env: [[0, 0.6], [0.26, 0.0001]], voices: 3, cents: 35, width: 0.5, filters: [{ type: 'lowpass', f: [[0, 3200], [0.24, 400]], q: 4 }], to: hot });
      // Steam vents from the barrels.
      p.noise({ color: 'white', t: 0.1, env: [[0, 0.001], [0.06, 0.75], [0.4, 0.42], [1.35, 0.0001]], filters: [{ type: 'bandpass', f: [[0, 6400], [1.3, 2700]], q: 0.9 }], to: hot });
      p.noise({ color: 'white', t: 0.1, env: [[0, 0.001], [0.05, 0.3], [0.9, 0.0001]], filters: [{ type: 'bandpass', f: [[0, 2900], [0.9, 2300]], q: 12 }], to: hot });
    },
  },
  gunsReady: {
    label: 'Guns ready', group: 'Warnings', dur: 0.6, variants: 1, peak: 0.45, low: -12, high: 4,
    build(p) {
      const verb = p.reverb(0.4, 0.4, 0.3);
      p.noise({ color: 'white', env: [[0, 0.8], [0.02, 0.0001]], filters: [{ type: 'bandpass', f: 1900, q: 4 }] });
      p.noise({ color: 'white', t: 0.09, env: [[0, 1], [0.025, 0.0001]], filters: [{ type: 'bandpass', f: 1150, q: 4 }] });
      p.tone({ wave: 'triangle', t: 0.09, f: [[0, 330], [0.16, 660]], env: [[0, 0.001], [0.05, 0.9], [0.3, 0.0001]], voices: 2, cents: 9, width: 0.5, fm: { ratio: 2, index: [[0, 60], [0.15, 420], [0.3, 30]] }, to: verb });
      p.tone({ wave: 'sine', t: 0.09, f: [[0, 190], [0.06, 95]], env: [[0, 0.3], [0.06, 0.0001]] });
    },
  },

  uiClick: {
    label: 'Menu select', group: 'Interface', dur: 0.35, variants: 2, peak: 0.42, low: -3, high: 6,
    build(p) {
      const verb = p.reverb(0.3, 0.5, 0.25);
      p.noise({ color: 'white', env: [[0, 0.7], [0.007, 0.0001]], filters: [{ type: 'bandpass', f: 3300, q: 1.4 }] });
      p.tone({ wave: 'sine', f: [[0, 420 * p.vary(0.02)], [0.03, 210]], env: [[0, 0.4], [0.035, 0.0001]] });
      p.tone({ wave: 'triangle', t: 0.004, f: 880, env: [[0, 0.001], [0.003, 0.4], [0.1, 0.0001]], voices: 2, cents: 8, width: 0.4, fm: { ratio: 3.01, index: [[0, 800], [0.04, 20]] }, to: verb });
    },
  },

  // Last, whatever its group: the place in this list seeds the noise of every sound.
  flare: {
    label: 'Flares', group: 'Weapons', dur: 1.3, variants: 3, peak: 0.7, low: -8, high: 4,
    build(p) {
      const hot = p.drive(2);
      hot.connect(p.reverb(0.7, 0.35, 0.25));
      // Two charges a side, not quite together, then the magnesium hisses and spits.
      for (const t of [0, 0.045, 0.1, 0.15]) {
        const at = t * p.vary(0.2);
        p.noise({ color: 'white', t: at, env: [[0, 0.9], [0.035, 0.0001]], filters: [{ type: 'bandpass', f: 1500 * p.vary(0.25), q: 1.6 }], to: hot });
        p.tone({ wave: 'sine', t: at, f: [[0, 300 * p.vary(0.1)], [0.06, 95]], env: [[0, 0.7], [0.08, 0.0001]], to: hot });
      }
      p.noise({ color: 'white', t: 0.06, env: [[0, 0.001], [0.05, 0.3], [0.4, 0.14], [1.1, 0.0001]], filters: [{ type: 'bandpass', f: [[0, 5200], [1.1, 3000]], q: 0.9 }], to: hot });
      p.grains({ t: 0.08, dur: 0.9, count: 50, low: 1800, high: 7000, gain: 0.25, ring: 0.008 });
    },
  },
});

export type SfxId = keyof typeof SFX;
export const SFX_IDS = Object.keys(SFX) as SfxId[];
export const sfxRecipe = (id: SfxId): Recipe => SFX[id];
