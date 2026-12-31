// Drawing for the HUD. Every stroke gets a dark edge first, so the instruments
// read over a white explosion as well as over empty space.

import { TEAM_COLORS } from '../../shared/constants';
import type { Team } from '../../shared/types';
import { FALLBACK, HULL, STRONG, TEXT } from '../font';

const hex = (c: number): string => `#${c.toString(16).padStart(6, '0')}`;

/** Colour says whose side it is, or that you are in danger. Nothing else has a colour. */
export const INK = '#eceee8';
export const DANGER = '#ffb52e';
export const SIDE: readonly [string, string] = [hex(TEAM_COLORS[0]), hex(TEAM_COLORS[1])];
export const sideOf = (t: Team): string => SIDE[t];

const FACES = { text: `"${TEXT}", ${FALLBACK}`, strong: `"${STRONG}", ${FALLBACK}`, hull: `"${HULL}", ${FALLBACK}` };
export type Face = keyof typeof FACES;
const TAN = Math.SQRT2 - 1;
/** Small HUD labels promote to the heavier face and stay above this pixel size so strokes stay solid. */
const SMALL_LABEL_PX = 17;
const MIN_LABEL_PX = 11.5;

export class Pen {
  /** One design pixel at 1440 by 900. */
  u = 1;
  private fontCache = new Map<string, string>();
  private widthCache = new Map<string, number>();
  private curFont = '';
  private curAlign: CanvasTextAlign | '' = '';
  private curStroke = '';
  private curFill = '';
  private curLineWidth = -1;
  private curAlpha = 1;

  constructor(readonly c: CanvasRenderingContext2D) {}

  /** Reset cached Canvas 2D state after resize or font load. */
  resetState(u = this.u): void {
    if (u !== this.u) {
      this.u = u;
      this.fontCache.clear();
      this.widthCache.clear();
    }
    this.curFont = '';
    this.curAlign = '';
    this.curStroke = '';
    this.curFill = '';
    this.curLineWidth = -1;
    this.curAlpha = 1;
    this.c.globalAlpha = 1;
  }

  /** Drop cached measured widths once custom fonts finish loading. */
  clearWidths(): void {
    this.widthCache.clear();
  }

  private fontOf(size: number, face: Face): string {
    const key = `${face}:${size}`;
    let f = this.fontCache.get(key);
    if (f === undefined) {
      const scaled = size * this.u;
      const px = scaled < MIN_LABEL_PX ? MIN_LABEL_PX : scaled;
      const resolved: Face = face === 'text' && scaled <= SMALL_LABEL_PX ? 'strong' : face;
      f = `${px.toFixed(1)}px ${FACES[resolved]}`;
      if (this.fontCache.size > 64) this.fontCache.clear();
      this.fontCache.set(key, f);
    }
    return f;
  }

  private setFont(size: number, face: Face): void {
    const f = this.fontOf(size, face);
    if (f !== this.curFont) {
      this.curFont = f;
      this.c.font = f;
    }
  }

  private setAlign(align: CanvasTextAlign): void {
    if (align !== this.curAlign) {
      this.curAlign = align;
      this.c.textAlign = align;
    }
  }

  private setStroke(color: string): void {
    if (color !== this.curStroke) {
      this.curStroke = color;
      this.c.strokeStyle = color;
    }
  }

  private setFill(color: string): void {
    if (color !== this.curFill) {
      this.curFill = color;
      this.c.fillStyle = color;
    }
  }

  private setLineWidth(w: number): void {
    if (w !== this.curLineWidth) {
      this.curLineWidth = w;
      this.c.lineWidth = w;
    }
  }

  setAlpha(a: number): void {
    if (a !== this.curAlpha) {
      this.curAlpha = a;
      this.c.globalAlpha = a;
    }
  }

  /** Stroke the current path in `color`, `w` design pixels wide. */
  line(color: string, w: number, alpha = 1): void {
    const { c, u } = this;
    this.setAlpha(alpha * 0.5);
    this.setStroke('#05080a');
    this.setLineWidth((w + 2.4) * u);
    c.stroke();
    this.setAlpha(alpha);
    this.setStroke(color);
    this.setLineWidth(w * u);
    c.stroke();
    this.setAlpha(1);
  }

  fill(color: string, alpha = 1): void {
    const { c, u } = this;
    this.setAlpha(alpha * 0.5);
    this.setStroke('#05080a');
    this.setLineWidth(2.4 * u);
    c.stroke();
    this.setAlpha(alpha);
    this.setFill(color);
    c.fill();
    this.setAlpha(1);
  }

  /** Fill a rectangle without edge stroke, keeping cached state synchronized. */
  fillRect(x: number, y: number, w: number, h: number, color: string, alpha = 1): void {
    this.setAlpha(alpha);
    this.setFill(color);
    this.c.fillRect(x, y, w, h);
    this.setAlpha(1);
  }

