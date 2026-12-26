import type { InputCmd, InputSource, MenuNav } from '../shared/types';

export const NEUTRAL_INPUT: InputCmd = {
  seq: 0, pitch: 0, yaw: 0, roll: 0, throttle: 0.5,
  boost: false, brake: false, firePrimary: false, fireSecondary: false,
  evade: 0, cycleTarget: false,
};

const NO_NAV: MenuNav = { up: false, down: false, left: false, right: false, accept: false, back: false, pause: false };

// STUB. The input module replaces this file's body and keeps the signature.
// target is the element that receives mouse and pointer-lock events.
export function createInput(_target: HTMLElement): InputSource {
  return {
    device: 'keyboard',
    gamepadName: null,
    poll: () => ({ ...NEUTRAL_INPUT }),
    pollMenu: () => ({ ...NO_NAV }),
    rumble() {},
    dispose() {},
  };
}
