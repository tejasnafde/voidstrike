import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { rock } from './asteroids';
import { NOISE } from './glsl';
import type { Quality } from './quality';
import { moonHeight, WORLD } from './worldMap';

// Loose rock on the moon. A grid of cells slides with the camera; each cell always
// grows the same boulder on the same spot, and the GPU stands it on the baked relief.
// Too small to hit, so the sim does not know about them. Each drags a long shadow.

const PLACE = (sample: string, cell: number, n: number, min: number, max: number, chance: number): string => /* glsl */ `
precision highp float;
in float aId; // which cell of the grid: only those in view are sent
uniform vec3 uCam; uniform vec2 uCell; uniform sampler2D uPatchB;
${NOISE}
${sample}
const float CELL = ${cell.toFixed(1)}; const int N = ${n};
vec3 dirAt(vec2 g){ g /= R; return uT * g.x + uB * g.y + uUp * sqrt(1. - dot(g, g)); }
float heightAt(vec3 d){ return textureLod(uPatchA, patchCoord(d).xy, 0.).w; }
// Ground position in surface metres and size; size 0 means an empty cell.
vec4 place(out vec4 rnd){
  int cell = int(aId + .5);
  vec2 id = vec2(float(cell % N), float(cell / N)) - float(N / 2) + uCell;
  rnd = vec4(hash33(vec3(id, 3.)), hash13(vec3(id, 11.)));
  vec2 g = (id + rnd.xy) * CELL;
  if (length(g) > 6400.) return vec4(0.);
  vec4 a = textureLod(uPatchA, patchCoord(dirAt(g)).xy, 2.);
  float slope = 1. - dot(a.xyz, dirAt(g));
  // Rock falls where walls stand, and lies in fields thrown out by old impacts.
  float field = smoothstep(.02, .32, gnoise(vec3(g / 330., 4.)));
  float p = ${chance.toFixed(2)} * (.10 + .9 * field + 1.6 * smoothstep(.02, .08, slope)) * (1. - smoothstep(.10, .20, slope));
  if (rnd.w > p) return vec4(0.);
  float size = mix(${min.toFixed(2)}, ${max.toFixed(2)}, pow(rnd.z, 7.));
  float edge = length(g - (uCell + .5) * CELL) / (CELL * float(N) * .5);
  return vec4(g, size * smoothstep(1., .82, edge), 0.);
}`;

const ROCK_BODY = /* glsl */ `
out vec3 vN; out vec3 vL; out vec3 vRel; out vec3 vLit;
void main(){
  vec4 rnd; vec4 g = place(rnd);
  if (g.z <= 0.) { gl_Position = vec4(2., 2., 2., 1.); return; }
  vec3 d = dirAt(g.xy);
  float c = cos(rnd.x * 40.), s = sin(rnd.x * 40.), c2 = cos(rnd.y * 40.), s2 = sin(rnd.y * 40.);
  mat3 m = mat3(c, 0., s, 0., 1., 0., -s, 0., c) * mat3(1., 0., 0., 0., c2, s2, 0., -s2, c2);
  mat3 f = mat3(uT, uUp, uB);
  vec3 p = m * position; p.y *= .74;
  float h = heightAt(d);
  vec3 rel = d * (R + h + g.z * .28) - uCam + f * p * g.z;
  vec4 b = textureLod(uPatchB, patchCoord(d).xy, 0.);
  vN = f * (m * normal); vL = position * g.z + rnd.xyz * 60.; vRel = rel; vLit = vec3(b.r * .42, smoothstep(-4., 4., h + g.z * .5 - b.g), b.b);
  gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * rel, 1.);
}`;

