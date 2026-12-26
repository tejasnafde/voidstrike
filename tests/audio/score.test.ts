import { describe, expect, test } from 'vitest';
import { BATTLE_BARS, chord, composeBar, ENDING_BARS, MENU_BARS, nearest, tierOf, voiceLead, type Note, type Theme, type Tier } from '../../src/audio/score';

const DRUMS = new Set(['taiko', 'tom', 'boom', 'snare', 'metal', 'shaker', 'crash', 'riser']);
const TIERS: readonly Tier[] = [0, 1, 2, 3];
const bars = (theme: Theme, count: number, tier: Tier = 0): Note[][] => Array.from({ length: count }, (_, b) => composeBar(theme, b, { tier, from: tier }));

test('chord names', () => {
  expect(chord('Dm')).toEqual({ bass: 2, tones: [2, 5, 9] });
  expect(chord('F/C')).toEqual({ bass: 0, tones: [5, 9, 0] });
  expect(chord('Bbmaj7').tones).toEqual([10, 2, 5, 9]);
  expect(() => chord('H')).toThrow();
  expect(nearest(0, 62)).toBe(60);
  expect(nearest(9, 62)).toBe(57);
});

test('voices move by small steps and cover the chord', () => {
  let v = [50, 57, 62, 65];
  for (const name of ['Bb', 'Gm', 'Eb', 'A', 'Dm']) {
    const next = voiceLead(v, chord(name));
    next.forEach((m, i) => expect(Math.abs(m - v[i]!)).toBeLessThanOrEqual(6));
    expect(new Set(next.map((m) => m % 12)).size).toBe(3);
    v = next;
  }
});

describe('every bar', () => {
  const all: [string, Note[][]][] = [
    ['menu', bars('menu', MENU_BARS * 2)],
    ...TIERS.map((t): [string, Note[][]] => [`battle ${t}`, bars('battle', BATTLE_BARS * 2, t)]),
    ['victory', bars('victory', ENDING_BARS)],
    ['defeat', bars('defeat', ENDING_BARS)],
  ];
  test.each(all)('%s: notes are playable', (_, list) => {
    for (const bar of list) {
      for (const n of bar) {
        expect(n.at).toBeGreaterThanOrEqual(0);
        expect(n.at).toBeLessThan(4);
        expect(n.beats).toBeGreaterThan(0);
        expect(n.vel).toBeGreaterThan(0);
        expect(n.vel).toBeLessThanOrEqual(1);
        if (!DRUMS.has(n.inst)) {
          expect(n.midi).toBeGreaterThanOrEqual(26);
          expect(n.midi).toBeLessThanOrEqual(96);
        }
      }
    }
  });

  test('is the same every time it is asked for', () => {
    expect(composeBar('battle', 13, { tier: 2, from: 2 })).toEqual(composeBar('battle', 13, { tier: 2, from: 2 }));
  });
});

describe('the battle score', () => {
  test('gets busier and louder with every tier', () => {
    const energy = TIERS.map((t) => bars('battle', 8, t).flat().reduce((sum, n) => sum + n.vel, 0));
    for (let i = 1; i < 4; i++) expect(energy[i]!).toBeGreaterThan(energy[i - 1]! * 1.15);
  });

  test('is not a drone: harmony, melody and orchestration change', () => {
    const list = bars('battle', BATTLE_BARS, 2);
    const roots = new Set(list.map((b) => b.find((n) => n.inst === 'bass')!.midi % 12));
    expect(roots.size).toBeGreaterThanOrEqual(6);
    const tune = new Set(list.flatMap((b) => b.filter((n) => n.inst === 'brass').map((n) => n.midi)));
    expect(tune.size).toBeGreaterThanOrEqual(10);
    // The second time round is scored differently.
    expect(composeBar('battle', BATTLE_BARS, { tier: 2, from: 2 })).not.toEqual(composeBar('battle', 0, { tier: 2, from: 2 }));
  });

  test('a jump in intensity lands with a hit', () => {
    const has = (from: Tier): boolean => composeBar('battle', 2, { tier: 2, from }).some((n) => n.inst === 'crash');
    expect(has(0)).toBe(true);
    expect(has(2)).toBe(false);
  });

  test('tiers do not flicker around a threshold', () => {
    let t: Tier = 0;
    let changes = 0;
    for (const v of [0.23, 0.25, 0.22, 0.25, 0.2, 0.26, 0.21]) {
      const next = tierOf(v, t);
      if (next !== t) changes++;
      t = next;
    }
    expect(changes).toBe(1);
    expect(tierOf(1, 0)).toBe(3);
    expect(tierOf(0, 3)).toBe(0);
  });
});
