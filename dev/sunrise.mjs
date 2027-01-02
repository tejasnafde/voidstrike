// Draws the sunrise behind VICTORY and DEFEAT, for both sides: node dev/sunrise.mjs
// Plain arithmetic, no browser and no source picture. Needs cwebp. Writes src/ui/art/menu/verdict-*.webp.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const [W, H] = [1104, 720];
const out = path.join(import.meta.dirname, '..', 'src', 'ui', 'art', 'menu');
const work = mkdtempSync(path.join(tmpdir(), 'sunrise-'));

const fract = (x) => x - Math.floor(x);
const hash = (x, y) => fract(Math.sin(x * 127.1 + y * 311.7) * 43758.5453);
const ease = (t) => t * t * (3 - 2 * t);
const clamp = (x) => Math.min(1, Math.max(0, x));
function noise(x, y) {
  const [i, j] = [Math.floor(x), Math.floor(y)];
  const [u, v] = [ease(x - i), ease(y - j)];
  return (hash(i, j) * (1 - u) + hash(i + 1, j) * u) * (1 - v) + (hash(i, j + 1) * (1 - u) + hash(i + 1, j + 1) * u) * v;
}
function clouds(x, y) {
  let [sum, a] = [0, 0.5];
  for (let i = 0; i < 6; i++) { sum += a * noise(x, y); x = x * 2.03 + 11.3; y = y * 2.03 + 4.7; a *= 0.5; }
  return sum;
}

// Light is added up in linear numbers. sun: where it stands along the limb, as a share of the width.
const SIDES = {
  helios: { sun: 0.69, core: [1, 0.93, 0.78], glow: [1, 0.66, 0.24], far: [0.24, 0.38, 0.85], sky: [0.0012, 0.002, 0.006] },
  umbra: { sun: 0.69, core: [1, 0.86, 0.68], glow: [1, 0.2, 0.055], far: [0.62, 0.05, 0.035], sky: [0.005, 0.0007, 0.0007] },
};
// The planet: a wide circle whose top is a little left of the middle.
const R = 1500;
const [cx, cy] = [W * 0.36, H * 0.5 + R];

for (const [side, c] of Object.entries(SIDES)) {
  for (const up of [true, false]) {
    const pixels = Buffer.alloc(W * H * 3);
    const sx = W * c.sun;
    const sy = cy - Math.sqrt(R * R - (sx - cx) ** 2) - (up ? 12 : -46);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const [dx, dy] = [x - cx, y - cy];
      const high = Math.hypot(dx, dy) - R;
      const toSun = Math.hypot(x - sx, y - sy);
      // How near this place on the limb is to where the sun comes up.
      const near = Math.exp(-(((x - sx) / (W * 0.42)) ** 2));
      const light = [0, 0, 0];
      const add = (rgb, k) => { for (let i = 0; i < 3; i++) light[i] += rgb[i] * k; };
      if (high > 0) {
        add(c.sky, 1);
        const [gx, gy] = [Math.floor(x / 9), Math.floor(y / 9)];
        const star = hash(gx, gy);
        if (star > 0.965) {
          const d = Math.hypot(x - (gx + 0.2 + 0.6 * hash(gx, gy + 99)) * 9, y - (gy + 0.2 + 0.6 * hash(gx + 99, gy)) * 9);
          add([1, 0.94, 0.9], (star - 0.96) * 14 * Math.exp(-d * d * 1.3) * (1 - 0.85 * near * (up ? 1 : 0.3)));
        }
        // Air: a hard bright line, then a thin glow, then a wide one.
        const day = up ? 1 : 0.42;
        add(c.far, (0.9 * Math.exp(-high / 5) + 0.12 * Math.exp(-high / 30)) * (0.2 + 0.8 * near) * day);
        add(c.glow, (1.3 * Math.exp(-high / 9) + 0.26 * Math.exp(-high / 44)) * near * day);
        add(c.core, 1.9 * Math.exp(-high / 2.6) * (0.12 + 0.88 * near) * day);
      } else {
        // Ground: cloud tops lit along the limb, flatter towards it, each with a lit and a dark flank.
        const deep = -high;
        const z = Math.sqrt(deep + 3);
        const [u, v] = [dx / (26 + z * 15), 62 / (z + 2.5)];
        const t = clouds(u * 2.4 + 7, v * 3.1);
        const lit = clouds(u * 2.4 + 7 + 0.09 * Math.tanh((sx - x) / 160), v * 3.1 + 0.07);
        const top = clamp((t - 0.42) * 3.4);
        const flank = clamp(0.5 + (t - lit) * 7);
        const reach = Math.exp(-deep / (up ? 120 : 46)) * (0.1 + 0.9 * near) * (up ? 1 : 0.3);
        add(c.glow, 0.5 * top * flank * reach);
        add(c.core, 0.26 * top * flank * flank * reach);
        add(c.far, 0.05 * top * Math.exp(-deep / 150));
        add(c.core, 0.9 * Math.exp(-deep / 1.3) * near * (up ? 1 : 0.35));
      }
      if (up) {
        // The sun: a disc with a clean edge, its halo, and a thin streak across.
        const seen = high > -2 ? 1 : 0;
        add(c.core, 5 * clamp((31 - toSun) / 2.5) * seen);
        add(c.core, 0.9 * Math.exp(-Math.max(0, toSun - 31) / 15) * (high > 0 ? 1 : 0.5));
        add(c.glow, (0.95 * Math.exp(-Math.max(0, toSun - 31) / 55) + 0.1 * Math.exp(-toSun / 150)) * (high > 0 ? 1 : 0.3));
        add(c.glow, 0.65 * Math.exp(-(((y - sy) / 1.5) ** 2)) * Math.exp(-Math.abs(x - sx) / 330));
      }
      const grain = (hash(x + 0.5, y + 0.25) - 0.5) * 1.2;
      for (let i = 0; i < 3; i++) pixels[(y * W + x) * 3 + i] = Math.max(0, Math.min(255, 255 * (1 - Math.exp(-1.5 * light[i])) ** (1 / 2.2) + grain));
    }
    const file = path.join(work, 'picture.ppm');
    writeFileSync(file, Buffer.concat([Buffer.from(`P6\n${W} ${H}\n255\n`), pixels]));
    execFileSync('cwebp', ['-quiet', '-q', '72', '-m', '6', '-sharp_yuv', file, '-o', path.join(out, `verdict-${side}-${up ? 'dawn' : 'night'}.webp`)]);
  }
}
rmSync(work, { recursive: true });
