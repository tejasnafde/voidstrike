// The engine of the local ship: a live patch, not a loop. Reactor hum, exhaust
// rumble, turbine whine and an afterburner, all moved by throttle, speed, boost,
// turning strain and damage, with slow random drift so it never sits still.

import type { ShipClassId, ShipState } from '../shared/types';
import { SHIP_STATS } from '../shared/ships';
import { driveCurve, noiseBuffer } from './synth';

export interface EngineParams {
  throttle: number;
  /** Speed over top cruise speed, about 0..2. */
  speed: number;
  boost: boolean;
  /** Turning effort, 0..1. */
  strain: number;
  /** Hull damage, 0..1. */
  damage: number;
  running: boolean;
  cls: ShipClassId;
}

export function engineParams(ship: ShipState): EngineParams {
  const stats = SHIP_STATS[ship.cls];
  const spin = ship.angVel ?? [0, 0, 0];
  return {
    throttle: ship.throttle,
    speed: Math.hypot(...ship.vel) / stats.maxSpeed,
    boost: ship.boosting,
    strain: Math.min(1, Math.hypot(spin[0] / stats.pitchRate, spin[1] / stats.yawRate, (0.4 * spin[2]) / stats.rollRate)),
    damage: 1 - ship.hull / Math.max(1, ship.hullMax),
    running: ship.alive,
    cls: ship.cls,
  };
}

const PITCH: Record<ShipClassId, number> = { interceptor: 1.24, fighter: 1, bomber: 0.74 };

export class Engine {
  private readonly out: GainNode;
  private readonly hum: OscillatorNode[] = [];
  private readonly humTone: BiquadFilterNode;
  private readonly humGain: GainNode;
  private readonly rumbleTone: BiquadFilterNode;
  private readonly rumbleGain: GainNode;
  private readonly whine: OscillatorNode;
  private readonly whineMod: OscillatorNode;
  private readonly whineGain: GainNode;
  private readonly airTone: BiquadFilterNode;
  private readonly airGain: GainNode;
  private readonly burnTone: BiquadFilterNode;
  private readonly burnGain: GainNode;
  private readonly flutter: GainNode;
  private readonly sources: AudioScheduledSourceNode[] = [];

  constructor(private readonly ctx: BaseAudioContext, to: AudioNode) {
    this.out = this.gain(0, to);
    const body = ctx.createWaveShaper();
    body.curve = driveCurve(1.6);
    body.oversample = '2x';
    body.connect(this.out);

    this.humGain = this.gain(0.3, body);
    this.humTone = this.filter('lowpass', 260, 2.2, this.humGain);
    // Two close saws beat against each other, a third sits an octave down.
    for (const [ratio, cents, level, pan] of [[1, -7, 0.5, -0.5], [1.004, 8, 0.5, 0.5], [0.5, 0, 0.7, 0], [2.997, 3, 0.12, 0.2]] as const) {
      const osc = this.osc('sawtooth', 50 * ratio);
      osc.detune.value = cents;
      const p = ctx.createStereoPanner();
      p.pan.value = pan;
      osc.connect(this.gain(level, p));
      p.connect(this.humTone);
      this.hum.push(osc);
    }

    this.rumbleGain = this.gain(0.3, body);
    this.rumbleTone = this.filter('lowpass', 160, 1.2, this.rumbleGain);
    this.loop('brown', 0.8).connect(this.rumbleTone);

    this.whineGain = this.gain(0.02, this.out);
    this.whine = this.osc('sine', 700);
    this.whineMod = this.osc('sine', 1059);
    this.whineMod.connect(this.gain(260, this.whine.frequency));
    this.whine.connect(this.whineGain);

    this.airGain = this.gain(0.05, this.out);
    this.airTone = this.filter('bandpass', 700, 0.6, this.airGain);
    this.loop('pink', 1).connect(this.airTone);

    this.burnGain = this.gain(0, this.out);
    const burnDrive = ctx.createWaveShaper();
    burnDrive.curve = driveCurve(4);
    burnDrive.oversample = '2x';
    burnDrive.connect(this.burnGain);
    this.burnTone = this.filter('lowpass', 900, 1.1, burnDrive);
    this.loop('brown', 1.3).connect(this.burnTone);
    this.loop('pink', 0.45).connect(this.gain(0.6, this.burnTone));

    // Noise played hundreds of times too slowly is a smooth random wander.
    const drift = this.loop('pink', 0.0016);
    drift.connect(this.gain(30, this.humTone.detune));
    for (const o of this.hum) drift.connect(this.gain(26, o.detune));
    drift.connect(this.gain(0.12, this.humGain.gain));
    const churn = this.loop('brown', 0.02);
    churn.connect(this.gain(0.3, this.rumbleGain.gain));
    this.flutter = this.gain(0, this.out.gain);
    this.loop('brown', 0.035).connect(this.flutter);
    for (const s of this.sources) s.start();
  }

