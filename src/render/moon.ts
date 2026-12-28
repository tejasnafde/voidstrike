import * as THREE from 'three';
import { createBoulders } from './boulders';
import { bake, fullscreenMaterial } from './fullscreen';
import { CUBE_DIR, NOISE } from './glsl';
import { FILL_COLOR, HAZE_COLOR, HAZE_DENSITY, SUN_COLOR, SUN_DIR, SUN_INTENSITY } from './palette';
import type { Quality } from './quality';
import { settle } from './still';
import { MOON_MACRO_GLSL, moonHeight, WORLD } from './worldMap';

// The moon is a quadtree of grid patches displaced on the GPU. Relief, normals,
// albedo and long sun shadows are baked once: a sharp square map for the side the
// arena can reach, a coarse cube map for the rest of the globe.

/** Side of the sharp map, metres. It uses the sim's own surface coordinates (u, v). */
const PATCH_SIZE = 15000;
const MAX_NODES = 520;

const RELIEF = /* glsl */ `
${NOISE}
${MOON_MACRO_GLSL}
uniform vec3 uUp; uniform vec3 uT; uniform vec3 uB;
const float R = ${WORLD.moon.radius.toFixed(1)};
float craterProfile(float q){
  float bowl = -(1. - smoothstep(.25, 1., q));
  float rim = .2 * exp(-(q - 1.) * (q - 1.) / .035) + .06 * (1. - smoothstep(1., 2., q)) * smoothstep(.8, 1.05, q);
  return bowl + rim;
}
// Craters scattered in a 3D grid: cell size in metres, biggest radius in cells.
float craters(vec3 p, float seed, float chance){
  vec3 c = floor(p); float h = 0.;
  for (int z = -1; z <= 1; z++) for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec3 o = c + vec3(x, y, z);
    vec3 r = hash33(o + seed);
    float k = hash13(o + seed + 7.7);
    if (k > chance) continue;
    float rad = mix(.16, .46, pow(k / chance, 2.));
    float q = length(p - o - r) / rad;
    float age = .45 + .55 * hash13(o + seed + 3.1);
    if (q < 2.) h += craterProfile(q) * rad * age;
  }
  return h;
}
vec3 patchDir(vec2 q){ q *= ${(PATCH_SIZE / 2).toFixed(1)} / R; return uT * q.x + uB * q.y + uUp * sqrt(1. - dot(q, q)); }
float near(vec3 d){ return 1. - smoothstep(6500., 9500., R * length(d - uUp)); }
float relief(vec3 d){
  vec3 p = d * R;
  float n = near(d);
  float h = dot(d, uUp) > 0. ? macro(R * dot(d, uT), R * dot(d, uB)) : 0.;
  // The sim collides with macro() alone, so where ships can fly this stays within a few metres of it.
  h += craters(p / 420., 3., .34) * 420. * mix(.115, .055, n);
  h += craters(p / 130., 9., .42) * 130. * mix(.15, .09, n);
  if (n < .999) {
    float far = 1. - n;
    h += far * (craters(p / 9000., 21., .5) * 9000. * .085 + craters(p / 2600., 27., .5) * 2600. * .13);
    h += far * 260. * fbm(d * 5. + 3., 6);
  }
  float rough = ridged(p / 900. + 5., 6);
  // Broken rock gathers on slopes: canyon walls are steep where macro is mid-depth.
  h += (rough - .45) * 7. + fbm(p / 120., 5) * 4.;
  // Gullies and slumps on canyon walls and crater rims.
  float k = 25.; float sl = length(vec2(macro(R * dot(d, uT) + k, R * dot(d, uB)), macro(R * dot(d, uT), R * dot(d, uB) + k)) - macro(R * dot(d, uT), R * dot(d, uB))) / k;
  float wall = n * smoothstep(.35, 1.3, sl);
  h += wall * ((ridged(p / 260. + 9., 5) - .5) * 30. + (ridged(p / 90. + 2., 4) - .5) * 15.);
  // Beds of harder rock stand out as ledges: the wall climbs in steps, not in one ramp.
  float bed = h / 26. + .7 * gnoise(p / 700.) + .12 * gnoise(p / 60.);
  float fr = fract(bed);
  h += wall * 13. * (smoothstep(.30, .72, fr) - fr);
  return h;
}`;

