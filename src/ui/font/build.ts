// Turns the letter skeletons into a real TrueType font in memory, so the game has
// its own typeface with no font file. The DOM and the canvas HUD both use it.

import { GLYPHS, KERN, type GlyphDef } from './glyphs';

export interface FontStyle {
  family: string;
  /** Stroke thickness in font units (1000 to the em). */
  stroke: number;
  /** Width multiplier on every letter. */
  width: number;
  /** Space at each side of a letter. */
  side: number;
}

export type Pt = [x: number, y: number];

const EM = 1000;
const CAP = 700;
const XH = 510;
const DESC = -178;
const ASCENT = 860;
const DESCENT = -240;

const area = (p: readonly Pt[]): number => {
  let a = 0;
  for (let i = 0; i < p.length; i++) {
    const [x0, y0] = p[i]!;
    const [x1, y1] = p[(i + 1) % p.length]!;
    a += x0 * y1 - x1 * y0;
  }
  return a / 2;
};
/** TrueType fills clockwise contours; holes run the other way. */
const wind = (p: Pt[], hole = false): Pt[] => (area(p) > 0 !== hole ? p.reverse() : p);

/** Offset one vertex by `h` to the left of its path, with a mitred corner. */
function mitre(prev: Pt | null, at: Pt, next: Pt | null, h: number): Pt {
  const unit = (a: Pt, b: Pt): Pt => {
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
  };
  const u = prev ? unit(prev, at) : unit(at, next!);
  const v = next ? unit(at, next) : u;
  const nx = -(u[1] + v[1]);
  const ny = u[0] + v[0];
  const k = h / Math.max(0.35, 1 + u[0] * v[0] + u[1] * v[1]);
  return [at[0] + nx * k, at[1] + ny * k];
}

function strokePath(pts: Pt[], closed: boolean, w: number): Pt[][] {
  const h = w / 2;
  const n = pts.length;
  if (closed) {
    const side = (s: number): Pt[] => pts.map((p, i) => mitre(pts[(i + n - 1) % n]!, p, pts[(i + 1) % n]!, s));
    const a = side(h);
    const b = side(-h);
    const [outer, inner] = Math.abs(area(a)) > Math.abs(area(b)) ? [a, b] : [b, a];
    return [wind(outer), wind(inner, true)];
  }
  // Square ends reach the same outer line as the side of a stroke would.
  const end = (from: Pt, to: Pt): Pt => {
    const l = Math.hypot(to[0] - from[0], to[1] - from[1]) || 1;
    return [to[0] + ((to[0] - from[0]) / l) * h, to[1] + ((to[1] - from[1]) / l) * h];
  };
  const p = [...pts];
  p[0] = end(pts[1]!, pts[0]!);
  p[n - 1] = end(pts[n - 2]!, pts[n - 1]!);
  const side = (s: number): Pt[] => p.map((q, i) => mitre(p[i - 1] ?? null, q, p[i + 1] ?? null, s));
  return [wind([...side(h), ...side(-h).reverse()])];
}

export interface Outline {
  advance: number;
  contours: Pt[][];
}

