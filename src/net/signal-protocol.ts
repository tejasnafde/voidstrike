// What clients and the signaling Worker say to each other. signal/ imports this
// file too, so it must stay free of browser and Worker APIs.

/** No 0/O, 1/I/L: codes get read out loud. */
export const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const CODE_LENGTH = 6;
export const CODE_PATTERN = new RegExp(`^[${CODE_ALPHABET}]{${CODE_LENGTH}}$`);

/** Longest message the Worker relays. A WebRTC offer for one data channel is about 1 kB. */
export const MAX_SIGNAL_CHARS = 16_384;

/** The Worker answers this text with PONG without waking the room. */
export const PING = 'ping';
export const PONG = 'pong';

/** Close code of a socket whose peer signed in again on a new one. */
export const REPLACED = 4001;

export type SignalErrorCode = 'bad-code' | 'taken' | 'not-found' | 'locked' | 'full' | 'expired' | 'flood' | 'kicked' | 'too-many';

/** Opens a socket at /room/<code>?create=1, /room/<code>, or /room/<code>?id=<id>&token=<token> to come back. */
export type ToServer =
  | { t: 'signal'; to: string; data: unknown }
  /** Not sent any more: a room stays open for the lobby after the match. Host only: from now on only peers that were here before may come back. */
  | { t: 'lock' }
  /** Host only, before the lock: this peer loses its seat and its network may not join again. */
  | { t: 'kick'; id: string };

export type FromServer =
  | { t: 'welcome'; id: string; token: string; hostId: string; peers: string[] }
  | { t: 'joined'; id: string }
  | { t: 'left'; id: string }
  | { t: 'signal'; from: string; data: unknown }
  | { t: 'error'; code: SignalErrorCode };
