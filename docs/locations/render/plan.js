// The labelled plans, drawn from the same numbers as the 3D pictures (layout.js).
import { HINGE, LONGFALL, STORMWELL, SUNFORGE } from './layout.js';

const C = { ground: '#0d0b0b', panel: '#151212', line: '#4d4340', text: '#eae4dc', soft: '#a89d93', helios: '#4cc9ff', umbra: '#ff4f43', cover: '#5b524c', edge: '#8d8178', hazard: '#ff9a3c', r1: '#ffe08a', r2: '#9be8b4', r3: '#d3a8ff', fly: '#f3ece2', fight: '#ff7a52' };
const FONT = '"DejaVu Sans Condensed", "Liberation Sans Narrow", "Arial Narrow", Arial, sans-serif';

/** s: pixels per metre. map: world point to panel metres, x to the right and y down. */
class Panel {
  constructor(svg, x, y, w, h, title) {
    this.svg = svg; Object.assign(this, { x, y, w, h });
    this.put('rect', { x, y, width: w, height: h, rx: 4, fill: C.panel });
    this.text(x + 20, y + 32, title, 20, C.text, 'start', 700);
  }
  put(tag, attrs, text) {
    const e = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    if (text !== undefined) e.textContent = text;
    this.svg.append(e);
    return e;
  }
  text(x, y, t, size = 16, fill = C.soft, anchor = 'start', weight = 400) {
    String(t).split('\n').forEach((line, i) => this.put('text', { x, y: y + i * size * 1.25, 'font-size': size, fill, 'text-anchor': anchor, 'font-weight': weight, ...(fill === '#14100e' ? {} : { stroke: C.panel, 'stroke-width': 4, 'paint-order': 'stroke' }) }, line));
  }
  view(cx, cy, s) { this.cx = cx; this.cy = cy; this.s = s; }
  p(a, b) { return [this.cx + a * this.s, this.cy + b * this.s]; }
  line(pts, attrs) { this.put('path', { d: pts.map((q, i) => `${i ? 'L' : 'M'}${this.p(...q).map((v) => v.toFixed(1)).join(' ')}`).join(' '), fill: 'none', 'stroke-linejoin': 'round', 'stroke-linecap': 'round', ...attrs }); }
  circle(a, b, r, attrs) { const [x, y] = this.p(a, b); this.put('circle', { cx: x, cy: y, r: r * this.s, ...attrs }); }
  box(a, b, w, h, deg, attrs) { const [x, y] = this.p(a, b); this.put('rect', { x: x - (w * this.s) / 2, y: y - (h * this.s) / 2, width: w * this.s, height: h * this.s, transform: `rotate(${deg} ${x} ${y})`, ...attrs }); }
  label(a, b, t, o = {}) { const [x, y] = this.p(a, b); this.text(x + (o.dx ?? 0), y + (o.dy ?? 0), t, o.size ?? 16, o.fill ?? C.soft, o.anchor ?? 'middle', o.weight ?? 400); }
  scale(metres, name) {
    const w = metres * this.s; const x = this.x + this.w - 24 - w; const y = this.y + this.h - 22;
    this.put('path', { d: `M${x} ${y - 7} V${y} H${x + w} V${y - 7}`, fill: 'none', stroke: C.text, 'stroke-width': 2 });
    this.text(x + w / 2, y - 12, name, 15, C.text, 'middle');
  }
  flagship(a, b, team, name, up = false) {
    const c = team ? C.umbra : C.helios;
    this.circle(a, b, 1500, { fill: 'none', stroke: c, 'stroke-width': 1.4, 'stroke-dasharray': '3 7', opacity: 0.8 });
    this.box(a, b, up ? 420 : 420, up ? 280 : 820, 0, { fill: c });
    this.label(a, b, name, { dy: (up ? 200 : 480) * this.s + 20, fill: c, weight: 700 });
  }
  route(pts, colour, n, at = 1) {
    this.line(pts, { stroke: colour, 'stroke-width': 2.6, opacity: 0.95 });
    for (const q of pts) { const [x, y] = this.p(...q); this.put('circle', { cx: x, cy: y, r: 4, fill: colour }); }
    const [x, y] = this.p(...pts[at]);
    this.put('circle', { cx: x, cy: y, r: 12, fill: colour });
    this.text(x, y + 6, n, 16, '#14100e', 'middle', 700);
  }
  /** stages: { to: index of the last point, kind: 'FLYING' | 'COMBAT', label, dx, dy, anchor } */
  long(pts, stages) {
    const far = (a) => a.slice(1).reduce((n, q, i) => n + Math.hypot(q[0] - a[i][0], q[1] - a[i][1]), 0) / 1000;
    this.km = far(pts);
    console.info(`STATS long route ${this.km.toFixed(1)} km, stages ${stages.map((s, i) => far(pts.slice(i ? stages[i - 1].to : 0, s.to + 1)).toFixed(1)).join(' ')}`);
    let from = 0;
    stages.forEach((st, i) => {
      const part = pts.slice(from, st.to + 1);
      const c = st.kind === 'COMBAT' ? C.fight : C.fly;
      this.line(part, { stroke: c, 'stroke-width': st.kind === 'COMBAT' ? 9 : 3.4, opacity: st.kind === 'COMBAT' ? 0.85 : 1, ...(st.kind === 'COMBAT' ? {} : { 'stroke-dasharray': '11 7' }) });
      const m = part[Math.floor(part.length / 2)];
      this.label(...m, `${i + 1}  ${st.kind}\n${st.label}`, { fill: c, size: 15, dx: st.dx ?? 16, dy: st.dy ?? 0, anchor: st.anchor ?? 'start' });
      from = st.to;
    });
  }
}

