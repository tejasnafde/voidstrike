// Plays the score: asks score.ts for one bar at a time and starts the notes a
// little ahead of the clock. Works the same in a live and an offline context.
//
// Menu, cruise and combat are one stream of bars. Each note looks at the intensity
// when it is due, so the layers come and go without touching the clock or the key.

import { INSTRUMENTS, SWELL_PEAK, type SampleSet } from './instruments';
import { BEATS, composeBar, ENDING_BARS, presence, TEMPO, tierOf, type Instrument, type Note, type Theme, type Tier } from './score';
import { hz, impulse } from './synth';

interface Strip {
  gain: number;
  pan: number;
  /** How much goes to the shared hall and to the echo. */
  hall: number;
  echo: number;
  /** Seconds. Hits have their attack in the sample. */
  attack?: number;
  release?: number;
  /** Low-pass corner in Hz at intensity 0 and 1, and how far a slow sweep moves it, in cents. */
  tone?: readonly [calm: number, hot: number, sweep: number];
}

/** The mix. This is the first place to go for "too loud", "too dry" or "too bright". */
const DESK: Record<Instrument, Strip> = {
  pad: { gain: 0.36, pan: 0, hall: 0.55, echo: 0, attack: 1.7, release: 2.4, tone: [1800, 4200, 900] },
  drone: { gain: 0.34, pan: 0, hall: 0, echo: 0, attack: 0.7, release: 0.7 },
  air: { gain: 0.25, pan: 0, hall: 0.9, echo: 0.3, attack: 2, release: 2.5 },
  lead: { gain: 0.32, pan: 0.05, hall: 0.7, echo: 0.4, attack: 0.14, release: 1.3 },
  ping: { gain: 0.16, pan: -0.45, hall: 0.9, echo: 0.9, release: 0.3 },
  arp: { gain: 0.4, pan: 0.12, hall: 0.22, echo: 0.36, release: 0.25, tone: [900, 11000, 700] },
  pulse: { gain: 0.86, pan: 0, hall: 0.03, echo: 0, release: 0.08, tone: [700, 5000, 300] },
  brass: { gain: 0.78, pan: -0.08, hall: 0.45, echo: 0, attack: 0.09, release: 0.7 },
  kick: { gain: 0.29, pan: 0, hall: 0.05, echo: 0 },
  boom: { gain: 0.28, pan: 0, hall: 0.25, echo: 0 },
  tom: { gain: 0.26, pan: 0.14, hall: 0.3, echo: 0 },
  crack: { gain: 0.36, pan: -0.06, hall: 0.35, echo: 0 },
  tick: { gain: 0.7, pan: 0.3, hall: 0.1, echo: 0.12 },
  impact: { gain: 0.28, pan: 0, hall: 0.45, echo: 0 },
  swell: { gain: 0.34, pan: 0, hall: 0.4, echo: 0 },
};

const BEAT = 60 / TEMPO;
const BAR = BEAT * BEATS;
const STEP = BEAT / 4;
/** Seconds between two entrance hits, so a wavering fight does not keep announcing itself. */
const HIT_REST = 8;

/** One set of channels. A match ending gets a fresh one while the old one fades. */
interface Deck {
  faders: readonly GainNode[];
  channels: Map<Instrument, { input: AudioNode; filter: BiquadFilterNode | null }>;
  /** Drives the slow sweeps of this deck's filters. */
  sweep: GainNode;
}

/** The music's hall: seconds and brightness of its echo. */
export const HALL = [5.5, 0.32] as const;

export class MusicPlayer {
  intensity = 0;
  theme: Theme | null = null;
  bar = 0;
  tier: Tier = 0;
  /** When the current bar began, and which sixteenth comes next. */
  private barStart = 0;
  private step = 0;
  private notes: Note[] = [];
  private takes = 0;
  private lastHit = -Infinity;
  private deck: Deck | null = null;
  private readonly hall: AudioNode;
  private readonly echo: AudioNode;
  private readonly lfo: OscillatorNode;

  constructor(private readonly ctx: BaseAudioContext, private readonly to: AudioNode, private readonly samples: SampleSet) {
    const hall = ctx.createConvolver();
    hall.buffer = impulse(ctx.sampleRate, ...HALL);
    // Low notes in a long hall only turn to mud.
    const thin = ctx.createBiquadFilter();
    thin.type = 'highpass';
    thin.frequency.value = 170;
    thin.connect(hall).connect(to);
    this.hall = thin;
    this.echo = this.pingPong(to);
    this.lfo = ctx.createOscillator();
    this.lfo.frequency.value = 0.043;
    this.lfo.start();
  }

