// What the player picked last time: match rules, side and ship.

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

export const MODES: readonly Option<GameMode>[] = [
  { value: 'fleet', label: 'Fleet Assault', help: 'Destroy the enemy flagship. Its hull is sealed until all three shield generators are down.' },
  { value: 'dogfight', label: 'Dogfight', help: 'Flagships cannot be harmed. First side to the kill limit wins.' },
];
export const SIDES: readonly Option<Team>[] = [
  { value: 0, label: 'Helios Vanguard', help: 'Pale hulls, gold trim, cyan fire.' },
  { value: 1, label: 'Umbra Syndicate', help: 'Dark hulls, crimson engines, red fire.' },
];
export const SKILLS: readonly Option<number>[] = [
  { value: 0.15, label: 'Cadet', help: 'Bots shoot wide and rarely chase.' },
  { value: 0.4, label: 'Pilot', help: 'Bots hold formation and punish straight flying.' },
  { value: 0.65, label: 'Veteran', help: 'Bots lead their shots and dodge your missiles.' },
  { value: 0.95, label: 'Ace', help: 'Bots miss very little.' },
];
export const LENGTHS: readonly Option<number>[] = [5, 10, 15, 20].map((m) => ({ value: m, label: `${m}`, help: `The clock runs for ${m} minutes. The higher score wins if it runs out.` }));
export const LIMITS: readonly Option<number>[] = [15, 30, 50].map((k) => ({ value: k, label: `${k}`, help: `First side to ${k} kills wins.` }));
