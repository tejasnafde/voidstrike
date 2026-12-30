import { afterEach, beforeEach, expect, test, vi } from 'vitest';

let stored: string | null;
beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal('localStorage', { getItem: () => stored, setItem: (_: string, v: string) => (stored = v) });
});
afterEach(() => void vi.unstubAllGlobals());
const load = () => import('../../src/shared/settings');

test('the mouse holds its turn by default, also for settings saved before there was a choice', async () => {
  stored = null;
  expect((await load()).getSettings().mouseSteering).toBe('hold');
  vi.resetModules();
  stored = JSON.stringify({ playerName: 'Kite', sensitivity: 1.4 });
  expect((await load()).getSettings()).toMatchObject({ playerName: 'Kite', sensitivity: 1.4, mouseSteering: 'hold' });
});

test('the choice is saved', async () => {
  stored = null;
  (await load()).saveSettings({ mouseSteering: 'spring' });
  vi.resetModules();
  expect((await load()).getSettings().mouseSteering).toBe('spring');
});
