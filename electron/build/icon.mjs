// Draws the app icon and writes icon.png next to this file: node electron/build/icon.mjs
// A V of two blades, Helios white and gold, on the navy of the fleet. The V is also a
// fighter seen from above, diving. Big flat shapes only, so it still reads at 16 px.
import path from 'node:path';
import sharp from 'sharp';

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024">
  <defs>
    <linearGradient id="plate" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1b3566"/><stop offset="1" stop-color="#070d1e"/></linearGradient>
    <linearGradient id="white" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="#c3ccda"/></linearGradient>
    <linearGradient id="gold" x1="1" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffc83d"/><stop offset="1" stop-color="#e8930c"/></linearGradient>
  </defs>
  <rect x="56" y="56" width="912" height="912" rx="204" fill="url(#plate)"/>
  <path d="M176 232 L392 300 L496 610 L496 846 Z" fill="url(#white)"/>
  <path d="M848 232 L632 300 L528 610 L528 846 Z" fill="url(#gold)"/>
</svg>`;

await sharp(Buffer.from(svg)).png({ compressionLevel: 9 }).toFile(path.join(import.meta.dirname, 'icon.png'));