const BAKE_A = /* glsl */ `
uniform int uFace; uniform bool uPatch; uniform float uEps;
${CUBE_DIR}
${RELIEF}
void main(){
  vec2 q = vUv * 2. - 1.;
  vec3 d = uPatch ? patchDir(q) : cubeDir(uFace, q);
  vec3 t = normalize(cross(abs(d.y) < .9 ? vec3(0,1,0) : vec3(1,0,0), d)); vec3 b = cross(d, t);
  float e = uEps;
  float h = relief(d);
  float hx = relief(normalize(d + t * e / R)), hy = relief(normalize(d + b * e / R));
  vec3 n = normalize(d - t * (hx - h) / e - b * (hy - h) / e);
  outColor = vec4(n, h);
}`;

const BAKE_B = /* glsl */ `
uniform int uFace; uniform bool uPatch; uniform vec3 uSun;
uniform sampler2D uPatchA; uniform samplerCube uCubeA;
${CUBE_DIR}
${RELIEF}
vec4 A(vec3 d){
  vec2 q = vec2(dot(d, uT), dot(d, uB)) * R / ${(PATCH_SIZE / 2).toFixed(1)};
  if (dot(d, uUp) > .5 && max(abs(q.x), abs(q.y)) < .99) return textureLod(uPatchA, q * .5 + .5, 0.);
  return textureLod(uCubeA, d, 0.);
}
// Smooth height for the shadow march: plain bilinear steps along a wall show up as teeth.
float smoothH(vec3 d){
  vec2 q = vec2(dot(d, uT), dot(d, uB)) * R / ${(PATCH_SIZE / 2).toFixed(1)};
  if (dot(d, uUp) <= .5 || max(abs(q.x), abs(q.y)) >= .98) return textureLod(uCubeA, d, 0.).w;
  vec2 size = vec2(textureSize(uPatchA, 0)), x = (q * .5 + .5) * size - .5, i = floor(x), f = x - i;
  vec2 w0 = (1. - f) * (1. - f) * (1. - f) / 6., w1 = (4. - 6. * f * f + 3. * f * f * f) / 6., w3 = f * f * f / 6., w2 = 1. - w0 - w1 - w3;
  vec2 g0 = w0 + w1, g1 = w2 + w3, h0 = (i - .5 + w1 / g0) / size, h1 = (i + 1.5 + w3 / g1) / size;
  return g0.y * (g0.x * textureLod(uPatchA, h0, 0.).w + g1.x * textureLod(uPatchA, vec2(h1.x, h0.y), 0.).w)
       + g1.y * (g0.x * textureLod(uPatchA, vec2(h0.x, h1.y), 0.).w + g1.x * textureLod(uPatchA, h1, 0.).w);
}
void main(){
  vec2 q = vUv * 2. - 1.;
  vec3 d = uPatch ? patchDir(q) : cubeDir(uFace, q);
  vec4 a = A(d);
  vec3 p = d * R;
  // Sun shadow, kept as a height: the level this column must rise above to see the sun.
  // Unlike a lit-or-not mask it interpolates cleanly, so shadow edges on walls stay smooth.
  float level = -900.;
  if (dot(d, uSun) > -.05) {
    vec3 o = d * (R + a.w);
    float s = 9.;
    for (int i = 0; i < 170; i++) {
      vec3 x = o + uSun * s; float l = length(x);
      float rise = l - R - a.w;
      level = max(level, smoothH(x / l) - rise);
      if (rise > 900.) break;
      s += 4. + s * .003;
    }
  } else level = 900.;
  // Sky openness from the relief around the point.
  vec3 t = normalize(cross(abs(d.y) < .9 ? vec3(0,1,0) : vec3(1,0,0), d)); vec3 b = cross(d, t);
  float occ = 0.;
  for (int i = 0; i < 12; i++) {
    float an = float(i) * 2.39996; float rr = 40. + 32. * float(i);
    occ += clamp((A(normalize(d + (t * cos(an) + b * sin(an)) * rr / R)).w - a.w) / rr, 0., 1.4);
  }
  float ao = 1. / (1. + occ * .42);
  float maria = smoothstep(-.12, .30, fbm(d * 2.6 + 8., 6));
  float slope = 1. - dot(a.xyz, d);
  float fresh = smoothstep(.02, .30, slope);
  float alb = mix(.050, .150, maria) + .05 * fbm(p / 260., 6) + .05 * fresh;
  if (uPatch) {
    vec2 g = vec2(dot(d, uT), dot(d, uB)) * R;
    for (int i = 0; i < NK; i++) {
      vec2 e = vec2(g.x, abs(g.y)) - uCrater[i].xy; float r = length(e) / uCrater[i].z;
      // Old floors flooded dark; every third crater is young, with bright streaks thrown far out.
      alb *= mix(1., .62, smoothstep(.72, .5, r));
      if (i % 3 != 0) continue;
      float an = atan(e.y, e.x);
      float streak = pow(clamp(.5 + .9 * gnoise(vec3(cos(an) * 5., sin(an) * 5., float(i) * 3.)) + .5 * gnoise(vec3(cos(an) * 17., sin(an) * 17., r * .8)), 0., 1.), 2.2);
      alb += (.16 * streak * smoothstep(5.5, 1.1, r) + .05 * smoothstep(1.7, 1., r)) * smoothstep(.75, 1., r);
    }
  }
  outColor = vec4(alb * 2., level, ao, .5 + .5 * fbm(d * 9. + 2., 5));
}`;

