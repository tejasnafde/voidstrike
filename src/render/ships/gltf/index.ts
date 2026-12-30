import * as THREE from 'three';
import type { GLTFParser } from 'three/addons/loaders/GLTFLoader.js';
import { SHIP_STATS } from '../../../shared/ships';
import type { HardpointState, ShipClassId, Team } from '../../../shared/types';
import type { CapitalModel, ShipModel } from '../index';
import { buildCapitalFrom } from './capital';
import { buildFx, type EngineSpec, type LampSpec } from './fx';
import { hullMaterial, pickHits } from './hull';
import { liveryOf } from './livery';

export { gallerySpecs } from './capital';

// Ship models built by assets/blender and stored as public/models/*.glb: geometry packed
// with meshopt, pictures as KTX2, which workers turn into what this GPU reads directly.
// Call preloadShipModels() once before the first build call; after that builds
// are synchronous and share geometry and textures between ships.

export const FACTION = ['helios', 'umbra'] as const;
const CLASSES: readonly ShipClassId[] = ['interceptor', 'fighter', 'bomber'];
const ENGINE_TINT = [new THREE.Color(0.16, 0.62, 1.0), new THREE.Color(1.0, 0.13, 0.05)] as const;

/** Beyond this many metres a ship draws its low-detail mesh. */
const LOD_DISTANCE = 260;

const templates = new Map<string, THREE.Group>();
let loading: Promise<void> | null = null;
let settled = false;

/** gl: the renderer that will draw them, asked which compressed texture formats it takes. */
export function preloadShipModels(gl: THREE.WebGLRenderer): Promise<void> {
  loading ??= (async () => {
    // A script of their own, so the title does not wait for them.
    const [{ GLTFLoader }, { KTX2Loader }, { MeshoptDecoder }] = await Promise.all([
      import('three/addons/loaders/GLTFLoader.js'), import('three/addons/loaders/KTX2Loader.js'), import('three/addons/libs/meshopt_decoder.module.js'),
    ]);
    const pictures = new KTX2Loader().detectSupport(gl).setWorkerLimit(2);
    MeshoptDecoder.useWorkers?.(1);
    const loader = new GLTFLoader().setKTX2Loader(pictures).setMeshoptDecoder(MeshoptDecoder);
    const names = FACTION.flatMap((f) => [...CLASSES, 'capital'].map((c) => `${f}-${c}`));
    const lost: string[] = [];
    await Promise.all(
      names.map(async (name) => {
        try {
          const gltf = await loader.loadAsync(`${import.meta.env.BASE_URL}models/${name}.glb`);
          const pictures = await missingPictures(gltf.parser);
          if (pictures.length > 0) lost.push(`${name}.glb (${pictures.join(', ')})`);
          prepare(gltf.scene);
          templates.set(name, gltf.scene);
        } catch (e) {
          console.warn(`Ship model ${name} did not load`, e);
        }
      }),
    );
    if (lost.length > 0) console.warn(`Ship textures did not load, plain colour instead: ${lost.join('; ')}`);
    pictures.dispose();
    MeshoptDecoder.useWorkers?.(0);
  })().catch((e: unknown) => console.warn('Ship models did not load; the code-built ones stay', e)).finally(() => { settled = true; });
  return loading;
}

/** Calls back once a load in progress ends. Returns a cancel function. */
export function whenShipModelsLoad(done: () => void): () => void {
  let live = !settled;
  if (live) void loading?.then(() => live && done());
  return () => {
    live = false;
  };
}

/** True once every model file has loaded or failed; also when nobody asked for them. */
export const shipModelsSettled = (): boolean => settled || !loading;

/** Pictures of one ship, or of every model. */
export function shipModelTextures(cls?: ShipClassId, team?: Team): THREE.Texture[] {
  const out = new Set<THREE.Texture>();
  for (const [name, scene] of templates) {
    if (cls !== undefined && team !== undefined && name !== `${FACTION[team]}-${cls}`) continue;
    scene.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      for (const v of Object.values(o.material as object)) if (v instanceof THREE.Texture) out.add(v);
    });
  }
  return [...out];
}

export function hasShipModel(cls: ShipClassId, team: Team): boolean {
  return templates.has(`${FACTION[team]}-${cls}`);
}

export function hasCapitalModel(team: Team): boolean {
  return templates.has(`${FACTION[team]}-capital`);
}

