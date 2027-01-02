// Draws the four labelled plans: node docs/locations/render/plans.mjs <out dir>
// Coordinates are metres and match the scene scripts. Left: battle zone. Right: long route.
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';

const INK = '#d9d4cb', DIM = '#8d877e', BG = '#0c0b0d', ROCK = '#26211f', EDGE = '#5b4f48';
const HELIOS = '#4db8ff', UMBRA = '#ff5546', HOT = '#ff8a2a';
const ROUTE = ['#7fe0a0', '#c3a6ff', '#f0d27a'];
const FONT = 'font-family="Helvetica Neue, Helvetica, Arial, sans-serif"';

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
/** A drawing area: centre on the page, metres per pixel, page x = first number, page y up = second. */
function view(cx, cy, mpp, ox = 0, oy = 0) {
  const X = (a) => cx + (a - ox) / mpp, Y = (b) => cy - (b - oy) / mpp;
  const pts = (p) => p.map(([a, b]) => `${X(a).toFixed(1)},${Y(b).toFixed(1)}`).join(' ');
  return {
    X, Y,
    poly: (p, a = '') => `<polygon points="${pts(p)}" ${a}/>`,
    line: (p, a = '') => `<polyline points="${pts(p)}" fill="none" stroke-linejoin="round" stroke-linecap="round" ${a}/>`,
    circle: (a, b, r, k = '') => `<circle cx="${X(a)}" cy="${Y(b)}" r="${r / mpp}" ${k}/>`,
    text: (a, b, s, { c = INK, size = 17, anchor = 'middle', dx = 0, dy = 0, w = 500 } = {}) =>
      s.split('\n').map((l, i) => `<text x="${X(a) + dx}" y="${Y(b) + dy + i * size * 1.22}" fill="${c}" font-size="${size}" font-weight="${w}" text-anchor="${anchor}" ${FONT} paint-order="stroke" stroke="${BG}" stroke-width="5" stroke-linejoin="round">${esc(l)}</text>`).join(''),
    ship(a, b, deg, team, label, dy = 46) {
      const c = team ? UMBRA : HELIOS, k = 1 / mpp;
      return `<g transform="translate(${X(a)} ${Y(b)}) rotate(${-deg})"><path d="M ${410 * k} 0 L ${200 * k} ${-72 * k} L ${-120 * k} ${-100 * k} L ${-150 * k} ${-208 * k} L ${-300 * k} ${-208 * k} L ${-400 * k} ${-95 * k} L ${-400 * k} ${95 * k} L ${-300 * k} ${208 * k} L ${-150 * k} ${208 * k} L ${-120 * k} ${100 * k} L ${200 * k} ${72 * k} Z" fill="${c}"/></g>`
        + this.circle(a, b, 1500, `fill="none" stroke="${c}" stroke-opacity="0.55" stroke-dasharray="3 6"`) + this.text(a, b, label, { c, dy, w: 700 });
    },
    bar(a, b, len, label) {
      return `<path d="M ${X(a)} ${Y(b) - 7} v 7 h ${len / mpp} v -7" fill="none" stroke="${INK}" stroke-width="2"/>` + this.text(a + len / 2, b, label, { dy: 20, size: 15 });
    },
  };
}
const curve = (f, a, b, n = 60) => Array.from({ length: n + 1 }, (_, i) => f(a + ((b - a) * i) / n));
/** Catmull-Rom through points, so that routes look flown. */
function flown(p, k = 14) {
  const q = [p[0], ...p, p.at(-1)], out = [];
  for (let i = 1; i < q.length - 2; i++) for (let j = 0; j < k; j++) {
    const t = j / k;
    out.push([0, 1].map((c) => 0.5 * (2 * q[i][c] + (q[i + 1][c] - q[i - 1][c]) * t + (2 * q[i - 1][c] - 5 * q[i][c] + 4 * q[i + 1][c] - q[i + 2][c]) * t * t + (3 * q[i][c] - 3 * q[i + 1][c] + q[i + 2][c] - q[i - 1][c]) * t ** 3)));
  }
  return [...out, p.at(-1)];
}
const route = (v, i, p) => v.line(flown(p), `stroke="${ROUTE[i]}" stroke-width="3.5" marker-end="url(#m${i})" marker-start="url(#m${i})"`);
const long = (v, p) => v.line(flown(p), 'stroke="#ffffff" stroke-width="4" stroke-dasharray="14 8" marker-end="url(#mw)"');
const stage = (v, a, b, n) => `<circle cx="${v.X(a)}" cy="${v.Y(b)}" r="14" fill="#fff"/><text x="${v.X(a)}" y="${v.Y(b) + 6}" fill="#111" font-size="17" font-weight="700" text-anchor="middle" ${FONT}>${n}</text>`;
const hot = `fill="url(#hatch)" stroke="${HOT}" stroke-width="1.5"`;
const rock = `fill="${ROCK}" stroke="${EDGE}" stroke-width="2"`;
function lump(v, x, y, r, seed, extra = rock, sq = 1) {
  return v.poly(curve((a) => { const k = r * (1 + 0.11 * Math.sin(a * 3 + seed) + 0.06 * Math.sin(a * 7 + seed * 2.3)); return [x + k * Math.cos(a), y + k * sq * Math.sin(a)]; }, 0, 2 * Math.PI, 72), extra);
}

