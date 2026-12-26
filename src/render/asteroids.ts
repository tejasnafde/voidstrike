import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { rockMaterial } from './materials';
import type { Quality } from './quality';
import { rng, WORLD } from './worldMap';

const SHAPES = 4;
/** Subdivision per level of detail, and how many radii away each one starts. */
const LODS = [{ detail: 26, from: 0 }, { detail: 9, from: 9 }, { detail: 3, from: 40 }];
/** Rubble is under 3 m across and there are thousands of pieces: 80 triangles each, not 320. */
const PEBBLE_DETAIL = 1;

/** Value noise good enough for sculpting at load time. */
function sculptNoise(seed: number): (x: number, y: number, z: number) => number {
  const h = (x: number, y: number, z: number): number => {
    let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(z, 2147483647 ^ seed);
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
  };
  const s = (t: number): number => t * t * (3 - 2 * t);
  return (x, y, z) => {
    const i = Math.floor(x); const j = Math.floor(y); const k = Math.floor(z);
    const u = s(x - i); const v = s(y - j); const w = s(z - k);
    const l = (a: number, b: number, t: number): number => a + (b - a) * t;
    return l(l(l(h(i, j, k), h(i + 1, j, k), u), l(h(i, j + 1, k), h(i + 1, j + 1, k), u), v), l(l(h(i, j, k + 1), h(i + 1, j, k + 1), u), l(h(i, j + 1, k + 1), h(i + 1, j + 1, k + 1), u), v), w) * 2 - 1;
  };
}

/** One of the sculpted rocks, unit radius. */
export function rock(shape: number, detail: number): THREE.BufferGeometry {
  const r = rng(900 + shape * 17);
  const noise = sculptNoise(shape * 7919 + 13);
  const src = new THREE.IcosahedronGeometry(1, detail);
  src.deleteAttribute('normal');
  src.deleteAttribute('uv');
  const g = mergeVertices(src, 1e-5);
  src.dispose();
  // Planes shear the lump into a fractured block; pits then wear it down.
  const cuts = Array.from({ length: 9 }, () => ({ n: new THREE.Vector3(r() * 2 - 1, r() * 2 - 1, r() * 2 - 1).normalize(), d: 0.62 + r() * 0.34 }));
  const pits = Array.from({ length: 16 }, () => ({ n: new THREE.Vector3(r() * 2 - 1, r() * 2 - 1, r() * 2 - 1).normalize(), a: 0.10 + 0.40 * r() ** 2.4 }));
  const stretch = new THREE.Vector3(0.86 + r() * 0.14, 0.70 + r() * 0.24, 0.92 + r() * 0.08);
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  const col = new Float32Array(p.count * 3);
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i).normalize();
    let rad = 1 + 0.16 * noise(v.x * 1.6 + 5, v.y * 1.6, v.z * 1.6);
    for (const c of cuts) {
      const k = v.dot(c.n) * rad;
      if (k > c.d) rad -= (k - c.d) * 0.86;
    }
    let shade = 1;
    for (const c of pits) {
      const q = Math.acos(Math.min(1, v.dot(c.n))) / c.a;
      if (q < 1.7) {
        rad += c.a * (-0.26 * Math.max(0, 1 - q * q) + 0.05 * Math.exp(-((q - 1) ** 2) / 0.04));
        shade -= 0.2 * Math.max(0, 1 - q);
      }
    }
    let amp = 0.055;
    let f = 4;
    for (let o = 0; o < 4; o++) { rad += amp * (1 - 2 * Math.abs(noise(v.x * f, v.y * f + 9, v.z * f))); amp *= 0.5; f *= 2.1; }
    const vein = noise(v.x * 3 + 40, v.y * 9, v.z * 3);
    col[i * 3] = shade * (0.108 + 0.035 * vein);
    col[i * 3 + 1] = shade * (0.091 + 0.018 * vein);
    col[i * 3 + 2] = shade * (0.077 + 0.004 * vein);
    v.multiplyScalar(rad).multiply(stretch);
    p.setXYZ(i, v.x, v.y, v.z);
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}

interface Rock { pos: THREE.Vector3; radius: number; axis: THREE.Vector3; spin: number; shape: number }

export interface Asteroids {
  object: THREE.Group;
  update(camera: THREE.Camera, time: number): void;
  dispose(): void;
}

export function createAsteroids(detail: THREE.Texture, q: Quality): Asteroids {
  const r = rng(77);
  const object = new THREE.Group();
  const material = rockMaterial(detail);
  const big: Rock[] = WORLD.asteroids.map((a) => {
    const k = rng(Math.floor(a.variant * 1e6));
    return {
      pos: new THREE.Vector3(...a.pos), radius: a.radius, shape: Math.floor(k() * SHAPES),
      axis: new THREE.Vector3(k() * 2 - 1, k() * 2 - 1, k() * 2 - 1).normalize(), spin: (0.02 + 0.10 * k()) * Math.min(1, 40 / a.radius),
    };
  });
  const meshes: THREE.InstancedMesh[][] = [];
  const counts: number[][] = [];
  for (let s = 0; s < SHAPES; s++) {
    meshes.push(LODS.map((l) => {
      const m = new THREE.InstancedMesh(rock(s, l.detail), material, big.length);
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.frustumCulled = false;
      m.castShadow = m.receiveShadow = true;
      object.add(m);
      return m;
    }));
    counts.push(LODS.map(() => 0));
  }

  // Rubble: too small to hit, static, clustered around the big rocks.
  const pebbles: THREE.InstancedMesh[] = [];
  const m4 = new THREE.Matrix4();
  const quat = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  const pos = new THREE.Vector3();
  const per = Math.floor(q.pebbles / SHAPES);
  for (let s = 0; s < SHAPES; s++) {
    const mesh = new THREE.InstancedMesh(rock(s, PEBBLE_DETAIL), material, per);
    for (let i = 0; i < per; i++) {
      const host = big[Math.floor(r() * big.length)]!;
      pos.set(r() * 2 - 1, (r() * 2 - 1) * 0.6, r() * 2 - 1).normalize().multiplyScalar(host.radius * 1.15 + 260 * r() ** 2).add(host.pos);
      quat.set(r() - 0.5, r() - 0.5, r() - 0.5, r() - 0.5).normalize();
      mesh.setMatrixAt(i, m4.compose(pos, quat, scale.setScalar(0.35 + 2.4 * r() ** 4)));
    }
    mesh.computeBoundingSphere();
    pebbles.push(mesh);
    object.add(mesh);
  }

  return {
    object,
    update(camera, time) {
      for (const c of counts) c.fill(0);
      for (const a of big) {
        const d = camera.position.distanceTo(a.pos) / a.radius;
        const lod = d > LODS[2]!.from ? 2 : d > LODS[1]!.from ? 1 : 0;
        quat.setFromAxisAngle(a.axis, a.spin * time + a.radius);
        m4.compose(a.pos, quat, scale.setScalar(a.radius));
        meshes[a.shape]![lod]!.setMatrixAt(counts[a.shape]![lod]!++, m4);
      }
      for (let s = 0; s < SHAPES; s++) for (let l = 0; l < LODS.length; l++) {
        const mesh = meshes[s]![l]!;
        mesh.count = counts[s]![l]!;
        mesh.visible = mesh.count > 0;
        mesh.instanceMatrix.needsUpdate = true;
      }
    },
    dispose() {
      for (const set of meshes) for (const m of set) { m.geometry.dispose(); m.dispose(); }
      for (const p of pebbles) { p.geometry.dispose(); p.dispose(); }
      material.dispose();
    },
  };
}
