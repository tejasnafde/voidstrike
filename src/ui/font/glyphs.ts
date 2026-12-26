// Letter skeletons for the Voidstrike typeface: painted hull lettering, square
// and upright, with cut corners. A skeleton has no thickness; build.ts gives it a
// stroke, so every weight comes from this one table.
//
// Path tokens are "<x><level><cut>":
//   x      0 is the left stem, 1 the right stem, fractions in between
//   level  b baseline, c cap height, x x-height, m middle of the capitals,
//          h middle of the small letters, d descender, or @n for a share of cap height
//   cut    * cuts the corner, + cuts it deeper
//   z      closes the path
// A "/" token pair draws a diagonal with ends cut level, as in "/0b 1c".

export interface GlyphDef {
  /** Outer width of the letter at normal width, in font units. */
  w: number;
  d: string;
  /** Less space at the sides, for letters that lean away from their edges. */
  tight?: boolean;
}

const N = 520; // figures share one width, so counters and clocks do not jitter

export const GLYPHS: Readonly<Record<string, GlyphDef>> = {
  A: { w: 560, d: '0b 0c+ 1c+ 1b; 0@.36 1@.36' },
  B: { w: 550, d: '0b 0c .93c* .93m* 0m; .3m 1m* 1b* 0b' },
  C: { w: 530, d: '1@.74 1c* 0c* 0b* 1b* 1@.26' },
  D: { w: 560, d: '0b 0c 1c+ 1b+ z' },
  E: { w: 480, d: '1c 0c 0b 1b; 0m .86m' },
  F: { w: 465, d: '1c 0c 0b; 0@.47 .86@.47' },
  G: { w: 550, d: '1@.8 1c* 0c* 0b* 1b* 1@.42 .54@.42' },
  H: { w: 565, d: '0b 0c; 1b 1c; 0m 1m' },
  I: { w: 0, d: '0b 0c' },
  J: { w: 490, d: '1c 1b* 0b* 0@.3' },
  K: { w: 555, d: '0b 0c; /.13@.42 1c; /.26@.48 1b' },
  L: { w: 460, d: '0c 0b 1b' },
  M: { w: 690, d: '0b 0c; 1b 1c; /0c .5@.26; /1c .5@.26' },
  N: { w: 580, d: '0b 0c; 1b 1c; /0c 1b' },
  O: { w: 560, d: '0b* 0c* 1c* 1b* z' },
  P: { w: 535, d: '0b 0c 1c* 1@.41* 0@.41' },
  Q: { w: 560, d: '0b* 0c* 1c* 1b* z; /.58@.3 1.02b' },
  R: { w: 550, d: '0b 0c 1c* 1@.43* 0@.43; /.46@.43 1b' },
  S: { w: 535, d: '1@.84 1c* 0c* 0m* 1m* 1b* 0b* 0@.16' },
  T: { w: 510, d: '0c 1c; .5c .5b', tight: true },
  U: { w: 560, d: '0c 0b* 1b* 1c' },
  V: { w: 570, d: '/0c .5b; /1c .5b', tight: true },
  W: { w: 800, d: '/0c .27b; /.5c .27b; /.5c .73b; /1c .73b', tight: true },
  X: { w: 560, d: '/0c 1b; /1c 0b', tight: true },
  Y: { w: 550, d: '/0c .5@.4; /1c .5@.4; .5@.5 .5b', tight: true },
  Z: { w: 520, d: '0c 1c; 0b 1b; /1c 0b' },

  a: { w: 470, d: '.04x 1x* 1b; 1h 0h* 0b* 1b' },
  b: { w: 490, d: '0c 0b 1b* 1x* 0x' },
  c: { w: 450, d: '1@.58 1x* 0x* 0b* 1b* 1@.13' },
  d: { w: 490, d: '1c 1b 0b* 0x* 1x' },
  e: { w: 480, d: '0h 1h 1x* 0x* 0b* .96b' },
  f: { w: 330, d: '1c .26c* .26b; -.1x 1x', tight: true },
  g: { w: 490, d: '1b 0b* 0x* 1x 1d* .06d' },
  h: { w: 490, d: '0c 0b; 0x 1x* 1b' },
  i: { w: 0, d: '0x 0b; .0@.93 0c' },
  j: { w: 170, d: '1x 1d* 0d; 1@.93 1c', tight: true },
  k: { w: 470, d: '0b 0c; /.13@.28 1x; /.4@.38 1b' },
  l: { w: 200, d: '0c 0b* 1b', tight: true },
  m: { w: 730, d: '0b 0x 1x* 1b; .5x .5b' },
  n: { w: 490, d: '0b 0x 1x* 1b' },
  o: { w: 490, d: '0b* 0x* 1x* 1b* z' },
  p: { w: 490, d: '0d 0x 1x* 1b* 0b' },
  q: { w: 490, d: '1d 1x 0x* 0b* 1b' },
  r: { w: 340, d: '0b 0x 1x', tight: true },
  s: { w: 440, d: '1x 0x* 0h* 1h* 1b* 0b' },
  t: { w: 335, d: '.26@.92 .26b* 1b; -.1x 1x', tight: true },
  u: { w: 490, d: '0x 0b* 1b 1x' },
  v: { w: 480, d: '/0x .5b; /1x .5b', tight: true },
  w: { w: 690, d: '/0x .27b; /.5x .27b; /.5x .73b; /1x .73b', tight: true },
  x: { w: 470, d: '/0x 1b; /1x 0b', tight: true },
  y: { w: 490, d: '0x 0b* 1b; 1x 1d* .06d' },
  z: { w: 440, d: '0x 1x; 0b 1b; /1x 0b' },

  '0': { w: N, d: '0b* 0c* 1c* 1b* z' },
  '1': { w: N, d: '.12c .56c .56b; .12b 1b' },
  '2': { w: N, d: '0@.74 0c* 1c* 1m* 0m* 0b 1b' },
  '3': { w: N, d: '0c 1c* 1m* .22m; .6m 1m* 1b* 0b' },
  '4': { w: N, d: '0c 0@.32 1@.32; .74@.62 .74b' },
  '5': { w: N, d: '1c 0c 0@.57 1@.57* 1b* 0b' },
  '6': { w: N, d: '1c 0c* 0b* 1b* 1@.56* 0@.56' },
  '7': { w: N, d: '0c 1c; /1c .3b' },
  '8': { w: N, d: '0b* 0m* 1m* 1b* z; .04m* .04c* .96c* .96m* z' },
  '9': { w: N, d: '0b 1b* 1c* 0c* 0@.44* 1@.44' },

  '.': { w: 0, d: '0@0 0@.02' },
  ',': { w: 110, d: '/1@.12 0@-.16', tight: true },
  ':': { w: 0, d: '0@0 0@.02; 0@.56 0@.58' },
  ';': { w: 110, d: '/1@.12 0@-.16; 1@.56 1@.58', tight: true },
  '!': { w: 0, d: '0c 0@.32; 0@0 0@.02' },
  '?': { w: 450, d: '0@.76 0c* 1c* 1@.46* .45@.46 .45@.34; .45@0 .45@.02' },
  "'": { w: 0, d: '0c 0@.8' },
  '"': { w: 240, d: '0c 0@.8; 1c 1@.8' },
  '-': { w: 330, d: '0@.36 1@.36' },
  '+': { w: 450, d: '0@.4 1@.4; .5@.14 .5@.66' },
  '=': { w: 450, d: '0@.28 1@.28; 0@.54 1@.54' },
  '/': { w: 400, d: '/0@-.06 1@1.06', tight: true },
  '(': { w: 200, d: '1@1.08 0@.9 0@.06 1@-.12' },
  ')': { w: 200, d: '0@1.08 1@.9 1@.06 0@-.12' },
  '%': { w: 760, d: '0@.62* 0c* .34c* .34@.62* z; .66b* .66@.38* 1@.38* 1b* z; /.2b .8c' },
  _: { w: 480, d: '0@-.12 1@-.12' },
  '·': { w: 0, d: '0@.36 0@.38' },
  '×': { w: 420, d: '/0@.1 1@.68; /1@.1 0@.68' },
};

/** Pairs that need closing up or opening, in font units at normal width. */
export const KERN: Readonly<Record<string, number>> = {
  AT: -40, AV: -50, AY: -46, AW: -36, TA: -40, VA: -50, YA: -46, WA: -36, LT: -74, LV: -70, LY: -74, LW: -50,
  FA: -40, PA: -44, To: -62, Ta: -62, Te: -62, Tr: -50, Tu: -44, Tw: -44, Ty: -44, Va: -40, Vo: -40, Ve: -40, Ya: -56, Yo: -56, Ye: -56,
  Wa: -30, We: -30, Wo: -30, ra: -18, ro: -16, re: -16, 'r.': -60, 'y.': -30, 'T.': -70, 'V.': -70, 'Y.': -70, 'P.': -80, 'F.': -80, 'r,': -60, 'T,': -70, 'V,': -70,
  KO: -20, RT: -20, RV: -20, RY: -24, ke: -12, ko: -12, '7.': -70, OI: -4, DA: -16,
};
