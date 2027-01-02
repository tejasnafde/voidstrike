// What the player picked last time: match rules, side and ship.

import { LAST_LIGHT, LAST_WING } from '../shared/constants';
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

/** Modes that end when their minutes run out. */
export const hasMinutes = (mode: GameMode): boolean => mode === 'fleet' || mode === 'dogfight';

/**
 * How long the match may take, in seconds. Last Wing has its own clock: every round it can have, with the pauses.
 * Nothing ends a Last Light by time, so this only says how long a seat in it is kept: half an hour is twice a long one.
 */
export const matchSeconds = (s: Setup): number =>
  hasMinutes(s.mode) ? s.minutes * 60 : s.mode === 'lastlight' ? 1800 : LAST_WING.maxRounds * (LAST_WING.roundSec + LAST_WING.pauseSec + LAST_WING.relaunchSec);

export const MODES: readonly Option<GameMode>[] = [
  { value: 'fleet', label: 'Fleet Assault', help: 'Win the dogfight to open an attack on the enemy flagship. Break its generators, then its hull or the reactor in its hangar.' },
  { value: 'dogfight', label: 'Dogfight', help: 'Flagships cannot be harmed. First side to the kill limit wins.' },
  { value: 'lastwing', label: 'Last Wing', help: `No respawns in a round. The side with the last ship flying takes it, and ${LAST_WING.wins} rounds win the match.` },
  { value: 'lastlight', label: 'Last Light', help: `Hold your flagship together against ${LAST_LIGHT.waves} waves of bots. Every fifth wave brings a boss.` },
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
export const LENGTHS: readonly Option<number>[] = [5, 10, 15, 20].map((m) => ({ value: m, label: `${m}` }));
export const LIMITS: readonly Option<number>[] = [15, 30, 50].map((k) => ({ value: k, label: `${k}` }));