function sheet(title, left, right, names, zone, run, hazard) {
  const body = `<g clip-path="url(#l)">${zone}</g><g clip-path="url(#r)">${run}</g>`;
  const marks = [...ROUTE.map((c, i) => [`m${i}`, c]), ['mw', '#fff']].map(([id, c]) => `<marker id="${id}" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="4" markerHeight="4" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 z" fill="${c}"/></marker>`).join('');
  const item = (x, c, t, dash = '') => `<path d="M ${x} 866 h 34" stroke="${c}" stroke-width="4" ${dash}/><text x="${x + 44}" y="871" fill="${INK}" font-size="16" ${FONT}>${esc(t)}</text>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="900"><defs>${marks}
  <pattern id="hatch" width="9" height="9" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="9" height="9" fill="${HOT}" fill-opacity="0.13"/><path d="M0 0 V9" stroke="${HOT}" stroke-opacity="0.75" stroke-width="2.4"/></pattern>
  <clipPath id="l"><rect x="0" y="82" width="884" height="756"/></clipPath><clipPath id="r"><rect x="886" y="82" width="714" height="756"/></clipPath></defs>
  <rect width="1600" height="900" fill="${BG}"/>${body}
  <rect x="0" y="0" width="1600" height="82" fill="${BG}"/><rect x="0" y="838" width="1600" height="62" fill="${BG}"/>
  <text x="40" y="48" fill="${INK}" font-size="30" font-weight="700" ${FONT}>${title}</text>
  <text x="40" y="74" fill="${DIM}" font-size="17" ${FONT}>${esc(left)}</text><text x="910" y="74" fill="${DIM}" font-size="17" ${FONT}>${esc(right)}</text>
  <path d="M 885 90 V 830" stroke="#332e2b"/><path d="M 0 838 H 1600" stroke="#332e2b"/>
  ${names.map((n, i) => item(40 + i * 238, ROUTE[i], n)).join('')}${item(770, '#fff', 'Long route, numbered stages', 'stroke-dasharray="12 6"')}
  <rect x="1065" y="856" width="34" height="18" ${hot}/><text x="1110" y="871" fill="${INK}" font-size="16" ${FONT}>${esc(hazard)}</text></svg>`;
}

