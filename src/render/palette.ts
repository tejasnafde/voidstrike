import * as THREE from 'three';
import { WORLD } from './worldMap';

// Art direction, in one place.
// One hard sun and real black: every form is carved by a single warm key light.
// The gas giant fills half the sky on the far side: the pale haze on its limb
// throws a cool rim on whatever the sun leaves dark.
// The world is mineral: bone, rust, basalt, oxidised copper. Saturated colour
// belongs to people: engines, weapons, shields.
// Only the sun, fire, plasma and weapons are bright enough to bloom.

export const SUN_DIR = new THREE.Vector3(...WORLD.sunDir).normalize();
/** Linear radiance of the key light. */
export const SUN_COLOR = new THREE.Color(1.0, 0.915, 0.79);
export const SUN_INTENSITY = 5.6;

/** The cool light off the giant's limb, linear and already at full strength. */
export const FILL_DIR = new THREE.Vector3(...WORLD.giant.dir).normalize();
export const FILL_COLOR = new THREE.Color(0.30, 0.50, 0.80);

/** Thin dust between the ships: the scale cue that pushes far things back. */
export const HAZE_COLOR = new THREE.Color(0.021, 0.019, 0.0165);
export const HAZE_DENSITY = 0.000085;

/** Laser and trail colours, linear, chosen so the hue survives the tone curve. */
export const TEAM_HDR = [new THREE.Color(0.05, 0.62, 1.0), new THREE.Color(1.0, 0.105, 0.035)] as const;
