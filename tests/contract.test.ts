import { expect, test } from 'vitest';
import { net } from '../src/net';
import { NEUTRAL_INPUT } from '../src/input';

test('an offline session steps the sim', () => {
  const s = net.createOfflineSession({ seed: 1, players: [], durationSec: 60, botSkill: 0.5 });
  s.markReady?.();
  const frame = s.update(0.1, NEUTRAL_INPUT);
  expect(frame.state.tick).toBeGreaterThan(0);
});
