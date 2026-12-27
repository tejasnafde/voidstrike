import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { rock } from './asteroids';
import { FILL_COLOR, FILL_DIR, SUN_COLOR, SUN_DIR, SUN_INTENSITY } from './palette';
import type { Quality } from './quality';
import { settle } from './still';
import { rng } from './worldMap';

// Wreckage and grit adrift between the ships. Each piece tumbles in place and
// wraps around the camera, so something solid is always sliding past the canopy.

const VERT = /* glsl */ `
in vec4 aSeed; in vec4 aSpin; in vec3 aTint;
out vec3 vN; out vec3 vP; out vec3 vTint; out float vGloss; out float vFade;
uniform vec3 uCamMod; uniform float uBox; uniform float uSize; uniform float uTime;
vec3 turn(vec3 v, vec3 k, float a){ float c = cos(a); return v * c + cross(k, v) * sin(a) + k * dot(k, v) * (1. - c); }
void main(){
  vec3 p = mod(aSeed.xyz * uBox - uCamMod, uBox) - uBox * .5;
  float d = length(p);
  float a = uTime * aSpin.w + aSeed.w * 40.;
  float s = uSize * (.18 + aSeed.w * aSeed.w);
  // Shrink away at the wrap distance and right against the lens instead of popping.
  s *= smoothstep(uBox * .5, uBox * .40, d) * smoothstep(3., 9., d);
  vec3 q = turn(position, aSpin.xyz, a) * s;
  vN = turn(normal, aSpin.xyz, a); vP = p + q; vTint = aTint; vGloss = aSeed.w; vFade = step(1e-4, s);
  gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * vP, 1.);
}`;
const FRAG = /* glsl */ `
precision highp float;
in vec3 vN; in vec3 vP; in vec3 vTint; in float vGloss; in float vFade;
layout(location = 0) out vec4 outColor;
uniform vec3 uSun; uniform vec3 uSunColor; uniform vec3 uFill; uniform vec3 uFillColor; uniform float uMetal;
void main(){
  if (vFade < .5) discard;
  vec3 n = normalize(mix(normalize(cross(dFdx(vP), dFdy(vP))), normalize(vN), uMetal)), v = -normalize(vP);
  float spec = pow(max(dot(n, normalize(uSun + v)), 0.), 60.) * 5. * vGloss * uMetal;
  float rim = pow(max(dot(n, uFill), 0.), 1.5);
  outColor = vec4(vTint * (uSunColor * max(dot(n, uSun), 0.) + uFillColor * rim) / 3.14159 + uSunColor * spec * .12 + vTint * .01, 1.);
}`;

export interface Flotsam {
  object: THREE.Group;
  update(camera: THREE.Camera, time: number): void;
  dispose(): void;
}

/** A torn sheet with a stub of frame on it. */
function shard(): THREE.BufferGeometry {
  const plate = new THREE.BoxGeometry(1.5, 0.07, 1, 3, 1, 2).toNonIndexed();
  const p = plate.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const z = p.getZ(i);
    p.setXYZ(i, x + 0.22 * Math.sin(z * 7 + 1), p.getY(i) + 0.22 * x * x + 0.1 * Math.sin(z * 5), z * (1 - 0.35 * Math.max(0, x)));
  }
  const spar = new THREE.BoxGeometry(1.9, 0.12, 0.12).toNonIndexed();
  spar.translate(0.25, 0.14, 0.2);
  plate.computeVertexNormals();
  const g = mergeGeometries([plate, spar]);
  plate.dispose();
  spar.dispose();
  g.deleteAttribute('uv');
  return g;
}

export function createFlotsam(q: Quality): Flotsam {
  const object = new THREE.Group();
  object.name = 'flotsam';
  const r = rng(404);
  const layers: { material: THREE.ShaderMaterial; box: number; geometry: THREE.BufferGeometry }[] = [];
  const layer = (src: THREE.BufferGeometry, count: number, box: number, size: number, metal: boolean): void => {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', src.getAttribute('position'));
    g.setAttribute('normal', src.getAttribute('normal'));
    g.setIndex(src.getIndex());
    g.instanceCount = count;
    const seed = new Float32Array(count * 4);
    const spin = new Float32Array(count * 4);
    const tint = new Float32Array(count * 3);
    const axis = new THREE.Vector3();
    for (let i = 0; i < count; i++) {
      seed.set([r(), r(), r(), r()], i * 4);
      axis.set(r() - 0.5, r() - 0.5, r() - 0.5).normalize();
      spin.set([axis.x, axis.y, axis.z, (0.3 + 2.2 * r()) * (r() < 0.5 ? -1 : 1)], i * 4);
      const k = metal ? 0.10 + 0.42 * r() : 0.08 + 0.06 * r();
      tint.set(metal && r() < 0.2 ? [k, k * 0.5, k * 0.28] : [k, k * 0.94, k * 0.86], i * 3);
    }
    g.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seed, 4));
    g.setAttribute('aSpin', new THREE.InstancedBufferAttribute(spin, 4));
    g.setAttribute('aTint', new THREE.InstancedBufferAttribute(tint, 3));
    const material = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3, vertexShader: VERT, fragmentShader: FRAG, side: THREE.DoubleSide,
      uniforms: {
        uCamMod: { value: new THREE.Vector3() }, uBox: { value: box }, uSize: { value: size }, uTime: { value: 0 }, uMetal: { value: metal ? 1 : 0 },
        uSun: { value: SUN_DIR }, uSunColor: { value: SUN_COLOR.clone().multiplyScalar(SUN_INTENSITY) }, uFill: { value: FILL_DIR }, uFillColor: { value: FILL_COLOR },
      },
    });
    const mesh = new THREE.Mesh(g, material);
    mesh.frustumCulled = false;
    object.add(mesh);
    layers.push({ material, box, geometry: g });
  };
  const plate = shard();
  const chip = rock(1, 1);
  layer(plate, Math.floor(q.flotsam * 0.45), 460, 1.5, true);
  layer(chip, Math.floor(q.flotsam * 0.35), 360, 0.9, false);
  layer(chip, Math.floor(q.flotsam * 0.6), 120, 0.16, false);

  const wrap = (v: number, box: number): number => ((v % box) + box) % box;
  settle(object);
  return {
    object,
    update(camera, time) {
      const c = camera.position;
      for (const { material, box } of layers) {
        material.uniforms.uCamMod!.value.set(wrap(c.x, box), wrap(c.y, box), wrap(c.z, box));
        material.uniforms.uTime!.value = time;
      }
    },
    dispose() {
      plate.dispose();
      chip.dispose();
      for (const l of layers) { l.geometry.dispose(); l.material.dispose(); }
    },
  };
}