export function outline(def: GlyphDef, style: FontStyle): Outline {
  const w = style.stroke;
  const width = def.w === 0 ? w : Math.max(w * 1.6, def.w * style.width);
  const side = def.tight ? style.side * 0.42 : style.side;
  const inner = width - w;
  const cut = 46 + w * 0.3;

  const level = (t: string): number => {
    if (t[0] === '@') return w / 2 + Number(t.slice(1)) * (CAP - w);
    return { b: w / 2, c: CAP - w / 2, x: XH - w / 2, d: DESC + w / 2, m: CAP * 0.515, h: XH * 0.53 }[t]!;
  };
  /** Diagonals are cut level, so they start on the outer line of the letter. */
  const edge = (t: string): number => (t === 'b' ? 0 : t === 'c' ? CAP : t === 'x' ? XH : level(t));
  const parse = (tok: string): { x: number; y: string; cut: number } => {
    const m = /^(-?[\d.]+)(@-?[\d.]+|[bcxdmh])([*+]?)$/.exec(tok);
    if (!m) throw new Error(`bad glyph token ${tok}`);
    return { x: Number(m[1]), y: m[2]!, cut: m[3] === '*' ? cut : m[3] === '+' ? cut * 1.7 : 0 };
  };

  const contours: Pt[][] = [];
  for (const path of def.d.split(';')) {
    const text = path.trim();
    if (text.startsWith('/')) {
      const [a, b] = text.slice(1).split(' ').map(parse) as [ReturnType<typeof parse>, ReturnType<typeof parse>];
      const y0 = edge(a.y);
      const y1 = edge(b.y);
      const thin = w * 0.94;
      // Half the level width of the stroke depends on its slope, and the slope on that width.
      let half = w / 2;
      let x0 = 0;
      let x1 = 0;
      for (let i = 0; i < 6; i++) {
        x0 = half + a.x * (width - 2 * half);
        x1 = half + b.x * (width - 2 * half);
        half = (thin / 2) * (Math.hypot(x1 - x0, y1 - y0) / Math.abs(y1 - y0));
        half = Math.min(half, width / 2);
      }
      contours.push(wind([[x0 - half, y0], [x0 + half, y0], [x1 + half, y1], [x1 - half, y1]]));
      continue;
    }
    const toks = text.split(/\s+/);
    const closed = toks.at(-1) === 'z';
    if (closed) toks.pop();
    const raw = toks.map(parse).map((t) => ({ p: [w / 2 + t.x * inner, level(t.y)] as Pt, cut: t.cut }));
    const pts: Pt[] = [];
    raw.forEach(({ p, cut: c }, i) => {
      const prev = raw[i - 1]?.p ?? (closed ? raw.at(-1)!.p : null);
      const next = raw[i + 1]?.p ?? (closed ? raw[0]!.p : null);
      if (!c || !prev || !next) return void pts.push(p);
      const n = raw.length;
      // Two cuts share the side between them; a free end leaves more room.
      const toward = (q: Pt, other: number): Pt => {
        const l = Math.hypot(q[0] - p[0], q[1] - p[1]);
        const k = Math.min(c, l * (raw[(other + n) % n]!.cut ? 0.48 : 0.96)) / l;
        return [p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k];
      };
      pts.push(toward(prev, i - 1), toward(next, i + 1));
    });
    contours.push(...strokePath(pts, closed, w));
  }
  return {
    advance: Math.round(width + side * 2),
    contours: contours.map((c) => c.map(([x, y]) => [Math.round(x + side), Math.round(y)])),
  };
}

// ------------------------------------------------------------- the font file

class Bytes {
  private buf: number[] = [];
  get length(): number {
    return this.buf.length;
  }
  u8(...v: number[]): this {
    for (const x of v) this.buf.push(x & 255);
    return this;
  }
  u16(...v: number[]): this {
    for (const x of v) this.buf.push((x >> 8) & 255, x & 255);
    return this;
  }
  u32(...v: number[]): this {
    for (const x of v) this.buf.push((x >>> 24) & 255, (x >>> 16) & 255, (x >>> 8) & 255, x & 255);
    return this;
  }
  tag(s: string): this {
    for (const ch of s) this.buf.push(ch.charCodeAt(0));
    return this;
  }
  pad(n: number): this {
    while (this.buf.length % n) this.buf.push(0);
    return this;
  }
  add(o: Bytes): this {
    for (const b of o.buf) this.buf.push(b);
    return this;
  }
  sum(): number {
    let s = 0;
    for (let i = 0; i < this.buf.length; i += 4) {
      s = (s + (((this.buf[i]! << 24) | ((this.buf[i + 1] ?? 0) << 16) | ((this.buf[i + 2] ?? 0) << 8) | (this.buf[i + 3] ?? 0)) >>> 0)) >>> 0;
    }
    return s;
  }
  done(): Uint8Array<ArrayBuffer> {
    return Uint8Array.from(this.buf);
  }
}

