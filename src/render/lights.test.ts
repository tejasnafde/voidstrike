import * as THREE from 'three';
import { expect, test } from 'vitest';
import { shortenLights } from './lights';

test('point lights are one loop, also after three changes', () => {
  expect(shortenLights()).toBe(true);
  expect(shortenLights()).toBe(true);
  const { lights_fragment_begin, lights_pars_begin } = THREE.ShaderChunk;
  expect(lights_fragment_begin.match(/NUM_POINT_LIGHTS \+ uZero/g)).toHaveLength(1);
  expect(lights_pars_begin.match(/uniform highp int uZero/g)).toHaveLength(1);
});