export function buildCapitalModelGltf(team: Team, hardpoints: readonly HardpointState[]): CapitalModel {
  const template = templates.get(`${FACTION[team]}-capital`);
  if (!template) throw new Error(`Capital model ${FACTION[team]}-capital is not loaded: await preloadShipModels() first`);
  return buildCapitalFrom(template, team, ENGINE_TINT[team], hardpoints);
}

/** Names of the pictures in a model file that could not be read. The loader leaves them out and goes on. */
export async function missingPictures(parser: GLTFParser): Promise<string[]> {
  const { textures = [], images = [] } = parser.json as { textures?: { source?: number; extensions?: { KHR_texture_basisu?: { source: number } } }[]; images?: { name?: string }[] };
  const loaded = await Promise.all(textures.map((_, i) => parser.getDependency('texture', i) as Promise<THREE.Texture | null>));
  return textures.flatMap((t, i) => {
    const source = t.extensions?.KHR_texture_basisu?.source ?? t.source ?? i;
    return loaded[i] ? [] : [images[source]?.name ?? `picture ${source}`];
  });
}

/** The file's own numbers only scale its pictures: without them a hull would be white, all metal and glowing. */
export function plainWithout(m: THREE.MeshStandardMaterial): void {
  if (m.transparent) return;
  if (!m.map) m.color.set(0x8b95a5);
  if (!m.metalnessMap) { m.metalness = 0.15; m.roughness = 0.6; }
  if (!m.emissiveMap) m.emissive.set(0);
}

function prepare(scene: THREE.Group): void {
  scene.updateMatrixWorld(true);
  scene.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const m = o.material as THREE.MeshStandardMaterial;
    for (const t of [m.map, m.normalMap, m.roughnessMap, m.aoMap, m.emissiveMap]) if (t) t.anisotropy = 8;
    plainWithout(m);
    const g = o.geometry as THREE.BufferGeometry;
    // A moving part is stored around its own hinge: the paint needs its place on the ship.
    if (o.position.lengthSq() > 0) {
      const { x, y, z } = o.position;
      g.setAttribute('aNode', new THREE.BufferAttribute(Float32Array.from({ length: g.getAttribute('position').count * 3 }, (_, i) => [x, y, z][i % 3]!), 3));
    }
    // Hit points are picked from the far mesh: that one keeps its corners in memory.
    let far = false;
    for (let p: THREE.Object3D | null = o; p; p = p.parent) far ||= p.name === 'lod1';
    for (const [name, a] of Object.entries(g.attributes)) {
      if (far && name === 'position') continue;
      (a instanceof THREE.InterleavedBufferAttribute ? a.data : (a as THREE.BufferAttribute)).onUpload(release);
    }
    g.index?.onUpload(release);
  });
}

/** Drops the main-memory copy once the GPU has its own. */
function release(this: THREE.BufferAttribute | THREE.InterleavedBuffer): void {
  (this as { array: unknown }).array = null;
}

const vec = (o: THREE.Object3D): THREE.Vector3 => o.getWorldPosition(new THREE.Vector3());

interface Mover {
  node: THREE.Object3D;
  /** Euler turn and shift at full boost, and turn at full throttle, from the node's extras. */
  turn: THREE.Vector3;
  shift: THREE.Vector3;
  pos: THREE.Vector3;
}

