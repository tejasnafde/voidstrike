import type { NetApi } from '../shared/types';
import { createSim } from '../sim';
import { type LobbyDeps, hostLobby, joinLobby } from './lobby';
import { consoleLog } from './log';
import { createOfflineSession } from './session';
import { webRtcRooms } from './webrtc';

/** Set VITE_SIGNAL_URL at build time to the deployed Worker, for example wss://signal.example.com. */
const env = import.meta.env as { readonly VITE_SIGNAL_URL?: string };
const SIGNAL_URL = env.VITE_SIGNAL_URL ?? 'ws://localhost:8787';
const STUN_URLS = ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'];

const deps: LobbyDeps = {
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
