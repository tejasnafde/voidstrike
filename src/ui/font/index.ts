import { buildFont, type FontStyle } from './build';

/** Text and figures at reading size. */
export const TEXT = 'Voidstrike Text';
/** The same letters, heavier: names, values, buttons. */
export const STRONG = 'Voidstrike Strong';
/** Hull lettering: titles and big numbers. */
export const HULL = 'Voidstrike Hull';

export const FONT_STYLES: readonly FontStyle[] = [
  { family: TEXT, stroke: 86, width: 0.94, side: 52 },
  { family: STRONG, stroke: 108, width: 0.98, side: 46 },
  { family: HULL, stroke: 146, width: 0.92, side: 30 },
];

/** System faces with a similar build, for the first frames and for letters the typeface lacks. */
export const FALLBACK = '"Bahnschrift", "DIN Alternate", "Avenir Next", "Segoe UI", sans-serif';

let loading: Promise<void> | null = null;

/** Builds and registers the typeface once per page. */
export function loadFonts(): Promise<void> {
  loading ??= Promise.all(
    FONT_STYLES.map(async (style) => {
      const face = new FontFace(style.family, buildFont(style));
      document.fonts.add(await face.load());
    }),
  ).then(
    () => undefined,
    (e: unknown) => console.warn('Voidstrike typeface did not load, using system faces', e),
  );
  return loading;
}
