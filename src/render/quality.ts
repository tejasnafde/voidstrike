import type { Settings } from '../shared/settings';

export interface Quality {
  /** Cap on internal pixels per CSS pixel. */
  maxPixelRatio: number;
  msaa: number;
  shadowMap: number;
  skyFace: number;
  moonPatch: number;
  moonFace: number;
  /** Cells along one side of a ground patch. Even. */
  moonGrid: number;
  lights: number;
  motes: number;
  pebbles: number;
  clouds: number;
  bloomLevels: number;
  /** Scale on particle counts. */
  particles: number;
}

export const QUALITY: Record<Settings['quality'], Quality> = {
  low: { maxPixelRatio: 1, msaa: 0, shadowMap: 0, skyFace: 512, moonPatch: 1024, moonFace: 256, moonGrid: 24, lights: 1, motes: 350, pebbles: 500, clouds: 0, bloomLevels: 5, particles: 0.5 },
  medium: { maxPixelRatio: 1.25, msaa: 2, shadowMap: 2048, skyFace: 1024, moonPatch: 1536, moonFace: 512, moonGrid: 32, lights: 2, motes: 600, pebbles: 1200, clouds: 10, bloomLevels: 6, particles: 0.8 },
  high: { maxPixelRatio: 1.35, msaa: 4, shadowMap: 2560, skyFace: 1024, moonPatch: 2048, moonFace: 512, moonGrid: 48, lights: 4, motes: 900, pebbles: 2200, clouds: 14, bloomLevels: 6, particles: 1 },
};
