// What the player picked last time: match rules, side and ship.

import { LAST_WING } from '../shared/constants';
import type { GameMode, ShipClassId, Team } from '../shared/types';
import type { Option } from './controls';

export interface Setup {
  mode: GameMode;
  team: Team;
  cls: ShipClassId;
  botSkill: number;
  minutes: number;
  killLimit: number;
}

const DEFAULTS: Setup = { mode: 'fleet', team: 0, cls: 'fighter', botSkill: 0.4, minutes: 10, killLimit: 30 };
const KEY = 'voidstrike.setup';

export function loadSetup(): Setup {
  try {
    const s = { ...DEFAULTS, ...(JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Setup>) };
    const known = MODES.some((o) => o.value === s.mode) && SIDES.some((o) => o.value === s.team) && ['interceptor', 'fighter', 'bomber'].includes(s.cls);
    return known ? s : { ...DEFAULTS };
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveSetup(s: Setup): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    // Storage can be unavailable; the choice then lasts for the session.
  }
}

/** How long the match may take, in seconds. Last Wing has its own clock: every round it can have, with the pauses. */
export const matchSeconds = (s: Setup): number =>
  s.mode === 'lastwing' ? LAST_WING.maxRounds * (LAST_WING.roundSec + LAST_WING.pauseSec + LAST_WING.relaunchSec) : s.minutes * 60;

export const MODES: readonly (Option<GameMode> & { fact: (killLimit: number) => string })[] = [
  { value: 'fleet', label: 'Fleet Assault', fact: () => 'Destroy the flagship' },
  { value: 'dogfight', label: 'Dogfight', fact: (killLimit) => `First to ${killLimit} kills` },
  { value: 'lastwing', label: 'Last Wing', fact: () => 'No respawns, best of five' },
];
export const SIDES: readonly Option<Team>[] = [
  { value: 0, label: 'Helios Vanguard' },
  { value: 1, label: 'Umbra Syndicate' },
];
export const SKILLS: readonly Option<number>[] = [
  { value: 0.15, label: 'Cadet' },
  { value: 0.4, label: 'Pilot' },
  { value: 0.65, label: 'Veteran' },
  { value: 0.95, label: 'Ace' },
];
export const SHIPS: readonly Option<ShipClassId>[] = [
  { value: 'interceptor', label: 'Interceptor' },
  { value: 'fighter', label: 'Fighter' },
  { value: 'bomber', label: 'Bomber' },
];
export const LENGTHS: readonly Option<number>[] = [5, 10, 15, 20].map((m) => ({ value: m, label: `${m}` }));
export const LIMITS: readonly Option<number>[] = [15, 30, 50].map((k) => ({ value: k, label: `${k}` }));
