import * as THREE from 'three';
import { ZERO } from './glsl';

// three writes the shading of every point light out in full, once per light, in every lit
// shader. None of ours casts a shadow, so one loop does: same light, less to compile.

/**
 * The number of lights is part of every lit shader. The menu's bay and a match both hold two
 * directional lights, this many point lights and a fog, so they share their shaders.
 */
export const POINT_LIGHTS = 4;

const chunks = THREE.ShaderChunk as Record<string, string>;
const UNROLLED = /#pragma unroll_loop_start\s+for \( int i = 0; i < NUM_POINT_LIGHTS; i \+\+ \) \{\s+pointLight = pointLights\[ i \];\s+getPointLightInfo\( pointLight, geometryPosition, directLight \);[\s\S]*?(RE_Direct\([^;]*;)\s+\}\s+#pragma unroll_loop_end/;

/** Before the first material compiles. A three that words it differently keeps its own loop. */
export function shortenLights(): boolean {
  const body = chunks.lights_fragment_begin!;
  if (!UNROLLED.test(body)) return body.includes('NUM_POINT_LIGHTS + uZero');
  chunks.lights_fragment_begin = body.replace(UNROLLED, (_, shade: string) => `for ( int i = 0; i < NUM_POINT_LIGHTS + uZero; i ++ ) {
		pointLight = pointLights[ i ];
		getPointLightInfo( pointLight, geometryPosition, directLight );
		// Most of the time no blast is burning: a dark light, or one out of reach, costs nothing.
		if ( directLight.visible ) { ${shade} }
	}`);
  chunks.lights_pars_begin = ZERO + chunks.lights_pars_begin!;
  return true;
}
