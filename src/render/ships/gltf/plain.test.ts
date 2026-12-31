import { expect, test } from 'vitest';
import * as THREE from 'three';
import type { GLTFParser } from 'three/addons/loaders/GLTFLoader.js';
import { capitalMaterial } from './capital';
import { hullMaterial } from './hull';
import { missingPictures, plainWithout } from './index';

/** The fragment source a material ends up with, before three adds its defines. */
function fragment(m: THREE.Material): string {
  const { vertexShader, fragmentShader } = THREE.ShaderLib.standard;
  const sh = { uniforms: {}, vertexShader, fragmentShader } as THREE.WebGLProgramParametersWithUniforms;
  m.onBeforeCompile(sh, null as unknown as THREE.WebGLRenderer);
  return sh.fragmentShader;
}

test('hull shaders touch the picture coordinates only when there is a picture', () => {
  const source = new THREE.MeshStandardMaterial();
  const tint = new THREE.Color();
  const shared = { uTime: { value: 0 }, uDamage: { value: 0 }, uPower: { value: 0 }, uShield: { value: 1 } };
  for (const m of [hullMaterial(source, tint, [], [], 1).material, capitalMaterial(source, 'hull', shared, tint, tint, [], 4)]) {
    const glsl = fragment(m);
    // three declares vMapUv only with USE_MAP.
    expect(glsl).toContain('vMapUv');
    // pack.mjs stores metal in alpha; in blue there is a copy of the roughness.
    expect(glsl).toContain('texelMetalness.a');
    expect(glsl).not.toContain('texelMetalness.b');
    expect(glsl.replace(/#ifdef USE_MAP\n[\s\S]*?#endif/g, '')).not.toContain('vMapUv');
  }
});

test('a hull without pictures is neither white metal nor a lamp, and one with them is left alone', () => {
  const bare = new THREE.MeshStandardMaterial({ metalness: 1, emissive: 0xffffff });
  plainWithout(bare);
  expect(bare.metalness).toBeLessThan(0.2);
  expect(bare.emissive.getHex()).toBe(0);
  const t = new THREE.Texture();
  const full = new THREE.MeshStandardMaterial({ metalness: 1, emissive: 0xffffff, map: t, metalnessMap: t, emissiveMap: t });
  plainWithout(full);
  expect([full.color.getHex(), full.metalness, full.emissive.getHex()]).toEqual([0xffffff, 1, 0xffffff]);
});

test('names the pictures that did not load', async () => {
  const basis = (source: number) => ({ extensions: { KHR_texture_basisu: { source } } });
  const parser = {
    json: { textures: [basis(1), basis(0)], images: [{ name: 'hull.base' }, { name: 'hull.orm' }] },
    getDependency: (_: string, i: number) => Promise.resolve(i === 0 ? new THREE.Texture() : null),
  } as unknown as GLTFParser;
  expect(await missingPictures(parser)).toEqual(['hull.base']);
});
