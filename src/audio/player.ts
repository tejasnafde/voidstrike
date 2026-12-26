// Plays the score: asks score.ts for one bar at a time and starts the notes a
// little ahead of the clock. Works the same in a live and an offline context.

import { INSTRUMENTS, type SampleSet } from './instruments';
import { BEATS, composeBar, ENDING_BARS, TEMPO, tierOf, type Instrument, type Note, type Theme, type Tier } from './score';

/** Mix: level, place in the stereo field, release time after the note ends. */
const DESK: Record<Instrument, { gain: number; pan: number; release: number }> = {
  strings: { gain: 0.5, pan: 0, release: 0.5 },
  spicc: { gain: 0.6, pan: -0.22, release: 0.25 },
  brass: { gain: 0.5, pan: 0.16, release: 0.3 },
  choir: { gain: 0.5, pan: 0, release: 0.8 },
  piano: { gain: 0.62, pan: -0.06, release: 0.7 },
  pluck: { gain: 0.34, pan: 0.3, release: 1 },
  bass: { gain: 0.26, pan: 0, release: 0.12 },
  taiko: { gain: 0.52, pan: -0.08, release: 1 },
  tom: { gain: 0.42, pan: 0.32, release: 1 },
  boom: { gain: 0.42, pan: 0, release: 2 },
  snare: { gain: 0.42, pan: 0.08, release: 1 },
  metal: { gain: 0.22, pan: -0.4, release: 1 },
  shaker: { gain: 0.4, pan: 0.36, release: 0.2 },
  crash: { gain: 0.3, pan: -0.15, release: 2 },
  riser: { gain: 0.4, pan: 0, release: 0.4 },
};

/** The menu has no effects over it, so its small band may sit closer. */
const LEVEL: Record<Theme, number> = { menu: 1.7, battle: 1.1, victory: 1.2, defeat: 1.6 };

export class MusicPlayer {
  intensity = 0;
  theme: Theme | null = null;
  bar = 0;
  tier: Tier = 0;
  private nextBar = 0;
  private takes = 0;
  private bus: GainNode | null = null;
  private desk = new Map<Instrument, AudioNode>();
  private readonly tone: BiquadFilterNode;
  private readonly after = new Map<Theme, Theme>([['victory', 'menu'], ['defeat', 'menu']]);

  constructor(private readonly ctx: BaseAudioContext, to: AudioNode, private readonly samples: SampleSet) {
    this.tone = ctx.createBiquadFilter();
    this.tone.type = 'lowpass';
    this.tone.frequency.value = 9000;
    this.tone.Q.value = 0.5;
    this.tone.connect(to);
  }

  /** Crossfades to another theme. Endings lead into the menu theme on their own. */
  play(theme: Theme | null, at = this.ctx.currentTime, fade = 1.2): void {
    if (theme === this.theme) return;
    if (this.bus) {
      const old = this.bus;
      old.gain.cancelScheduledValues(at);
      old.gain.setValueAtTime(old.gain.value, at);
      old.gain.linearRampToValueAtTime(0, at + fade);
      // Live only: an offline context ends before a timer would matter.
      setTimeout(() => old.disconnect(), (at - this.ctx.currentTime + fade + 1) * 1000);
    }
    this.theme = theme;
    this.bar = 0;
    this.tier = 0;
    this.bus = null;
    this.desk = new Map();
    if (!theme) return;
    this.bus = this.ctx.createGain();
    this.bus.gain.value = LEVEL[theme];
    this.bus.connect(this.tone);
    // Endings answer at once; a calm start waits for the old theme to clear.
    this.nextBar = at + (theme === 'menu' || theme === 'battle' ? fade * 0.6 : 0.08);
  }

  /** Writes every bar that starts before `until`. */
  schedule(until: number): void {
    while (this.theme && this.nextBar < until) {
      const theme = this.theme;
      const beat = 60 / TEMPO[theme];
      const from = this.tier;
      if (theme === 'battle') this.tier = tierOf(this.intensity, from);
      // A stalled tab must not play the missed bars on top of each other.
      const start = Math.max(this.nextBar, this.ctx.currentTime + 0.02);
      const open = theme === 'battle' ? 4200 * 4 ** this.intensity : 9000;
      this.tone.frequency.setTargetAtTime(Math.min(16000, open), start, 0.4);
      for (const n of composeBar(theme, this.bar, { tier: this.tier, from })) this.note(n, start, beat);
      this.bar++;
      this.nextBar = start + beat * BEATS;
      const next = this.after.get(theme);
      if (next && this.bar >= ENDING_BARS + 1) this.play(next, this.nextBar - 0.5, 0.5);
    }
  }

  private channel(inst: Instrument): AudioNode {
    let node = this.desk.get(inst);
    if (!node) {
      const pan = this.ctx.createStereoPanner();
      pan.pan.value = DESK[inst].pan;
      const g = this.ctx.createGain();
      g.gain.value = DESK[inst].gain;
      g.connect(pan).connect(this.bus!);
      node = g;
      this.desk.set(inst, node);
    }
    return node;
  }

  private note(n: Note, bar: number, beat: number): void {
    const set = this.samples.get(n.inst);
    if (!set?.length) return; // Still being rendered: the part joins in when it is ready.
    const { pitched } = INSTRUMENTS[n.inst];
    const sample = pitched
      ? set.reduce((a, b) => (Math.abs(b.root - n.midi) < Math.abs(a.root - n.midi) ? b : a))
      : set[this.takes++ % set.length]!;
    const src = this.ctx.createBufferSource();
    src.buffer = sample.buffer;
    if (pitched) src.playbackRate.value = 2 ** ((n.midi - sample.root) / 12);
    const at = bar + n.at * beat;
    const amp = this.ctx.createGain();
    // Loudness grows faster than velocity, as on a real instrument.
    const level = n.vel ** 1.5;
    // Bowed and sung notes swell slowly; a quick melody note skips into the swell so it speaks on time.
    const skip = (n.inst === 'strings' || n.inst === 'choir') && n.beats < 3 ? 0.24 : 0;
    amp.gain.setValueAtTime(skip ? 0 : level, at);
    if (skip) amp.gain.linearRampToValueAtTime(level, at + 0.05);
    let end = at + (sample.buffer.duration - skip) / src.playbackRate.value;
    if (pitched) {
      const off = at + n.beats * beat;
      if (off < end) {
        amp.gain.setValueAtTime(level, off);
        amp.gain.setTargetAtTime(0, off, DESK[n.inst].release / 3);
        end = Math.min(end, off + DESK[n.inst].release * 1.8);
      }
      // Softer notes are also darker.
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = Math.min(15000, 1700 * 2 ** (n.vel * 3.8));
      src.connect(lp).connect(amp);
    } else src.connect(amp);
    amp.connect(this.channel(n.inst));
    src.start(at, skip);
    src.stop(end);
  }
}
