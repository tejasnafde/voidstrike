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
type Face = keyof typeof FACES;

export class Pen {
  /** One design pixel at 1440 by 900. */
  u = 1;
  constructor(readonly c: CanvasRenderingContext2D) {}

  /** Stroke the current path in `color`, `w` design pixels wide. */
  line(color: string, w: number, alpha = 1): void {
    const { c, u } = this;
    c.globalAlpha = alpha * 0.5;
    c.strokeStyle = '#05080a';
    c.lineWidth = (w + 2.4) * u;
    c.stroke();
    c.globalAlpha = alpha;
    c.strokeStyle = color;
    c.lineWidth = w * u;
    c.stroke();
    c.globalAlpha = 1;
  }

  fill(color: string, alpha = 1): void {
    const { c, u } = this;
    c.globalAlpha = alpha * 0.5;
    c.strokeStyle = '#05080a';
    c.lineWidth = 2.4 * u;
    c.stroke();
    c.globalAlpha = alpha;
    c.fillStyle = color;
    c.fill();
    c.globalAlpha = 1;
  }

  /** Text on its baseline. Returns its width. */
  text(s: string, x: number, y: number, size: number, color = INK, align: CanvasTextAlign = 'left', face: Face = 'strong', alpha = 1): number {
    const { c, u } = this;
    c.font = `${(size * u).toFixed(1)}px ${FACES[face]}`;
    c.textAlign = align;
    c.globalAlpha = alpha * 0.55;
    c.strokeStyle = '#05080a';
    c.lineWidth = 3 * u;
    c.strokeText(s, x, y);
    c.globalAlpha = alpha;
    c.fillStyle = color;
    c.fillText(s, x, y);
    c.globalAlpha = 1;
    return c.measureText(s).width;
  }

  /** Text on a plate: no dark edge. */
  plain(s: string, x: number, y: number, size: number, color: string): void {
    const { c, u } = this;
    c.font = `${(size * u).toFixed(1)}px ${FACES.strong}`;
    c.textAlign = 'left';
    c.fillStyle = color;
    c.fillText(s, x, y);
  }

  width(s: string, size: number, face: Face = 'strong'): number {
    this.c.font = `${(size * this.u).toFixed(1)}px ${FACES[face]}`;
    return this.c.measureText(s).width;
  }

  path(pts: readonly (readonly [number, number])[], close = false): void {
    const { c } = this;
    c.beginPath();
    pts.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
    if (close) c.closePath();
  }

  /** Part of a polyline, from share a to share b of its length. */
  part(pts: readonly (readonly [number, number])[], a: number, b: number): void {
    const { c } = this;
    c.beginPath();
    if (b <= a) return;
    let total = 0;
    for (let i = 1; i < pts.length; i++) total += Math.hypot(pts[i]![0] - pts[i - 1]![0], pts[i]![1] - pts[i - 1]![1]);
    const from = a * total;
    const to = b * total;
    let at = 0;
    let open = false;
    for (let i = 1; i < pts.length; i++) {
      const [x0, y0] = pts[i - 1]!;
      const [x1, y1] = pts[i]!;
      const l = Math.hypot(x1 - x0, y1 - y0);
      const s = Math.max(0, (from - at) / l);
      const e = Math.min(1, (to - at) / l);
      if (e > 0 && s < 1 && e > s) {
        if (!open) c.moveTo(x0 + (x1 - x0) * s, y0 + (y1 - y0) * s);
        c.lineTo(x0 + (x1 - x0) * e, y0 + (y1 - y0) * e);
        open = true;
      }
      at += l;
    }
  }

  /** The leaning plate used all over the menus. */
  plate(x: number, y: number, w: number, h: number, color: string, alpha = 1): void {
    const { c } = this;
    const s = h * 0.249;
    this.path([[x + s, y], [x + w, y], [x + w - s, y + h], [x, y + h]], true);
    c.globalAlpha = alpha;
    c.fillStyle = color;
    c.fill();
    c.globalAlpha = 1;
  }
}
