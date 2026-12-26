import * as THREE from 'three';
import { blit, fullscreenMaterial } from '../fullscreen';
import { SUN_COLOR, SUN_DIR } from '../palette';
import { InstancePool, PREMULTIPLIED, QUAD } from './pool';

export const FLASH = 0;
export const FIRE = 1;
export const SMOKE = 2;
export const SPARK = 3;
export const RING = 4;
export const GLOW = 5;
export const PLASMA = 6;

const STRIDE = 20;

/** Tiling noise for fire and smoke: billow, ridges, fine wisps, cells. */
const NOISE_BAKE = /* glsl */ `
float h2(vec2 p, float m, float s){ p = mod(p, m) + s; vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float vn(vec2 p, float m, float s){ vec2 i = floor(p), f = fract(p); f = f*f*f*(f*(f*6.-15.)+10.);
  return mix(mix(h2(i, m, s), h2(i+vec2(1,0), m, s), f.x), mix(h2(i+vec2(0,1), m, s), h2(i+vec2(1,1), m, s), f.x), f.y); }
float fb(vec2 u, float m, float s){ float a = .5, r = 0.; for (int i = 0; i < 6; i++) { r += a * vn(u * m, m, s + float(i) * 7.); m *= 2.; a *= .54; } return r; }
float rid(vec2 u, float m, float s){ float a = .5, r = 0.; for (int i = 0; i < 6; i++) { float n = 1. - abs(vn(u * m, m, s + float(i) * 7.) * 2. - 1.); r += a * n * n; m *= 2.; a *= .54; } return r; }
float cell(vec2 u, float m, float s){ vec2 p = u * m, c = floor(p); float d = 9.;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { vec2 o = c + vec2(x, y); d = min(d, length(p - o - vec2(h2(o, m, s), h2(o, m, s + 50.)))); } return d; }
void main(){
  vec2 w = vec2(fb(vUv, 4., 3.), fb(vUv, 4., 19.)) - .5;
  float bill = 1. - (cell(vUv + w * .10, 5., 1.) * .55 + cell(vUv + w * .08, 11., 5.) * .3 + cell(vUv + w * .05, 23., 9.) * .15);
  outColor = vec4(clamp(bill, 0., 1.), rid(vUv + w * .15, 4., 40.) , fb(vUv + w * .2, 6., 70.), fb(vUv, 24., 90.));
}`;

const VERT = /* glsl */ `
in vec4 aPos;   // xyz, birth
in vec4 aVel;   // xyz (ring: plane normal), life
in vec4 aSize;  // start, end, rotation, spin
in vec4 aColor; // rgb gain, opacity
in vec4 aMisc;  // kind, drag, seed, stretch
out vec2 vQ; out vec4 vColor; out vec4 vM; flat out int vKind; out vec3 vR; out vec3 vU;
uniform float uTime; uniform float uPxAngle;
void main(){
  float age = uTime - aPos.w, t = age / aVel.w;
  if (age < 0. || t >= 1.) { gl_Position = vec4(2., 2., 2., 1.); return; }
  int kind = int(aMisc.x + .5);
  vec3 p = aPos.xyz;
  if (kind != ${RING}) {
    float k = aMisc.y;
    p += aVel.xyz * (k > .001 ? (1. - exp(-k * age)) / k : age);
  }
  float grow = kind == ${RING} ? 1. - pow(1. - t, 2.4) : 1. - pow(1. - t, 3.);
  float size = mix(aSize.x, aSize.y, grow);
  vec3 c = (viewMatrix * vec4(p, 1.)).xyz;
  float s = sin(aSize.z + aSize.w * age), o = cos(aSize.z + aSize.w * age);
  vec3 ax, ay;
  float gain = 1.;
  if (kind == ${SPARK}) {
    vec3 v = mat3(viewMatrix) * (aVel.xyz * exp(-aMisc.y * age));
    float speed = length(v);
    ay = speed > .01 ? v / speed : vec3(0., 1., 0.);
    ax = cross(ay, normalize(c)); ax /= max(length(ax), .05);
    float w = max(size, -c.z * uPxAngle * .8);
    gain = size / w;
    ay *= max(w, speed * aMisc.w * min(age * 14., 1.)); ax *= w;
    c -= ay * .9;
  } else if (kind == ${RING}) {
    vec3 n = normalize(mat3(viewMatrix) * aVel.xyz);
    ax = normalize(abs(n.y) < .95 ? cross(vec3(0,1,0), n) : vec3(1,0,0)); ay = cross(n, ax);
    ax *= size; ay *= size;
  } else {
    // Face the eye, not the screen plane, so big puffs do not shear at the edges.
    vec3 f = normalize(-c); vec3 r = normalize(cross(vec3(0,1,0), f)); vec3 u = cross(f, r);
    ax = (r * o + u * s) * size; ay = (u * o - r * s) * size;
    // Blend out when the eye is inside a puff.
    if (kind != ${FLASH}) gain = smoothstep(size * .35, size * 1.3, length(c));
  }
  gl_Position = projectionMatrix * vec4(c + ax * position.x + ay * position.y, 1.);
  vQ = position.xy; vColor = vec4(aColor.rgb, aColor.a) * gain; vM = vec4(t, age, aMisc.z, aMisc.w); vKind = kind;
  vR = normalize(ax); vU = normalize(ay);
}`;