/** Tiling close-up of regolith: normal.xy, height, tone. */
const DETAIL_BAKE = /* glsl */ `
float h2(vec2 p, float m){ p = mod(p, m); vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float vn(vec2 p, float m){ vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f);
  return mix(mix(h2(i, m), h2(i+vec2(1,0), m), f.x), mix(h2(i+vec2(0,1), m), h2(i+vec2(1,1), m), f.x), f.y); }
float H(vec2 u){
  float s = 0., a = .5, m = 8.;
  for (int i = 0; i < 6; i++) { s += a * vn(u * m, m); m *= 2.; a *= .52; }
  float pits = 0.; m = 7.;
  for (int k = 0; k < 4; k++) {
    vec2 p = u * m, c = floor(p);
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
      vec2 o = c + vec2(x, y); float r0 = h2(o + 31., m);
      if (r0 > .5) continue;
      float rad = .14 + .30 * r0 * 2. * r0 * 2.;
      float q = length(p - o - vec2(h2(o + 5., m), h2(o + 11., m))) / rad;
      if (q < 1.8) pits += (-(1. - smoothstep(.2, 1., q)) + .3 * exp(-(q-1.)*(q-1.)/.03)) * rad / m * 9.;
    }
    m *= 2.;
  }
  return s * .55 + pits * .55;
}
void main(){
  float e = 1. / 1024.; float h = H(vUv);
  vec2 g = vec2(H(vUv + vec2(e, 0.)) - h, H(vUv + vec2(0., e)) - h) / e;
  outColor = vec4(clamp(-g * .11 * .5 + .5, 0., 1.), clamp(h, 0., 1.), vn(vUv * 32., 32.) * .5 + vn(vUv * 128., 128.) * .5);
}`;

const SAMPLE = /* glsl */ `
uniform sampler2D uPatchA; uniform samplerCube uCubeA; uniform vec3 uUp; uniform vec3 uT; uniform vec3 uB;
const float R = ${WORLD.moon.radius.toFixed(1)};
vec3 patchCoord(vec3 d){ // uv, weight
  float c = dot(d, uUp);
  vec2 q = vec2(dot(d, uT), dot(d, uB)) * R / ${(PATCH_SIZE / 2).toFixed(1)};
  float w = c > .5 ? 1. - smoothstep(.90, .985, max(abs(q.x), abs(q.y))) : 0.;
  return vec3(q * .5 + .5, w);
}`;

