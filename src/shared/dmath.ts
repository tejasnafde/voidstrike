// The sim's own sin, cos, atan2, asin, acos, exp and hypot, bit-identical on every machine.
//
// JavaScript lets each engine and chip compute Math.sin and friends its own way, and
// they differ in the last bits. These use only + - * /, Math.sqrt, Math.abs and
// Math.floor, which give the same bits everywhere.
//
// Method: bring the input into a small range, then a Taylor polynomial long enough that
// the terms left out are below the rounding error. Coefficients are plain fractions.
// Do not reorder the arithmetic: that changes the last bits, and so the match.

// pi/2 and ln 2 in two parts. The high part has only 33 bits, so a whole number up to
// about a million times it is exact.
const HALF_PI_HI = 6746518852 / 4294967296;
const HALF_PI_LO = 6.077100506506192e-11;
const LN2_HI = 2977044471 / 4294967296;
const LN2_LO = 1.9082149292705877e-10;

/** sin for |x| up to pi/4. */
function sinPoly(x: number): number {
  const z = x * x;
  return x + x * z * (-1 / 6 + z * (1 / 120 + z * (-1 / 5040 + z * (1 / 362880 + z * (-1 / 39916800 + z * (1 / 6227020800 + z * (-1 / 1307674368000 + z * (1 / 355687428096000))))))));
}

/** cos for |x| up to pi/4. */
function cosPoly(x: number): number {
  const z = x * x;
  return 1 + z * (-1 / 2 + z * (1 / 24 + z * (-1 / 720 + z * (1 / 40320 + z * (-1 / 3628800 + z * (1 / 479001600 + z * (-1 / 87178291200 + z * (1 / 20922789888000))))))));
}

/** Quarter turns n are taken off first; accurate for |x| up to about 1e6. */
export function sin(x: number): number {
  const n = Math.floor(x / HALF_PI_HI + 0.5);
  const r = x - n * HALF_PI_HI - n * HALF_PI_LO;
  const q = n & 3;
  const v = q & 1 ? cosPoly(r) : sinPoly(r);
  return q & 2 ? -v : v;
}

export function cos(x: number): number {
  const n = Math.floor(x / HALF_PI_HI + 0.5);
  const r = x - n * HALF_PI_HI - n * HALF_PI_LO;
  const q = n & 3;
  const v = q & 1 ? sinPoly(r) : cosPoly(r);
  return q === 1 || q === 2 ? -v : v;
}

const TAN_PI_8 = Math.SQRT2 - 1;
const TAN_PI_16 = 0.198912367379658;
const TAN_3PI_16 = 0.6681786379192989;

/** atan for t in 0..1: measured from the nearest of 0, pi/8 and pi/4, which leaves at most tan(pi/16). */
function atanUnit(t: number): number {
  let base = 0;
  let x = t;
  if (t > TAN_3PI_16) {
    base = Math.PI / 4;
    x = (t - 1) / (t + 1);
  } else if (t > TAN_PI_16) {
    base = Math.PI / 8;
    x = (t - TAN_PI_8) / (1 + t * TAN_PI_8);
  }
  const z = x * x;
  return base + (x + x * z * (-1 / 3 + z * (1 / 5 + z * (-1 / 7 + z * (1 / 9 + z * (-1 / 11 + z * (1 / 13 + z * (-1 / 15 + z * (1 / 17 + z * (-1 / 19 + z * (1 / 21)))))))))));
}

const negative = (v: number): boolean => v < 0 || (v === 0 && 1 / v < 0);

/** Same quadrants and signed zeros as Math.atan2, for finite inputs. */
export function atan2(y: number, x: number): number {
  if (y === 0) return negative(x) ? (negative(y) ? -Math.PI : Math.PI) : y;
  const ax = Math.abs(x);
  const ay = Math.abs(y);
  let a = ay > ax ? Math.PI / 2 - atanUnit(ax / ay) : atanUnit(ay / ax);
  if (x < 0) a = Math.PI - a;
  return y < 0 ? -a : a;
}

/** NaN outside -1..1, like Math.acos: clamp first. */
export const acos = (x: number): number => atan2(Math.sqrt((1 - x) * (1 + x)), x);
export const asin = (x: number): number => atan2(x, Math.sqrt((1 - x) * (1 + x)));

/** exp(x) = 2^n * exp(r) with |r| up to ln(2)/2. The power of two is made by plain doubling or halving. */
export function exp(x: number): number {
  if (x > 709.7) return Infinity;
  if (x < -745) return 0;
  const n = Math.floor(x / LN2_HI + 0.5);
  const r = x - n * LN2_HI - n * LN2_LO;
  let v = 1 + r * (1 + r * (1 / 2 + r * (1 / 6 + r * (1 / 24 + r * (1 / 120 + r * (1 / 720 + r * (1 / 5040 + r * (1 / 40320 + r * (1 / 362880 + r * (1 / 3628800 + r * (1 / 39916800 + r * (1 / 479001600 + r * (1 / 6227020800)))))))))))));
  for (let i = n; i > 0; i--) v *= 2;
  for (let i = n; i < 0; i++) v *= 0.5;
  return v;
}

/** Math.hypot is also left to the engine by the language standard. */
export const hypot = (x: number, y: number, z = 0): number => Math.sqrt(x * x + y * y + z * z);