const hex = (x, y, r, turn = 0) => Array.from({ length: 7 }, (_, k) => [x + Math.sin((k * Math.PI) / 3 + turn) * r, y + Math.cos((k * Math.PI) / 3 + turn) * r]);
const arc = (x, y, r, a, b, n = 40) => Array.from({ length: n + 1 }, (_, k) => { const t = ((a + ((b - a) * k) / n) * Math.PI) / 180; return [x + Math.cos(t) * r, y + Math.sin(t) * r]; });

// In the top views z runs to the left, so Helios is left and Umbra right; x runs down.
const PLACES = {
  sunforge: {
    title: 'SUNFORGE', battle: 'Battle zone from above, 13 km across', routes: ['Pour line: straight under the Crucible, fast and open', 'Shield steps: hop from shade to shade, gaps of 0.8 to 1.0 km', 'Slag ducts: covered pipes, 140 m bore, slow'],
    hazard: 'Solar flare: shade only above a shield. The front crosses the zone in 6 s, side to side, so it is fair.',
    draw(p) {
      p.view(p.x + 490, p.y + 395, 0.0705);
      for (const q of SUNFORGE.plates) p.put('polygon', { points: hex(-q.z, q.x, q.r, Math.PI / 2).map((v) => p.p(...v).join(',')).join(' '), fill: C.cover, stroke: C.hazard, 'stroke-width': 2 });
      for (let k = 0; k < 5; k++) p.line([[-5900, -3200 - k * 130], [5900, -3200 - k * 130]], { stroke: C.hazard, 'stroke-width': 2, opacity: 0.8 - k * 0.16 });
      p.label(-5900, -2880, 'flare front, 1.8 km/s, moving down', { fill: C.hazard, anchor: 'start' });
      for (const d of SUNFORGE.ducts) p.line([[-d.a[2], d.a[0]], [-d.b[2], d.b[0]]], { stroke: C.edge, 'stroke-width': 11 });
      p.circle(0, 0, 440, { fill: C.hazard, opacity: 0.85 });
      p.label(0, 830, 'Crucible', { fill: C.text });
      p.route([[-3300, 0], [-2300, 90], [-1100, 120], [0, 60], [1100, 120], [2300, 90], [3300, 0]], C.r1, 1, 1);
      p.route([[-3300, 500], [-2600, 1200], [-1500, 2350], [0, 1000], [1500, 2350], [2600, 1200], [3300, 500]], C.r2, 2, 2);
      p.route([[-3300, -500], [-2800, -1050], [-2150, -1700], [-760, -2350], [760, -2350], [2150, -1700], [2800, -1050], [3300, -500]], C.r3, 3, 3);
      p.flagship(-SUNFORGE.berth, 0, 0, 'Helios'); p.flagship(SUNFORGE.berth, 0, 1, 'Umbra');
      p.scale(2000, '2 km');
    },
    longTitle: 'Long route from the side: the Slagway', long(p) {
      p.view(p.x + 24, p.y + 225, 0.0184);
      p.put('rect', { x: p.x, y: p.y + 365, width: p.w, height: 36, fill: '#8a2a0c' }); p.text(p.x + p.w / 2, p.y + 389, 'the star, 4 km below', 16, '#ffd9b0', 'middle');
      for (let i = 0; i < 15; i++) p.box(1000 + i * 1180, 900 + 500 * Math.sin(i * 0.9), 760 - (i % 3) * 160, 110, 0, { fill: C.cover, stroke: C.hazard, 'stroke-width': 1.4 });
      p.box(24300, 900, 8200, 130, 0, { fill: C.cover, stroke: C.hazard, 'stroke-width': 1.4 }); p.label(24300, -3700, 'battle zone', { fill: C.text });
      p.box(24300, -900, 700, 1500, 0, { fill: C.hazard });
      p.long([[300, 300], [3600, 500], [7000, 0], [8200, 300], [9800, 100], [13000, 2600], [17500, 2700], [20500, 200], [24300, -500], [26800, -2200], [28200, -4800]], [
        { to: 2, kind: 'FLYING', label: 'shade to shade', dx: -40, dy: -70 }, { to: 4, kind: 'COMBAT', label: 'Ladle Yard guns', dx: -30, dy: -112 },
        { to: 7, kind: 'FLYING', label: 'under the shields', dx: -110, dy: 50 }, { to: 8, kind: 'COMBAT', label: 'free the Crucible', dx: -190, dy: -48 }, { to: 10, kind: 'FLYING', label: 'out, as\nshade shrinks', dx: -6, dy: 74, anchor: 'middle' }]);
      p.scale(5000, '5 km');
    },
  },
  stormwell: {
    title: 'STORMWELL', battle: 'Battle zone from above, 12 km across', routes: ['Under the arms: along the riser deck, fast', 'Mast ring: round the lightning masts and lift cells', 'Below decks: between hanging plant, tight and dark'],
    hazard: 'Lightning on one mast: instruments out within 900 m. Updrafts: up to +250 m/s.',
    draw(p) {
      p.view(p.x + 490, p.y + 405, 0.0575);
      p.line(Array.from({ length: 121 }, (_, k) => { const a = (k / 120) * 6.2832; const r = STORMWELL.wall + 190 * Math.sin(a * 9) + 130 * Math.sin(a * 17); return [Math.cos(a) * r, Math.sin(a) * r]; }), { stroke: C.edge, 'stroke-width': 9, opacity: 0.65 });
      p.label(0, -5350, 'cloud wall: pushes you back, no hard edge', { dy: 8 });
      const m0 = STORMWELL.masts[2];
      p.circle(-m0.z, m0.x, 900, { fill: C.hazard, opacity: 0.22 }); p.circle(-m0.z, m0.x, 900, { fill: 'none', stroke: C.hazard, 'stroke-width': 2 });
      p.label(-m0.z, m0.x, 'struck mast, 900 m', { fill: C.hazard, dy: -56 });
      for (const m of STORMWELL.masts) { p.line([[0, 0], [-m.z, m.x]], { stroke: C.cover, 'stroke-width': 7 }); p.circle(-m.z, m.x, 150, { fill: C.text }); }
      for (const c of STORMWELL.cells) p.circle(-c.z, c.x, c.r, { fill: C.cover, stroke: C.edge, 'stroke-width': 2, opacity: 0.9 });
      for (const v of STORMWELL.vents) p.circle(-v.z, v.x, v.r, { fill: 'none', stroke: C.hazard, 'stroke-width': 2.5, 'stroke-dasharray': '5 4' });
      p.circle(0, 0, 560, { fill: C.edge }); p.label(0, 0, 'riser', { fill: '#14100e', dy: 5, weight: 700 });
      const v1 = STORMWELL.vents[4]; p.label(-v1.z, v1.x, 'updraft', { fill: C.hazard, dy: -20, dx: -14 });
      p.route([[-3200, 200], [-1900, 420], [-700, 760], [700, 760], [1900, 420], [3200, 200]], C.r1, 1, 1);
      p.route([[-3200, 500], [-2350, 1500], [-1350, 2450], [0, 2750], [1350, 2450], [2350, 1500], [3200, 500]], C.r2, 2, 3);
      p.route([[-3200, -400], [-2300, -500], [-1250, -720], [0, -820], [1250, -720], [2300, -500], [3200, -400]], C.r3, 3, 1);
      p.flagship(-STORMWELL.berth, 0, 0, 'Helios'); p.flagship(STORMWELL.berth, 0, 1, 'Umbra');
      p.scale(2000, '2 km');
    },
    longTitle: 'Long route from the side: the Intake', long(p) {
      p.view(p.x + 24, p.y + 205, 0.0186);
      p.put('path', { d: `M${p.p(17500, -5800).join(' ')} C${p.p(18800, -2000).join(' ')} ${p.p(18800, 2500).join(' ')} ${p.p(17800, 6300).join(' ')} M${p.p(28600, -5800).join(' ')} C${p.p(27400, -2000).join(' ')} ${p.p(27400, 2500).join(' ')} ${p.p(28200, 6300).join(' ')}`, fill: 'none', stroke: C.edge, 'stroke-width': 8, opacity: 0.65 });
      p.line([[700, -900], [5200, -1500], [10800, 300], [17600, 200], [22700, 0]], { stroke: C.cover, 'stroke-width': 13 });
      p.line([[22900, -3200], [22900, 6000]], { stroke: C.edge, 'stroke-width': 11 }); p.box(22900, 0, 1600, 260, 0, { fill: C.edge });
      p.put('rect', { x: p.x, y: p.y + 345, width: p.w, height: 36, fill: '#6b1d0d' }); p.text(p.x + 200, p.y + 369, 'hot layer', 16, '#ffd9b0', 'middle');
      p.label(20400, 3700, 'the eye', { fill: C.text });
      p.long([[700, -1500], [5200, -2200], [10800, -500], [13200, -500], [16200, -600], [19200, 1200], [21300, 4800], [22200, 5000], [24700, 3600], [25200, 400], [24400, -1600], [23900, -2700]], [
        { to: 2, kind: 'FLYING', label: 'in the pipe or over it', dx: -60, dy: -58 }, { to: 4, kind: 'COMBAT', label: 'pump station, blind', dx: -70, dy: 48 },
        { to: 9, kind: 'FLYING', label: 'dive, then\nride the updraft', dx: -150, dy: -4, anchor: 'middle' }, { to: 11, kind: 'COMBAT', label: 'cut the lift cells', dx: -52, dy: -98 }]);
      p.scale(5000, '5 km');
    },
  },
  longfall: {
    title: 'THE LONG FALL', battle: 'Battle zone from the side, 13 km across', routes: ['Through Highgate: past the hub, fast and open', 'Wreck field: under the falling lengths of tether', 'The shaft: inside the three strands, 100 m wide'],
    hazard: 'Whip: a bend runs down the tether at 900 m/s and sheds couplings.',
    draw(p) {
      p.view(p.x + 490, p.y + 395, 0.0705);
      const wave = (y) => 420 * Math.exp(-(((y - 2700) / 620) ** 2)) * Math.sin((y - 2700) / 330 + 1.2);
      const ys = Array.from({ length: 90 }, (_, i) => -4700 + i * 108);
      for (const o of [-170, 170]) p.line(ys.map((y) => [wave(y) + o, y]), { stroke: C.edge, 'stroke-width': 4 });
      for (let y = -4500; y < 4900; y += 500) p.box(wave(y), y, 480, 70, 0, { fill: y === 2500 || y === 3000 ? C.hazard : C.edge });
      p.label(620, 2750, 'whip, moving down\nshed couplings fly outward', { anchor: 'start', fill: C.hazard });
      p.label(300, -4600, 'the cut', { anchor: 'start', fill: C.text, dx: 10 }); p.box(0, 0, 1780, 150, 0, { fill: C.cover, stroke: C.edge, 'stroke-width': 2 });
      p.label(260, 330, 'Highgate', { fill: C.text, anchor: 'start' });
      for (const k of LONGFALL.wrecks) for (const s of [-1, 1]) p.box(-k.z * s, -k.y, 300, k.len, k.tilt * 57 * s, { fill: C.cover, stroke: C.edge, 'stroke-width': 2 });
      p.route([[-3300, 0], [-1900, -420], [-560, -300], [560, -300], [1900, -420], [3300, 0]], C.r1, 1, 1);
      p.route([[-3300, 350], [-2100, 1250], [-900, 1500], [900, 1500], [2100, 1250], [3300, 350]], C.r2, 2, 1);
      p.route([[-3300, -450], [-1700, -2500], [0, -3600], [0, -2000], [0, 0], [0, 2000], [0, 3900], [1700, 3000], [3300, 550]], C.r3, 3, 3);
      p.flagship(-LONGFALL.berth, 0, 0, 'Helios', true); p.flagship(LONGFALL.berth, 0, 1, 'Umbra', true);
      p.scale(2000, '2 km');
      const [x, y] = p.p(-5900, 2600); p.put('path', { d: `M${x} ${y} v78 m-9 -14 l9 14 l9 -14`, fill: 'none', stroke: C.text, 'stroke-width': 2.4 }); p.text(x + 18, y + 46, 'everything falls;\nthe planet rises', 15, C.soft);
    },
    longTitle: 'Long route, side view turned flat', long(p) {
      p.view(p.x + 24, p.y + 215, 0.0184);
      for (const o of [-260, 260]) p.line(Array.from({ length: 70 }, (_, i) => [i * 410, o + 500 * Math.sin(i / 9) * (i / 70)]), { stroke: C.edge, 'stroke-width': 3.4 });
      for (let i = 1; i < 28; i++) p.box(i * 1010, 500 * Math.sin((i * 1010) / 410 / 9) * ((i * 1010) / 28700), 110, 1000, 0, { fill: C.edge });
      p.box(2400, 0, 260, 3700, 0, { fill: C.cover, stroke: C.edge, 'stroke-width': 2 }); p.label(2400, -2300, 'Highgate', { fill: C.text, dx: 10 });
      p.put('rect', { x: p.x + p.w - 44, y: p.y + 48, width: 44, height: 330, fill: '#7a260e' }); const q = p.put('text', { x: 0, y: 0, 'font-size': 16, fill: '#ffd9b0', 'text-anchor': 'middle', 'font-family': FONT, transform: `translate(${p.x + p.w - 17} ${p.y + 210}) rotate(90)` }, 'air: the tether burns'); void q;
      p.long([[2700, 1200], [5200, 1500], [9200, 1100], [11200, 1300], [13200, 1100], [17200, 1500], [21300, 1100], [23400, 1200], [25500, 1000], [26200, -2400], [23800, -4700]], [
        { to: 2, kind: 'FLYING', label: 'down the outside,\nor inside the shaft', dx: -40, dy: 34 }, { to: 4, kind: 'COMBAT', label: 'guard the\nlast car', dx: -50, dy: -104 },
        { to: 6, kind: 'FLYING', label: 'whip after whip', dx: -78, dy: 34 }, { to: 8, kind: 'COMBAT', label: 'cut six\ncouplings', dx: -40, dy: 34 }, { to: 10, kind: 'FLYING', label: 'pull out through\nthe wreckage', dx: -16, dy: -52, anchor: 'end' }]);
      p.scale(5000, '5 km');
    },
  },
  hinge: {
    title: 'THE HINGE', battle: 'Battle zone from above, unfolded at the gate, 14 km', routes: ['The gate: straight through, 1.5 km wide', 'Left shard: a 480 m window, behind rocks', 'Right shard: a 480 m window, behind slabs'],
    hazard: 'Surge: the gate pulls in all within 1.5 km and throws them to the other side.',
    draw(p) {
      p.view(p.x + 490, p.y + 398, 0.0655);
      const side = (s, fill, name, c) => {
        const d = arc(s * 1900, 0, HINGE.reach, 0, 360, 80).filter(([x]) => x * s > 0); d.sort((a, b) => a[1] - b[1]);
        const sorted = s < 0 ? arc(-1900, 0, HINGE.reach, 69, 291, 60) : arc(1900, 0, HINGE.reach, -111, 111, 60);
        p.put('polygon', { points: sorted.map((v) => p.p(...v).join(',')).join(' '), fill, stroke: c, 'stroke-width': 1.6 });
        p.label(s * 3400, -4050, name, { fill: c, size: 20, weight: 700, dy: -2 });
      };
      side(-1, '#2a0f0a', 'CINDER', '#ff8d5c'); side(1, '#0b211d', 'VERDIGRIS', '#6fe0bd');
      let s = 9; const r = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
      for (let i = 0; i < 60; i++) { const a = 700 + r() * 5600; const b = (r() * 2 - 1) * 3900; if (Math.hypot(a - 3600, b) < 1400 || Math.hypot(a - 1900, b) > 4700 || (Math.abs(b) < 560 && a < 2400)) continue; if (r() < 0.5) p.circle(-a, b, 60 + 190 * r(), { fill: C.cover }); else p.box(a, b, 130, 300 + 420 * r(), r() * 90, { fill: C.cover }); }
      p.circle(0, 0, 1500, { fill: C.hazard, opacity: 0.13 }); p.circle(0, 0, 1500, { fill: 'none', stroke: C.hazard, 'stroke-width': 2, 'stroke-dasharray': '6 5' });
      p.label(0, 1850, 'surge, 1.5 km', { fill: C.hazard, dy: 6 });
      p.line([[0, -4850], [0, 4850]], { stroke: C.line, 'stroke-width': 2, 'stroke-dasharray': '4 6' });
      for (const [b, w] of [[0, 740], [-2700, 240], [2600, 240]]) { p.line([[0, b - w], [0, b + w]], { stroke: '#8ff5d4', 'stroke-width': 7 }); }
      for (const b of [-930, 930]) p.box(0, b, 210, 210, 0, { fill: C.edge });
      p.route([[-3200, 0], [-1900, 130], [-700, 60], [700, -60], [1900, -130], [3200, 0]], C.r1, 1, 1);
      p.route([[-3200, -450], [-2300, -1700], [-1000, -2600], [0, -2700], [1000, -2600], [2300, -1700], [3200, -450]], C.r2, 2, 2);
      p.route([[-3200, 450], [-2300, 1650], [-1000, 2500], [0, 2600], [1000, 2500], [2300, 1650], [3200, 450]], C.r3, 3, 2);
      p.flagship(-HINGE.berth, 0, 0, 'Helios'); p.flagship(HINGE.berth, 0, 1, 'Umbra');
      p.scale(2000, '2 km');
    },
    longTitle: 'Long route from above: the Through-line', long(p) {
      p.view(p.x + 24, p.y + 215, 0.0184);
      p.put('rect', { x: p.x, y: p.y + 52, width: p.w, height: 158, fill: '#2a0f0a' }); p.put('rect', { x: p.x, y: p.y + 210, width: p.w, height: 180, fill: '#0b211d' });
      p.text(p.x + 20, p.y + 76, 'Cinder', 16, '#ff8d5c', 'start', 700); p.text(p.x + 20, p.y + 376, 'Verdigris', 16, '#6fe0bd', 'start', 700);
      for (const [a, b, l] of [[7700, -2300, 3200], [16600, -2500, 3600], [4100, 2500, 3600], [12600, 2500, 2600]]) p.box(a, b, 480, l, 0, { fill: C.cover, stroke: C.edge, 'stroke-width': 2 });
      for (const a of [6000, 9700, 14700, 18800]) p.line([[a - 300, -200], [a + 300, -200]], { stroke: '#8ff5d4', 'stroke-width': 7 });
      p.line([[23500 - 800, -200], [23500 + 800, -200]], { stroke: '#8ff5d4', 'stroke-width': 9 });
      p.long([[900, -2600], [4200, -2400], [6000, -200], [7700, 2300], [9700, -200], [12300, -2500], [14700, -200], [16600, 2400], [18800, -200], [20900, -3000], [23500, -3300], [25600, -2400], [23500, -200], [21900, 2900], [23500, 3600], [25600, 2600], [27600, 1300]], [
        { to: 8, kind: 'FLYING', label: 'a wall here is open there', dx: -180, dy: -98 }, { to: 11, kind: 'COMBAT', label: 'clear Cinder', dx: -36, dy: -42 },
        { to: 15, kind: 'COMBAT', label: 'clear Verdigris', dx: -40, dy: 36 }, { to: 16, kind: 'FLYING', label: 'out', dx: -14, dy: 50 }]);
      p.scale(5000, '5 km');
    },
  },
};

