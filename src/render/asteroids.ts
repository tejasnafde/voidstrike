import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { rockMaterial } from './materials';
import type { Quality } from './quality';
import { castShadow } from './shadow';
import { settle } from './still';
import { rng, WORLD } from './worldMap';

const SHAPES = 4;
/** Subdivision per level of detail, and how many radii away each one starts. */
const LODS = [{ detail: 26, from: 0 }, { detail: 9, from: 9 }, { detail: 3, from: 40 }];
/** Rubble is under 3 m across and there are thousands of pieces: 80 triangles each, not 320. */
const PEBBLE_DETAIL = 1;
/** Metres flown before the rubble worth drawing is picked again. */
const REPICK = 40;
/** Farthest point of a sculpted rock from its centre, in radii. */
const REACH = 1.3;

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

const spheres = new Map<number, THREE.BufferGeometry>();
/** The smooth ball a rock is cut from: welding one takes as long as sculpting it, so each size is made once. */
function sphere(detail: number): THREE.BufferGeometry {
  let g = spheres.get(detail);
  if (!g) {
    const src = new THREE.IcosahedronGeometry(1, detail);
    src.deleteAttribute('normal');
    src.deleteAttribute('uv');
    spheres.set(detail, (g = mergeVertices(src, 1e-5)));
    src.dispose();
  }
  return g;
}

