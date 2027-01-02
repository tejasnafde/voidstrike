import * as THREE from 'three';
import { expect, test } from 'vitest';
import { ShipView } from './fleet';
import type { ShipModel } from './ships';
import { hullMaterial } from './ships/gltf/hull';
import { finish } from './ships/finish';

const part = (): THREE.Mesh => new THREE.Mesh(undefined, hullMaterial(new THREE.MeshStandardMaterial(), new THREE.Color(), [], [], 3).material);
/** The shade the shader will read. */
function shade(mesh: THREE.Mesh): number {
  const { vertexShader, fragmentShader } = THREE.ShaderLib.standard;
  const sh = { uniforms: {} as Record<string, THREE.IUniform>, vertexShader, fragmentShader };
  (mesh.material as THREE.Material).onBeforeCompile(sh as THREE.WebGLProgramParametersWithUniforms, null as unknown as THREE.WebGLRenderer);
  expect(sh.fragmentShader).toContain('diffuseColor.rgb *= uShade;');
  return sh.uniforms.uShade!.value as number;
}

test('a boss is dark, also when its model loads late, and the next ship in its seat is not', () => {
  const root = new THREE.Group();
  const early = part();
  root.add(early);
  const view = new ShipView('bomber', 0, { root, engines: [], muzzles: [], update() {}, dispose() {} } as ShipModel);
  view.setSize(2.5);
  expect(shade(early)).toBe(0.3);
  const late = part();
  root.clear();
  root.add(late);
  view.setSize(2.5);
  expect(shade(late)).toBe(0.3);
  view.setSize(1);
  expect([shade(late), view.root.scale.x]).toEqual([1, 1]);
});

test.each([0, 1] as const)('the code-built ship of side %i is dark as a boss too', (team) => {
  const root = new THREE.Group();
  const hull = new THREE.Mesh(undefined, finish(team, false, 'bomber').material);
  root.add(hull);
  const view = new ShipView('bomber', team, { root, engines: [], muzzles: [], update() {}, dispose() {} } as ShipModel);
  expect(shade(hull)).toBe(1);
  view.setSize(2.5);
  expect(shade(hull)).toBe(0.3);
});
