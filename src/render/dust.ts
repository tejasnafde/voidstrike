import * as THREE from 'three';
import { SUN_COLOR, SUN_DIR } from './palette';
import type { Quality } from './quality';
import { settle } from './still';
import { rng, WORLD } from './worldMap';

// What makes speed visible: motes that wrap around the camera and stretch with
// its motion, and banks of dust in the asteroid stream for parallax and depth.

const MOTE_VERT = /* glsl */ `
in vec4 aSeed;
out vec2 vQ; out float vA;
uniform vec3 uCamMod; uniform vec3 uVel; uniform float uBox; uniform float uShutter; uniform float uPxAngle; uniform float uSize; uniform vec3 uSun;
void main(){
  // Position relative to the camera, wrapped into a box around it.
  vec3 p = mod(aSeed.xyz * uBox - uCamMod, uBox) - uBox * .5;
  vec3 tail = p + uVel * uShutter;
  vec3 a = mat3(viewMatrix) * p, b = mat3(viewMatrix) * tail;
  float d = length(p);
  // Never let the tail cross the eye plane.
  float nz = -.6; if (b.z > nz && a.z < nz) b = mix(a, b, (nz - a.z) / (b.z - a.z));
  vec4 ca = projectionMatrix * vec4(a, 1.), cb = projectionMatrix * vec4(b, 1.);
  float w = max(uSize * (.5 + aSeed.w), d * uPxAngle);
  vec3 dir = b - a; float len = length(dir);
  vec3 side = len > 1e-4 ? normalize(cross(dir, a)) : vec3(1., 0., 0.);
  vec3 along = len > 1e-4 ? dir / len : normalize(cross(a, side));
  vec3 q = mix(a, b, position.y * .5 + .5) + side * position.x * w + along * position.y * w;
  gl_Position = a.z > nz ? vec4(2., 2., 2., 1.) : projectionMatrix * vec4(q, 1.);
  float forward = pow(max(dot(normalize(p), uSun), 0.), 5.);
  float cover = uSize * (.5 + aSeed.w) / w;
  vA = smoothstep(uBox * .5, uBox * .28, d) * smoothstep(1.5, 9., d) * (.20 + 1.2 * forward) * cover * cover * w / (w + len * .10) * (.4 + aSeed.w);
  vQ = position.xy;
}`;
const MOTE_FRAG = /* glsl */ `
precision highp float;
in vec2 vQ; in float vA;
layout(location = 0) out vec4 outColor;
uniform vec3 uColor;
void main(){ float e = max(1. - vQ.x * vQ.x, 0.) * max(1. - vQ.y * vQ.y * vQ.y * vQ.y, 0.); outColor = vec4(uColor * vA * e, 0.); }`;

const CLOUD_VERT = /* glsl */ `
in vec4 aPos; in vec4 aSeed;
out vec2 vQ; out float vA; out vec4 vS; out vec3 vV;
void main(){
  vec3 c = (viewMatrix * vec4(aPos.xyz, 1.)).xyz;
  float d = length(c);
  float s = sin(aSeed.x * 6.28), k = cos(aSeed.x * 6.28);
  vec2 q = position.xy;
  vec3 p = c + vec3(mat2(k, s, -s, k) * q * aPos.w * vec2(1., .55), 0.);
  gl_Position = projectionMatrix * vec4(p, 1.);
  vQ = q; vS = aSeed; vV = p * mat3(1.); 
  vA = smoothstep(aPos.w * .25, aPos.w * 1.3, d) * (1. - smoothstep(5000., 9000., d));
  if (vA <= 0.) gl_Position = vec4(2., 2., 2., 1.);
}`;
const CLOUD_FRAG = /* glsl */ `
precision highp float;
in vec2 vQ; in float vA; in vec4 vS; in vec3 vV;
layout(location = 0) out vec4 outColor;
uniform vec3 uSunView; uniform vec3 uSunColor; uniform sampler2D uNoise;
void main(){
  float r = length(vQ);
  if (r > 1.) discard;
  vec4 w = texture(uNoise, vQ * .11 + vS.yz);
  float n = texture(uNoise, vQ * .19 + vS.zy + w.zw * .16).z * 1.5 - .72;
  float a = smoothstep(-.15, .85, n + .30 - r * .45) * pow(1. - r, 1.6) * vA;
  float ph = .30 + 2.2 * pow(max(dot(normalize(vV), uSunView), 0.), 4.);
  float d = a * .26 * vS.w;
  outColor = vec4(uSunColor * vec3(.105, .084, .064) * ph * d, d * .55);
}`;

