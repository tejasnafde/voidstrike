// The mix: effects, engine, interface and music buses into one master chain that
// cannot clip. Works in live and offline contexts.

import type { Cue } from './cues';
import { SFX, type SfxId } from './sfx';
import { place, type Listener } from './space';
import { impulse } from './synth';
import { VoicePool } from './voices';

export const VOICE_CAP = 36;
/** The room all effects share: seconds and brightness of its echo. */
export const ROOM = [3.2, 0.25] as const;

export type Bank = Map<SfxId, AudioBuffer[]>;

/** Straight up to 0.75, then bends toward 0.97: the last guard behind the limiter. */
function ceilingCurve(): Float32Array<ArrayBuffer> {
  const n = 4097;
  const c = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    const a = Math.abs(x);
    c[i] = Math.sign(x) * (a < 0.75 ? a : 0.75 + 0.22 * Math.tanh((a - 0.75) / 0.22));
  }
  return c;
}

interface Playing {
  src: AudioBufferSourceNode;
  gain: GainNode;
}

export class Mixer {
  readonly sfx: GainNode;
  readonly engine: GainNode;
  readonly ui: GainNode;
  readonly music: GainNode;
  readonly output: AudioNode;
  private readonly master: GainNode;
  private readonly duck: GainNode;
  /** Other ships' noise, which also makes room for the biggest explosions. */
  private readonly crowd: GainNode;
  private readonly space: GainNode;
  private readonly pool = new VoicePool(VOICE_CAP);
  private readonly playing = new Map<number, Playing>();
  private readonly recent = new Map<SfxId, number>();
  private turn = 0;

  constructor(private readonly ctx: BaseAudioContext, private readonly bank: Bank, to: AudioNode = ctx.destination) {
    const gain = (v: number, dest: AudioNode): GainNode => {
      const g = ctx.createGain();
      g.gain.value = v;
      g.connect(dest);
      return g;
    };
    const guard = ctx.createWaveShaper();
    guard.curve = ceilingCurve();
    guard.connect(to);
    this.output = guard;
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -6;
    limiter.knee.value = 0;
    limiter.ratio.value = 20;
    limiter.attack.value = 0.001;
    limiter.release.value = 0.14;
    limiter.connect(guard);
    // Volume sits before the limiter, so a quiet setting also gets the full dynamics.
    this.master = gain(1, limiter);
    // Slow glue keeps a crowded fight together.
    const glue = ctx.createDynamicsCompressor();
    glue.threshold.value = -12;
    glue.knee.value = 14;
    glue.ratio.value = 2;
    glue.attack.value = 0.018;
    glue.release.value = 0.28;
    glue.connect(gain(0.85, this.master));
    this.sfx = gain(1, glue);
    this.crowd = gain(1, this.sfx);
    this.engine = gain(1, glue);
    this.ui = gain(1, this.master);
    this.duck = gain(1, this.master);
    this.music = gain(1, this.duck);
    // One shared room for everything out in the world.
    const verb = ctx.createConvolver();
    verb.buffer = impulse(ctx.sampleRate, ...ROOM);
    verb.connect(gain(0.5, this.sfx));
    this.space = gain(1, verb);
  }

  setVolumes(master: number, sfx: number, music: number): void {
    const go = (p: AudioParam, v: number): void => void p.setTargetAtTime(v, this.ctx.currentTime, 0.03);
    // Squared, because hearing is closer to logarithmic than to linear.
    go(this.master.gain, master ** 2);
    go(this.sfx.gain, sfx ** 2);
    go(this.engine.gain, sfx ** 2);
    go(this.ui.gain, sfx ** 2);
    go(this.music.gain, music ** 2 * 1.9);
  }

  get voices(): number {
    return this.playing.size;
  }

  /** Plays one cue. at is a context time; a listener is needed only for placed sounds. */
  play(cue: Cue, listener: Listener | null, at = this.ctx.currentTime, to: AudioNode = this.sfx): void {
    const takes = this.bank.get(cue.sound);
    if (!takes?.length) return;
    // Twin events in one instant (both guns, a shared blast) would only add up to a phasey click.
    const last = this.recent.get(cue.sound) ?? -1;
    if (at - last < 0.012 && cue.priority < 8) return;
    const spot = cue.pos && listener ? place(listener, cue.pos, cue.reach ?? 200) : null;
    const level = cue.gain * (spot?.gain ?? 1);
    if (level < 0.008) return;
    const buffer = takes[this.turn++ % takes.length]!;
    // Own-ship cues carry priority 6 and up, so distant chatter hardly ever pushes them out.
    const voice = this.pool.request(at, buffer.duration / cue.rate, (cue.priority + 0.5) * (0.15 + level));
    if (!voice) return;
    if (voice.steal !== null) this.cut(voice.steal, at);
    this.recent.set(cue.sound, at);

    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = cue.rate * (0.98 + ((this.turn * 7) % 5) * 0.01);
    const gain = this.ctx.createGain();
    gain.gain.value = level;
    if (spot) {
      const air = this.ctx.createBiquadFilter();
      air.type = 'lowpass';
      air.frequency.value = spot.cutoff;
      air.Q.value = 0.4;
      const pan = this.ctx.createStereoPanner();
      pan.pan.value = spot.pan;
      src.connect(air).connect(gain).connect(pan).connect(cue.priority < 5 ? this.crowd : to);
      // Far sounds are mostly room.
      const send = this.ctx.createGain();
      send.gain.value = 0.12 + 0.5 * (1 - spot.gain);
      pan.connect(send).connect(this.space);
      src.onended = () => {
        this.playing.delete(voice.id);
        pan.disconnect();
        send.disconnect();
      };
    } else {
      src.connect(gain).connect(to);
      src.onended = () => {
        this.playing.delete(voice.id);
        gain.disconnect();
      };
    }
    src.start(at);
    this.playing.set(voice.id, { src, gain });
    if (cue.duck) this.stepBack(cue.duck, at, SFX[cue.sound].dur);
  }

  private cut(id: number, at: number): void {
    const v = this.playing.get(id);
    if (!v) return;
    v.gain.gain.setTargetAtTime(0, at, 0.008);
    v.src.stop(at + 0.05);
  }

  private stepBack(depth: number, at: number, dur: number): void {
    for (const g of [this.duck.gain, this.crowd.gain]) {
      g.cancelScheduledValues(at);
      g.setTargetAtTime(1 - 0.75 * Math.min(1, depth), at, 0.03);
      g.setTargetAtTime(1, at + 0.2 + dur * 0.25 * depth, 0.5);
    }
  }
}