  /** Dotted eighths, left then right, darker every time round. */
  private pingPong(to: AudioNode): AudioNode {
    const { ctx } = this;
    const input = ctx.createGain();
    const back = ctx.createGain();
    back.gain.value = 0.42;
    const dark = ctx.createBiquadFilter();
    dark.type = 'lowpass';
    dark.frequency.value = 2600;
    dark.Q.value = -3;
    const [left, right] = [-0.8, 0.8].map((side) => {
      const d = ctx.createDelay(1);
      d.delayTime.value = BEAT * 0.75;
      const pan = ctx.createStereoPanner();
      pan.pan.value = side;
      d.connect(pan).connect(to);
      pan.connect(this.hall);
      return d;
    }) as [DelayNode, DelayNode];
    input.connect(left).connect(right).connect(dark).connect(back).connect(left);
    return input;
  }

  /**
   * Menu and battle flow into each other at the next bar line. Endings answer at
   * once, on the nearest eighth, and lead back into the menu on their own.
   */
  play(theme: Theme | null, at = this.ctx.currentTime, fade = 1.2): void {
    if (theme === this.theme) return;
    const ending = theme === 'victory' || theme === 'defeat';
    const running = this.theme !== null;
    this.theme = theme;
    if (theme && running && !ending) return;
    this.retire(at, fade);
    if (!theme) return;
    let start = at + 0.05;
    if (running) {
      const eighth = BEAT / 2;
      start = this.barStart + Math.ceil((start - this.barStart) / eighth) * eighth;
    }
    this.deck = this.open();
    this.begin(start, 0);
  }

  private begin(at: number, bar: number): void {
    this.barStart = at;
    this.bar = bar;
    this.step = 0;
    this.notes = [];
  }

  private open(): Deck {
    const faders = [this.to, this.hall, this.echo].map((to) => {
      const g = this.ctx.createGain();
      g.connect(to);
      return g;
    });
    const sweep = this.ctx.createGain();
    this.lfo.connect(sweep);
    return { faders, sweep, channels: new Map() };
  }

  /** Fades the channels. What is already in the hall and the echo rings out by itself. */
  private retire(at: number, fade: number): void {
    const old = this.deck;
    this.deck = null;
    this.tier = 0;
    if (!old) return;
    for (const g of old.faders) {
      g.gain.setValueAtTime(1, at);
      g.gain.linearRampToValueAtTime(0, at + fade);
    }
    // Live only: an offline context ends before a timer would matter.
    setTimeout(() => {
      this.lfo.disconnect(old.sweep);
      for (const g of old.faders) g.disconnect();
    }, (at - this.ctx.currentTime + fade + 1) * 1000);
  }

  /** Writes every sixteenth that starts before `until`. */
  schedule(until: number): void {
    while (this.theme && this.barStart + this.step * STEP < until) {
      if (this.step === 0) this.turnPage();
      if (!this.theme) return;
      // A stalled tab must not play the missed notes on top of each other: the clock waits instead.
      const late = this.ctx.currentTime + 0.02 - (this.barStart + this.step * STEP);
      if (late > 0 && this.ctx.currentTime > 0) this.barStart += late;
      const heat = this.theme === 'battle' ? this.intensity : 0;
      const now = this.barStart + this.step * STEP;
      this.follow(heat, now);
      for (const n of this.notes) {
        if (Math.floor(n.at * 4 + 1e-6) !== this.step) continue;
        const level = presence(n, heat);
        if (level > 0.02) this.note(n, this.barStart + n.at * BEAT, level, heat);
      }
      if (++this.step === BEATS * 4) {
        this.step = 0;
        this.bar++;
        this.barStart += BAR;
      }
    }
  }

  private turnPage(): void {
    const { theme } = this;
    if ((theme === 'victory' || theme === 'defeat') && this.bar >= ENDING_BARS[theme]) {
      this.theme = 'menu';
      this.bar = 0;
    }
    this.notes = composeBar(this.theme!, this.bar);
  }

  /** Moves the filters with the fight and marks a new combat level with a reverse swell into a hit. */
  private follow(heat: number, now: number): void {
    for (const [inst, { filter }] of this.deck!.channels) {
      const tone = DESK[inst].tone;
      if (filter && tone) filter.frequency.setTargetAtTime(tone[0] * (tone[1] / tone[0]) ** heat, now, 0.5);
    }
    const was = this.tier;
    this.tier = tierOf(heat, was);
    if (this.tier <= was || now - this.lastHit < HIT_REST) return;
    // The next half bar that leaves the swell at least one beat to grow.
    const half = BAR / 2;
    const hit = this.barStart + Math.ceil((now + BEAT - this.barStart) / half - 1e-6) * half;
    this.lastHit = hit;
    const vel = 0.5 + 0.14 * this.tier;
    this.strike('swell', now, vel, Math.max(0, SWELL_PEAK - (hit - now)));
    this.strike('impact', hit, vel);
    this.strike('boom', hit, vel);
  }