const bounds = (o: Outline): [number, number, number, number] => {
  const p = o.contours.flat();
  if (!p.length) return [0, 0, 0, 0];
  const xs = p.map((q) => q[0]);
  const ys = p.map((q) => q[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
};

export function buildFont(style: FontStyle): Uint8Array<ArrayBuffer> {
  const chars = Object.keys(GLYPHS).sort((a, b) => a.charCodeAt(0) - b.charCodeAt(0));
  const space: Outline = { advance: Math.round(250 * style.width + 20), contours: [] };
  const notdef: Outline = { advance: 500, contours: [[[80, 0], [80, 700], [420, 700], [420, 0]]] };
  const glyphs: Outline[] = [notdef, space, ...chars.map((c) => outline(GLYPHS[c]!, style))];
  const codes = [32, ...chars.map((c) => c.charCodeAt(0))];
  const gid = new Map(codes.map((c, i) => [c, i + 1]));

  const glyf = new Bytes();
  const loca = new Bytes();
  const hmtx = new Bytes();
  let maxPoints = 0;
  let maxContours = 0;
  const all: [number, number, number, number] = [0, 0, 0, 0];
  for (const g of glyphs) {
    loca.u32(glyf.length);
    const b = bounds(g);
    hmtx.u16(g.advance, b[0]);
    if (!g.contours.length) continue;
    for (const i of [0, 1] as const) all[i] = Math.min(all[i], b[i]);
    for (const i of [2, 3] as const) all[i] = Math.max(all[i], b[i]);
    const pts = g.contours.flat();
    maxPoints = Math.max(maxPoints, pts.length);
    maxContours = Math.max(maxContours, g.contours.length);
    glyf.u16(g.contours.length, ...b);
    let end = -1;
    for (const c of g.contours) glyf.u16((end += c.length));
    glyf.u16(0);
    // Bit 0: on the curve. Bit 6 on the first point: contours may overlap.
    pts.forEach((_, i) => glyf.u8(i === 0 ? 0x41 : 0x01));
    for (const axis of [0, 1] as const) {
      let last = 0;
      for (const p of pts) {
        glyf.u16(p[axis] - last);
        last = p[axis];
      }
    }
    glyf.pad(4);
  }
  loca.u32(glyf.length);

  // cmap format 4, one segment per run of codes.
  const runs: { from: number; to: number; gid: number }[] = [];
  codes.forEach((c, i) => {
    const r = runs.at(-1);
    if (r && r.to === c - 1) r.to = c;
    else runs.push({ from: c, to: c, gid: i + 1 });
  });
  runs.push({ from: 0xffff, to: 0xffff, gid: 0 });
  const segs = runs.length;
  const pow = 2 ** Math.floor(Math.log2(segs));
  const cmap = new Bytes().u16(0, 1, 3, 1).u32(12);
  cmap.u16(4, 16 + segs * 8, 0, segs * 2, pow * 2, Math.log2(pow), (segs - pow) * 2);
  cmap.u16(...runs.map((r) => r.to), 0, ...runs.map((r) => r.from));
  cmap.u16(...runs.map((r) => (r.gid ? r.gid - r.from : 1)), ...runs.map(() => 0));

  const pairs = Object.entries(KERN)
    .map(([p, v]) => [gid.get(p.charCodeAt(0))!, gid.get(p.charCodeAt(1))!, Math.round(v * style.width)] as const)
    .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const kp = 2 ** Math.floor(Math.log2(pairs.length));
  const kern = new Bytes().u16(0, 1, 0, 14 + pairs.length * 6, 1);
  kern.u16(pairs.length, kp * 6, Math.log2(kp), (pairs.length - kp) * 6);
  for (const p of pairs) kern.u16(...p);

  const count = glyphs.length;
  const maxAdvance = Math.max(...glyphs.map((g) => g.advance));
  const names: [number, string][] = [[1, style.family], [2, 'Regular'], [4, style.family], [6, style.family.replace(/\W/g, '')]];
  const strings = new Bytes();
  const name = new Bytes().u16(0, names.length, 6 + names.length * 12);
  for (const [id, s] of names) {
    name.u16(3, 1, 0x409, id, s.length * 2, strings.length);
    strings.u16(...[...s].map((c) => c.charCodeAt(0)));
  }
  name.add(strings);

  const head = new Bytes()
    .u32(0x00010000, 0x00010000, 0, 0x5f0f3cf5)
    .u16(3, EM)
    .u32(0, 0, 0, 0)
    .u16(...all, 0, 8, 2, 1, 0);
  const tables: Record<string, Bytes> = {
    'OS/2': new Bytes()
      .u16(4, 540, 400, 5, 0, 650, 600, 0, 75, 650, 600, 0, 350, 50, 300, 0)
      .u8(0, 0, 0, 0, 0, 0, 0, 0, 0, 0)
      .u32(1, 0, 0, 0)
      .tag('VOID')
      .u16(0x40, 32, Math.max(...codes), ASCENT, DESCENT, 0, ASCENT, -DESCENT)
      .u32(1, 0)
      .u16(XH, CAP, 0, 32, 2),
    cmap,
    glyf,
    head,
    hhea: new Bytes().u32(0x00010000).u16(ASCENT, DESCENT, 0, maxAdvance, 0, 0, maxAdvance, 1, 0, 0, 0, 0, 0, 0, 0, count),
    hmtx,
    kern,
    loca,
    maxp: new Bytes().u32(0x00010000).u16(count, maxPoints, maxContours, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0),
    name,
    post: new Bytes().u32(0x00030000, 0).u16(-100, 50).u32(0, 0, 0, 0, 0),
  };

  const tags = Object.keys(tables).sort();
  const tp = 2 ** Math.floor(Math.log2(tags.length));
  const file = new Bytes().u32(0x00010000).u16(tags.length, tp * 16, Math.log2(tp), (tags.length - tp) * 16);
  let offset = 12 + tags.length * 16;
  for (const t of tags) {
    const b = tables[t]!;
    const size = b.length;
    b.pad(4);
    file.tag(t).u32(b.sum(), offset, size);
    offset += b.length;
  }
  for (const t of tags) file.add(tables[t]!);
  return file.done();
}
