import type { Bank } from './mixer';
import { renderJobs, type RenderJob } from './render';
import { SFX_IDS, sfxRecipe, type SfxId } from './sfx';

const jobsFor = (id: SfxId): RenderJob[] => {
  const r = sfxRecipe(id);
  return Array.from({ length: r.variants }, (_, v) => ({ dur: r.dur, peak: r.peak, low: r.low, high: r.high, dense: r.dense ?? 2.4, seed: SFX_IDS.indexOf(id) * 101 + v * 17 + 1, build: (p) => r.build(p, v) }));
};

export const renderSfx = (id: SfxId, sampleRate?: number): Promise<AudioBuffer[]> => renderJobs(jobsFor(id), sampleRate);

/** Fills the bank, the sounds heard first at the front. Jobs queue in render.ts. */
export async function fillBank(bank: Bank, stopped: () => boolean = () => false): Promise<void> {
  const first: SfxId[] = ['uiClick', 'laserHelios', 'laserUmbra', 'boomShip', 'hullHit', 'shieldHit', 'hitMarker'];
  const queue = [...first, ...SFX_IDS.filter((s) => !first.includes(s))].filter((id) => !bank.has(id));
  const lane = async (): Promise<void> => {
    for (let id = queue.shift(); id && !stopped(); id = queue.shift()) bank.set(id, await renderSfx(id));
  };
  await Promise.all([lane(), lane(), lane()]);
}
