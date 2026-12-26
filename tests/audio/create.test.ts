import { afterEach, expect, test, vi } from 'vitest';
import { createAudio } from '../../src/audio';
import { Skirmish } from '../../src/audio/skirmish';

afterEach(() => vi.unstubAllGlobals());

const exercise = (): void => {
  const audio = createAudio();
  const sim = new Skirmish();
  const play = (): void => {
    for (let i = 0; i < 30; i++) audio.update(sim.step(1 / 60), 0, 1 / 60);
    audio.update(sim.step(1 / 60), null, 1 / 60);
  };
  play(); // Before unlock.
  audio.setVolume(0.5);
  audio.setVolume(NaN);
  audio.uiClick();
  audio.unlock();
  audio.unlock();
  play();
  audio.dispose();
  play();
  audio.unlock();
  audio.uiClick();
};

test('nothing throws without WebAudio', () => {
  expect(typeof globalThis.AudioContext).toBe('undefined');
  expect(exercise).not.toThrow();
});

test('nothing throws when the browser refuses an AudioContext', () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const refuse = class {
    constructor() {
      throw new Error('no audio device');
    }
  };
  vi.stubGlobal('AudioContext', refuse);
  vi.stubGlobal('OfflineAudioContext', refuse);
  vi.stubGlobal('AudioBuffer', refuse);
  expect(exercise).not.toThrow();
  expect(warn).toHaveBeenCalled();
  warn.mockRestore();
});
