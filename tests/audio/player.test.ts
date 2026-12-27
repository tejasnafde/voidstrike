import { beforeAll, describe, expect, test } from 'vitest';
import { largestStep, measure } from '../../src/audio/analysis';
import { renderMusic, STATES, type Step } from '../../src/audio/check';
import { INSTRUMENTS, RENDER_ORDER, renderInstrument, type SampleSet } from '../../src/audio/instruments';
import { MusicPlayer } from '../../src/audio/player';
import { TEMPO } from '../../src/audio/score';
import { Buffer, installOffline, Offline } from './offline';

beforeAll(installOffline);

const RATE = 16000;
const SIXTEENTH = 60 / TEMPO / 4;

/** Plain tones in place of the real instruments, which take many seconds to render. */
function stubs(): SampleSet {
  const set: SampleSet = new Map();
  for (const inst of RENDER_ORDER) {
    const v = INSTRUMENTS[inst];
    const seconds = v.loop ? 1 : 0.2;
    set.set(inst, v.roots.map((root) => {
      const b = new Buffer({ length: RATE * seconds, numberOfChannels: 2, sampleRate: RATE });
      // Whole cycles, so a loop closes and a hit starts and ends at zero.
      const cycles = v.pitched ? 200 : 20;
      for (const d of b.data) for (let i = 0; i < d.length; i++) d[i] = 0.3 * Math.sin((2 * Math.PI * cycles * i) / d.length) * (v.loop ? 1 : 1 - i / d.length);
      return { buffer: b as unknown as AudioBuffer, root };
    }));
  }
  return set;
}

/** Start times of every note, by the length of its buffer: hits and arps are 0.2 s, loops 1 s. */
function starts(steps: readonly Step[], seconds: number): { hits: number[]; all: number[] } {
  const ctx = new Offline(2, RATE, RATE);
  const hits: number[] = [];
  const all: number[] = [];
  const make = ctx.createBufferSource.bind(ctx);
  ctx.createBufferSource = () => {
    const src = make();
    const start = src.start.bind(src);
    src.start = (at = 0, offset = 0) => {
      all.push(at);
      if (src.buffer!.duration < 0.5 && !offset) hits.push(at);
      start(at, offset);
    };
    return src;
  };
  const player = new MusicPlayer(ctx as unknown as BaseAudioContext, ctx.destination as unknown as AudioNode, stubs());
  for (let t = 0; t < seconds; t += 0.1) {
    ctx.currentTime = t;
    const [, theme, heat] = steps.filter(([at]) => at <= t).at(-1)!;
    player.play(theme, t);
    player.intensity = heat;
    player.schedule(t + 0.35);
  }
  return { hits, all };
}

test('one clock: no state change moves the beat', () => {
  const { hits } = starts([[0, 'menu', 0], [4, 'battle', 0.1], [9, 'battle', 0.95], [14, 'battle', 0.4], [18, 'menu', 0], [22, 'battle', 0.6], [27, 'victory', 0]], 45);
  expect(hits.length).toBeGreaterThan(200);
  for (const at of hits) {
    const steps = (at - 0.05) / SIXTEENTH;
    // The entrance swell starts between the lines on purpose, but it is never a hit from its first sample.
    expect(Math.abs(steps - Math.round(steps)), `note at ${at}`).toBeLessThan(1e-3);
  }
});

test('a stalled tab does not play the missed notes in one heap', () => {
  const ctx = new Offline(2, RATE, RATE);
  const player = new MusicPlayer(ctx as unknown as BaseAudioContext, ctx.destination as unknown as AudioNode, stubs());
  player.play('battle', 0);
  player.intensity = 1;
  player.schedule(0.35);
  let made = 0;
  const make = ctx.createBufferSource.bind(ctx);
  ctx.createBufferSource = () => (made++, make());
  ctx.currentTime = 20;
  player.schedule(20.35);
  expect(made).toBeGreaterThan(0);
  expect(made).toBeLessThan(40);
});

describe('rendered', () => {
  test('a sweep through every state has no silence, no clipping and no click', async () => {
    const steps: Step[] = [[0, 'menu', 0], [2, 'battle', 0.1], [4, 'battle', 0.95], [6, 'battle', 0.1], [8, 'menu', 0]];
    const b = await renderMusic({ seconds: 10, steps, samples: stubs(), sampleRate: RATE });
    const m = measure(b);
    expect(m.peak).toBeLessThan(0.97);
    for (const slice of m.shape) expect(slice).toBeGreaterThan(-50);
    // The steepest slope of the test tones themselves is far below a click of this size.
    expect(largestStep(b)).toBeLessThan(0.35);
  }, 30000);

  test('hits decay and loops close', async () => {
    const [kick] = await renderInstrument('kick');
    expect(measure(kick!.buffer).shape[7]!).toBeLessThan(-40);
    const [low] = await renderInstrument('drone');
    const d = low!.buffer.getChannelData(0);
    const steady = largestStep(low!.buffer);
    expect(Math.abs(d[0]! - d[d.length - 1]!)).toBeLessThanOrEqual(steady * 1.5);
  }, 30000);
});

/** The numbers in docs/audio/SOUNDTRACK.md. About a minute, so only on request: AUDIO_LEVELS=1 npm test -- tests/audio/player.test.ts */
test.runIf((globalThis as { process?: { env: Record<string, string> } }).process?.env.AUDIO_LEVELS)('levels of every state', async () => {
  const samples: SampleSet = new Map();
  for (const inst of RENDER_ORDER) samples.set(inst, await renderInstrument(inst));
  const rms: number[] = [];
  for (const s of Object.values(STATES)) {
    const m = measure(await renderMusic({ seconds: 10, steps: [[0, s.theme, s.intensity]], samples, sampleRate: 22050 }));
    console.log(s.label, JSON.stringify(m));
    expect(m.peak).toBeLessThan(0.8);
    rms.push(m.rmsDb);
  }
  for (let i = 2; i < rms.length; i++) expect(rms[i]!).toBeGreaterThan(rms[i - 1]! + 1);
}, 300000);
