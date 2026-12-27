import type { Settings } from '../shared/settings';

export interface Quality {
  /** Cap on internal pixels per CSS pixel. */
  maxPixelRatio: number;
  msaa: number;
  shadowMap: number;
  skyFace: number;
  /** Width of the gas giant's cloud map. */
  giant: number;
  /** Leaves out the finest layers of rock and regolith: a third of the texture reads there. */
  plain: boolean;
  moonPatch: number;
  moonFace: number;
  /** Cells along one side of a ground patch. Even. */
  moonGrid: number;
  /** Blasts that light up their surroundings at once, at most POINT_LIGHTS. */
  lights: number;
  motes: number;
  pebbles: number;
  /** Loose wreckage around the camera. */
  flotsam: number;
  /** Share of the boulders strewn on the moon. */
  boulders: number;
  clouds: number;
  bloomLevels: number;
  /** Scale on particle counts. */
  particles: number;
  /** Scale on the distances where models change to a simpler mesh. */
  detail: number;
  /** How far the governor may lower the resolution to hold the frame rate. */
  minScale: number;
}

export const QUALITY: Record<Settings['quality'], Quality> = {
  low: { maxPixelRatio: 0.8, msaa: 0, shadowMap: 0, skyFace: 512, giant: 2048, plain: true, moonPatch: 1536, moonFace: 256, moonGrid: 24, lights: 1, motes: 350, pebbles: 500, flotsam: 60, boulders: 0, clouds: 0, bloomLevels: 5, particles: 0.5, detail: 0.5, minScale: 0.5 },
  medium: { maxPixelRatio: 1.25, msaa: 2, shadowMap: 2048, skyFace: 1024, giant: 3072, plain: false, moonPatch: 2048, moonFace: 512, moonGrid: 32, lights: 2, motes: 600, pebbles: 1200, flotsam: 130, boulders: 0.55, clouds: 10, bloomLevels: 6, particles: 0.8, detail: 0.8, minScale: 0.62 },
  high: { maxPixelRatio: 1.35, msaa: 4, shadowMap: 2560, skyFace: 1024, giant: 3072, plain: false, moonPatch: 2048, moonFace: 512, moonGrid: 48, lights: 4, motes: 900, pebbles: 2200, flotsam: 220, boulders: 1, clouds: 14, bloomLevels: 6, particles: 1, detail: 1, minScale: 0.62 },
};