const ROCK_FRAG = /* glsl */ `
precision highp float;
in vec3 vN; in vec3 vL; in vec3 vRel; in vec3 vLit;
layout(location = 0) out vec4 outColor;
uniform sampler2D uDetail; uniform vec3 uSun; uniform vec3 uSunColor; uniform vec3 uBounceDir; uniform vec3 uBounce;
void main(){
  // Broken faces, not a worn pebble: mostly the true facet, a little of the smooth normal.
  vec3 fn = normalize(cross(dFdx(vRel), dFdy(vRel)));
  vec3 n = normalize(fn * 1.6 + normalize(vN)), w = abs(n); w = w * w * w; w /= w.x + w.y + w.z;
  vec4 t = texture(uDetail, vL.zy / 5.) * w.x + texture(uDetail, vL.xz / 5.) * w.y + texture(uDetail, vL.xy / 5.) * w.z;
  n = normalize(n + (vec3(0., t.y, t.x) * w.x + vec3(t.x, 0., t.y) * w.y + vec3(t.x, t.y, 0.) * w.z - .5 * (1. - w)) * 1.3);
  float mu0 = max(dot(n, uSun), 0.);
  vec3 col = vLit.x * (.7 + .8 * t.z) * vec3(1.03, .99, .93) * (uSunColor * mu0 * vLit.y + uBounce * max(dot(n, uBounceDir) * .6 + .4, 0.) * vLit.z);
  outColor = vec4(col, 1.);
}`;

const SHADOW_BODY = /* glsl */ `
out vec3 vQ;
uniform vec3 uSun;
void main(){
  vec4 rnd; vec4 g = place(rnd);
  if (g.z <= 0.) { gl_Position = vec4(2., 2., 2., 1.); return; }
  vec2 sun = vec2(dot(uSun, uT), dot(uSun, uB));
  float up = max(dot(uSun, dirAt(g.xy)), .05);
  vec2 away = -normalize(sun);
  float len = g.z * .95 * length(sun) / up;
  vec2 q = g.xy + away * mix(-g.z * .3, len + g.z * .7, position.y) + vec2(-away.y, away.x) * position.x * g.z * .92;
  vec3 d = dirAt(q);
  // Lifted a touch and pulled towards the eye, so it lies on the ground without flicker.
  float h = heightAt(d);
  vec3 rel = (d * (R + h + .12) - uCam) * .994;
  vQ = vec3(position.x, position.y, smoothstep(-3.5, 3.5, h - textureLod(uPatchB, patchCoord(d).xy, 0.).g));
  gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * rel, 1.);
}`;
const SHADOW_FRAG = /* glsl */ `
precision highp float;
in vec3 vQ;
layout(location = 0) out vec4 outColor;
void main(){
  // A blunt tongue: round at the tip, tight at the rock.
  float y = vQ.y * 1.5 - .5;
  float r = y > 0. ? length(vec2(vQ.x, y)) : abs(vQ.x);
  float soft = .05 + .30 * vQ.y;
  outColor = vec4(0., 0., 0., (1. - smoothstep(1. - soft, 1., r)) * .93 * vQ.z);
}`;

/** Cells along one side of a block that is culled as one. */
const BLOCK = 6;

export interface Boulders {
  object: THREE.Group;
  /** cam is relative to the moon's centre, inView is in the same space. */
  update(cam: THREE.Vector3, inView: (at: THREE.Vector3, radius: number) => boolean): void;
  dispose(): void;
}