  private gain(value: number, to: AudioNode | AudioParam): GainNode {
    const g = this.ctx.createGain();
    g.gain.value = value;
    if (to instanceof AudioParam) g.connect(to);
    else g.connect(to);
    return g;
  }

  private filter(type: BiquadFilterType, f: number, q: number, to: AudioNode): BiquadFilterNode {
    const n = this.ctx.createBiquadFilter();
    n.type = type;
    n.frequency.value = f;
    n.Q.value = q;
    n.connect(to);
    return n;
  }

  private osc(type: OscillatorType, f: number): OscillatorNode {
    const o = this.ctx.createOscillator();
    o.type = type;
    o.frequency.value = f;
    this.sources.push(o);
    return o;
  }

  private loop(color: 'pink' | 'brown', rate: number): AudioBufferSourceNode {
    const s = this.ctx.createBufferSource();
    s.buffer = noiseBuffer(color, this.ctx.sampleRate);
    s.loop = true;
    s.playbackRate.value = rate;
    this.sources.push(s);
    return s;
  }

  /** at lets offline renders write a whole flight ahead of time. */
  set(e: EngineParams, at = this.ctx.currentTime): void {
    const go = (p: AudioParam, v: number, tau: number): void => void p.setTargetAtTime(v, at, tau);
    const size = PITCH[e.cls];
    const power = Math.min(1, 0.25 + 0.55 * e.throttle + 0.2 * Math.min(1, e.speed));
    const boost = e.boost ? 1 : 0;
    // The reactor answers faster than the hull picks up speed; that lag is the sense of mass.
    const f = size * (40 + 34 * e.throttle + 16 * Math.min(1.6, e.speed) + 9 * boost) * (1 - 0.05 * e.strain);
    [1, 1.004, 0.5, 2.997].forEach((r, i) => go(this.hum[i]!.frequency, f * r, 0.16));
    go(this.humTone.frequency, 210 + 900 * power ** 2 + 600 * e.strain * power + 900 * boost, 0.12);
    go(this.humGain.gain, 0.22 + 0.2 * power + 0.12 * e.strain, 0.1);
    go(this.rumbleTone.frequency, size * (90 + 190 * power + 160 * boost), 0.2);
    go(this.rumbleGain.gain, 0.12 + 0.2 * power + 0.16 * boost, 0.15);
    const whine = size * (520 + 620 * e.throttle + 260 * Math.min(1.8, e.speed));
    go(this.whine.frequency, whine, 0.3);
    go(this.whineMod.frequency, whine * 1.513, 0.3);
    go(this.whineGain.gain, 0.02 + 0.05 * power + 0.04 * e.strain, 0.2);
    go(this.airTone.frequency, 380 + 900 * Math.min(1.8, e.speed) + 500 * e.strain, 0.2);
    go(this.airGain.gain, 0.08 + 0.4 * Math.min(1.8, e.speed) ** 2 + 0.3 * e.strain * e.speed, 0.15);
    go(this.burnTone.frequency, e.boost ? 2100 : 500, e.boost ? 0.08 : 0.3);
    go(this.burnGain.gain, 0.42 * boost, e.boost ? 0.05 : 0.22);
    // Below half hull the engine starts to stumble.
    go(this.flutter.gain, e.running ? 0.17 * Math.max(0, e.damage - 0.5) : 0, 0.2);
    go(this.out.gain, e.running ? 0.1 : 0, e.running ? 0.35 : 0.12);
  }

  stop(): void {
    for (const s of this.sources) s.stop();
    this.out.disconnect();
  }
}