const FRAG = /* glsl */ `
precision highp float;
in vec2 vQ; in vec4 vColor; in vec4 vM; flat in int vKind; in vec3 vR; in vec3 vU;
layout(location = 0) out vec4 outColor;
uniform sampler2D uNoise; uniform vec3 uSunView; uniform vec3 uSunColor;
// Burning fuel by temperature 0..1: soot red, orange, straw, white.
vec3 burn(float t){ return vec3(1., .30, .055) * pow(t, 1.5) * 3.2 + vec3(1., .62, .25) * pow(t, 4.) * 9. + vec3(.9, .95, 1.) * pow(t, 10.) * 16.; }
void main(){
  float t = clamp(vM.x, 0., 1.), seed = vM.z;
  float r = length(vQ);
  if (vKind != ${SPARK} && r > 1.) discard;
  if (vKind == ${FLASH}) {
    float core = exp(-r * r * 26.) + .30 * exp(-r * 6.5) * (1. - r);
    float an = atan(vQ.y, vQ.x);
    float ray = pow(abs(sin(an * 2.5 + seed * 20.)) * abs(sin(an * 4.5 + seed * 47.)), 12.) * exp(-r * 5.) * (1. - r);
    outColor = vec4(vColor.rgb * (core + ray * .8) * pow(1. - t, 1.7), 0.);
  } else if (vKind == ${GLOW}) {
    outColor = vec4(vColor.rgb * exp(-r * r * 5.) * (1. - r * r) * (1. - t) * smoothstep(0., .08, t), 0.);
  } else if (vKind == ${SPARK}) {
    float e = max(1. - vQ.x * vQ.x, 0.) * smoothstep(-1., .7, vQ.y) * (1. - smoothstep(.86, 1., vQ.y));
    float cool = 1. - t;
    vec3 c = mix(vec3(1., .22, .04), vColor.rgb, cool * cool);
    float flick = .65 + .35 * sin(vM.y * 60. + seed * 90.);
    outColor = vec4(c * e * e * cool * flick * vColor.a, 0.);
  } else if (vKind == ${RING}) {
    vec4 n = texture(uNoise, vec2(atan(vQ.y, vQ.x) / 6.2831853 * 2. + seed, seed + t * .1));
    float edge = .93 - .05 * n.z;
    float w = mix(.035, .16, t);
    float x = (r - edge) / w;
    float band = x > 0. ? exp(-x * x * 9.) : exp(x * 2.1);
    band *= smoothstep(1., .97, r);
    outColor = vec4(vColor.rgb * band * (.35 + 1.1 * n.y) * pow(1. - t, 1.8), 0.);
  } else {
    vec2 uv = vQ * .21 + vec2(seed, seed * 1.7);
    vec4 a = texture(uNoise, uv + vec2(t * .04, 0.));
    vec4 b = texture(uNoise, uv * 2.3 + a.xy * .22 - vec2(0., t * .07));
    float shape = a.x * .62 + b.x * .38;
    float body = 1. - r;
    if (vKind == ${FIRE}) {
      // Density erodes from the edge inward while the core cools.
      float d = body * 1.55 + shape - .92 - t * t * .95;
      float a0 = smoothstep(.0, .26, d);
      float heat = clamp((d * 1.25 + b.y * .35 - .10) * (1. - t * .95), 0., 1.);
      vec3 em = burn(heat) * vColor.rgb;
      // What has burnt out hangs on as thin soot.
      float soot = a0 * smoothstep(.12, .7, t) * (1. - t) * .85;
      vec3 n = normalize(vR * vQ.x + vU * vQ.y + vec3(0., 0., sqrt(max(1. - r * r, 0.))));
      vec3 sm = uSunColor * vec3(.050, .043, .037) * (.12 + max(dot(n, uSunView) * .75 + .25, 0.));
      outColor = vec4(em * a0 * (1. - t * .4) + sm * soot, soot + a0 * .22 * (1. - t));
    } else if (vKind == ${PLASMA}) {
      float f = smoothstep(.35, 1., b.y + body * .9 - t * .55) * body;
      outColor = vec4(vColor.rgb * f * f * pow(1. - t, 1.4) * 2.2, 0.);
    } else {
      float d = body * 1.35 + shape - .88 - t * .55;
      float a0 = smoothstep(.0, .5, d) * smoothstep(0., .10, t) * (1. - t) * vColor.a;
      vec2 g = vec2(shape - texture(uNoise, uv + uSunView.xy * .02).x * .62 - b.x * .38, 0.);
      vec3 n = normalize(vR * vQ.x + vU * vQ.y + vec3(0., 0., sqrt(max(1. - r * r, 0.)) * .8));
      float li = max(dot(n, uSunView) * .7 + .30, 0.) * (.75 + g.x * 2.4) + .05;
      // Lit from inside while it is young.
      vec3 ember = burn(clamp((shape - .35) * 1.1 * (1. - t * 3.2), 0., 1.)) * .35;
      outColor = vec4((uSunColor * vColor.rgb * li + ember) * a0, a0);
    }
  }
}`;