const plans = {
  glasswake() {
    // page x = along the crack (y), page y = across it (x)
    const v = view(442, 455, 16.2);
    const bend = (y) => 420 * Math.sin(y / 2300) + 160 * Math.sin(y / 870);
    const rim = (s) => curve((y) => [y, s * 1800 + bend(y) + 90 * Math.sin(y / 260 + s)], -7100, 7000, 120);
    let b = v.poly([...rim(1), [7200, 6400], [-7200, 6400]], rock) + v.poly([...rim(-1), [7200, -6400], [-7200, -6400]], rock);
    b += v.circle(0, 0, 6000, `fill="none" stroke="${DIM}" stroke-dasharray="10 8"`) + v.text(-4300, 4750, 'Edge of the battle zone, 12 km', { c: DIM, size: 15 });
    for (const y of [-5300, -1700, 1700, 5300]) for (const s of [1, -1]) b += v.poly([[y - 190, bend(y) + s * 2000], [y + 190, bend(y) + s * 2000], [y + 190, bend(y) + s * 2400], [y - 190, bend(y) + s * 2400]], `fill="#6b5a4f" stroke="${INK}"`);
    for (const y of [-5300, -1700, 1700, 5300]) for (const d of [-130, 130]) b += v.line([[y + d, bend(y) - 2000], [y + d, bend(y) + 2000]], `stroke="#9a8271" stroke-width="2.5" ${Math.abs(y) < 2000 ? 'stroke-dasharray="52 60 52"' : ''}`);
    for (const [y, s] of [[-1950, 1], [-500, -1], [500, 1], [1950, -1]]) b += v.poly([[y - 420, bend(y) + s * 1780], [y + 420, bend(y) + s * 1780], [y + 260, bend(y) + s * 700], [y - 260, bend(y) + s * 700]], hot);
    const sl = [[0, 250, 330], [520, -620, 260], [-520, 620, 260], [900, 420, 210], [-900, -420, 210], [180, -1150, 180], [-180, 1150, 180], [1250, -250, 150], [-1250, 250, 150]];
    for (const [y, x, r] of sl) b += lump(v, y, x + bend(y), r, y, `fill="#3b3433" stroke="#a08a7c" stroke-width="1.5"`, 0.7);
    b += v.ship(-3650, bend(-3650) * 0.5 - 100, 0, 0, 'Helios berth', -26) + v.ship(3650, bend(3650) * 0.5 + 100, 180, 1, 'Umbra berth', 40);
    b += route(v, 0, [[-3000, 250], [-1500, -50], [-650, 60], [-280, 700], [330, 760], [650, 60], [1500, 150], [3000, 100]]);
    b += route(v, 1, [[-3200, 900], [-2300, 1480], [-800, 1560], [800, 1800], [2200, 1750], [3100, 1000]]);
    b += route(v, 2, [[-3100, -700], [-2000, -1250], [-500, -1150], [700, -900], [2200, -900], [3100, -700]]);
    b += v.text(0, 4300, 'NORTH HALF: crust, rim, then black glass wall', { c: DIM }) + v.text(0, -4500, 'SOUTH HALF', { c: DIM });
    b += v.text(1700, 3250, 'Stitch: two towers, torn cables', { size: 15 }) + v.text(-900, -3450, 'Keystones: hanging slabs, 60 to 480 m', { size: 15 });
    b += v.bar(-6600, -5300, 2000, '2 km');
    // side cut through the planet, in the plane of the crack
    const w = view(1242, 455, 43.5, 0, -14000);
    let c = w.circle(0, -14000, 14000, rock) + w.circle(0, -14000, 4300, `fill="#3a1508" stroke="${HOT}"`) + w.circle(0, -14000, 2300, `fill="${HOT}"`);
    for (const [x, y] of [[700, -5200], [1500, -8600], [2600, -19800], [1300, -23500]]) c += w.poly([[x - 1500, y - 420], [x + 1500, y - 420], [x + 1500, y + 420], [x - 1500, y + 420]], hot);
    c += w.circle(0, 0, 6000, `fill="none" stroke="${DIM}" stroke-dasharray="10 8"`) + w.ship(-3650, 500, 0, 0, '', 0) + w.ship(3650, 500, 180, 1, '', 0);
    c += long(w, [[-300, 200], [500, -3000], [900, -6200], [1700, -9000], [3900, -11600], [4100, -14500], [3200, -17400], [2300, -20500], [1300, -24000], [300, -28800]]);
    [[330, -1700], [1000, -7000], [3950, -13000], [2850, -18800], [900, -26000]].forEach(([x, y], i) => { c += stage(w, x, y, i + 1); });
    c += w.text(-7300, -14200, 'Core, 4.6 km', { size: 15 }) + w.text(-5200, -7000, 'Crack narrows\nfrom 3.6 km to 0.7 km', { size: 15 }) + w.text(-5600, -22500, 'Far side: a gate\ninto the dark', { size: 15 }) + w.text(6900, -14400, 'Core hall\n8 km wide', { size: 15 });
    c += w.bar(-15200, -28000, 5000, '5 km');
    return sheet('GLASSWAKE', 'Battle zone from above, in and over the crack', 'Long route: cut through the planet, 30 km', ['1 Keystones', '2 North ledge', '3 Undercut, 2 km down'], b, c, 'The Grind: marked rock falls and wall moves');
  },
  ribs() {
    // page x = along the spine (y), page y = across (x). Head to the right.
    const v = view(425, 455, 16.2, 300);
    let b = v.circle(300, 0, 6000, `fill="none" stroke="${DIM}" stroke-dasharray="10 8"`) + v.text(-3700, 5000, 'Edge of the battle zone, 12 km', { c: DIM, size: 15 });
    for (const r of [1100, 1900, 2700]) b += v.circle(300, 0, r, `fill="none" stroke="${HOT}" stroke-width="${7 - r / 500}" stroke-opacity="${1.15 - r / 3200}"`);
    const gone = { '3,1': 0.56, '8,-1': 0.68, '10,1': 0.42 };
    for (let i = 0; i < 12; i++) for (const s of [-1, 1]) {
      const y0 = -3300 + 620 * i, k = Math.sin(Math.PI * (0.2 + (0.66 * i) / 11)), w = 2350 * (0.55 + 0.45 * k), end = (i < 9 ? 2.62 : 2.1) * (gone[`${i},${s}`] ?? 1);
      b += v.line(curve((a) => [y0 - 780 * Math.sin(a * 0.75) ** 1.5 + 60 * Math.sin(i * 1.7), s * w * Math.sin(a) ** 0.86], 0.05, end, 40), 'stroke="#b9a58d" stroke-width="10" stroke-opacity="0.85"');
    }
    for (let y = -6400; y < 5000; y += 470) b += v.poly([[y - 185, -330], [y + 185, -330], [y + 185, 330], [y - 185, 330]], 'fill="#8f7d69" stroke="#3a322b"');
    b += v.poly(curve((a) => [6250 + 1350 * Math.cos(a), 900 * Math.sin(a) * (1 - 0.32 * Math.cos(a))], 0, 6.283), 'fill="#8f7d69" stroke="#3a322b" stroke-width="2"') + v.text(6150, 0, 'SKULL', { c: '#14100d', w: 700, dy: 6 }).replace(`stroke="${BG}"`, 'stroke="none"');
    b += v.circle(300, 0, 290, `fill="#ff2a10"`) + v.text(300, 0, 'THE HEART', { c: '#fff', dy: -24, w: 700 });
    b += v.ship(300, 3900, 0, 0, 'Helios berth', -24) + v.ship(300, -3900, 0, 1, 'Umbra berth');
    b += route(v, 0, [[300, 3200], [-1500, 2500], [-2450, 1000], [-2500, -1000], [-1500, -2500], [300, -3200]]);
    b += route(v, 1, [[700, 3250], [1000, 2000], [1250, 500], [1250, -500], [1000, -2000], [700, -3250]]);
    b += route(v, 2, [[1300, 3600], [3300, 2300], [4700, 900], [4850, 0], [4700, -900], [3300, -2300], [1300, -3600]]);
    b += v.text(-4700, -2900, 'Spine: a tube\n280 m wide', { size: 15 }) + v.text(3600, 3500, 'Ribs: 24, each 2 to 4 km\nlong, towns on them', { size: 15 });
    b += v.bar(-6300, -5300, 2000, '2 km');
    // side view
    const w = view(1242, 420, 46, -5600, 300);
    const sp = (y) => 1750 - (y > 300 ? 620 * ((y - 300) / 4200) ** 2 : 900 * (1 - Math.cos((Math.min((300 - y) / 9000, 2.2) * Math.PI) / 2)));
    let c = w.circle(300, 0, 6000, `fill="none" stroke="${DIM}" stroke-dasharray="10 8"`);
    for (let y = -19500; y < 5000; y += 470) { const k = y > -4200 ? 1 : Math.max(0.55, 1 - (-4200 - y) / 24000); c += w.poly([[y - 170, sp(y) - 250 * k], [y + 170, sp(y) - 250 * k], [y + 130, sp(y) + 250 * k], [y - 200, sp(y) + 950 * k], [y - 260, sp(y) + 950 * k], [y - 170, sp(y) + 250 * k]], 'fill="#8f7d69"'); }
    for (let i = 0; i < 12; i++) { const y0 = -3300 + 620 * i, k = Math.sin(Math.PI * (0.2 + (0.66 * i) / 11)), h = 2150 * (0.62 + 0.38 * k); c += w.line(curve((a) => [y0 - 780 * Math.sin(a * 0.75) ** 1.5, sp(y0) - 120 - h * (1 - Math.cos(a))], 0.05, i < 9 ? 2.62 : 2.1, 30), 'stroke="#b9a58d" stroke-width="5"'); }
    c += w.poly([[5000, 1900], [6200, 2100], [7400, 1100], [9200, 200], [8600, -300], [6400, -200], [5000, 200]], 'fill="#8f7d69" stroke="#3a322b"');
    c += w.circle(300, -250, 330, 'fill="#ff2a10"') + [1500, 2700].map((r) => w.circle(300, -250, r, `fill="none" stroke="${HOT}" stroke-width="3" stroke-opacity="${1.2 - r / 3200}"`)).join('');
    for (const [y0, y1] of [[-15200, -13600], [-9600, -8000]]) c += w.poly([[y0, sp(y0) - 420], [y1, sp(y1) - 420], [y1, sp(y1) + 420], [y0, sp(y0) + 420]], hot);
    c += long(w, [[-20300, -250], [-16000, 130], [-11000, 500], [-7000, 1000], [-4300, 1570], [-2600, 900], [-900, -900], [1300, -1300], [3600, -200], [5000, 950], [6200, 950], [8800, 100]]);
    [[-18600, 20], [-9000, 770], [-2100, 250], [2400, -950], [6200, 950]].forEach(([x, y], i) => { c += stage(w, x, y, i + 1); });
    c += w.text(-14800, 2500, 'Tail: 16 km of vertebrae, windows\nbetween them to slip in and out', { size: 15 }) + w.text(6900, 3000, 'Skull: a hall\n1.2 km wide', { size: 15 }) + w.text(300, -4200, 'Chest: 7 km long, 4 km high', { size: 15 }) + w.text(-12200, -1700, 'Nerve arcs (wild only)', { size: 15, c: HOT });
    c += w.bar(-20500, -7000, 5000, '5 km');
    return sheet('THE RIBS', 'Battle zone from above, mirrored left and right of the spine', 'Long route from the side, 28 km', ['1 Back ribs', '2 Past the Heart', '3 Neck'], b, c, 'The Heartbeat: a shock ring from the Heart');
  },
  icefall() {
    // page x = away from the sun (x), page y = y
    const v = view(442, 455, 17.6, -900);
    let b = '';
    for (const [x, y, r, o] of [[-1500, 3900, 1700, 0.5], [-1500, -3900, 1700, 0.5]]) b += v.poly([[x, y + r], [8200, y + r * 1.35], [8200, y - r * 1.35], [x, y - r]], `fill="#5a3d38" fill-opacity="${o}"`);
    b += v.poly([[-5200, 2700], [8200, 1500], [8200, -1500], [-5200, -2600]], 'fill="#5a3d38" fill-opacity="0.32"');
    b += v.circle(-900, 0, 6000, `fill="none" stroke="${DIM}" stroke-dasharray="10 8"`) + v.text(4300, 5750, 'Edge of the battle zone, 12 km', { c: DIM, size: 15 });
    b += lump(v, -6400, 300, 3000, 1, rock, 1.15) + v.poly([[-9200, 700], [-3400, 120], [-3400, 420], [-9200, 1050]], `fill="#7a2e12"`) + lump(v, -1500, 3900, 1650, 2) + lump(v, -1500, -3900, 1650, 2.6);
    let s = 5;
    const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 34; i++) { const x = -2600 + rnd() * 4700, y = rnd() * 1900, r = 50 + 260 * rnd() ** 3; b += lump(v, x, y, r, i, `fill="#3b3433" stroke="#8a7a72"`) + lump(v, x, -y, r, i, `fill="#3b3433" stroke="#8a7a72"`); }
    for (const y of [2250, -2250]) b += v.poly([[-2700, y + 260], [600, y + 420], [600, y - 420], [-2700, y - 260]], hot);
    b += v.poly([[-3500, 620], [-1900, 900], [-1900, -500], [-3500, -120]], hot);
    b += v.ship(1750, 3750, 90, 0, 'Helios berth', -34) + v.ship(1750, -3750, 90, 1, 'Umbra berth');
    b += route(v, 0, [[1500, 3000], [600, 1700], [-200, 700], [250, 0], [-200, -700], [600, -1700], [1500, -3000]]);
    b += route(v, 1, [[1200, 3100], [-900, 2150], [-1900, 1500], [-2300, 200], [-1900, -1500], [-900, -2150], [1200, -3100]]);
    b += route(v, 2, [[2300, 3300], [3300, 2300], [3800, 0], [3300, -2300], [2300, -3300]]);
    b += `<path d="M 34 420 h 40 m -12 -8 l 12 8 l -12 8 M 34 455 h 40 m -12 -8 l 12 8 l -12 8 M 34 490 h 40 m -12 -8 l 12 8 l -12 8" stroke="${HOT}" stroke-width="3" fill="none"/>` + `<text x="30" y="526" fill="${HOT}" font-size="16" font-weight="700" ${FONT}>SUN</text>`;
    b += v.text(-6400, -1600, 'MAIN PIECE\nsplit by the Chasm', { c: DIM }) + v.text(-1700, 4400, 'Shelter rock', { c: DIM }) + v.text(-1700, -4500, 'Shelter rock', { c: DIM }) + v.text(4600, 300, 'Tail: locks only\nwork to 600 m', { size: 15 });
    b += v.bar(-7900, -5700, 2000, '2 km');
    const w = view(1242, 455, 40, -7200, 0);
    let c = lump(w, -7200, 0, 7600, 1.5, rock, 0.72) + w.text(-9000, -7000, 'Main piece and its broken far lobe, 15 km', { c: DIM });
    c += w.poly([[-900, 3000], [6400, 4800], [6400, -4300], [-900, -2600]], 'fill="#5a3d38" fill-opacity="0.35"');
    const bore = [[3600, 900], [900, 500], [-900, 1700], [-3600, 2500], [-6300, 1200], [-7300, -900], [-9300, -2300], [-12000, -1600], [-13600, 300], [-15600, 900], [-19200, 1500]];
    c += w.line(flown(bore).slice(18, -18), 'stroke="#7a2e12" stroke-width="26"') + w.line(flown([[-2600, 2300], [-4200, 300], [-5400, -2000], [-7600, -3300], [-9900, -2300]]), 'stroke="#56301f" stroke-width="13"') + w.circle(-6900, 0, 1050, 'fill="#7a2e12"');
    for (const [x, y] of [[-1700, 2060], [-5000, 2130], [-8400, -1950], [-11000, -2100], [-14200, 560]]) c += w.poly([[x - 170, y - 640], [x + 170, y - 640], [x + 170, y + 640], [x - 170, y + 640]], hot);
    c += long(w, bore);
    [[2200, 720], [-3300, 2460], [-6950, 0], [-12600, -1100], [-17600, 1230]].forEach(([x, y], i) => { c += stage(w, x, y, i + 1); });
    c += w.text(-5900, 3700, 'Ice tunnel, 340 m wide', { size: 15 }) + w.text(-5600, -4300, 'Side tunnel, 150 m: shorter, no gates', { size: 15 }) + w.text(-9300, 250, 'Melt hall', { size: 15 }) + w.text(-17600, 3000, 'Out on the sunny side', { size: 15, dx: 20 }) + w.text(4300, -5300, 'Battle zone\nthis way', { size: 15 });
    c += w.bar(-20500, -7800, 4000, '4 km');
    return sheet('ICEFALL', 'Battle zone from above, behind the comet', 'Long route: cut through the main piece, 26 km', ['1 Crumb field', '2 Sunward side', '3 In the tail'], b, c, 'The Shear: gates of ice and bursting vents');
  },
  hollow() {
    const v = view(442, 455, 20.2);
    const wall = curve((a) => { const r = 7000 - 150 * Math.sin(a * 9) - 90 * Math.sin(a * 23 + 1); return [r * Math.cos(a), r * Math.sin(a)]; }, 0, 6.2832, 200);
    let b = v.circle(0, 0, 8600, `fill="${ROCK}"`) + v.poly(wall, `fill="${BG}" stroke="${EDGE}" stroke-width="2"`);
    b += v.circle(0, 0, 6000, `fill="none" stroke="${DIM}" stroke-dasharray="10 8"`);
    const spin = 0.35, half = (2 * Math.PI / 6) * 0.23;
    for (let i = 0; i < 6; i++) { const m = spin + (2 * Math.PI * (i + 0.5)) / 6; b += v.poly([[1100 * Math.cos(m - half), 1100 * Math.sin(m - half)], ...curve((a) => [6750 * Math.cos(a), 6750 * Math.sin(a)], m - half, m + half, 20), [1100 * Math.cos(m + half), 1100 * Math.sin(m + half)]], 'fill="url(#hatch)" fill-opacity="0.55"'); }
    for (let i = 0; i < 6; i++) { const m = spin + (2 * Math.PI * i) / 6, h = (2 * Math.PI / 6) * 0.27; b += v.line(curve((a) => [1130 * Math.cos(a), 1130 * Math.sin(a)], m - h, m + h, 16), `stroke="${INK}" stroke-width="7"`); }
    b += v.circle(0, 0, 400, `fill="${HOT}"`);
    for (let i = 0; i < 90; i++) { const a = i * 0.0698, hh = 120 + 260 * Math.abs(Math.sin(i * 7.3)) ** 3; if (Math.sin(i * 1.1) > -0.45) b += v.line([[6980 * Math.cos(a), 6980 * Math.sin(a)], [(6900 - hh) * Math.cos(a), (6900 - hh) * Math.sin(a)]], 'stroke="#c08a5a" stroke-width="5"'); }
    for (const d of [25, 62, 118, 155, 205, 242, 298, 335]) { const a = (d * Math.PI) / 180; b += v.line([[6950 * Math.cos(a), 6950 * Math.sin(a)], [5300 * Math.cos(a), 5300 * Math.sin(a)]], 'stroke="#a08a7c" stroke-width="8"'); }
    for (const d of [90, 270]) { const a = (d * Math.PI) / 180; b += v.line([[7000 * Math.cos(a), 7000 * Math.sin(a)], [1150 * Math.cos(a), 1150 * Math.sin(a)]], 'stroke="#a08a7c" stroke-width="6"'); }
    b += v.ship(-3600, 0, 90, 0, 'Helios berth', -36) + v.ship(3600, 0, 90, 1, 'Umbra berth', -36);
    b += route(v, 0, [[-3000, 500], [-1900, 800], [-900, 1500], [900, 1500], [1900, 800], [3000, 500]]);
    b += route(v, 1, [[-3900, 1500], [-4300, 3200], [-2600, 5000], [0, 5700], [2600, 5000], [4300, 3200], [3900, 1500]]);
    b += route(v, 2, [[-3800, -900], [-5000, -3900], [-2900, -5900], [0, -6650], [2900, -5900], [5000, -3900], [3800, -900]]);
    b += v.text(0, -2050, 'Shutters and sun', { size: 15 }) + v.text(-1450, 3600, 'Lift shaft', { size: 15 }) + v.text(3050, -3650, 'Spires, 1.5 to 1.9 km', { size: 15 }) + v.text(4300, 7300, 'Shell, cities on the inside', { c: INK, size: 15 });
    b += v.bar(-8300, -8100, 2000, '2 km');
    const w = view(1242, 455, 31, 0, 0);
    let c = w.circle(0, 0, 10600, rock) + w.circle(0, 0, 7000, `fill="${BG}" stroke="${EDGE}" stroke-width="2"`) + w.circle(0, 0, 1130, `fill="none" stroke="${INK}" stroke-width="6" stroke-dasharray="26 18"`) + w.circle(0, 0, 400, `fill="${HOT}"`);
    const th = (a, r) => [r * Math.cos(a), r * Math.sin(a)];
    const a0 = -2.25;
    c += w.poly([th(a0 - 0.065, 10900), th(a0 + 0.065, 10900), th(a0 + 0.10, 6900), th(a0 - 0.10, 6900)], `fill="${BG}"`);
    c += w.poly([[0, 0], ...curve((a) => th(a, 7000), 0.25, 0.85, 12)], 'fill="url(#hatch)" fill-opacity="0.6"') + w.poly([[0, 0], ...curve((a) => th(a, 7000), -1.45, -0.85, 12)], 'fill="url(#hatch)" fill-opacity="0.6"');
    c += w.line(curve((a) => th(a, 7170), a0 + 0.25, 1.25, 60), 'stroke="#c08a5a" stroke-width="12"');
    c += long(w, [th(a0 - 0.05, 13600), th(a0, 10800), th(a0, 8300), th(a0 + 0.10, 6750), th(a0 + 0.45, 6900), ...[-1.3, -0.7, -0.1, 0.5, 0.95].map((a) => th(a, 7050)), th(1.3, 6000), th(1.45, 3600), th(1.35, 1500)]);
    [th(a0 - 0.02, 12300), th(a0, 8900), th(-0.95, 7050), th(0.7, 7050), th(1.42, 3000)].forEach(([x, y], i) => { c += stage(w, x, y, i + 1); });
    c += w.text(-2700, -3700, 'Throat: 1.4 km wide,\n3.6 km deep', { size: 15 }) + w.text(3000, -3100, 'Canyon: 600 m wide,\n330 m deep', { size: 15 }) + w.text(-3400, 2600, 'Battle zone:\nthe open middle', { size: 15 }) + w.text(1900, 9000, 'Shell, 3.6 km thick', { c: DIM, size: 15 });
    c += w.bar(-10800, -10900, 4000, '4 km');
    return sheet('HOLLOW', 'Battle zone: cut through the middle', 'Long route: cut through the hole, 27 km', ['1 Round the cage', '2 Spires', '3 Canyon floor'], b, c, 'Noon: beams of light that turn with the shutters');
  },
};

const out = process.argv[2];
mkdirSync(out, { recursive: true });
for (const [n, f] of Object.entries(plans)) {
  await sharp(Buffer.from(f())).png().toFile(join(out, `${n}-plan.png`));
  console.log('PLAN', n);
}
