import * as THREE from 'three';
import { SUN_COLOR, SUN_DIR, SUN_INTENSITY } from '../palette';
import { InstancePool } from './pool';

const VERT = /* glsl */ `
in vec4 aPos;  // xyz, birth
in vec4 aVel;  // xyz, life
in vec4 aSpin; // axis, rate
in vec4 aLook; // size, heat, tone, stretch
out vec3 vN; out vec3 vL; out vec4 vLook; out float vAge; out vec3 vView;
uniform float uTime;
void main(){
  float age = uTime - aPos.w;
  if (age < 0. || age > aVel.w) { gl_Position = vec4(2., 2., 2., 1.); return; }
  float a = aSpin.w * age, s = sin(a), c = cos(a); vec3 k = aSpin.xyz;
  // Shrinks away at the very end rather than popping.
  vec3 p = position * aLook.x * vec3(1., .55, aLook.w) * (1. - smoothstep(.85, 1., age / aVel.w));
  vec3 r = p * c + cross(k, p) * s + k * dot(k, p) * (1. - c);
  vec3 n = normal; n = n * c + cross(k, n) * s + k * dot(k, n) * (1. - c);
  vec3 w = aPos.xyz + aVel.xyz * (1. - exp(-.12 * age)) / .12 + r;
  vec4 v = viewMatrix * vec4(w, 1.);
  vN = n; vL = position; vLook = aLook; vAge = age; vView = v.xyz;
  gl_Position = projectionMatrix * v;
}`;
const FRAG = /* glsl */ `
precision highp float;
in vec3 vN; in vec3 vL; in vec4 vLook; in float vAge; in vec3 vView;
layout(location = 0) out vec4 outColor;
uniform vec3 uSun; uniform vec3 uSunColor;
void main(){
  vec3 n = normalize(vN);
  float tone = vLook.z;
  vec3 col = uSunColor * mix(vec3(.035, .032, .030), vec3(.30, .28, .25), tone) * (max(dot(n, uSun), 0.) * .32 + .012);
  // Torn edges glow, then cool.
  float edge = smoothstep(.35, 1.15, vL.x * .8 + vL.z * .6 + .25 * sin(vL.x * 19. + vL.z * 13.));
  float heat = vLook.y * exp(-vAge * 1.1);
  col += vec3(1., .26, .05) * edge * heat * 6. + vec3(1., .6, .3) * edge * heat * heat * 5.;
  outColor = vec4(col, 1.);
}`;

/** Tumbling wreckage, lit by the sun, animated on the GPU. */
export class Debris {
  readonly mesh: THREE.Mesh;
  time = 0;
  private readonly pool: InstancePool;
  private readonly material: THREE.ShaderMaterial;

  constructor(capacity: number) {
    // A bent, torn plate.
    const g = new THREE.BufferGeometry();
    const p = [[-1, 0.1, -0.7], [0.2, 0.35, -1], [1, -0.1, -0.35], [0.75, 0.15, 0.8], [-0.35, -0.2, 1], [-0.95, 0.25, 0.3], [0, 0.5, 0], [0.05, -0.35, 0.05]];
    const f = [[6, 1, 0], [6, 2, 1], [6, 3, 2], [6, 4, 3], [6, 5, 4], [6, 0, 5], [7, 0, 1], [7, 1, 2], [7, 2, 3], [7, 3, 4], [7, 4, 5], [7, 5, 0]];
    g.setAttribute('position', new THREE.Float32BufferAttribute(f.flatMap((t) => t.flatMap((i) => p[i]!)), 3));
    g.computeVertexNormals();
    this.pool = new InstancePool(g, capacity, 16, { aPos: 4, aVel: 4, aSpin: 4, aLook: 4 });
    this.material = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3, vertexShader: VERT, fragmentShader: FRAG, side: THREE.DoubleSide,
      uniforms: { uTime: { value: 0 }, uSun: { value: SUN_DIR }, uSunColor: { value: SUN_COLOR.clone().multiplyScalar(SUN_INTENSITY) } },
    });
    this.mesh = new THREE.Mesh(this.pool.geometry, this.material);
    this.mesh.frustumCulled = false;
  }

  spawn(x: number, y: number, z: number, vx: number, vy: number, vz: number, delay: number, life: number, size: number, heat: number, tone: number): void {
    const d = this.pool.data;
    const o = this.pool.next(this.time, this.time + delay + life);
    const a = Math.random() * 6.283;
    const u = Math.random() * 2 - 1;
    const s = Math.sqrt(1 - u * u);
    d[o] = x; d[o + 1] = y; d[o + 2] = z; d[o + 3] = this.time + delay;
    d[o + 4] = vx; d[o + 5] = vy; d[o + 6] = vz; d[o + 7] = life;
    d[o + 8] = s * Math.cos(a); d[o + 9] = s * Math.sin(a); d[o + 10] = u; d[o + 11] = (1 + Math.random() * 9) / Math.sqrt(Math.max(1, size * 0.4));
    d[o + 12] = size; d[o + 13] = heat; d[o + 14] = tone; d[o + 15] = 0.4 + Math.random() * 1.8;
  }

  update(): void {
    this.pool.flush(this.time);
    this.material.uniforms.uTime!.value = this.time;
  }

  clear(): void {
    this.pool.clear();
  }

  dispose(): void {
    this.pool.geometry.dispose();
    this.material.dispose();
  }
}
