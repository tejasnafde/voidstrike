// The pictures of the menus, and the marks of the two sides. The seats are renders of our own ship
// models. art/menu/ comes from dev/stills.html (the mode cards) and dev/sunrise.mjs (the verdicts).

import type { ShipClassId, Team } from '../shared/types';
import { svg } from './dom';

const SEATS = import.meta.glob<string>('./art/seats/*.webp', { eager: true, query: '?url', import: 'default' });
const MENU = import.meta.glob<string>('./art/menu/*.webp', { eager: true, query: '?url', import: 'default' });

export const SIDE_IDS = ['helios', 'umbra'] as const;

/** A ship, or the sky behind it: dark, or with the sun up. */
export const seatArt = (team: Team, what: ShipClassId | 'night' | 'dawn'): string => SEATS[`./art/seats/${SIDE_IDS[team]}-${what}.webp`]!;
export const menuArt = (name: string): string | undefined => MENU[`./art/menu/${name}.webp`];
export const backdrop = (url: string | undefined): string => (url ? `url("${url}")` : 'none');

const EMBLEMS = [
  'M0 7L22 14L28 0L34 14L56 7L48 17L34 21L28 39L22 21L8 17Z M10 21L20 24L23 32L15 28ZM46 21L36 24L33 32L41 28Z',
  'M0 0L18 8L28 25L38 8L56 0L43 26L28 39L13 26Z M20 3L28 7L36 3L28 18Z',
];
export const emblem = (team: number): SVGSVGElement => svg('0 0 56 40', `<path d="${EMBLEMS[team]}"/>`);

let asked = false;
/** Called once the title is in use, so that no picture of a later screen competes with it. */
export function preloadMenuArt(): void {
  if (asked) return;
  asked = true;
  for (const src of Object.values(MENU)) new Image().src = src;
}
