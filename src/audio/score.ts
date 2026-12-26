// The score itself: harmony, melody and rhythm as data, turned into notes one bar
// at a time. Pure, so the music can be tested without a speaker.
//
// Battle: 126 bpm, D minor. A theme that climbs A D F and falls back by step, over
// i i VI VI iv iv bII V. The answer (B) lifts the same shape a minor third to F
// minor; the break (C) sits on a D pedal. Forty bars, then the orchestration turns
// over, so the second pass is not the first one again.
// Menu: 72 bpm, the same theme on piano, slowly, moving to F major and back.

import { makeRng } from './synth';

export type Instrument =
  | 'strings' | 'spicc' | 'brass' | 'choir' | 'piano' | 'pluck' | 'bass'
  | 'taiko' | 'tom' | 'boom' | 'snare' | 'metal' | 'shaker' | 'crash' | 'riser';

export interface Note {
  inst: Instrument;
  /** In beats from the start of the bar. */
  at: number;
  beats: number;
  /** Ignored by the drums. */
  midi: number;
  /** 0..1 */
  vel: number;
}

export type Theme = 'menu' | 'battle' | 'victory' | 'defeat';
/** 0 drift, 1 hunt, 2 fight, 3 climax. */
export type Tier = 0 | 1 | 2 | 3;

export const TEMPO: Record<Theme, number> = { menu: 72, battle: 126, victory: 96, defeat: 66 };
export const BEATS = 4;

interface Chord {
  bass: number;
  /** Pitch classes, root first. */
  tones: readonly number[];
}

const NOTE: Record<string, number> = { C: 0, 'C#': 1, Db: 1, D: 2, Eb: 3, E: 4, F: 5, 'F#': 6, Gb: 6, G: 7, Ab: 8, A: 9, Bb: 10, B: 11 };
const QUALITY: Record<string, readonly number[]> = {
  '': [0, 4, 7], m: [0, 3, 7], m9: [0, 3, 7, 14], maj7: [0, 4, 7, 11], sus: [0, 5, 7], add9: [0, 4, 7, 14], m7: [0, 3, 7, 10], '7': [0, 4, 7, 10],
};

/** "Bbmaj7", "F/A", "Asus". */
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
  chords: readonly string[];
  /** One entry per bar. */
  tune: readonly Line[];
  /** Quiet middle section: no full drums below the climax. */
  sparse?: boolean;
}

const THEME: readonly Line[] = [
  [[0, 1.5, 57], [1.5, 0.5, 62], [2, 2, 65]],
  [[0, 1, 64], [1, 1, 62], [2, 2, 69]],
  [[0, 3, 70], [3, 0.5, 69], [3.5, 0.5, 67]],
  [[0, 2, 65], [2, 2, 62]],
  [[0, 1.5, 67], [1.5, 0.5, 69], [2, 2, 70]],
  [[0, 2, 74], [2, 1, 72], [3, 1, 70]],
  [[0, 2, 67], [2, 1, 70], [3, 1, 75]],
  [[0, 1, 74], [1, 3, 73]],
];

const THEME_ANSWER: readonly Line[] = [
  [[0, 1.5, 62], [1.5, 0.5, 65], [2, 2, 69]],
  [[0, 1, 67], [1, 1, 65], [2, 2, 72]],
  [[0, 3, 74], [3, 0.5, 72], [3.5, 0.5, 70]],
  [[0, 2, 70], [2, 2, 67]],
  [[0, 1.5, 69], [1.5, 0.5, 70], [2, 2, 69]],
  [[0, 2, 70], [2, 1, 67], [3, 1, 63]],
  [[0, 2, 64], [2, 2, 62]],
  [[0, 2, 64], [2, 2, 61]],
];

const LIFT: readonly Line[] = [
  [[0, 1.5, 60], [1.5, 0.5, 65], [2, 2, 68]],
  [[0, 1, 65], [1, 1, 68], [2, 2, 73]],
  [[0, 3, 72], [3, 0.5, 70], [3.5, 0.5, 68]],
  [[0, 2, 67], [2, 2, 70]],
  [[0, 1.5, 68], [1.5, 0.5, 70], [2, 2, 72]],
  [[0, 2, 77], [2, 1, 75], [3, 1, 73]],
  [[0, 2, 73], [2, 1, 70], [3, 1, 77]],
  [[0, 4, 76]],
];

