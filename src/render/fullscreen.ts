import * as THREE from 'three';
import { FULLSCREEN_VERT } from './glsl';

const triangle = new THREE.BufferGeometry();
triangle.setAttribute('position', new THREE.BufferAttribute(new Float32Array(9), 3));
const quad = new THREE.Mesh(triangle);
quad.frustumCulled = false;
const quadScene = new THREE.Scene();
quadScene.matrixWorldAutoUpdate = false;
quadScene.add(quad);
const quadCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

export function fullscreenMaterial(fragmentShader: string, uniforms: Record<string, THREE.IUniform>): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: FULLSCREEN_VERT,
    fragmentShader: `precision highp float;\nin vec2 vUv;\nlayout(location = 0) out vec4 outColor;\n${fragmentShader}`,
    uniforms,
    depthTest: false,
    depthWrite: false,
    blending: THREE.NoBlending,
  });
}

/** Compiles in the background; blits that use these materials, or others with the same source, then start at once. */
export async function compileFullscreen(gl: THREE.WebGLRenderer, materials: readonly THREE.ShaderMaterial[], target: THREE.WebGLRenderTarget | null): Promise<void> {
  gl.setRenderTarget(target);
  const all = materials.map((m) => {
    quad.material = m;
    return gl.compileAsync(quadScene, quadCamera);
  });
  gl.setRenderTarget(null);
  await Promise.all(all);
}

/** Run a fragment shader over a whole target (or one cube face). */
export function blit(gl: THREE.WebGLRenderer, material: THREE.ShaderMaterial, target: THREE.WebGLRenderTarget | null, face = 0): void {
  quad.material = material;
  gl.setRenderTarget(target, face);
  gl.render(quadScene, quadCamera);
}

/** Bake all six faces of a cube target; the material needs a uFace int uniform. */
export function bakeCube(gl: THREE.WebGLRenderer, material: THREE.ShaderMaterial, target: THREE.WebGLCubeRenderTarget): void {
  // Mipmaps are generated when a target is unbound, so only ask for them on the last face.
  const mips = target.texture.generateMipmaps;
  for (let f = 0; f < 6; f++) {
    material.uniforms.uFace!.value = f;
    target.texture.generateMipmaps = mips && f === 5;
    blit(gl, material, target, f);
  }
  target.texture.generateMipmaps = mips;
  gl.setRenderTarget(null);
}