const vert = (GRID: number): string => /* glsl */ `
precision highp float;
in vec4 aNode; // face, u, v, size (face coordinates -1..1)
in vec2 aMorph; // distance where this node starts and ends its morph
out vec3 vD; out vec3 vView; out float vDist;
uniform vec3 uCam; // camera relative to the moon's centre
${SAMPLE}
${CUBE_DIR}
float height(vec3 d){
  vec3 pc = patchCoord(d);
  float h = pc.z < 1. ? textureLod(uCubeA, d, 0.).w : 0.;
  return pc.z > 0. ? mix(h, textureLod(uPatchA, pc.xy, 0.).w, pc.z) : h;
}
void main(){
  vec2 g = position.xy; // 0..1 grid
  int face = int(aNode.x + .5);
  vec2 q = aNode.yz + g * aNode.w;
  vec3 d = cubeDir(face, q);
  float dist = length(d * R - uCam);
  // Slide odd vertices onto the coarser grid before the node is swapped out.
  float m = smoothstep(aMorph.x, aMorph.y, dist);
  vec2 odd = fract(g * ${(GRID / 2).toFixed(1)}) * ${(2 / GRID).toFixed(6)};
  q -= odd * aNode.w * m;
  d = cubeDir(face, q);
  float h = height(d);
  vec3 rel = d * (R + h - position.z * aNode.w * R * .06) - uCam;
  vD = d; vView = rel; vDist = length(rel);
  gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * rel, 1.);
}`;

const FRAG = /* glsl */ `
precision highp float;
in vec3 vD; in vec3 vView; in float vDist;
layout(location = 0) out vec4 outColor;
uniform sampler2D uPatchB; uniform samplerCube uCubeB; uniform sampler2D uDetail;
uniform vec3 uSun; uniform vec3 uSunColor; uniform vec3 uBounceDir; uniform vec3 uBounce; uniform vec3 uHaze; uniform float uHazeD;
${SAMPLE}
void main(){
  vec3 d = normalize(vD);
  vec3 pc = patchCoord(d);
  vec4 a = texture(uCubeA, d), b = texture(uCubeB, d);
  // Fetched outside the branch so the derivatives stay valid.
  vec4 pa = texture(uPatchA, pc.xy), pb = texture(uPatchB, pc.xy);
  a = mix(a, pa, pc.z); b = mix(b, pb, pc.z);
  vec3 n = normalize(a.xyz);
  float alb = b.r * .42;
  // Bedrock layers show where the ground is steep.
  float steep = smoothstep(.12, .45, 1. - dot(n, d));
  // Walls need their own projection: the ground plane smears on them.
  vec3 wp = vec3(dot(d, uT) * R, dot(d, uB) * R, a.w);
  float wx = dot(n, uB), wz = dot(n, uT); wx *= wx; wz *= wz; float ws = 1. / (wx + wz + 1e-4); wx *= ws; wz *= ws;
  vec4 r1 = texture(uDetail, wp.xz / vec2(240., 170.)) * wx + texture(uDetail, wp.yz / vec2(240., 170.)) * wz;
  vec4 r2 = texture(uDetail, wp.xz / vec2(47., 31.)) * wx + texture(uDetail, wp.yz / vec2(47., 31.)) * wz;
  vec4 bed = texture(uDetail, vec2((wp.x + wp.y) / 2600., a.w / 210.));
  float kw = steep * (1. - smoothstep(1500., 6000., vDist));
  alb *= 1. + steep * ((bed.z - .52) * 1.3 + (bed.w - .5) * .4) + kw * ((r1.z - .5) * .9 + (r2.z - .5) * .6);
  vec3 wn = (uT * wx + uB * wz) * ((r1.x - .5) * 1.7 + (r2.x - .5) * 1.5) + d * ((r1.y - .5) * 1.7 + (r2.y - .5) * 1.5);
  // Grit on the wall at arm's length.
#ifndef PLAIN
  float kf = kw * (1. - smoothstep(80., 420., vDist));
  vec4 r3 = texture(uDetail, wp.xz / vec2(9., 7.)) * wx + texture(uDetail, wp.yz / vec2(9., 7.)) * wz;
  wn += ((uT * wx + uB * wz) * (r3.x - .5) + d * (r3.y - .5)) * .9 * kf / max(kw, 1e-3);
  alb *= 1. + (r3.z - .5) * .7 * kf;
#endif
  n = normalize(n + wn * kw);
  // Close-up relief at three scales on the plane that faces us best.
  vec3 p = d * R; vec3 w = abs(d);
  vec2 uv = w.y > w.x && w.y > w.z ? p.xz : (w.x > w.z ? p.zy : p.xy);
  vec3 tx = w.y > w.x && w.y > w.z ? vec3(1,0,0) : (w.x > w.z ? vec3(0,0,1) : vec3(1,0,0));
  vec3 ty = w.y > w.x && w.y > w.z ? vec3(0,0,1) : vec3(0,1,0);
  vec4 d1 = texture(uDetail, uv / 610.), d2 = texture(uDetail, mat2(.8,-.6,.6,.8) * uv / 97.), d3 = texture(uDetail, mat2(.6,.8,-.8,.6) * uv / 14.);
  float k1 = 1. - smoothstep(2500., 9000., vDist), k2 = 1. - smoothstep(500., 2200., vDist), k3 = 1. - smoothstep(60., 380., vDist);
  vec2 dn = (d1.xy - .5) * 1.5 * k1 + (d2.xy - .5) * 1.3 * k2 + (d3.xy - .5) * .9 * k3;
#ifdef PLAIN
  vec4 d4 = vec4(.5); float k4 = 0.;
#else
  vec4 d4 = texture(uDetail, mat2(.6,.8,-.8,.6) * uv / 2.7); float k4 = 1. - smoothstep(12., 80., vDist);
#endif
  dn += (d4.xy - .5) * .8 * k4;
  dn *= 1. - steep * .85;
  n = normalize(n + tx * dn.x + ty * dn.y);
  alb *= 1. + (d1.w - .5) * .30 * k1 + (d2.z - .5) * .5 * k2 + (d3.w - .5) * .35 * k3 + (d4.z - .5) * .4 * k4;
  vec3 v = -normalize(vView);
  float mu0 = max(dot(n, uSun), 0.), mu = max(dot(n, v), 0.);
  // Lunar regolith is flat and back-scattering: Lommel-Seeliger with a surge towards the sun.
  float g = dot(v, uSun);
  float ls = 2. * mu0 / (mu0 + mu + .12);
  float phase = .62 + .45 * pow(max(g, 0.), 4.);
  float soft = mix(24., 3.5, pc.z) + vDist * .0012;
  float vis = smoothstep(-soft, soft, a.w - b.g) * smoothstep(-.02, .03, dot(d, uSun));
  vec3 tint = mix(vec3(1.04, .985, .90), vec3(.93, .98, 1.03), b.a);
  vec3 key = uSunColor * mix(mu0, ls * .62, .6) * phase * vis;
  vec3 fill = uBounce * (max(dot(n, uBounceDir) * .6 + .4, 0.)) * b.b;
  // Light that sunlit ground throws back onto shadowed walls.
  fill += uSunColor * .040 * b.b * max(dot(n, -reflect(uSun, d)) * .5 + .5, 0.) * smoothstep(-.05, .2, dot(d, uSun));
  vec3 col = alb * tint * (key + fill) / 1.1;
  float f = 1. - exp(-pow(vDist * uHazeD * .55, 2.));
  col = mix(col, uHaze * 1.4, f * .8);
  outColor = vec4(col, 1.);
}`;

