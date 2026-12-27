import { describe, expect, test } from 'vitest';
import { chord, composeBar, ENDING_BARS, FORM_BARS, HIGH, LOW, MEDIUM, nearest, presence, tierOf, voiceLead, type Note, type Theme, type Tier } from '../../src/audio/score';

const DRUMS = new Set(['kick', 'boom', 'tom', 'crack', 'tick', 'impact']);
const HITS = new Set([...DRUMS, 'swell']);
const bars = (theme: Theme, count: number): Note[][] => Array.from({ length: count }, (_, b) => composeBar(theme, b));
const FORM = bars('battle', FORM_BARS).flat();
/** The notes heard at this intensity, as loud as they are heard. */
const heard = (heat: number, notes = FORM): Note[] => notes.map((n) => ({ ...n, vel: n.vel * presence(n, heat) })).filter((n) => n.vel > 0.02);
const sum = (notes: Note[], pick: (n: Note) => boolean): number => notes.filter(pick).reduce((s, n) => s + n.vel, 0);

test('chord names', () => {
  expect(chord('Dm')).toEqual({ bass: 2, tones: [2, 5, 9] });
  expect(chord('G/D')).toEqual({ bass: 2, tones: [7, 11, 2] });
  expect(chord('Bbmaj7').tones).toEqual([10, 2, 5, 9]);
  expect(chord('Dsus2').tones).toEqual([2, 4, 9]);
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
  test.each([
    ['menu', bars('menu', FORM_BARS * 2)],
    ['battle', bars('battle', FORM_BARS * 2)],
    ['victory', bars('victory', ENDING_BARS.victory)],
    ['defeat', bars('defeat', ENDING_BARS.defeat)],
  ])('%s: notes are playable', (_, list) => {
    for (const n of list.flat()) {
      expect(n.at).toBeGreaterThanOrEqual(0);
      expect(n.at).toBeLessThan(4);
      expect(n.beats).toBeGreaterThan(0);
      expect(n.vel).toBeGreaterThan(0);
      expect(n.vel).toBeLessThanOrEqual(1);
      if (HITS.has(n.inst)) continue;
      expect(n.midi, n.inst).toBeGreaterThanOrEqual(25);
      expect(n.midi, n.inst).toBeLessThanOrEqual(98);
    }
  });

  test('is the same every time it is asked for', () => {
    expect(composeBar('battle', 13)).toEqual(composeBar('battle', 13));
  });
});

describe('one piece in three states', () => {
  test('menu and match share chords, floor and theme bar for bar', () => {
    for (let b = 0; b < FORM_BARS; b++) {
      const part = (theme: Theme, inst: string) => composeBar(theme, b).filter((n) => n.inst === inst).map((n) => [n.at, n.beats, n.midi]);
      for (const inst of ['pad', 'drone']) expect(part('menu', inst)).toEqual(part('battle', inst));
      const lead = part('battle', 'lead');
      if (lead.length) expect(part('menu', 'lead')).toEqual(lead);
    }
  });

  test('the menu is slow and sparse, and has no drums', () => {
    const menu = bars('menu', FORM_BARS).flat();
    expect(menu.some((n) => HITS.has(n.inst) || n.inst === 'arp' || n.inst === 'brass')).toBe(false);
    expect(menu.length / FORM_BARS).toBeLessThan(5);
  });

  test('cruise has the sequencer in every sixteenth, but no drums, bass pulse or brass', () => {
    const cruise = heard(0.1);
    expect(new Set(cruise.map((n) => n.inst))).toEqual(new Set(['pad', 'drone', 'air', 'lead', 'ping', 'arp']));
    expect(cruise.filter((n) => n.inst === 'arp').length).toBe(FORM_BARS * 16);
  });

  test('each combat level adds drums and brass', () => {
    const levels = [0.1, 0.36, 0.6, 0.95].map((heat) => heard(heat));
    for (const [part, pick] of [['drums', (n: Note) => DRUMS.has(n.inst)], ['brass', (n: Note) => n.inst === 'brass']] as const) {
      const energy = levels.map((l) => sum(l, pick));
      expect(energy[0], part).toBe(0);
      for (let i = 1; i < 4; i++) expect(energy[i]!, `${part} ${i}`).toBeGreaterThan(energy[i - 1]! * 1.25);
    }
  });

  test('layers fade, they do not switch: a small change in intensity is a small change in level', () => {
    const total = (heat: number): number => sum(heard(heat), (n) => DRUMS.has(n.inst) || n.inst === 'brass' || n.inst === 'pulse');
    const full = total(1);
    for (let h = 0; h < 1; h += 0.01) expect(Math.abs(total(h + 0.01) - total(h)) / full).toBeLessThan(0.08);
  });
});

test('levels do not flicker around a threshold', () => {
  let t: Tier = 0;
  let changes = 0;
  for (const v of [LOW + 0.03, LOW + 0.05, LOW + 0.02, LOW + 0.05, LOW, LOW + 0.06]) {
    const next = tierOf(v, t);
    if (next !== t) changes++;
    t = next;
  }
  expect(changes).toBe(1);
  expect([0.1, 0.36, 0.6, 0.95].map((h) => tierOf(h, 0))).toEqual([0, 1, 2, 3]);
  // A level lets go a little below where it came in.
  expect(tierOf(MEDIUM, 3)).toBe(2);
  expect(tierOf(MEDIUM - 0.06, 3)).toBe(1);
  expect(tierOf(HIGH - 0.06, 3)).toBe(2);
  expect(tierOf(0, 3)).toBe(0);
});
