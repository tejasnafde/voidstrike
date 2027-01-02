export const TICK_RATE = 60;
export const TICK_DT = 1 / TICK_RATE;
/** Host to client snapshots per second. */
export const SNAPSHOT_RATE = 20;

export const TEAM_SIZE = 5;
export const MAX_PLAYERS = TEAM_SIZE * 2;
export const ARENA_RADIUS = 6000;

/** Last Wing: best of five. maxRounds ends a match of many drawn rounds. */
export const LAST_WING = { wins: 3, maxRounds: 7, roundSec: 150, pauseSec: 4, relaunchSec: 3 } as const;

/** Last Light: hold the flagship against waves of bots. First numbers; tune them with BALANCE=1 in tests/sim/lastlight.balance.test.ts. */
export const LAST_LIGHT = {
  waves: 10,
  /** Every fifth wave brings a boss. */
  bossEvery: 5,
  /** Enemies in wave 1, how many more each wave has, and the share more for each pilot after the first. */
  first: 6,
  perWave: 1.5,
  perPilot: 0.1,
  /** A boss wave has this share of the usual enemies, and the boss. */
  escorts: 0.7,
  /** Seconds between the last kill and the next launch. */
  pauseSec: 6,
  /** Lives at the start, more for each pilot, and more after each wave. */
  lives: 2,
  livesPerPilot: 2,
  livesPerWave: 1,
  maxLives: 20,
  /** Share of the hull that comes back in a pause, along with one generator. */
  repairHull: 0.1,
  /** Skill of the bots that fly with the players, at every setting. */
  wingSkill: 0.65,
  /** The enemy's skill: this share of the one picked in the menu, and this much more in wave 1 and in the last one. */
  skillShare: 0.75,
  skillFrom: -0.05,
  skillTo: 0.2,
  /** armour: share of each hit that counts. guns: damage of its own shots, times this. Hull and shield above 655 do not fit a snapshot. */
  boss: { scale: 2.5, hull: 600, shield: 300, armour: 0.4, guns: 1.6 },
} as const;

export const isBossWave = (n: number): boolean => n % LAST_LIGHT.bossEvery === 0;

export const LOCAL_PILOT_ID = 'local';

export const TEAM_NAMES = ['Helios Vanguard', 'Umbra Syndicate'] as const;
/** Team accent colours (hex): engine glow, lasers, HUD markers. */
export const TEAM_COLORS = [0x35c8ff, 0xff4a3a] as const;
