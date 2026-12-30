// Player settings, kept in localStorage. src/ui writes them; input, audio and
// render read them and listen for changes.

export interface Settings {
  playerName: string;
  masterVolume: number; // 0..1
  musicVolume: number; // 0..1
  sfxVolume: number; // 0..1
  invertY: boolean;
  /** Stick and mouse sensitivity, 0.5..2. */
  sensitivity: number;
  rumble: boolean;
  /** 'hold': the mouse's virtual stick stays where you leave it. 'spring': it goes back to the centre by itself. */
  mouseSteering: 'hold' | 'spring';
  /** How much the game helps to aim, with a controller or a mouse. */
  aimAssist: 'off' | 'low' | 'standard';
  quality: 'low' | 'medium' | 'high';
  /** Frame rate limit in fps during a match; 0 means follow the display refresh rate. */
  fpsCap: 0 | 60 | 120 | 144 | 240;
}

export const DEFAULT_SETTINGS: Settings = {
  playerName: 'Pilot',
  masterVolume: 0.8,
  musicVolume: 0.6,
  sfxVolume: 1,
  invertY: false,
  sensitivity: 1,
  mouseSteering: 'spring',
  rumble: true,
  aimAssist: 'standard',
  quality: 'high',
  fpsCap: 0,
};

const KEY = 'voidstrike.settings';
const listeners = new Set<(s: Settings) => void>();
let current: Settings | null = null;

export function getSettings(): Settings {
  if (current) return current;
  let stored: Partial<Settings> = {};
  try {
    stored = JSON.parse(globalThis.localStorage?.getItem(KEY) ?? '{}') as Partial<Settings>;
  } catch {
    stored = {};
  }
  current = { ...DEFAULT_SETTINGS, ...stored };
  return current;
}

export function saveSettings(patch: Partial<Settings>): Settings {
  current = { ...getSettings(), ...patch };
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify(current));
  } catch {
    // Storage can be unavailable (private mode); settings then last for the session.
  }
  for (const cb of listeners) cb(current);
  return current;
}

/** Returns a function that removes the listener. */
export function onSettingsChange(cb: (s: Settings) => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}
