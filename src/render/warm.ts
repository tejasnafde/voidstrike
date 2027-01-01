import * as THREE from 'three';
import { compileFullscreen, gpuBehind, markGpu } from './fullscreen';

// Everything a match draws is made ready while the menu shows, a little each frame.
// A shader compiles in the background first; then each mesh is drawn once, off screen
// and under the match's own lights, because drivers finish a pipeline only at its first draw.

/** Layer the warm-up camera looks at: scene lights stay on it, a mesh joins for one draw. */
const LAYER = 1;
/** Work allowed in one frame, on the scale of the yielded costs. */
const FRAME = 1;
/** Uploaded bytes that count as one frame's work. */
const FRAME_BYTES = 6e6;
/** What asking for a shader costs when it is a new one, and when another material asked for it before. */
const COMPILE = { fresh: FRAME / 2, known: FRAME / 20 };

/** Yields the cost of each step just done, as a share of one frame. */
export type Steps = Generator<number, void>;

/** What the current step works on, for the timeline. */
let doing = '';

/** Shares of work, and the time they may take, in one frame that nobody sees. */
const COVERED = { shares: 8, ms: 50 };

/**
 * Several shares in one frame, for when the picture is covered. One share a frame keeps the menu
 * smooth, but ties loading to the frame rate: a busy machine at 5 frames a second took over a minute.
 */
export function hurry(share: () => void, done: () => boolean, clock: () => number = () => performance.now()): void {
  const start = clock();
  for (let i = 0; i < COVERED.shares && !done() && clock() - start < COVERED.ms; i++) share();
}

/** Runs steps until this frame's share is used up. True once there are none left. */
export function advance(gl: THREE.WebGLRenderer, steps: Steps): boolean {
  if (gpuBehind(gl)) return false;
  let used = 0;
  while (used < FRAME) {
    const start = performance.now();
    doing = '';
    const s = steps.next();
    // Long steps show up by name in the browser's timeline and in dev/perf/hitch.mjs.
    if (performance.now() - start > 16) performance.measure(`warm ${doing || 'step'}`, { start });
    if (s.done) return true;
    used += s.value;
  }
  markGpu(gl);
  return false;
}

/**
 * Compiles the reflection filter in the background, then runs it once on nothing: three makes
 * its shaders inside the first real use, which would wait for both. Reads three's private
 * fields; if they are ever renamed, the filter compiles late again and nothing else changes.
 */
export function* warmFilter(gl: THREE.WebGLRenderer, pmrem: THREE.PMREMGenerator, hurried: () => boolean): Generator<void, void> {
  const faces = (pmrem as unknown as { _cubeMapGenerator?: { render: (target: THREE.WebGLCubeRenderTarget, lod: number, material: THREE.Material) => void } })._cubeMapGenerator;
  const small = (): THREE.WebGLRenderTarget => pmrem.fromScene(new THREE.Scene(), 0, 0.1, 10, { size: 16 });
  if (!faces?.render || hurried()) return;
  const { render } = faces;
  const found = new Set<THREE.Material>();
  let target: THREE.WebGLRenderTarget;
  faces.render = (_target, _lod, material) => { found.add(material); };
  try { target = small(); } finally { faces.render = render; }
  let compiled = false;
  void compileFullscreen(gl, [...found] as THREE.ShaderMaterial[], target).then(() => { compiled = true; });
  while (!compiled && !hurried()) yield;
  target.dispose();
  small().dispose();
  yield;
}

/** Uploads textures one by one, then lets go of their copies in main memory. */
export function* uploadTextures(gl: THREE.WebGLRenderer, textures: Iterable<THREE.Texture>): Steps {
  for (const t of textures) {
    const image = t.image as ImageBitmap | null;
    if (!image || image.width === 0) continue;
    const packed = (t as THREE.CompressedTexture).isCompressedTexture ? (t as THREE.CompressedTexture).mipmaps! : null;
    const bytes = packed ? packed.reduce((n, m) => n + (m.data?.byteLength ?? 0), 0) : image.width * image.height * 4;
    doing = `texture ${t.name}`;
    gl.initTexture(t);
    if (typeof ImageBitmap !== 'undefined' && image instanceof ImageBitmap) image.close();
    for (const m of packed ?? []) (m as { data: unknown }).data = null;
    yield bytes / FRAME_BYTES;
  }
}