  private channel(inst: Instrument): AudioNode {
    const deck = this.deck!;
    let ch = deck.channels.get(inst);
    if (!ch) {
      const { ctx } = this;
      const strip = DESK[inst];
      const input = ctx.createGain();
      input.gain.value = strip.gain;
      let out: AudioNode = input;
      let filter: BiquadFilterNode | null = null;
      if (strip.tone) {
        filter = ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.value = strip.tone[0];
        const depth = ctx.createGain();
        depth.gain.value = strip.tone[2];
        deck.sweep.connect(depth).connect(filter.detune);
        out = input.connect(filter);
      }
      const pan = ctx.createStereoPanner();
      pan.pan.value = strip.pan;
      out.connect(pan);
      [1, strip.hall, strip.echo].forEach((send, i) => {
        if (!send) return;
        const g = ctx.createGain();
        g.gain.value = send;
        pan.connect(g).connect(deck.faders[i]!);
      });
      ch = { input, filter };
      deck.channels.set(inst, ch);
    }
    return ch.input;
  }

  /** One unpitched hit, optionally from part of the way in. */
  private strike(inst: Instrument, at: number, level: number, skip = 0): void {
    const set = this.samples.get(inst);
    if (!set?.length) return; // Still being rendered: the part joins in when it is ready.
    const src = this.ctx.createBufferSource();
    src.buffer = set[this.takes++ % set.length]!.buffer;
    const amp = this.ctx.createGain();
    amp.gain.setValueAtTime(skip ? 0 : level, at);
    if (skip) amp.gain.linearRampToValueAtTime(level, at + 0.15);
    src.connect(amp).connect(this.channel(inst));
    src.start(at, skip);
  }

  private note(n: Note, at: number, present: number, heat: number): void {
    // Loudness grows faster than velocity, as on a real instrument.
    const level = n.vel ** 1.5 * present;
    const voice = INSTRUMENTS[n.inst];
    if (!voice.pitched) {
      // A swell is written by its length but must peak where that length ends.
      const lead = n.inst === 'swell' ? n.beats * BEAT - SWELL_PEAK : 0;
      this.strike(n.inst, at + Math.max(0, lead), level, Math.max(0, -lead));
      return;
    }
    const set = this.samples.get(n.inst);
    if (!set?.length) return;
    const sample = set.reduce((a, b) => (Math.abs(b.root - n.midi) < Math.abs(a.root - n.midi) ? b : a));
    const { attack = 0, release = 0.2 } = DESK[n.inst];
    const src = this.ctx.createBufferSource();
    src.buffer = sample.buffer;
    const rate = 2 ** ((n.midi - sample.root) / 12);
    src.playbackRate.value = rate;
    const length = n.beats * BEAT;
    const off = at + length;
    // Five time constants: what is left when the source stops is below hearing.
    const end = off + release * 1.7;
    const amp = this.ctx.createGain();
    const rise = Math.min(n.swell ? length * 0.65 : attack, length * 0.8);
    if (rise) {
      amp.gain.setValueAtTime(0, at);
      amp.gain.linearRampToValueAtTime(level, at + rise);
    } else amp.gain.setValueAtTime(level, at);
    if (voice.loop) src.loop = true;
    const natural = at + sample.buffer.duration / rate;
    if (voice.loop || off < natural) amp.gain.setTargetAtTime(0, off, release / 3);
    if (n.inst === 'brass') src.connect(this.horn(n, at, rise, off, heat)).connect(amp);
    else src.connect(amp);
    amp.connect(this.channel(n.inst));
    // Loops start at a different place each time, so repeated notes are not copies.
    src.start(at, voice.loop ? ((this.takes++ * 0.37) % 1) * sample.buffer.duration : 0);
    src.stop(voice.loop ? end : Math.min(end, natural));
  }

  /** The filter that turns a stack of saws into horns: it opens behind the note and closes with it. */
  private horn(n: Note, at: number, rise: number, off: number, heat: number): AudioNode {
    const f = hz(n.midi);
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.Q.value = 2;
    const open = Math.min(9000, (500 + f * 4.5) * 2 ** (heat * 1.5) * (0.6 + 0.5 * n.vel));
    lp.frequency.setValueAtTime(f * 1.1, at);
    lp.frequency.exponentialRampToValueAtTime(open, at + rise * 1.15);
    lp.frequency.setTargetAtTime(f * 1.5, Math.max(off - 0.05, at + rise * 1.15), 0.25);
    return lp;
  }
}