  /** Text on its baseline without forcing a synchronous measureText layout call. */
  text(s: string, x: number, y: number, size: number, color = INK, align: CanvasTextAlign = 'left', face: Face = 'strong', alpha = 1): void {
    const { c, u } = this;
    this.setFont(size, face);
    this.setAlign(align);
    // Faded text keeps most of its edge, or it is lost over the moon. Round, or sharp letters grow spikes.
    this.setStroke('#05080a');
    c.lineJoin = 'round';
    this.setAlpha(alpha * 0.7);
    this.setLineWidth(6 * u);
    c.strokeText(s, x, y);
    this.setAlpha(Math.min(1, alpha * 1.1));
    this.setLineWidth(3.4 * u);
    c.strokeText(s, x, y);
    c.lineJoin = 'miter';
    this.setAlpha(alpha);
    this.setFill(color);
    c.fillText(s, x, y);
    this.setAlpha(1);
  }

  /** Text on a plate: no dark edge. */
  plain(s: string, x: number, y: number, size: number, color: string): void {
    this.setFont(size, 'strong');
    this.setAlign('left');
    this.setAlpha(1);
    this.setFill(color);
    this.c.fillText(s, x, y);
  }

  width(s: string, size: number, face: Face = 'strong'): number {
    const key = `${face}:${size}:${s}`;
    let w = this.widthCache.get(key);
    if (w !== undefined) return w;
    this.setFont(size, face);
    w = this.c.measureText(s).width;
    if (this.widthCache.size > 256) this.widthCache.clear();
    this.widthCache.set(key, w);
    return w;
  }

  path(pts: readonly (readonly [number, number])[], close = false): void {
    const { c } = this;
    c.beginPath();
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i]!;
      if (i) c.lineTo(p[0], p[1]);
      else c.moveTo(p[0], p[1]);
    }
    if (close) c.closePath();
  }

  /** Zero-allocation single segment path. */
  seg(x0: number, y0: number, x1: number, y1: number): void {
    const { c } = this;
    c.beginPath();
    c.moveTo(x0, y0);
    c.lineTo(x1, y1);
  }

  /** Append a segment to an open path for batched stroking. */
  addSeg(x0: number, y0: number, x1: number, y1: number): void {
    const { c } = this;
    c.moveTo(x0, y0);
    c.lineTo(x1, y1);
  }

  /** Zero-allocation 3-point polyline or triangle. */
  poly3(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number, close = false): void {
    const { c } = this;
    c.beginPath();
    c.moveTo(x0, y0);
    c.lineTo(x1, y1);
    c.lineTo(x2, y2);
    if (close) c.closePath();
  }

  /** Zero-allocation diamond centred on (x, y) with radius r. */
  diamond(x: number, y: number, r: number): void {
    const { c } = this;
    c.beginPath();
    c.moveTo(x, y - r);
    c.lineTo(x + r, y);
    c.lineTo(x, y + r);
    c.lineTo(x - r, y);
    c.closePath();
  }

  /** Zero-allocation closed octagon centred on (x, y) with inner radius r. */
  octagon(x: number, y: number, r: number): void {
    const { c } = this;
    const s = r * TAN;
    c.beginPath();
    c.moveTo(x - s, y - r);
    c.lineTo(x + s, y - r);
    c.lineTo(x + r, y - s);
    c.lineTo(x + r, y + s);
    c.lineTo(x + s, y + r);
    c.lineTo(x - s, y + r);
    c.lineTo(x - r, y + s);
    c.lineTo(x - r, y - s);
    c.closePath();
  }

  /** Part of a flat-packed polyline [x0, y0, x1, y1, ...], from share a to share b of its length. */
  partFlat(pts: Float64Array, count: number, a: number, b: number): void {
    const { c } = this;
    c.beginPath();
    if (b <= a || count < 2) return;
    let total = 0;
    for (let i = 1; i < count; i++) {
      const dx = pts[i * 2]! - pts[(i - 1) * 2]!;
      const dy = pts[i * 2 + 1]! - pts[(i - 1) * 2 + 1]!;
      total += Math.sqrt(dx * dx + dy * dy);
    }
    const from = a * total;
    const to = b * total;
    let at = 0;
    let open = false;
    for (let i = 1; i < count; i++) {
      const x0 = pts[(i - 1) * 2]!;
      const y0 = pts[(i - 1) * 2 + 1]!;
      const x1 = pts[i * 2]!;
      const y1 = pts[i * 2 + 1]!;
      const dx = x1 - x0;
      const dy = y1 - y0;
      const l = Math.sqrt(dx * dx + dy * dy);
      const s = Math.max(0, (from - at) / l);
      const e = Math.min(1, (to - at) / l);
      if (e > 0 && s < 1 && e > s) {
        if (!open) c.moveTo(x0 + dx * s, y0 + dy * s);
        c.lineTo(x0 + dx * e, y0 + dy * e);
        open = true;
      }
      at += l;
    }
  }

  /** The leaning plate used all over the menus. */
  plate(x: number, y: number, w: number, h: number, color: string, alpha = 1): void {
    const { c } = this;
    const s = h * 0.249;
    c.beginPath();
    c.moveTo(x + s, y);
    c.lineTo(x + w, y);
    c.lineTo(x + w - s, y + h);
    c.lineTo(x, y + h);
    c.closePath();
    this.setAlpha(alpha);
    this.setFill(color);
    c.fill();
    this.setAlpha(1);
  }
}
