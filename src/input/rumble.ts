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

const strength = (r: Rumble): number => r.weak * 0.6 + r.strong;

/** The strongest rumble this frame deserves, or null. */
export function rumbleFor(frame: FrameResult, localShipId: number | null): Rumble | null {
  if (localShipId === null) return null;
  const ship = frame.state.ships.find((s) => s.id === localShipId);
  if (!ship) return null;
  let best: Rumble | null = null;
  const offer = (weak: number, strong: number, ms: number): void => {
    const r = { weak: Math.min(1, weak), strong: Math.min(1, strong), ms };
    if (!best || strength(r) > strength(best)) best = r;
  };
  for (const e of frame.events) {
    if (e.type === 'fire' && e.ownerId === localShipId) {
      // Light and short: this repeats up to nine times a second.
      if (e.kind === 'laser') offer(ship.cls === 'bomber' ? 0.3 : 0.2, ship.cls === 'bomber' ? 0.12 : 0.03, 45);
      else offer(0.5, 0.55, 190);
    } else if (e.type === 'hit' && e.targetId === localShipId) {
      if (e.onShield) offer(0.25 + e.damage / 60, e.damage / 90, 110);
      else offer(0.3 + e.damage / 60, 0.35 + e.damage / 50, 160);
    } else if (e.type === 'explode') {
      if (e.id === localShipId && e.what === 'ship') offer(1, 1, 650);
      else {
        const d = Math.hypot(e.pos[0] - ship.pos[0], e.pos[1] - ship.pos[1], e.pos[2] - ship.pos[2]);
        const reach = { missile: 120, ship: 320, hardpoint: 450, capital: 5000 }[e.what];
        const near = 1 - d / reach;
        if (near > 0) offer(near * 0.5, near * (e.what === 'capital' ? 1 : 0.75), e.what === 'capital' ? 1400 : 260);
      }
    } else if (e.type === 'scrape' && e.shipId === localShipId) {
      offer(0.4 + e.speed / 120, 0.2 + e.speed / 90, 140);
    } else if (e.type === 'evade' && e.shipId === localShipId) {
      offer(0.45, 0.15, 220);
    } else if (e.type === 'lock' && e.shipId === localShipId) {
      offer(0.35, 0, 70);
    }
  }
  return best;
}