const BREAK: readonly Line[] = [
  [[0, 4, 69]],
  [[0, 2, 70], [2, 2, 67]],
  [[0, 4, 65]],
  [[0, 2, 64], [2, 2, 67]],
  [[0, 4, 70]],
  [[0, 2, 74], [2, 2, 70]],
  [[0, 4, 73]],
  [[0, 2, 76], [2, 2, 73]],
];

const A: Section = { chords: ['Dm', 'Dm', 'Bb', 'Bb', 'Gm', 'Gm', 'Eb', 'A'], tune: THEME };
const A2: Section = { chords: ['Dm', 'F/C', 'Bb', 'Gm', 'Dm/A', 'Eb', 'Asus', 'A'], tune: THEME_ANSWER };
const B: Section = { chords: ['Fm', 'Db', 'Ab', 'Eb', 'Fm', 'Db', 'Bbm', 'C'], tune: LIFT };
const C: Section = { chords: ['Dm', 'Eb/D', 'Bb/D', 'C/D', 'Gm/D', 'Gm/D', 'A/D', 'A'], tune: BREAK, sparse: true };
const FORM: readonly Section[] = [A, A2, B, C, B];

/** Chords change here per bar; the menu holds each one longer in time because it is slower. */
const MENU: readonly Section[] = [
  { chords: ['Dm9', 'Bbmaj7', 'F/A', 'Cadd9', 'Gm7', 'Dm/F', 'Eb', 'A'], tune: THEME.map((l, i) => (i < 7 ? l : [[0, 1, 74], [1, 3, 73]])) },
  { chords: ['Dm9', 'Bbmaj7', 'Gm7', 'Dm/A', 'Bb', 'F/A', 'Gm', 'Asus'], tune: THEME_ANSWER },
  { chords: ['F', 'C/E', 'Dm7', 'Bbmaj7', 'F/A', 'Gm7', 'Bb', 'C'], tune: [
    [[0, 1.5, 60], [1.5, 0.5, 65], [2, 2, 69]],
    [[0, 1, 67], [1, 3, 64]],
    [[0, 1.5, 65], [1.5, 0.5, 69], [2, 2, 72]],
    [[0, 2, 74], [2, 2, 70]],
    [[0, 3, 72], [3, 1, 69]],
    [[0, 2, 70], [2, 2, 67]],
    [[0, 1, 65], [1, 1, 67], [2, 2, 70]],
    [[0, 4, 67]],
  ] },
];

export const BATTLE_BARS = FORM.length * 8;
export const MENU_BARS = MENU.length * 8;

export function tierOf(intensity: number, was: Tier): Tier {
  // Each step down sits lower than the step up, so the band does not flicker.
  const up = [0.24, 0.46, 0.72];
  let t = was;
  while (t < 3 && intensity >= up[t]!) t = (t + 1) as Tier;
  while (t > 0 && intensity < up[t - 1]! - 0.09) t = (t - 1) as Tier;
  return t;
}

const at = (sections: readonly Section[], bar: number) => {
  const pass = Math.floor(bar / (sections.length * 8));
  const s = sections[Math.floor(bar / 8) % sections.length]!;
  const i = bar % 8;
  return { section: s, i, pass, index: Math.floor(bar / 8) % sections.length };
};

/** Replays the voice leading from the start of the section, so any bar can be written on its own. */
function voicing(section: Section, i: number, start: readonly number[]): number[] {
  let v = [...start];
  for (let k = 0; k <= i; k++) v = voiceLead(v, chord(section.chords[k]!));
  return v;
}

export interface BarOptions {
  tier: Tier;
  /** The tier of the bar before, to mark a jump. */
  from: Tier;
}

export function composeBar(theme: Theme, bar: number, { tier, from }: BarOptions = { tier: 0, from: 0 }): Note[] {
  if (theme === 'menu') return menuBar(bar);
  if (theme === 'battle') return battleBar(bar, tier, from);
  return endingBar(theme, bar);
}