/** Every billboard effect in the game in one draw call. */
export class Particles {
  readonly mesh: THREE.Mesh;
  private readonly pool: InstancePool;
  private readonly material: THREE.ShaderMaterial;
  private readonly noise: THREE.WebGLRenderTarget;
  private readonly sunView = new THREE.Vector3();
  time = 0;

  constructor(gl: THREE.WebGLRenderer, capacity: number) {
    this.noise = new THREE.WebGLRenderTarget(512, 512, { depthBuffer: false, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
    const bake = fullscreenMaterial(NOISE_BAKE, {});
    blit(gl, bake, this.noise);
    gl.setRenderTarget(null);
    bake.dispose();
    this.pool = new InstancePool(QUAD, capacity, STRIDE, { aPos: 4, aVel: 4, aSize: 4, aColor: 4, aMisc: 4 });
    this.material = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3, vertexShader: VERT, fragmentShader: FRAG, ...PREMULTIPLIED,
      uniforms: { uTime: { value: 0 }, uPxAngle: { value: 0.001 }, uNoise: { value: this.noise.texture }, uSunView: { value: this.sunView }, uSunColor: { value: SUN_COLOR.clone().multiplyScalar(5) } },
    });
    this.mesh = new THREE.Mesh(this.pool.geometry, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 20;
  }

  /** All numbers, so a call allocates nothing. For RING, v is the plane normal. */
  spawn(
    kind: number, x: number, y: number, z: number, vx: number, vy: number, vz: number,
    delay: number, life: number, size0: number, size1: number,
    r: number, g: number, b: number, a: number, drag = 0, stretch = 0, spin = 0,
  ): void {
    const d = this.pool.data;
    const o = this.pool.next();
    d[o] = x; d[o + 1] = y; d[o + 2] = z; d[o + 3] = this.time + delay;
    d[o + 4] = vx; d[o + 5] = vy; d[o + 6] = vz; d[o + 7] = life;
    d[o + 8] = size0; d[o + 9] = size1; d[o + 10] = Math.random() * 6.283; d[o + 11] = spin;
    d[o + 12] = r; d[o + 13] = g; d[o + 14] = b; d[o + 15] = a;
    d[o + 16] = kind; d[o + 17] = drag; d[o + 18] = Math.random(); d[o + 19] = stretch;
  }

  update(camera: THREE.Camera, pixelAngle: number): void {
    this.pool.flush();
    this.material.uniforms.uTime!.value = this.time;
    this.material.uniforms.uPxAngle!.value = pixelAngle;
    this.sunView.copy(SUN_DIR).transformDirection(camera.matrixWorldInverse);
  }

  clear(): void {
    this.pool.clear();
  }

  dispose(): void {
    this.pool.geometry.dispose();
    this.material.dispose();
    this.noise.dispose();
  }
}
