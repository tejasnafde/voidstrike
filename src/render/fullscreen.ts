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

let fence: WebGLSync | null = null;

/** Notes the work sent so far; gpuDone() tells when the GPU has finished it. */
export function markGpu(gl: THREE.WebGLRenderer): void {
  const c = gl.getContext() as WebGL2RenderingContext;
  if (fence) c.deleteSync(fence);
  fence = c.fenceSync(c.SYNC_GPU_COMMANDS_COMPLETE, 0);
  c.flush();
}

/** Work that piles up unseen on the GPU is paid for at once by the next call that needs an answer. */
export function gpuDone(gl: THREE.WebGLRenderer): boolean {
  if (!fence) return true;
  const c = gl.getContext() as WebGL2RenderingContext;
  if (!c.isContextLost() && c.getSyncParameter(fence, c.SYNC_STATUS) !== c.SIGNALED) return false;
  c.deleteSync(fence);
  fence = null;
  return true;
}

/** Pixels baked in one step: follows how long the GPU takes, so any of them keeps the menu moving. */
let share = 1 << 16;

/** Waits for the strip just sent. */
function* settled(gl: THREE.WebGLRenderer): Generator<void, void> {
  markGpu(gl);
  for (let frames = 1; ; frames++) {
    const before = performance.now();
    yield;
    // Called again at once: someone would not wait, and nothing finishes within one task.
    if (performance.now() - before < 1) return;
    if (!gpuDone(gl)) continue;
    share = frames > 1 ? Math.max(1 << 14, share / 2) : Math.min(1 << 20, share * 1.25);
    return;
  }
}

/**
 * Bakes a target in strips, one per step, so no frame waits for a whole one. weight: cost of a
 * pixel next to the others. A cube target gets all six faces; its material needs a uFace int uniform.
 */
export function* bake(gl: THREE.WebGLRenderer, material: THREE.ShaderMaterial, target: THREE.WebGLRenderTarget, weight = 1): Generator<void, void> {
  const faces = target instanceof THREE.WebGLCubeRenderTarget ? 6 : 1;
  const { width, height, texture } = target;
  const mips = texture.generateMipmaps;
  target.scissorTest = true;
  for (let f = 0; f < faces; f++) {
    if (faces > 1) material.uniforms.uFace!.value = f;
    for (let y = 0; y < height;) {
      const rows = Math.min(height - y, Math.max(8, Math.round(share / weight / width)));
      target.scissor.set(0, y, width, rows);
      y += rows;
      // Mipmaps are made after a draw, so only ask for them on the last.
      texture.generateMipmaps = mips && f === faces - 1 && y >= height;
      blit(gl, material, target, f);
      gl.setRenderTarget(null);
      yield* settled(gl);
    }
  }
  texture.generateMipmaps = mips;
  target.scissorTest = false;
}