function battleBar(bar: number, tier: Tier, from: Tier): Note[] {
  const out: Note[] = [];
  const add = (inst: Instrument, t: number, beats: number, midi: number, vel: number): void => {
    out.push({ inst, at: t, beats, midi, vel: Math.max(0.05, Math.min(1, vel)) });
  };
  const { section, i, pass, index } = at(FORM, bar);
  const c = chord(section.chords[i]!);
  const rng = makeRng(bar * 7919 + tier);
  const human = (v: number): number => v * (0.9 + rng() * 0.2);
  const low = nearest(c.bass, 38);
  const thin = !!section.sparse && tier < 3;
  const lastBar = i === 7;

  // Strings hold the harmony. They open up as the fight does.
  const chordVoices = voicing(section, i, [50, 57, 62, 65]);
  chordVoices.forEach((m) => add('strings', 0, 4, m, [0.42, 0.36, 0.34, 0.5][tier]!));
  if (tier >= 3) add('strings', 0, 4, chordVoices[3]! + 12, 0.42);

  // The low pulse.
  if (tier === 0) {
    add('bass', 0, 3, low, 0.4);
    if (i % 2 === 0) add('boom', 0, 4, 0, 0.34);
    else add('taiko', 3, 1, 0, 0.16);
  } else {
    const steps = tier === 1 ? [0, 1.5, 3] : [0, 0.75, 1.5, 2, 2.75, 3.5];
    steps.forEach((t, k) => add('bass', t, 0.55, low + (tier >= 2 && k === 3 ? 12 : 0), human(k === 0 ? 0.72 : 0.52) * (thin ? 0.75 : 1)));
  }

  // Ostinato in sixteenths grouped 3 3 2 3 3 2: always running, always leaning forward.
  if (tier >= 1) {
    const root = nearest(c.bass, 50);
    const third = nearest(c.tones[1]!, root + 4);
    const fifth = nearest(c.tones[2]!, root + 7);
    // Every second bar turns the figure over so it breathes in two-bar phrases.
    const cell = i % 2 ? [root, fifth, root + 12, third + 12, fifth, root, third, fifth] : [root, root, fifth, root, root, third, root, fifth];
    const accents = new Set([0, 3, 6, 8, 11, 14]);
    for (let s = 0; s < 16; s++) {
      const strong = accents.has(s);
      if (tier === 1 && !strong && s % 2) continue;
      if (thin && !strong) continue;
      add('spicc', s / 4, 0.25, cell[s % 8]!, human((strong ? 0.74 : 0.38) * [0, 0.8, 0.9, 1][tier]!));
      if (tier >= 2 && strong) add('spicc', s / 4, 0.25, cell[s % 8]! + 12, human(0.42 + 0.14 * (tier - 2)));
    }
  }

  // The tune. Who plays it depends on the tier and changes on the second pass.
  const tune = section.tune[i]!;
  const turned = pass % 2 === 1;
  if (tier === 0) {
    // Fragments: the theme is only hinted at, every other pair of bars.
    if (i % 4 < 2 || section.sparse) for (const [t, b, m] of tune) add(turned ? 'piano' : 'pluck', t, b, m + (turned ? 0 : 12), human(0.42));
  } else if (tier === 1) {
    if (index !== 0 || turned || i >= 4) for (const [t, b, m] of tune) add(section.sparse ? 'choir' : 'strings', t, b, m, 0.62);
    if (i % 2 === 0) for (const t of [0.5, 1.25, 2.5]) add('pluck', t, 0.5, nearest(c.tones[Math.floor(rng() * 3)]!, 79), human(0.26));
  } else {
    for (const [t, b, m] of tune) {
      add('brass', t, b, m - (turned && !section.sparse ? 12 : 0), human(tier === 3 ? 0.92 : 0.74));
      if (turned || tier === 3) add('strings', t, b, m + 12, 0.66);
      if (section.sparse) add('choir', t, b, m, 0.6);
    }
  }
  if (tier === 3) {
    // Choir on the chord, above the ostinato and below the tune.
    chordVoices.slice(1).forEach((m) => add('choir', 0, 4, m, 0.62));
    if (i % 2 === 0) for (const m of [low + 12, low + 19]) add('brass', 0, 1.4, m, 0.8);
  } else if (tier === 2 && (i === 0 || i === 4)) {
    for (const m of [low + 12, low + 19]) add('brass', 0, 1.2, m, 0.66);
  }

  // Drums.
  if (tier === 1) {
    add('taiko', 0, 1, 0, human(0.68));
    add('taiko', 2.75, 1, 0, human(0.46));
    for (let s = 0; s < 8; s++) add('shaker', s / 2, 0.25, 0, human(s % 2 ? 0.34 : 0.2));
  }
  if (tier >= 2) {
    const full = tier === 3 ? 1 : 0.84;
    if (thin) {
      add('taiko', 0, 1, 0, human(0.8));
      add('tom', 1.5, 1, 0, human(0.5));
      add('taiko', 3, 1, 0, human(0.6));
    } else {
      for (const [t, v] of [[0, 1], [0.75, 0.62], [1.5, 0.82], [2.75, 0.6], [3.5, 0.55]] as const) add('taiko', t, 1, 0, human(v * full));
      for (const t of i % 2 ? [1.25, 2.25, 3.25, 3.75] : [1.25, 2.25]) add('tom', t, 0.5, 0, human(0.5 * full));
      for (const t of [1, 3]) add('snare', t, 1, 0, human(0.72 * full));
      for (let s = 0; s < 16; s++) if (tier === 3 || s % 2 === 0) add('shaker', s / 4, 0.25, 0, human([0.42, 0.18, 0.3, 0.2][s % 4]!));
      if (tier === 3) for (const t of i % 2 ? [0.5, 2, 2.5] : [2, 3.5]) add('metal', t, 0.5, 0, human(0.42));
    }
    if (i === 0) add('crash', 0, 4, 0, 0.6 * full);
    if (i === 0 || i === 4) add('boom', 0, 4, 0, 0.7);
  }
  // Fills lead into the next section.
  if (lastBar && tier >= 1) {
    add('riser', 0, 4, 0, 0.28 + 0.14 * tier);
    if (tier >= 2) for (let s = 0; s < 6; s++) add(s < 3 ? 'tom' : 'snare', 2.5 + s / 4, 0.25, 0, human(0.45 + s * 0.08));
  }
  // A jump in tier lands with a hit, so the change feels meant.
  if (tier > from) {
    add('boom', 0, 4, 0, 0.6 + 0.12 * tier);
    if (tier >= 2) add('crash', 0, 4, 0, 0.7);
  } else if (tier < from) add('crash', 0, 4, 0, 0.28);
  return out;
}

