// Turns what happened to the local ship into controller rumble. Pure, so the
// integrator can call it once per frame: rumbleFor(frame, session.localShipId).

import type { FrameResult } from '../shared/types';

export interface Rumble {
  /** Light, buzzing motor, 0..1. */
  weak: number;
  /** Heavy, thumping motor, 0..1. */
  strong: number;
  ms: number;
}

/** The strongest rumble this frame deserves, or null. */
export function rumbleFor(frame: FrameResult, localShipId: number | null): Rumble | null {
  const events = frame.events;
  if (localShipId === null || events.length === 0) return null;
  const ships = frame.state.ships;
  let ship = ships[localShipId];
  if (!ship || ship.id !== localShipId) {
    ship = undefined;
    for (let i = 0; i < ships.length; i++) {
      if (ships[i]!.id === localShipId) {
        ship = ships[i];
        break;
      }
    }
  }
  if (!ship) return null;
  let bestWeak = 0;
  let bestStrong = 0;
  let bestMs = 0;
  let bestStr = -1;
  for (let i = 0; i < events.length; i++) {
    const e = events[i]!;
    let weak = 0;
    let strong = 0;
    let ms = 0;
    if (e.type === 'fire' && e.ownerId === localShipId) {
      if (e.kind === 'laser') {
        weak = ship.cls === 'bomber' ? 0.3 : 0.2;
        strong = ship.cls === 'bomber' ? 0.12 : 0.03;
        ms = 45;
      } else {
        weak = 0.5;
        strong = 0.55;
        ms = 190;
      }
    } else if (e.type === 'hit' && e.targetId === localShipId) {
      if (e.onShield) {
        weak = 0.25 + e.damage / 60;
        strong = e.damage / 90;
        ms = 110;
      } else {
        weak = 0.3 + e.damage / 60;
        strong = 0.35 + e.damage / 50;
        ms = 160;
      }
    } else if (e.type === 'explode') {
      if (e.id === localShipId && e.what === 'ship') {
        weak = 1;
        strong = 1;
        ms = 650;
      } else {
        const dx = e.pos[0] - ship.pos[0];
        const dy = e.pos[1] - ship.pos[1];
        const dz = e.pos[2] - ship.pos[2];
        const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
        const reach = e.what === 'missile' ? 120 : e.what === 'ship' ? 320 : e.what === 'hardpoint' ? 450 : 5000;
        const near = 1 - d / reach;
        if (near > 0) {
          weak = near * 0.5;
          strong = near * (e.what === 'capital' ? 1 : 0.75);
          ms = e.what === 'capital' ? 1400 : 260;
        }
      }
    } else if (e.type === 'scrape' && e.shipId === localShipId) {
      weak = 0.4 + e.speed / 120;
      strong = 0.2 + e.speed / 90;
      ms = 140;
    } else if (e.type === 'evade' && e.shipId === localShipId) {
      weak = 0.45;
      strong = 0.15;
      ms = 220;
    } else if (e.type === 'flare' && e.shipId === localShipId) {
      weak = 0.4;
      strong = 0.12;
      ms = 110;
    } else if (e.type === 'lock' && e.shipId === localShipId) {
      weak = 0.35;
      strong = 0;
      ms = 70;
    }
    if (ms > 0) {
      const w = weak > 1 ? 1 : weak;
      const s = strong > 1 ? 1 : strong;
      const str = w * 0.6 + s;
      if (str > bestStr) {
        bestStr = str;
        bestWeak = w;
        bestStrong = s;
        bestMs = ms;
      }
    }
  }
  return bestMs > 0 ? { weak: bestWeak, strong: bestStrong, ms: bestMs } : null;
}