/** The shaders createMoon bakes with, so they can compile before it runs. */
export const MOON_BAKES = { 'moon height bake': BAKE_A, 'moon light bake': BAKE_B, 'moon detail bake': DETAIL_BAKE };

const bounceColor = FILL_COLOR.clone().multiplyScalar(0.30);

export interface Moon {
  object: THREE.Group;
  detail: THREE.Texture;
  update(camera: THREE.PerspectiveCamera): void;
  dispose(): void;
}

/** Pauses between strips of each bake, so the GPU works them off a few at a time. */
export function* createMoon(gl: THREE.WebGLRenderer, q: Quality): Generator<void, Moon> {
  const { craters, radius } = WORLD.moon;
  const up = new THREE.Vector3(...WORLD.moon.frame.pole);
  const T = new THREE.Vector3(...WORLD.moon.frame.u);
  const B = new THREE.Vector3(...WORLD.moon.frame.v);
  const macro = { uCrater: { value: craters.map((c) => new THREE.Vector4(c.u, c.v, c.radius, c.depth)) } };
  const frame = { uUp: { value: up }, uT: { value: T }, uB: { value: B } };
  const target = (size: number, type: THREE.TextureDataType): THREE.WebGLRenderTarget =>
    new THREE.WebGLRenderTarget(size, size, { type, depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, anisotropy: 4 });
  const cube = (size: number, type: THREE.TextureDataType): THREE.WebGLCubeRenderTarget =>
    new THREE.WebGLCubeRenderTarget(size, { type, depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });

  const patchA = target(q.moonPatch, THREE.HalfFloatType);
  const patchB = target(q.moonPatch, THREE.HalfFloatType);
  const cubeA = cube(q.moonFace, THREE.HalfFloatType);
  const cubeB = cube(q.moonFace, THREE.HalfFloatType);
  const detail = new THREE.WebGLRenderTarget(1024, 1024, { depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, anisotropy: 4 });

  const a = fullscreenMaterial(BAKE_A, { ...macro, ...frame, uFace: { value: 0 }, uPatch: { value: true }, uEps: { value: PATCH_SIZE / q.moonPatch } });
  yield* bake(gl, a, patchA, 4);
  a.uniforms.uPatch!.value = false;
  a.uniforms.uEps!.value = (radius * 1.6) / q.moonFace;
  yield* bake(gl, a, cubeA, 4);
  const b = fullscreenMaterial(BAKE_B, { ...macro, ...frame, uFace: { value: 0 }, uPatch: { value: true }, uSun: { value: SUN_DIR }, uPatchA: { value: patchA.texture }, uCubeA: { value: cubeA.texture } });
  yield* bake(gl, b, patchB, 4);
  b.uniforms.uPatch!.value = false;
  yield* bake(gl, b, cubeB, 4);
  const dm = fullscreenMaterial(DETAIL_BAKE, {});
  yield* bake(gl, dm, detail);
  a.dispose(); b.dispose(); dm.dispose();

  const GRID = q.moonGrid;
  // Grid with a skirt (z = 1) that hides hairline cracks between levels.
  const geometry = new THREE.InstancedBufferGeometry();
  const verts: number[] = [];
  const index: number[] = [];
  const n = GRID + 1;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) verts.push(x / GRID, y / GRID, 0);
  for (let y = 0; y < GRID; y++) for (let x = 0; x < GRID; x++) {
    const i = y * n + x;
    index.push(i, i + 1, i + n, i + 1, i + n + 1, i + n);
  }
  const edge: number[] = [];
  for (let x = 0; x < GRID; x++) edge.push(x);
  for (let y = 0; y < GRID; y++) edge.push(y * n + GRID);
  for (let x = GRID; x > 0; x--) edge.push(GRID * n + x);
  for (let y = GRID; y > 0; y--) edge.push(y * n);
  const base = verts.length / 3;
  for (const i of edge) verts.push(verts[i * 3]!, verts[i * 3 + 1]!, 1);
  edge.forEach((i, k) => {
    const k2 = (k + 1) % edge.length;
    index.push(i, base + k, edge[k2]!, edge[k2]!, base + k, base + k2);
  });
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  geometry.setIndex(index);
  const nodes = new THREE.InstancedBufferAttribute(new Float32Array(MAX_NODES * 4), 4).setUsage(THREE.DynamicDrawUsage);
  const morphs = new THREE.InstancedBufferAttribute(new Float32Array(MAX_NODES * 2), 2).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('aNode', nodes);
  geometry.setAttribute('aMorph', morphs);

  const cam = new THREE.Vector3();
  const giantDir = new THREE.Vector3(...WORLD.giant.dir).normalize();
  const material = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, vertexShader: vert(GRID), fragmentShader: FRAG, side: THREE.DoubleSide, defines: q.plain ? { PLAIN: '' } : {},
    uniforms: {
      ...frame, uCam: { value: cam }, uPatchA: { value: patchA.texture }, uPatchB: { value: patchB.texture }, uCubeA: { value: cubeA.texture }, uCubeB: { value: cubeB.texture },
      uDetail: { value: detail.texture }, uSun: { value: SUN_DIR }, uSunColor: { value: SUN_COLOR.clone().multiplyScalar(SUN_INTENSITY) },
      uBounceDir: { value: giantDir }, uBounce: { value: bounceColor }, uHaze: { value: HAZE_COLOR }, uHazeD: { value: HAZE_DENSITY },
    },
  });
  const ground = new THREE.Mesh(geometry, material);
  ground.frustumCulled = false;
  const boulders = createBoulders(SAMPLE, material.uniforms, q);
  const object = new THREE.Group();
  object.add(ground, boulders.object);

  const center = new THREE.Vector3(...WORLD.moon.center);
  const frustum = new THREE.Frustum();
  const pv = new THREE.Matrix4();
  const sphere = new THREE.Sphere();
  const camDir = new THREE.Vector3();
  const inView = (at: THREE.Vector3, r: number): boolean => {
    sphere.center.copy(at).add(center);
    sphere.radius = r;
    return frustum.intersectsSphere(sphere);
  };
  let count = 0;
  let horizon = 0;

  function faceDir(f: number, x: number, y: number, out: THREE.Vector3): THREE.Vector3 {
    if (f === 0) out.set(1, -y, -x);
    else if (f === 1) out.set(-1, -y, x);
    else if (f === 2) out.set(x, 1, y);
    else if (f === 3) out.set(x, -1, -y);
    else if (f === 4) out.set(x, -y, 1);
    else out.set(-x, -y, -1);
    return out.normalize();
  }

  // A node splits while the camera is closer than SPLIT times its width.
  const SPLIT = 2.3;
  function visit(f: number, x: number, y: number, size: number, depth: number): void {
    faceDir(f, x + size / 2, y + size / 2, sphere.center);
    const width = size * radius * 0.85;
    // Past the horizon, allowing for the node's own extent.
    const ang = Math.acos(Math.min(1, Math.max(-1, sphere.center.dot(camDir))));
    if (ang - (size * 0.75) > horizon) return;
    const u = sphere.center.dot(T) * radius;
    const v = sphere.center.dot(B) * radius;
    // Relief spans 500 m, but a small patch near the arena is known to lie close to its own height.
    const known = width < 600 && sphere.center.dot(up) > 0 && Math.max(Math.abs(u), Math.abs(v)) < PATCH_SIZE * 0.45;
    const h = known ? moonHeight(u, v) : 0;
    sphere.center.multiplyScalar(radius);
    const dist = Math.max(0, sphere.center.distanceTo(cam) - width * 0.72);
    sphere.center.multiplyScalar(1 + h / radius).add(center);
    sphere.radius = width * 0.75 + (known ? 70 + Math.min(350, width * 1.4) : 420);
    if (!frustum.intersectsSphere(sphere)) return;
    if (depth < 9 && dist < width * SPLIT) {
      const h = size / 2;
      visit(f, x, y, h, depth + 1);
      visit(f, x + h, y, h, depth + 1);
      visit(f, x, y + h, h, depth + 1);
      visit(f, x + h, y + h, h, depth + 1);
      return;
    }
    if (count >= MAX_NODES) return;
    nodes.setXYZW(count, f, x, y, size);
    const parentEdge = width * 2 * SPLIT;
    morphs.setXY(count, parentEdge * 0.72, parentEdge * 0.98);
    count++;
  }

  settle(object);
  return {
    object,
    detail: detail.texture,
    update(camera) {
      cam.copy(camera.position).sub(center);
      camDir.copy(cam).normalize();
      const r = Math.max(cam.length(), radius + 5);
      horizon = Math.acos(radius / r) + Math.acos(radius / (radius + 700));
      pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      frustum.setFromProjectionMatrix(pv, camera.coordinateSystem, camera.reversedDepth);
      count = 0;
      for (let f = 0; f < 6; f++) visit(f, -1, -1, 2, 0);
      geometry.instanceCount = count;
      ground.visible = count > 0;
      boulders.update(cam, inView);
      nodes.clearUpdateRanges();
      nodes.addUpdateRange(0, count * 4);
      morphs.clearUpdateRanges();
      morphs.addUpdateRange(0, count * 2);
      nodes.needsUpdate = morphs.needsUpdate = count > 0;
    },
    dispose() {
      for (const t of [patchA, patchB, cubeA, cubeB, detail]) t.dispose();
      geometry.dispose();
      material.dispose();
      boulders.dispose();
    },
  };
}