function menuBar(bar: number): Note[] {
  const out: Note[] = [];
  const add = (inst: Instrument, t: number, beats: number, midi: number, vel: number): void => void out.push({ inst, at: t, beats, midi, vel });
  const { section, i, pass, index } = at(MENU, bar);
  const c = chord(section.chords[i]!);
  const rng = makeRng(bar * 104729 + 5);
  const human = (v: number): number => v * (0.86 + rng() * 0.28);
  const opening = pass === 0 && index === 0;
  const voices = voicing(section, i, [50, 57, 60, 65]);

  // Left hand: broken chords that never land twice in quite the same way.
  const bass = nearest(c.bass, 41);
  const ladder = [bass, bass + 7, nearest(c.tones[1]!, bass + 15), nearest(c.tones[2]!, bass + 19), nearest(c.tones[c.tones.length - 1]!, bass + 23)]
    .map((m, k) => (k === 1 && !c.tones.includes((((bass + 7) % 12) + 12) % 12) ? nearest(c.tones[0]!, bass + 8) : m));
  const order = i % 2 ? [0, 2, 3, 4, 3, 2, 1, 2] : [0, 1, 2, 3, 4, 3, 2, 3];
  order.forEach((k, s) => {
    if (s > 0 && rng() < 0.12) return;
    add('piano', s / 2, s === 0 ? 4 : 1.6, ladder[k]!, human(s === 0 ? 0.42 : 0.24));
  });

  // Right hand plays the theme; strings take it over in the second section.
  const tune = section.tune[i]!;
  if (index !== 1) for (const [t, b, m] of tune) add('piano', t, b + 0.5, m + 12, human(0.52));
  else for (const [t, b, m] of tune) add('strings', t, b, m + 12, 0.4);
  if (index === 2) for (const [t, b, m] of tune) if (b >= 1) add('strings', t, b, m, 0.34);

  if (!opening || i >= 4) voices.forEach((m) => add('strings', 0, 4, m, opening ? 0.2 : 0.28));
  if (index === 2 || (pass > 0 && i >= 4)) voices.slice(1).forEach((m) => add('choir', 0, 4, m, 0.3));
  add('bass', 0, 3.6, nearest(c.bass, 33), opening ? 0.2 : 0.32);
  // Far-off bells answer the tune in the gaps.
  if (i % 2 === 1) add('pluck', 2.5, 1.5, nearest(c.tones[2]!, 86), human(0.22));
  if (i % 4 === 3) add('pluck', 3, 1, nearest(c.tones[0]!, 84), human(0.18));
  if (i === 0 && !opening) add('boom', 0, 4, 0, 0.34);
  if (i === 7) add('riser', 0, 4, 0, 0.1);
  return out;
}