export function plan(name, w, h) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const [k, v] of Object.entries({ width: w, height: h, viewBox: '0 0 1600 900', 'font-family': FONT })) svg.setAttribute(k, v);
  document.body.style.background = C.ground;
  const d = PLACES[name];
  const a = new Panel(svg, 16, 70, 980, 814, d.battle);
  a.text(18, 48, d.title, 36, C.text, 'start', 700);
  d.draw(a);
  const b = new Panel(svg, 1010, 70, 574, 406, '');
  // The long route has its own scale, shown in the same way.
  d.long(b);
  b.text(1030, 102, `${d.longTitle}, ${Math.round(b.km)} km`, 20, C.text, 'start', 700);
  const c = new Panel(svg, 1010, 490, 574, 394, 'Ways through the middle');
  d.routes.forEach((t, i) => { const y = 556 + i * 44; c.put('circle', { cx: 1042, cy: y - 6, r: 12, fill: [C.r1, C.r2, C.r3][i] }); c.text(1042, y, i + 1, 16, '#14100e', 'middle', 700); c.text(1064, y, t, 17, C.text); });
  c.text(1030, 694, 'Dots on a route are the points that bots steer by.', 15);
  c.text(1030, 742, 'Hazard', 20, C.text, 'start', 700);
  const words = d.hazard.split(' '); let line = ''; let y = 772;
  for (const q of words) { if ((line + q).length > 60) { c.text(1030, y, line, 17, C.hazard); line = ''; y += 24; } line += `${q} `; }
  c.text(1030, y, line, 17, C.hazard);
  c.text(1030, 850, 'Dotted circles: 1.5 km kept clear round each flagship.', 15);
  return svg;
}