export function buildShipModelGltf(cls: ShipClassId, team: Team): ShipModel {
  const template = templates.get(`${FACTION[team]}-${cls}`);
  if (!template) throw new Error(`Ship model ${FACTION[team]}-${cls} is not loaded: await preloadShipModels() first`);
  const scene = template.clone(true);
  scene.updateMatrixWorld(true);
  const tint = ENGINE_TINT[team];
  const near = new THREE.Group();
  const engines: EngineSpec[] = [];
  const lamps: LampSpec[] = [];
  const fires: THREE.Vector3[] = [];
  const movers: Mover[] = [];
  const meshes: THREE.Mesh[] = [];
  let glass: THREE.Mesh | null = null;
  let low: THREE.Mesh | null = null;

  const ship = scene.children[0] ?? scene;
  // GLTFLoader strips dots from node names, so match on the stored prefix.
  for (const o of [...ship.children]) {
    const u = o.userData as Record<string, unknown>;
    if (o.name.startsWith('engine')) engines.push({ pos: vec(o), radius: Number(u.radius), depth: Number(u.depth) });
    else if (o.name.startsWith('light'))
      lamps.push({
        pos: vec(o),
        color: new THREE.Color(String(u.color)),
        blink: Number(u.blink),
        phase: Number(u.phase),
        size: Number(u.size),
        parent: u.parent ? ship.children.find((c) => c.userData.key === u.parent) : undefined,
      });
    else if (o.name.startsWith('fire')) fires.push(vec(o));
    else if (o instanceof THREE.Mesh) {
      if (o.name === 'lod1') low = o;
      else if (o.name === 'glass') glass = o;
      else {
        meshes.push(o);
        const turn = u.boost_turn as number[] | undefined;
        const shift = u.boost_shift as number[] | undefined;
        if (turn || shift) movers.push({ node: o, turn: new THREE.Vector3(...(turn ?? [0, 0, 0])), shift: new THREE.Vector3(...(shift ?? [0, 0, 0])), pos: o.position.clone() });
      }
    }
  }

  const cockpit = glass ? new THREE.Box3().setFromObject(glass) : undefined;
  const hits = pickHits(low ?? meshes[0]!, cls === 'bomber' ? 1.05 : 0.75, 6, 1 + Math.floor(Math.random() * 9999), cockpit);
  // The flames the model names burn out of real holes.
  fires.slice(0, 2).forEach((f, i) => hits[i * 2 + 1]!.set(f.x, f.y, f.z, hits[i * 2 + 1]!.w));
  const source = meshes[0]!.material as THREE.MeshStandardMaterial;
  const { material, uniforms } = hullMaterial(source, tint, engines.map((e) => new THREE.Vector4(e.pos.x, e.pos.y, e.pos.z, e.radius)), hits, liveryOf(team, cls));
  for (const m of meshes) {
    m.material = material;
    m.castShadow = m.receiveShadow = true;
    near.add(m);
  }
  const glassMaterial = new THREE.MeshPhysicalMaterial({
    color: 0x0a0d10,
    roughness: 0.05,
    metalness: 0,
    transparent: true,
    opacity: 0.26,
    envMapIntensity: 1.6,
    specularIntensity: 1,
    clearcoat: 1,
    clearcoatRoughness: 0.03,
    depthWrite: false,
  });
  // Reflections must not fade with the glass, or a canopy reads as a hole.
  glassMaterial.premultipliedAlpha = true;
  glassMaterial.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader.replace(
      '#include <opaque_fragment>',
      'gl_FragColor = vec4(totalDiffuse * diffuseColor.a + totalSpecular + sheenSpecularDirect * 0.0, diffuseColor.a);',
    ).replace('sheenSpecularDirect * 0.0', 'vec3(0.0)').replace('#include <premultiplied_alpha_fragment>', '');
  };
  if (glass) {
    (glass as THREE.Mesh).material = glassMaterial;
    (glass as THREE.Mesh).renderOrder = 1;
    near.add(glass);
  }

  const root = new THREE.Group();
  root.name = `${FACTION[team]}-${cls}`;
  const lod = new THREE.LOD();
  lod.addLevel(near, 0);
  if (low) {
    (low as THREE.Mesh).material = material;
    lod.addLevel(low, LOD_DISTANCE);
  }
  root.add(lod);
  const fx = buildFx(engines, lamps, fires, tint);
  root.add(fx.mesh);

  let time = Math.random() * 10;
  let power = 0.3;
  let boost = 0;
  return {
    root,
    engines: engines.map((e) => new THREE.Vector3(e.pos.x, e.pos.y, e.pos.z + e.depth)),
    muzzles: SHIP_STATS[cls].muzzles.map((m) => new THREE.Vector3(...m)),
    update(dt, s) {
      time += dt;
      const ease = (rate: number): number => 1 - Math.exp(-rate * dt);
      power += ((s.boosting ? 1 : 0.18 + 0.67 * s.throttle) - power) * ease(6);
      boost += ((s.boosting ? 1 : 0) - boost) * ease(4.5);
      const damage = THREE.MathUtils.clamp(1 - s.hullFrac, 0, 1);
      // A badly hit reactor surges and drops out.
      const cough = damage > 0.55 ? 1 - (damage - 0.55) * 1.2 * Math.max(0, Math.sin(time * 23) * Math.sin(time * 7.3)) : 1;
      uniforms.uTime.value = time;
      uniforms.uDamage.value = damage;
      uniforms.uPower.value = power * cough;
      const k = boost * boost * (3 - 2 * boost);
      for (const m of movers) {
        m.node.rotation.set(m.turn.x * k, m.turn.y * k, m.turn.z * k);
        m.node.position.copy(m.pos).addScaledVector(m.shift, k);
      }
      fx.update(time, power * cough, boost, damage);
    },
    dispose() {
      fx.dispose();
      material.dispose();
      glassMaterial.dispose();
    },
  };
}