/** One of the sculpted rocks, unit radius. */
export function rock(shape: number, detail: number): THREE.BufferGeometry {
  const r = rng(900 + shape * 17);
  const noise = sculptNoise(shape * 7919 + 13);
  const g = sphere(detail).clone();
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

/** Column of space the shadow map covers, along the sun. */
export interface ShadowBox { center: THREE.Vector3; right: THREE.Vector3; up: THREE.Vector3; half: number }

export interface Asteroids {
  object: THREE.Group;
  /** pixelAngle: rubble smaller than a pixel is left out. box: null when nothing casts shadows. */
  update(camera: THREE.PerspectiveCamera, time: number, pixelAngle: number, box: ShadowBox | null): void;
  dispose(): void;
}

function casts(a: Rock, box: ShadowBox): boolean {
  const { center, right, up, half } = box;
  const reach = half + a.radius * REACH;
  const x = a.pos.x - center.x; const y = a.pos.y - center.y; const z = a.pos.z - center.z;
  return Math.abs(x * right.x + y * right.y + z * right.z) < reach && Math.abs(x * up.x + y * up.y + z * up.z) < reach;
}

/** Sculpting the rocks takes a while, so it pauses after each one. */
export function* createAsteroids(detail: THREE.Texture, q: Quality): Generator<void, Asteroids> {
  const r = rng(77);
  const object = new THREE.Group();
  const material = rockMaterial(detail, q.plain);
  const big: Rock[] = WORLD.asteroids.map((a) => {
    const k = rng(Math.floor(a.variant * 1e6));
    return {
      pos: new THREE.Vector3(...a.pos), radius: a.radius, shape: Math.floor(k() * SHAPES),
      axis: new THREE.Vector3(k() * 2 - 1, k() * 2 - 1, k() * 2 - 1).normalize(), spin: (0.02 + 0.10 * k()) * Math.min(1, 40 / a.radius),
    };
  });
  for (const l of LODS) {
    sphere(l.detail);
    yield;
  }
  const meshes: THREE.InstancedMesh[][] = [];
  const counts: number[][] = [];
  /** How many of each mesh's rocks the camera sees; the rest only cast shadows into view. */
  const seen: number[][] = [];
  for (let s = 0; s < SHAPES; s++) {
    const set: THREE.InstancedMesh[] = [];
    for (const l of LODS) {
      const m = new THREE.InstancedMesh(rock(s, l.detail), material, big.length);
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.frustumCulled = false;
      m.receiveShadow = true;
      castShadow(m);
      object.add(m);
      set.push(m);
      yield;
    }
    meshes.push(set);
    counts.push(LODS.map(() => big.length));
    seen.push(LODS.map(() => big.length));
    meshes[s]!.forEach((m, l) => {
      m.onBeforeShadow = () => { m.count = counts[s]![l]!; };
      m.onBeforeRender = () => { m.count = seen[s]![l]!; };
    });
  }

  // Rubble: too small to hit, static, clustered around the big rocks.
  const pebbles: { mesh: THREE.InstancedMesh; all: Float32Array }[] = [];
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
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    pebbles.push({ mesh, all: mesh.instanceMatrix.array.slice() as Float32Array });
    object.add(mesh);
  }
  settle(object);

  /** Keeps the rubble at least about a pixel wide, with some slack for the metres flown until the next pick. */
  const pickedAt = new THREE.Vector3(Infinity, 0, 0);
  let pickedAngle = 0;
  function pickRubble(eye: THREE.Vector3, pixelAngle: number): void {
    if (eye.distanceToSquared(pickedAt) < REPICK * REPICK && Math.abs(pixelAngle / pickedAngle - 1) < 0.1) return;
    pickedAt.copy(eye);
    pickedAngle = pixelAngle;
    for (const { mesh, all } of pebbles) {
      const to = mesh.instanceMatrix.array as Float32Array;
      let n = 0;
      for (let i = 0; i < per; i++) {
        const o = i * 16;
        const far = Math.hypot(all[o + 12]! - eye.x, all[o + 13]! - eye.y, all[o + 14]! - eye.z) - REPICK;
        const radius = Math.hypot(all[o]!, all[o + 1]!, all[o + 2]!);
        if (radius * 2 < far * pixelAngle * 0.9) continue;
        for (let k = 0; k < 16; k++) to[n * 16 + k] = all[o + k]!;
        n++;
      }
      mesh.count = n;
      mesh.visible = n > 0;
      mesh.instanceMatrix.clearUpdateRanges();
      mesh.instanceMatrix.addUpdateRange(0, n * 16);
      mesh.instanceMatrix.needsUpdate = true;
    }
  }

  const frustum = new THREE.Frustum();
  const pv = new THREE.Matrix4();
  const ball = new THREE.Sphere();

  return {
    object,
    update(camera, time, pixelAngle, box) {
      pickRubble(camera.position, pixelAngle);
      pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      frustum.setFromProjectionMatrix(pv, camera.coordinateSystem, camera.reversedDepth);
      for (const c of counts) c.fill(0);
      // Rocks in view first, then those outside it whose shadow may fall inside.
      for (let pass = 0; pass < 2; pass++) {
        for (const a of big) {
          ball.center.copy(a.pos);
          ball.radius = a.radius * REACH;
          const inView = frustum.intersectsSphere(ball);
          if (pass === 0 ? !inView : inView || !box || !casts(a, box)) continue;
          const d = camera.position.distanceTo(a.pos) / a.radius;
          const lod = d > LODS[2]!.from * q.detail ? 2 : d > LODS[1]!.from * q.detail ? 1 : 0;
          quat.setFromAxisAngle(a.axis, a.spin * time + a.radius);
          m4.compose(a.pos, quat, scale.setScalar(a.radius));
          meshes[a.shape]![lod]!.setMatrixAt(counts[a.shape]![lod]!++, m4);
        }
        if (pass === 0) for (let s = 0; s < SHAPES; s++) for (let l = 0; l < LODS.length; l++) seen[s]![l] = counts[s]![l]!;
      }
      for (let s = 0; s < SHAPES; s++) for (let l = 0; l < LODS.length; l++) {
        const mesh = meshes[s]![l]!;
        mesh.count = counts[s]![l]!;
        mesh.visible = mesh.count > 0;
        if (!mesh.visible) continue;
        mesh.instanceMatrix.clearUpdateRanges();
        mesh.instanceMatrix.addUpdateRange(0, mesh.count * 16);
        mesh.instanceMatrix.needsUpdate = true;
      }
    },
    dispose() {
      for (const set of meshes) for (const m of set) { m.geometry.dispose(); m.dispose(); }
      for (const { mesh } of pebbles) { mesh.geometry.dispose(); mesh.dispose(); }
      material.dispose();
    },
  };
}
