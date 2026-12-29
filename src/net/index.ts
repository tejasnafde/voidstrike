import type { NetApi } from '../shared/types';
import { createSim } from '../sim';
import { type LobbyDeps, hostLobby, joinLobby } from './lobby';
import { consoleLog } from './log';
import { createOfflineSession } from './session';
import { webRtcRooms } from './webrtc';

/** The deployed signaling Worker (signal/). A dev server uses a local one; VITE_SIGNAL_URL overrides both. */
const env = import.meta.env as { readonly VITE_SIGNAL_URL?: string; readonly DEV?: boolean };
const SIGNAL_URL = env.VITE_SIGNAL_URL ?? (env.DEV ? 'ws://localhost:8787' : 'wss://voidstrike-signal.tn07.dev');
const STUN_URLS = ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'];

/** Set by vite.config.ts, as in dist/build-info.json. */
declare const __APP_COMMIT__: string;

const deps: LobbyDeps = {
  build: __APP_COMMIT__,
  createSim,
  now: () => performance.now(),
  newSeed: () => crypto.getRandomValues(new Uint32Array(1))[0]!,
  rooms: webRtcRooms({ signalUrl: SIGNAL_URL, stunUrls: STUN_URLS, log: consoleLog }),
  log: consoleLog,
};

export const net: NetApi = {
  createOfflineSession: (config) => createOfflineSession(config, deps),
  hostLobby: (playerName) => hostLobby(playerName, deps),
  joinLobby: (code, playerName) => joinLobby(code, playerName, deps),
};
