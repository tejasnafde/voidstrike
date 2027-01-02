// A plain copy of the HUD's colours and shapes over a play picture, to judge how the place reads in a fight.
const el = (tag, attrs, text) => {
  const e = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (text !== undefined) e.textContent = text;
  return e;
};
const FONT = '"Liberation Sans Narrow", "Arial Narrow", "DejaVu Sans Condensed", Arial, sans-serif';
export const CYAN = '#4cc9ff';
export const ENEMY = '#ff4f43';

/** marks: [{ x, y, team, label, size }] in 0..1 of the picture; dead: instruments out; warn: a line under the top. */
export function hud({ marks = [], warn = '', dead = false, shield = 65, hull = 110, speed = 320 }, w, h) {
  const svg = el('svg', { width: w, height: h, viewBox: '0 0 1600 900', 'font-family': FONT });
  const put = (...a) => svg.append(el(...a));
  const ink = dead ? '#ff8f86aa' : '#e8ecee';
  const jag = dead ? '34 9 5 22 60 14' : 'none';
  for (const s of [-1, 1]) for (const [d, sw] of [[170, 4], [180, 1.6]]) {
    put('path', { d: `M${800 + s * (d - 50)} 285 L${800 + s * d} 340 V500 L${800 + s * (d - 50)} 555`, fill: 'none', stroke: ink, 'stroke-width': sw, 'stroke-dasharray': jag });
  }
  const text = (x, y, t, size, fill, anchor = 'start') => put('text', { x, y, 'font-size': size, fill, 'text-anchor': anchor, 'font-weight': 600, stroke: '#0a0706', 'stroke-width': 4, 'stroke-opacity': 0.55, 'paint-order': 'stroke' }, t);
  text(628, 282, dead ? 'Shield --' : `Shield ${shield}`, 20, ink, 'end');
  text(972, 282, dead ? '--- m/s' : `${speed} m/s`, 20, ink);
  text(628, 572, dead ? 'Hull --' : `Hull ${hull}`, 20, ink, 'end');
  text(972, 572, 'Boost', 20, ink);
  if (warn) text(800, 196, warn, 30, dead ? ENEMY : '#ffd9a0', 'middle');
  for (const { x, y, team, label, size = 26 } of marks) {
    const c = team ? ENEMY : CYAN;
    const [px, py] = [x * 1600, y * 900];
    put('path', { d: `M${px - size} ${py - size * 0.4} L${px - size * 0.4} ${py - size} M${px + size * 0.4} ${py - size} L${px + size} ${py - size * 0.4} M${px + size} ${py + size * 0.4} L${px + size * 0.4} ${py + size} M${px - size * 0.4} ${py + size} L${px - size} ${py + size * 0.4}`, fill: 'none', stroke: c, 'stroke-width': 2.4 });
    text(px + size + 8, py - 4, label, 18, c);
  }
  return svg;
}
