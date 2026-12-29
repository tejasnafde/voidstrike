// Prints a fingerprint of each Math function the sim uses, over the same 200,000 inputs.
// Run it on two machines: a function whose fingerprint differs is not computed the same on both.
// The plain arithmetic rows (+ - * / sqrt) must always match: IEEE 754 fixes those exactly.
import { createHash } from 'node:crypto';

const N = 200_000;
let seed = 42;
const next = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
const xs = Float64Array.from({ length: N }, () => (next() - 0.5) * 20);
const us = Float64Array.from({ length: N }, () => next() * 2 - 1);

const fns = {
  'arithmetic + - * /': (i) => (xs[i] * us[i] + xs[i] / (us[i] + 3)) - xs[i],
  sqrt: (i) => Math.sqrt(Math.abs(xs[i])),
  sin: (i) => Math.sin(xs[i]),
  cos: (i) => Math.cos(xs[i]),
  atan2: (i) => Math.atan2(xs[i], us[i]),
  acos: (i) => Math.acos(us[i]),
  asin: (i) => Math.asin(us[i]),
  exp: (i) => Math.exp(us[i] * 5),
  hypot: (i) => Math.hypot(xs[i], us[i], xs[(i + 1) % N]),
};

console.log(`${process.platform}-${process.arch} node ${process.version} v8 ${process.versions.v8}`);
for (const [name, f] of Object.entries(fns)) {
  const out = new Float64Array(N);
  for (let i = 0; i < N; i++) out[i] = f(i);
  console.log(`${name.padEnd(20)} ${createHash('sha256').update(new Uint8Array(out.buffer)).digest('hex').slice(0, 16)}`);
}