export interface Dust {
  object: THREE.Group;
  update(camera: THREE.PerspectiveCamera, velocity: THREE.Vector3, pixelAngle: number): void;
  dispose(): void;
}

export function createDust(noise: THREE.Texture, q: Quality): Dust {
  const object = new THREE.Group();
  const quad = new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]);
  const layers: { material: THREE.ShaderMaterial; box: number }[] = [];
  const geometries: THREE.BufferGeometry[] = [];

  const instanced = (count: number): THREE.InstancedBufferGeometry => {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(quad, 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    g.instanceCount = count;
    geometries.push(g);
    return g;
  };
  const additive = { transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, side: THREE.DoubleSide } as const;

  const r = rng(12);
  const mote = (count: number, box: number, size: number, shutter: number, gain: number): void => {
    const g = instanced(count);
    const seed = new Float32Array(count * 4);
    for (let i = 0; i < seed.length; i++) seed[i] = i % 4 === 3 ? r() ** 3 : r();
    g.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seed, 4));
    const material = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3, vertexShader: MOTE_VERT, fragmentShader: MOTE_FRAG, ...additive,
      uniforms: {
        uCamMod: { value: new THREE.Vector3() }, uVel: { value: new THREE.Vector3() }, uBox: { value: box }, uShutter: { value: shutter }, uPxAngle: { value: 0.001 },
        uSize: { value: size }, uSun: { value: SUN_DIR }, uColor: { value: SUN_COLOR.clone().multiplyScalar(gain) },
      },
    });
    layers.push({ material, box });
    const mesh = new THREE.Mesh(g, material);
    mesh.frustumCulled = false;
    mesh.renderOrder = 6;
    object.add(mesh);
  };
  mote(q.motes, 190, 0.035, 0.022, 1.5);
  mote(Math.floor(q.motes * 0.7), 900, 0.30, 0.030, 0.9);

  let cloudMaterial: THREE.ShaderMaterial | null = null;
  const sunView = new THREE.Vector3();
  if (q.clouds > 0) {
    const g = instanced(q.clouds);
    const p = new Float32Array(q.clouds * 4);
    const s = new Float32Array(q.clouds * 4);
    for (let i = 0; i < q.clouds; i++) {
      const host = WORLD.asteroids[Math.floor(r() * WORLD.asteroids.length)]!;
      p.set([host.pos[0] + (r() - 0.5) * 700, host.pos[1] + (r() - 0.5) * 300, host.pos[2] + (r() - 0.5) * 700, 800 + r() * 900], i * 4);
      s.set([r(), r(), r(), 0.5 + r() * 0.5], i * 4);
    }
    g.setAttribute('aPos', new THREE.InstancedBufferAttribute(p, 4));
    g.setAttribute('aSeed', new THREE.InstancedBufferAttribute(s, 4));
    cloudMaterial = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3, vertexShader: CLOUD_VERT, fragmentShader: CLOUD_FRAG, ...additive,
      uniforms: { uNoise: { value: noise }, uSunView: { value: sunView }, uSunColor: { value: SUN_COLOR.clone().multiplyScalar(3) } },
    });
    const mesh = new THREE.Mesh(g, cloudMaterial);
    mesh.frustumCulled = false;
    mesh.renderOrder = -5;
    object.add(mesh);
  }

  const wrap = (v: number, box: number): number => ((v % box) + box) % box;
  settle(object);
  return {
    object,
    update(camera, velocity, pixelAngle) {
      const c = camera.position;
      for (const { material, box } of layers) {
        const u = material.uniforms;
        u.uCamMod!.value.set(wrap(c.x, box), wrap(c.y, box), wrap(c.z, box));
        u.uVel!.value.copy(velocity);
        u.uPxAngle!.value = pixelAngle;
      }
      sunView.copy(SUN_DIR).transformDirection(camera.matrixWorldInverse);
    },
    dispose() {
      for (const g of geometries) g.dispose();
      for (const l of layers) l.material.dispose();
      cloudMaterial?.dispose();
    },
  };
}
