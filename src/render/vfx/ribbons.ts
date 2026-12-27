import * as THREE from 'three';
import { SUN_COLOR } from '../palette';
import { InstancePool, PREMULTIPLIED, QUAD } from './pool';

export const EXHAUST = 0;
export const SMOKE_TRAIL = 1;
export const VAPOUR = 2;

const STRIDE = 24;

const VERT = /* glsl */ `
in vec4 aA; in vec4 aB;       // positions and birth times of the two ends
in vec4 aDirA; in vec4 aDirB; // tangents; w = width at each end
in vec4 aColor;               // rgb gain, life
in vec4 aKind;                // kind, seed, distance along the trail at each end
out vec2 vQ; out float vAge; out vec4 vColor; flat out int vKind; out vec2 vS;
uniform float uTime; uniform float uPxAngle;
void main(){
  float e = position.y * .5 + .5;
  float birth = mix(aA.w, aB.w, e), life = aColor.a;
  float t = (uTime - birth) / life;
  int kind = int(aKind.x + .5);
  if (uTime - aB.w > life) { gl_Position = vec4(2., 2., 2., 1.); return; }
  vec3 p = mix(aA.xyz, aB.xyz, e), d = mix(aDirA.xyz, aDirB.xyz, e);
  t = clamp(t, 0., 1.);
  float w0 = mix(aDirA.w, aDirB.w, e);
  float w = kind == ${SMOKE_TRAIL} ? w0 * (.35 + 2.4 * sqrt(t)) : (kind == ${VAPOUR} ? w0 * (1. + t * 1.5) : w0 * (1. - t * .75));
  vec3 c = (viewMatrix * vec4(p, 1.)).xyz;
  vec3 dv = normalize(mat3(viewMatrix) * d + 1e-5);
  vec3 side = cross(dv, normalize(c)); side /= max(length(side), .12);
  float wide = max(w, -c.z * uPxAngle * .7);
  gl_Position = projectionMatrix * vec4(c + side * position.x * wide, 1.);
  vColor = vec4(aColor.rgb * (w / wide), 1.) * smoothstep(5., 30., length(c));
  vQ = vec2(position.x, e); vAge = t; vKind = kind; vS = vec2(aKind.y, mix(aKind.z, aKind.w, e));
}`;

const FRAG = /* glsl */ `
precision highp float;
in vec2 vQ; in float vAge; in vec4 vColor; flat in int vKind; in vec2 vS;
layout(location = 0) out vec4 outColor;
uniform sampler2D uNoise; uniform vec3 uSunColor;
void main(){
  float x = min(abs(vQ.x), 1.), vT = clamp(vAge, 0., 1.);
  if (vKind == ${EXHAUST}) {
    float f = pow(1. - vT, 2.2);
    float core = exp(-x * x * 16.) * f * f * 1.6, halo = (1. - x) * (1. - x) * f;
    outColor = vec4((vColor.rgb * halo + (vColor.rgb + dot(vColor.rgb, vec3(.33))) * core), 0.);
  } else if (vKind == ${VAPOUR}) {
    outColor = vec4(vColor.rgb * (1. - x * x) * (1. - vT) * (1. - vT), 0.);
  } else {
    float n = texture(uNoise, vec2(vQ.x * .10 + vS.x, vS.y / 60.)).x;
    float m = texture(uNoise, vec2(vQ.x * .23 + vS.x * 3., vS.y / 19.)).z;
    float a = smoothstep(.0, .55, (1. - x) * 1.05 + (n - .5) * 1.7 + (m - .5) * .8 - .12 - vT * .62) * (1. - vT) * (.55 + m * .5);
    float hot = pow(max(1. - vT * 14., 0.), 2.);
    float shade = .55 + .45 * vQ.x * .8;
    vec3 c = uSunColor * vec3(.105, .100, .094) * shade * (.6 + n * .7) + vec3(1., .26, .045) * hot * 2.4 * smoothstep(.35, .8, m);
    outColor = vec4(c * a * vColor.a, a * .62 * vColor.a);
  }
}`;

/** Where one emitter left off. Keep one per nozzle, wing tip or missile. */
export interface TrailState {
  active: boolean;
  x: number; y: number; z: number;
  dx: number; dy: number; dz: number;
  time: number;
  width: number;
  along: number;
  seed: number;
}

export const newTrail = (): TrailState => ({ active: false, x: 0, y: 0, z: 0, dx: 0, dy: 0, dz: 1, time: 0, width: 0, along: 0, seed: Math.random() });

/** Trails as independent segments that share their end tangents, so joints never crack. */
export class Ribbons {
  readonly mesh: THREE.Mesh;
  time = 0;
  private readonly pool: InstancePool;
  private readonly material: THREE.ShaderMaterial;

  constructor(noise: THREE.Texture, capacity: number) {
    this.pool = new InstancePool(QUAD, capacity, STRIDE, { aA: 4, aB: 4, aDirA: 4, aDirB: 4, aColor: 4, aKind: 4 });
    this.material = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3, vertexShader: VERT, fragmentShader: FRAG, ...PREMULTIPLIED,
      uniforms: { uTime: { value: 0 }, uPxAngle: { value: 0.001 }, uNoise: { value: noise }, uSunColor: { value: SUN_COLOR.clone().multiplyScalar(5) } },
    });
    this.mesh = new THREE.Mesh(this.pool.geometry, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 15;
  }

  /** Extend a trail to a new point. Adds a segment only after minStep metres. */
  extend(s: TrailState, kind: number, x: number, y: number, z: number, width: number, r: number, g: number, b: number, life: number, minStep: number): void {
    if (!s.active) {
      s.active = true;
      s.x = x; s.y = y; s.z = z; s.dx = s.dy = s.dz = 0;
      s.time = this.time; s.width = width;
      return;
    }
    let dx = x - s.x; let dy = y - s.y; let dz = z - s.z;
    const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (len < minStep) return;
    if (len > 400) { s.active = false; return; } // respawn or teleport
    dx /= len; dy /= len; dz /= len;
    const fresh = s.dx === 0 && s.dy === 0 && s.dz === 0;
    // Tangent at the new end: this segment's direction, eased from the last one.
    const d = this.pool.data;
    const o = this.pool.next(this.time, this.time + life);
    d[o] = s.x; d[o + 1] = s.y; d[o + 2] = s.z; d[o + 3] = s.time;
    d[o + 4] = x; d[o + 5] = y; d[o + 6] = z; d[o + 7] = this.time;
    d[o + 8] = fresh ? dx : s.dx; d[o + 9] = fresh ? dy : s.dy; d[o + 10] = fresh ? dz : s.dz; d[o + 11] = s.width;
    d[o + 12] = dx; d[o + 13] = dy; d[o + 14] = dz; d[o + 15] = width;
    d[o + 16] = r; d[o + 17] = g; d[o + 18] = b; d[o + 19] = life;
    d[o + 20] = kind; d[o + 21] = s.seed; d[o + 22] = s.along; s.along += len; d[o + 23] = s.along;
    s.x = x; s.y = y; s.z = z; s.dx = dx; s.dy = dy; s.dz = dz; s.time = this.time; s.width = width;
  }

  update(pixelAngle: number): void {
    this.pool.flush(this.time);
    this.material.uniforms.uTime!.value = this.time;
    this.material.uniforms.uPxAngle!.value = pixelAngle;
  }

  clear(): void {
    this.pool.clear();
  }

  dispose(): void {
    this.pool.geometry.dispose();
    this.material.dispose();
  }
}