/** Compiles and draws once every mesh under roots, lit as it will be in this scene. */
export function* warmScene(gl: THREE.WebGLRenderer, scene: THREE.Scene, roots: readonly THREE.Object3D[], target: () => THREE.WebGLRenderTarget): Steps {
  const camera = new THREE.PerspectiveCamera(60, 1, 1, 100);
  camera.layers.set(LAYER);
  camera.updateMatrixWorld();
  scene.traverse((o) => { if ((o as THREE.Light).isLight) o.layers.enable(LAYER); });
  const meshes: THREE.Mesh[] = [];
  for (const root of roots) root.traverse((o) => { if ((o as THREE.Mesh).isMesh || (o as THREE.Points).isPoints) meshes.push(o as THREE.Mesh); });

  let waiting = 0;
  const compile = (o: THREE.Object3D): number => {
    const known = gl.info.programs!.length;
    const before = gl.getRenderTarget();
    const kids = o.children;
    o.children = [];
    gl.setRenderTarget(target());
    waiting++;
    doing = `compile ${((o as THREE.Mesh).material as THREE.Material).type} ${o.name}`;
    void gl.compileAsync(o, camera, scene).then(() => waiting--);
    gl.setRenderTarget(before);
    o.children = kids;
    return gl.info.programs!.length > known ? COMPILE.fresh : COMPILE.known;
  };
  const asked = new Set<string>();
  for (const m of meshes) {
    const material = m.material as THREE.Material;
    const instanced = (m as THREE.InstancedMesh).isInstancedMesh === true;
    const key = `${material.uuid} ${instanced}`;
    if (!asked.has(key)) {
      asked.add(key);
      yield compile(m);
    }
    const depth = m.castShadow && gl.shadowMap.enabled ? m.customDepthMaterial : undefined;
    if (depth && !asked.has(depth.uuid)) {
      asked.add(depth.uuid);
      const { fog } = scene;
      // Shadow maps are drawn without a scene, so without its fog.
      scene.fog = null;
      const cost = compile(instanced ? new THREE.InstancedMesh(m.geometry, depth, 1) : new THREE.Mesh(m.geometry, depth));
      scene.fog = fog;
      yield cost;
    }
  }
  while (waiting > 0) yield FRAME;

  // Lights only: makes the shadow map itself.
  doing = 'shadow map';
  drawOnce(gl, scene, camera, null, target());
  yield FRAME;

  const pipelines = new Set<string>();
  const geometries = new Set<string>();
  for (const m of meshes) {
    const material = m.material as THREE.Material;
    const program = (gl.properties.get(material) as { currentProgram?: { id: number } }).currentProgram?.id;
    const pipeline = [program, material.side, material.blending, m.castShadow, m.customDepthMaterial?.uuid].join(' ');
    const fresh = !pipelines.has(pipeline);
    const bytes = geometries.has(m.geometry.uuid) ? 0 : sizeOf(m.geometry);
    if (!fresh && bytes === 0) continue;
    pipelines.add(pipeline);
    geometries.add(m.geometry.uuid);
    doing = `draw ${material.type} ${m.name || m.parent?.name} ${fresh ? 'new shader' : ''} ${Math.round(bytes / 1000)} kB`;
    if (fresh && m.castShadow) {
      // Its shadow has a shader of its own: that one waits for the next step.
      m.castShadow = false;
      drawOnce(gl, scene, camera, m, target());
      m.castShadow = true;
      yield FRAME;
      doing = `shadow of ${m.name || m.parent?.name}`;
    }
    drawOnce(gl, scene, camera, m, target());
    yield Math.max(fresh ? FRAME : 0.1, bytes / FRAME_BYTES);
  }
}

function sizeOf(g: THREE.BufferGeometry): number {
  let n = g.index?.array?.byteLength ?? 0;
  for (const a of Object.values(g.attributes)) n += (a as THREE.BufferAttribute).array?.byteLength ?? 0;
  return n;
}

/** Draws one mesh, wherever it is and even if hidden; null draws the empty scene. */
function drawOnce(gl: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, m: THREE.Mesh | null, target: THREE.WebGLRenderTarget): void {
  // A shadow map that is not drawn every frame: once with this mesh alone, and then again for the picture.
  const redraw = (): void => scene.traverse((o) => { const s = (o as THREE.DirectionalLight).shadow; if (s) s.needsUpdate = true; });
  redraw();
  const hidden: THREE.Object3D[] = [];
  for (let p: THREE.Object3D | null = m; p; p = p.parent) if (!p.visible) { hidden.push(p); p.visible = true; }
  const culled = m?.frustumCulled ?? true;
  if (m) m.frustumCulled = false;
  m?.layers.enable(LAYER);
  gl.setRenderTarget(target);
  gl.render(scene, camera);
  redraw();
  gl.setRenderTarget(null);
  m?.layers.disable(LAYER);
  if (m) m.frustumCulled = culled;
  for (const p of hidden) p.visible = false;
}
