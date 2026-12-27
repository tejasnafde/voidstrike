// The score itself: harmony, melody and rhythm as data, turned into notes one bar
// at a time. Pure, so the music can be tested without a speaker.
//
// D minor with the raised sixth of the Dorian mode, 104 bpm throughout. Menu,
// cruise and combat are one piece on one clock: they share the chords, the theme
// and the bar count, and differ only in who plays. The menu feels like 52 bpm
// because nothing in it moves faster than a half note.
//
// Chords last two bars (a "cell"), eight cells to a section, two sections to the
// form. docs/audio/SOUNDTRACK.md explains how to change it.

import { makeRng } from './synth';

export type Instrument =
  | 'pad' | 'drone' | 'air' | 'lead' | 'ping' | 'arp' | 'pulse' | 'brass'
  | 'kick' | 'boom' | 'tom' | 'crack' | 'tick' | 'impact' | 'swell';

export interface Note {
  inst: Instrument;
  /** In beats from the start of the bar. */
  at: number;
  /** Ignored by the drums. */
  beats: number;
  /** Ignored by the drums. */
  midi: number;
  /** 0..1 */
  vel: number;
  /** Fades in as the intensity climbs past this value. */
  from?: number;
  /** Fades out as the intensity climbs past this value. */
  until?: number;
  /** Brass only: opens slowly over most of the note. */
  swell?: boolean;
}

export type Theme = 'menu' | 'battle' | 'victory' | 'defeat';
/** 0 cruise, 1 low, 2 medium, 3 high. */
export type Tier = 0 | 1 | 2 | 3;

export const TEMPO = 104;
export const BEATS = 4;

/** Where each combat level starts to be heard. */
export const LOW = 0.2;
export const MEDIUM = 0.42;
export const HIGH = 0.68;
/** How much further the intensity must climb until a layer is at full level. */
const FADE = 0.12;

/** How present a note is at this intensity, 0..1. */
export function presence(n: Note, intensity: number): number {
  const ramp = (from: number): number => {
    const x = Math.max(0, Math.min(1, (intensity - from) / FADE));
    return x * x * (3 - 2 * x);
  };
  return (n.from === undefined ? 1 : ramp(n.from)) * (n.until === undefined ? 1 : 1 - ramp(n.until));
}

/** The combat level as a word: for the entrance hits and the soundboard. The layers fade by presence(). */
export function tierOf(intensity: number, was: Tier): Tier {
  // Each step down sits lower than the step up, so a level is not announced twice.
  const up = [LOW, MEDIUM, HIGH].map((v) => v + FADE / 3);
  let t = was;
  while (t < 3 && intensity >= up[t]!) t = (t + 1) as Tier;
  while (t > 0 && intensity < up[t - 1]! - 0.09) t = (t - 1) as Tier;
  return t;
}

interface Chord {
  bass: number;
  /** Pitch classes, root first. */
  tones: readonly number[];
}

const NOTE: Record<string, number> = { C: 0, 'C#': 1, Db: 1, D: 2, Eb: 3, E: 4, F: 5, 'F#': 6, Gb: 6, G: 7, Ab: 8, A: 9, Bb: 10, B: 11 };
const QUALITY: Record<string, readonly number[]> = {
  '': [0, 4, 7], m: [0, 3, 7], m7: [0, 3, 7, 10], m9: [0, 3, 7, 14], maj7: [0, 4, 7, 11], sus2: [0, 2, 7], sus: [0, 5, 7], add9: [0, 4, 7, 14],
};

