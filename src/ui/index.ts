import { LOCAL_PILOT_ID } from '../shared/constants';
import type { GameUI, UIDeps } from '../shared/types';

// STUB. The ui module replaces this file's body and keeps the signature.
// For now it drops straight into an offline match.
export function createUI(root: HTMLElement, deps: UIDeps): GameUI {
  root.textContent = '';
  queueMicrotask(() =>
    deps.onSession(
      deps.net.createOfflineSession({
        seed: 1,
        players: [{ pilotId: LOCAL_PILOT_ID, name: 'Pilot', team: 0, cls: 'fighter' }],
        durationSec: 600,
        botSkill: 0.5,
      }),
    ),
  );
  return { showcase: { cls: 'fighter', team: 0 }, update() {}, dispose() {} };
}
