export const TICK_RATE = 60;
export const TICK_DT = 1 / TICK_RATE;
/** Host to client snapshots per second. */
export const SNAPSHOT_RATE = 20;

export const TEAM_SIZE = 5;
export const MAX_PLAYERS = TEAM_SIZE * 2;
export const ARENA_RADIUS = 6000;

export const LOCAL_PILOT_ID = 'local';

export const TEAM_NAMES = ['Helios Vanguard', 'Umbra Syndicate'] as const;
/** Team accent colours (hex): engine glow, lasers, HUD markers. */
export const TEAM_COLORS = [0x35c8ff, 0xff4a3a] as const;
