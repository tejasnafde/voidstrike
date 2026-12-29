// The seat this player holds in a running online match, kept in localStorage so
// a game that restarts can go back to it. src/net writes it, src/ui reads it.

export interface SavedMatch {
  /** Room code as shown, for example "KX7-M2Q". */
  code: string;
  /** Peer id, which is also the pilot id in the match. */
  id: string;
  /** Lets this peer back into the room. Never log it. */
  token: string;
  /** Wall clock in ms after which the match is surely over. */
  until: number;
}

const KEY = 'voidstrike.match';

export function savedMatch(now = Date.now()): SavedMatch | null {
  try {
    const m = JSON.parse(globalThis.localStorage?.getItem(KEY) ?? 'null') as Partial<SavedMatch> | null;
    if (!m || typeof m.code !== 'string' || typeof m.id !== 'string' || typeof m.token !== 'string' || typeof m.until !== 'number') return null;
    return m.until > now ? { code: m.code, id: m.id, token: m.token, until: m.until } : null;
  } catch {
    return null;
  }
}

export function saveMatch(match: SavedMatch): void {
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify(match));
  } catch {
    // Without storage there is no way back after a restart; the match itself goes on.
  }
}

/** Only the seat of this peer: another window may have saved its own since. */
export function forgetMatch(id: string): void {
  try {
    if (savedMatch(0)?.id === id) globalThis.localStorage?.removeItem(KEY);
  } catch {
    // Nothing could be saved either.
  }
}
