// What the renderer needs from a place. One folder per place, loaded only when it is
// played: src/render/places/<id>/index.ts exports `build: BuildPlace`.

import type * as THREE from 'three';
import type { HazardLevel, Place } from '../../shared/places/types';
import type { Quality } from '../quality';

/** Light and air, linear colours. The renderer applies them to ships, effects and the post pass. */
export interface PlaceLook {
  /** Direction to the key light; same as Place.sunDir. */
  sunDir: THREE.Vector3;
  sunColor: THREE.Color;
  sunIntensity: number;
  /** Cool or warm light from the other side. */
  fillDir: THREE.Vector3;
  fillColor: THREE.Color;
  hazeColor: THREE.Color;
  /** Per metre. */
  hazeDensity: number;
  exposure: number;
}

export interface PlaceContext {
  gl: THREE.WebGLRenderer;
  place: Place;
  quality: Quality;
  /** Tiling 3D-ish noise shared by all shaders, see src/render/noise.ts. */
  noise: THREE.Texture;
}

export interface PlaceScene {
  /** Everything of the place, world metres. Materials must keep working with reversed depth. */
  root: THREE.Object3D;
  /** Drawn first, at infinity. Fullscreen or a mesh that follows the camera. */
  sky: THREE.Object3D;
  /** Read every frame, so a hazard may change it. */
  look: PlaceLook;
  /** t is the match clock in seconds, the same one the sim uses. No allocation. */
  update(t: number, level: HazardLevel, camera: THREE.PerspectiveCamera, dtSec: number): void;
  dispose(): void;
}

/** Yields between steps of a few milliseconds, so the menu stays smooth while it is built. */
export type BuildPlace = (ctx: PlaceContext) => Generator<void, PlaceScene>;