/** sample is the moon's own GLSL for reading the baked patch; uniforms are shared with its material. */
export function createBoulders(sample: string, shared: Record<string, THREE.IUniform>, q: Quality): Boulders {
  const object = new THREE.Group();
  object.name = 'boulders';
  const { frame, radius } = WORLD.moon;
  const T = new THREE.Vector3(...frame.u);
  const B = new THREE.Vector3(...frame.v);
  const up = new THREE.Vector3(...frame.pole);
  const at = new THREE.Vector3();
  const fields: { cell: number; n: number; uCell: THREE.Vector2; ids: THREE.InstancedBufferAttribute; draws: THREE.InstancedBufferGeometry[] }[] = [];
  const trash: { dispose(): void }[] = [];

  const field = (cell: number, n: number, min: number, max: number, chance: number, detail: number): void => {
    const uCell = new THREE.Vector2();
    const ids = new THREE.InstancedBufferAttribute(Float32Array.from({ length: n * n }, (_, i) => i), 1).setUsage(THREE.DynamicDrawUsage);
    const draws: THREE.InstancedBufferGeometry[] = [];
    const uniforms = { ...shared, uCell: { value: uCell } };
    const head = PLACE(sample, cell, n, min, max, chance);
    const mesh = (src: THREE.BufferGeometry, body: string, frag: string, extra: THREE.ShaderMaterialParameters, order: number): void => {
      const g = new THREE.InstancedBufferGeometry();
      g.setAttribute('position', src.getAttribute('position'));
      if (src.getAttribute('normal')) g.setAttribute('normal', src.getAttribute('normal'));
      g.setIndex(src.getIndex());
      g.setAttribute('aId', ids);
      g.instanceCount = n * n;
      draws.push(g);
      const material = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: head + body, fragmentShader: frag, uniforms, ...extra });
      const m = new THREE.Mesh(g, material);
      m.frustumCulled = false;
      m.renderOrder = order;
      object.add(m);
      trash.push(g, material, src);
    };
    mesh(rock(0, detail), ROCK_BODY, ROCK_FRAG, {}, 0);
    mesh(strip(), SHADOW_BODY, SHADOW_FRAG, { transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor }, -20);
    fields.push({ cell, n, uCell, ids, draws });
  };
  const k = Math.sqrt(q.boulders);
  if (k > 0) {
    field(32, 2 * Math.round(24 * k), 0.8, 7, 0.66, 2);
    field(7, 2 * Math.round(22 * k), 0.12, 1.1, 0.7, 1);
  }
  return {
    object,
    update(cam, inView) {
      const r = cam.length();
      object.visible = k > 0 && r - radius < 1100 && cam.y > 0;
      if (!object.visible) return;
      const u = (cam.dot(T) / r) * radius;
      const v = (cam.dot(B) / r) * radius;
      for (const f of fields) {
        f.uCell.set(Math.floor(u / f.cell), Math.floor(v / f.cell));
        // Whole blocks of cells are kept or dropped against the view.
        const { cell, n, ids, draws } = f;
        let count = 0;
        for (let by = 0; by < n; by += BLOCK) for (let bx = 0; bx < n; bx += BLOCK) {
          const gu = (bx + BLOCK / 2 - n / 2 + f.uCell.x) * cell;
          const gv = (by + BLOCK / 2 - n / 2 + f.uCell.y) * cell;
          const x = gu / radius;
          const y = gv / radius;
          at.copy(up).multiplyScalar(Math.sqrt(Math.max(0, 1 - x * x - y * y))).addScaledVector(T, x).addScaledVector(B, y).multiplyScalar(radius + moonHeight(gu, gv));
          // Half the block's diagonal, its steepest walls, and the shadows that lead out of it.
          if (!inView(at, BLOCK * cell * 1.5 + 70)) continue;
          const y1 = Math.min(n, by + BLOCK);
          const x1 = Math.min(n, bx + BLOCK);
          for (let j = by; j < y1; j++) for (let i = bx; i < x1; i++) (ids.array as Float32Array)[count++] = j * n + i;
        }
        for (const g of draws) g.instanceCount = count;
        ids.clearUpdateRanges();
        ids.addUpdateRange(0, count);
        ids.needsUpdate = count > 0;
      }
    },
    dispose() {
      for (const t of trash) t.dispose();
    },
  };
}

/** Unit strip, x -1..1 across and y 0..1 along, cut so it can follow the ground. */
function strip(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const N = 6;
  for (let i = 0; i < N; i++) {
    const g = new THREE.PlaneGeometry(2, 1 / N, 2, 1);
    g.translate(0, (i + 0.5) / N, 0);
    g.deleteAttribute('uv');
    parts.push(g);
  }
  const out = mergeGeometries(parts);
  for (const p of parts) p.dispose();
  out.deleteAttribute('normal');
  return out;
}