/** "Bbmaj7", "G/D", "Asus". */
export function chord(name: string): Chord {
  const [head = '', bass] = name.split('/');
  const m = /^([A-G](?:#|b)?)(.*)$/.exec(head);
  const root = NOTE[m?.[1] ?? ''];
  const quality = QUALITY[m?.[2] ?? '-'];
  const low = NOTE[bass ?? m?.[1] ?? ''];
  if (root === undefined || !quality || low === undefined) throw new Error(`Unknown chord ${name}`);
  return { bass: low, tones: quality.map((q) => (root + q) % 12) };
}

/** The octave of a pitch class nearest to a given note. */
export const nearest = (pc: number, to: number): number => to + ((((pc - to) % 12) + 18) % 12) - 6;

/** Moves each voice to a close chord tone and keeps all chord tones covered. */
export function voiceLead(from: readonly number[], c: Chord): number[] {
  const left = new Set(c.tones);
  const out: number[] = [];
  for (const voice of from) {
    const choices = [...(left.size ? left : c.tones)].map((pc) => nearest(pc, voice));
    const best = choices.reduce((a, b) => (Math.abs(b - voice) < Math.abs(a - voice) ? b : a));
    left.delete(((best % 12) + 12) % 12);
    out.push(best);
  }
  return out;
}

type Line = readonly (readonly [at: number, beats: number, midi: number])[];

interface Section {
  /** One entry per cell. */
  chords: readonly string[];
  /** One entry per cell, in beats from its start. */
  tune: readonly Line[];
}

const CELL_BARS = 2;
const CELL = CELL_BARS * BEATS;
const SECTION_BARS = 8 * CELL_BARS;

// The call falls (E D A) and is answered by three notes that hang on B, the one
// that does not belong to plain D minor. Everything else grows out of that.
const CALL: Section = {
  chords: ['Dsus2', 'Dm7', 'G/D', 'Bbmaj7', 'Dsus2', 'Am7', 'Gm9', 'Asus'],
  tune: [
    [[0, 3, 76], [3, 1, 74], [4, 4, 69]],
    [[4, 3, 69], [7, 1, 72]],
    [[0, 7, 71]],
    [[4, 4, 69]],
    [[0, 3, 76], [3, 1, 74], [4, 4, 69]],
    [[4, 3, 67], [7, 1, 69]],
    [[0, 5, 70], [5, 3, 69]],
    [[0, 7, 64]],
  ],
};
const ANSWER: Section = {
  chords: ['Bbmaj7', 'Csus2', 'Dm7', 'Am7/C', 'Bbmaj7', 'Gm9', 'Ebmaj7', 'Asus'],
  tune: [
    [[0, 3, 77], [3, 1, 76], [4, 4, 72]],
    [[4, 3, 72], [7, 1, 76]],
    [[0, 7, 74]],
    [[4, 4, 67]],
    [[0, 3, 81], [3, 1, 79], [4, 4, 74]],
    [[4, 3, 74], [7, 1, 77]],
    [[0, 5, 79], [5, 3, 75]],
    [[0, 7, 76]],
  ],
};
const FORM: readonly Section[] = [CALL, ANSWER];
export const FORM_BARS = FORM.length * SECTION_BARS;

/** Replays the voice leading from the start of the section, so any bar can be written on its own. */
function voicing(chords: readonly string[], cell: number): number[] {
  let v = [50, 57, 62, 64];
  for (let k = 0; k <= cell; k++) v = voiceLead(v, chord(chords[k]!));
  return v;
}

type Add = (inst: Instrument, at: number, beats: number, midi: number, vel: number, more?: Pick<Note, 'from' | 'until' | 'swell'>) => void;

function sheet(): { out: Note[]; add: Add } {
  const out: Note[] = [];
  return { out, add: (inst, at, beats, midi, vel, more) => void out.push({ inst, at, beats, midi, vel: Math.max(0.03, Math.min(1, vel)), ...more }) };
}

/** Every layer of the bar, whatever the intensity: the player asks presence() when each note is due. */
export function composeBar(theme: Theme, bar: number): Note[] {
  if (theme === 'victory' || theme === 'defeat') return endingBar(theme, bar);
  const { out, add } = sheet();
  const index = Math.floor(bar / SECTION_BARS) % FORM.length;
  const pass = Math.floor(bar / FORM_BARS);
  const cell = Math.floor(bar / CELL_BARS) % 8;
  const second = bar % CELL_BARS === 1;
  const section = FORM[index]!;
  const c = chord(section.chords[cell]!);
  const here: Place = {
    add, c, cell, second, pass, index,
    voices: voicing(section.chords, cell),
    // The part of the tune that starts in this bar.
    tune: section.tune[cell]!.filter(([t]) => t >= BEATS === second).map(([t, b, m]) => [t % BEATS, b, m] as const),
    rng: makeRng(bar * 7919 + 3),
    bar,
  };
  space(here, theme === 'menu');
  if (theme === 'battle') {
    machine(here);
    drums(here);
    horns(here);
  }
  return out;
}

interface Place {
  add: Add;
  c: Chord;
  cell: number;
  second: boolean;
  pass: number;
  index: number;
  voices: readonly number[];
  tune: Line;
  rng: () => number;
  bar: number;
}

/** Pads, drone, theme and distant signals: the whole menu, and the bed under a match. */
function space({ add, c, cell, second, pass, index, voices, tune, rng, bar }: Place, menu: boolean): void {
  if (!second) {
    voices.forEach((m, k) => add('pad', 0, CELL, m, (menu ? 0.62 : 0.5) - k * 0.03));
    // An open fifth far above, on every other chord.
    if (cell % 2 === 0) for (const m of [voices[1]! + 24, voices[3]! + 24]) add('air', 2, CELL - 2, m, menu ? 0.4 : 0.32, { until: HIGH });
    add('drone', 0, CELL, nearest(c.bass, 31), menu ? 0.6 : 0.5);
  }
  // The theme leaves whole passes to the pads, so it stays something to wait for.
  const speaks = menu ? pass % 2 === 0 || index === 0 : index === 0 || pass % 2 === 1;
  if (speaks) for (const [t, b, m] of tune) add('lead', t, b, m, menu ? 0.62 : 0.5, menu ? {} : { until: MEDIUM });
  // A far-off beacon: two short pips, never in the same place twice running.
  if (bar % 4 === 3) {
    const t = 1 + Math.floor(rng() * 4) / 2;
    const m = nearest(c.tones[rng() < 0.5 ? 0 : c.tones.length - 1]!, 91);
    add('ping', t, 0.5, m, 0.42, { until: MEDIUM });
    add('ping', t + 0.5, 0.5, m, 0.24, { until: MEDIUM });
  }
}

/** The sequencer and the bass under it. */
function machine({ add, c, second, voices, index, rng }: Place): void {
  const human = (v: number): number => v * (0.94 + rng() * 0.12);
  // Four chord notes and their octaves; the order never changes, the chord does.
  const ladder = [...voices].sort((a, b) => a - b);
  const steps = second ? [0, 2, 1, 3, 4, 2, 3, 1, 0, 2, 1, 3, 5, 4, 3, 2] : [0, 2, 1, 3, 4, 2, 3, 1, 0, 2, 4, 3, 5, 3, 4, 2];
  const accents = new Set([0, 3, 6, 10, 12]);
  steps.forEach((k, s) => {
    const m = ladder[k % 4]! + (k > 3 ? 12 : 0);
    add('arp', s / 4, 0.25, m, human(accents.has(s) ? 0.66 : 0.42));
    // The same figure an octave up when it gets serious.
    if (accents.has(s)) add('arp', s / 4, 0.25, m + 12, human(0.44), { from: MEDIUM });
  });
  const low = nearest(c.bass, 38);
  // It leaves the first sixteenth of every beat to the kick, which gives the pump.
  for (let s = 0; s < 16; s++) {
    if (s % 4 === 0) continue;
    const off = s % 4 === 2;
    const top = index === 1 && s === 14 ? 12 : 0;
    add('pulse', s / 4, 0.25, low + top, human(off ? 0.7 : 0.5), { from: off ? LOW : MEDIUM });
  }
}

function drums({ add, cell, second, rng }: Place): void {
  const human = (v: number): number => v * (0.92 + rng() * 0.16);
  const hit = (inst: Instrument, at: number, vel: number, from: number): void => add(inst, at, 1, 0, human(vel), { from });
  const last = cell === 7 && second;
  const half = cell === 3 && second;

  // Low: a slow heartbeat with a great deal of room around it.
  if (!second) hit('boom', 0, 0.8, LOW);
  hit('kick', 0, 0.86, LOW);
  hit('kick', 2.5, 0.6, LOW);
  hit('tom', second ? 3.5 : 3, 0.5, LOW);
  if (second) hit('tom', 3, 0.42, LOW);

  // Medium: the kick drives, the crack lands on three, toms roll across the beat.
  for (const t of [1, 2, 3]) hit('kick', t, 0.74, MEDIUM);
  hit('crack', 2, 0.76, MEDIUM);
  for (const [t, v] of [[0.75, 0.56], [1.5, 0.66], [2.25, 0.46], [3.75, 0.5]] as const) hit('tom', t, v, MEDIUM);
  for (let s = 0; s < 8; s++) hit('tick', s / 2, s % 2 ? 0.5 : 0.28, MEDIUM);

  // High: no gaps left.
  if (second) hit('boom', 0, 0.8, HIGH);
  for (const t of [0.5, 1.75, 3.5]) hit('kick', t, 0.6, HIGH);
  for (const [t, v] of [[0.25, 0.5], [1, 0.62], [1.25, 0.46], [2.75, 0.6], [3.25, 0.54]] as const) hit('tom', t, v, HIGH);
  for (let s = 0; s < 8; s++) hit('tick', s / 2 + 0.25, 0.34, HIGH);
  hit('crack', second ? 3.25 : 3.5, 0.44, HIGH);
  if (!second) hit('impact', 0, cell % 4 === 0 ? 0.9 : 0.6, HIGH);

  // Leading into the next phrase.
  if (last || half) {
    for (let s = 0; s < 6; s++) hit(s < 4 ? 'tom' : 'crack', 2.5 + s / 4, 0.44 + s * 0.08, MEDIUM);
    if (last) add('swell', 0, BEATS, 0, 0.5, { from: LOW });
  }
  if (cell === 0 && !second) hit('impact', 0, 0.7, LOW);
}

/** Brass-like swells. They grow from one long breath in low combat to the whole theme in high. */
function horns({ add, c, cell, second, tune }: Place): void {
  const root = nearest(c.bass, 43);
  const fifth = nearest(c.tones[2]!, root + 7);
  if (!second && cell % 2 === 1) for (const m of [root, fifth]) add('brass', 2, 5, m, 0.55, { from: LOW, swell: true });
  if (!second) {
    add('brass', 0, 7, root, 0.72, { from: MEDIUM, swell: true });
    add('brass', 0, 7, fifth, 0.6, { from: MEDIUM, swell: true });
  }
  for (const [t, b, m] of tune) {
    add('brass', t, b * 0.94, m - 12, 0.7, { from: MEDIUM });
    add('brass', t, b * 0.94, m, 0.6, { from: HIGH });
  }
  // Short stabs under the theme, off the beat.
  if (second) for (const t of [2.5, 3.25]) for (const m of [root, fifth]) add('brass', t, 0.4, m, 0.72, { from: HIGH });
}

export const ENDING_BARS = { victory: 4, defeat: 5 } as const;

// Both endings keep the key and the tempo. Victory finds the major third the rest avoids.
const VICTORY = ['Bbmaj7', 'Csus2', 'Dadd9'] as const;
const DEFEAT = ['Gm9', 'Ebmaj7', 'Dsus2'] as const;

function endingBar(theme: 'victory' | 'defeat', bar: number): Note[] {
  const { out, add } = sheet();
  if (bar > 2) return out; // The last chord rings on.
  const won = theme === 'victory';
  const names: readonly string[] = won ? VICTORY : DEFEAT;
  const c = chord(names[bar]!);
  const voices = voicing(names, bar);
  const hold = bar === 2 ? 7 : BEATS;
  const root = nearest(c.bass, 43);
  voices.forEach((m) => add('pad', 0, hold, m, won ? 0.66 : 0.56));
  add('drone', 0, hold, nearest(c.bass, 31), 0.6);
  if (won) {
    const tune: readonly Line[] = [[[0, 3, 77], [3, 1, 74]], [[0, 3, 79], [3, 1, 76]], [[0, 7, 78]]];
    for (const [t, b, m] of tune[bar]!) {
      add('brass', t, b, m - 12, 0.8);
      add('lead', t, b, m, 0.5);
    }
    for (const m of [root, nearest(c.tones[2]!, root + 7)]) add('brass', 0, hold, m, 0.7, { swell: bar < 2 });
    add('kick', 0, 1, 0, 0.9);
    if (bar < 2) for (const t of [2.5, 3, 3.5]) add('tom', t, 1, 0, 0.6);
    if (bar === 1) add('swell', 0, BEATS, 0, 0.55);
    if (bar === 2) {
      add('impact', 0, 4, 0, 0.8);
      add('air', 0, hold, voices[3]! + 24, 0.42);
    }
    if (bar !== 1) add('boom', 0, 4, 0, 0.85);
  } else {
    const tune: readonly Line[] = [[[0, 3, 74], [3, 1, 72]], [[0, 4, 67]], [[0, 7, 64]]];
    for (const [t, b, m] of tune[bar]!) add('lead', t, b, m, 0.55);
    if (bar !== 1) add('boom', 0, 4, 0, 0.7);
    if (bar === 0) add('brass', 0, 7, root, 0.5, { swell: true });
  }
  return out;
}
