// Names are as wide as their owner likes. The widths come from our own letters, so nothing is measured on the page.

import { outline, type FontStyle } from './font/build';
import { FONT_STYLES, STRONG } from './font';
import { GLYPHS } from './font/glyphs';
import { setText } from './dom';

const FACE: FontStyle = FONT_STYLES.find((s) => s.family === STRONG)!;
const widths = new Map<string, number>();

/** Width in em, in the heavier face. */
export function nameWidth(text: string): number {
  let sum = 0;
  for (const ch of text) {
    let w = widths.get(ch);
    if (w === undefined) {
      const glyph = GLYPHS[ch];
      // A letter we do not have comes from a system face: count it as a wide one.
      w = (glyph ? outline(glyph, FACE).advance : ch === ' ' ? 265 : 900) / 1000;
      widths.set(ch, w);
    }
    sum += w;
  }
  return sum;
}

/** The size, at most `size`, at which the name is no wider than `room`. Same unit in and out. */
export const fitSize = (text: string, size: number, room: number): number => Math.min(size, room / Math.max(0.01, nameWidth(text)));

/** Writes a name into `el`, smaller when it would not fit. One unit: rem by default. */
export function setName(el: HTMLElement, text: string, size: number, room: number, css = (n: number): string => `${n.toFixed(3)}rem`): void {
  if (el.textContent === text) return;
  setText(el, text);
  el.style.fontSize = css(fitSize(text, size, room));
}
