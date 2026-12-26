import { CanvasTexture, DataTexture, LinearFilter, LinearMipMapLinearFilter, RepeatWrapping, Texture } from 'three';
import type { Team } from '../../shared/types';

// Bake a repeating height field once, in hull metres. Pack its normal, grime
// and bare-metal coverage into a single mipmapped lookup shared by the fleet.
let panels: Texture | undefined;
export function panelMap() {
  if (panels) return panels;
  if (typeof document === 'undefined') return new Texture();
  const n = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = n;
  const c = canvas.getContext('2d')!;
  let state = 1942;
  const random = () => (state = (state * 16807) % 2147483647) / 2147483647;
  c.fillStyle = '#292929';
  c.fillRect(0, 0, n, n);
  let x = 0;
  for (const w of [168, 92, 176, 222, 104, 146, 116]) {
    let y = 0;
    while (y < n) {
      const h = n - y < 380 ? n - y : Math.round(115 + random() * 205);
      const r = Math.round(140 + random() * 22);
      c.fillStyle = 'rgb(' + r + ',' + r + ',' + r + ')';
      c.beginPath();
      c.roundRect(x + 1, y + 1, w - 2, h - 2, [2, 10, 2, 5]);
      c.fill();
      c.fillStyle = '#515151';
      if (random() < 0.67)
        for (let j = 0; j < 4; j++) {
          c.fillRect(x + 7, y + 9 + j * 14, 3, 3);
          c.fillRect(x + w - 10, y + h - 12 - j * 14, 3, 3);
        }
      if (random() < 0.45) {
        c.lineWidth = 2;
        c.strokeStyle = '#494949';
        c.beginPath();
        c.roundRect(x + 17, y + 22, w - 34, 70, 9);
        c.stroke();
        c.fillRect(x + w - 35, y + 72, 10, 6);
        for (let j = 0; j < 5; j++) c.fillRect(x + 26, y + 30 + j * 7, w - 60, 4);
      } else if (w > 110) {
        c.beginPath();
        c.arc(x + 29, y + h - 32, 13, 0, Math.PI * 2);
        c.strokeStyle = '#343434';
        c.lineWidth = 3;
        c.stroke();
        c.fillRect(x + 23, y + h - 34, 12, 4);
      }
      y += h;
    }
    x += w;
  }
  const pixels = c.getImageData(0, 0, n, n).data;
  const texels = new Uint8Array(n * n * 4);
  const height = (x: number, y: number) => pixels[4 * ((x & 1023) + (y & 1023) * n)]!;
  for (let x = 0; x < n; x++) {
    let streak = 0;
    for (let y = 0; y < n; y++) {
      const i = 4 * (x + y * n);
      const h = height(x, y);
      const dx = (height(x - 1, y) - height(x + 1, y)) * 0.62;
      const dy = (height(x, y - 1) - height(x, y + 1)) * 0.62;
      streak = Math.max(streak * 0.96, random() < 0.014 ? random() : 0);
      const wear = Math.abs(dx) + Math.abs(dy);
      const chip = wear > 50 && random() < 0.29;
      texels[i] = 128 + dx;
      texels[i + 1] = 128 + dy;
      texels[i + 2] = Math.max(0, h - 20 * streak - 12 * random());
      texels[i + 3] = chip ? 255 : Math.min(180, wear);
    }
  }
  const texture = new DataTexture(texels, n, n);
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.generateMipmaps = true;
  texture.minFilter = LinearMipMapLinearFilter;
  texture.magFilter = LinearFilter;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  panels = texture;
  return texture;
}

export function stencil(team: Team, number: number) {
  if (typeof document === 'undefined') return new Texture();
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 256;
  const c = canvas.getContext('2d')!;
  c.fillStyle = 'white';
  // Helios split sun and Umbra's three broken blades.
  if (team) {
    for (let i = 0; i < 3; i++) {
      const x = 20 + 66 * i;
      c.beginPath();
      c.moveTo(x, 55);
      c.lineTo(x + 62, 24);
      c.lineTo(x + 36, 228 - i * 32);
      c.closePath();
      c.fill();
    }
  } else {
    c.lineWidth = 28;
    c.strokeStyle = 'white';
    c.beginPath();
    c.arc(120, 125, 84, -1.18, 4.36);
    c.stroke();
    c.clearRect(94, 0, 51, 256);
    c.fillRect(110, 18, 20, 216);
  }
  c.font = '900 208px Helvetica Neue, sans-serif';
  c.fillText(String(number), 265, 203);
  c.font = 'bold 43px monospace';
  c.fillText('LIFT', 620, 86);
  c.font = 'bold 30px monospace';
  c.fillText('NO STEP', 620, 133);
  c.fillRect(620, 153, 149, 9);
  for (let i = 0; i < 3; i++) {
    const x = 800 + i * 58;
    c.beginPath();
    c.moveTo(x, 46);
    c.lineTo(x + 34, 46);
    c.lineTo(x + 77, 124);
    c.lineTo(x + 34, 202);
    c.lineTo(x, 202);
    c.lineTo(x + 43, 124);
    c.fill();
  }
  const map = new CanvasTexture(canvas);
  map.anisotropy = 4;
  return map;
}

// Each row is a 4 m deck. Averaging the lit area down the mip chain keeps
// sub-pixel windows stable during a flyby.
export function decks() {
  if (typeof document === 'undefined') return new Texture();
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  for (let y = 0; y < 8; y++)
    for (let x = 0; x < 24; x++) {
      if ((x * 137 + y * 53 + x * y * 17) % 23 < 7 || x % 8 === 0) continue;
      ctx.fillStyle = (x + y) % 7 === 0 ? '#ffbc69' : '#acddff';
      ctx.fillRect(21 * x + 3, 32 * y + 11, 14, 7);
    }
  const map = new CanvasTexture(canvas);
  map.wrapS = map.wrapT = RepeatWrapping;
  map.anisotropy = 4;
  return map;
}