const VICTORY = ['Bb', 'C', 'D', 'D'] as const;
const DEFEAT = ['Gm/D', 'Eb/D', 'Dm', 'Dm'] as const;
export const ENDING_BARS = 4;

function endingBar(theme: 'victory' | 'defeat', bar: number): Note[] {
  if (bar >= ENDING_BARS) return [];
  const out: Note[] = [];
  const add = (inst: Instrument, t: number, beats: number, midi: number, vel: number): void => void out.push({ inst, at: t, beats, midi, vel });
  const won = theme === 'victory';
  const names: readonly string[] = won ? VICTORY : DEFEAT;
  let voices = [50, 57, 62, 65];
  for (let k = 0; k <= bar; k++) voices = voiceLead(voices, chord(names[k]!));
  const c = chord(names[bar]!);
  const low = nearest(c.bass, 38);
  if (bar === 3) return won ? [] : [{ inst: 'piano', at: 0, beats: 4, midi: 50, vel: 0.3 }];
  // The last chord rings through the empty fourth bar.
  const hold = bar === 2 ? 6 : 4;
  voices.forEach((m) => add('strings', 0, hold, m, won ? 0.62 : 0.4));
  add('bass', 0, hold, low, 0.5);
  if (won) {
    // The theme's rising call, finally in major.
    const tune: readonly Line[] = [[[0, 1.5, 62], [1.5, 0.5, 65], [2, 2, 70]], [[0, 1, 67], [1, 1, 72], [2, 2, 76]], [[0, 6, 78]]];
    for (const [t, b, m] of tune[bar]!) {
      add('brass', t, b, m - 12, 0.85);
      add('strings', t, b, m, 0.6);
    }
    voices.slice(1).forEach((m) => add('choir', 0, hold, m, 0.55));
    add('taiko', 0, 1, 0, 0.9);
    if (bar < 2) for (const t of [2, 3, 3.5]) add('taiko', t, 1, 0, 0.6);
    if (bar === 1) add('riser', 0, 4, 0, 0.45);
    if (bar === 2) {
      add('crash', 0, 4, 0, 0.8);
      add('boom', 0, 4, 0, 0.9);
    }
  } else {
    const tune: readonly Line[] = [[[0, 2, 70], [2, 2, 67]], [[0, 3, 67], [3, 1, 63]], [[0, 6, 62]]];
    for (const [t, b, m] of tune[bar]!) add('piano', t, b + 0.5, m, 0.5);
    voices.slice(1).forEach((m) => add('choir', 0, hold, m, 0.32));
    if (bar === 0 || bar === 2) add('boom', 0, 4, 0, 0.7);
  }
  return out;
}
