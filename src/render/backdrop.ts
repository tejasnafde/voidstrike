import * as THREE from 'three';
import { bake, fullscreenMaterial } from './fullscreen';
import { CUBE_DIR, NOISE } from './glsl';
import { SUN_COLOR, SUN_DIR } from './palette';
import type { Quality } from './quality';
import { settle } from './still';
import { rng, WORLD } from './worldMap';

// Everything at infinity: galaxy and dust (baked once), the ringed gas giant and
// the sun (analytic, so edges stay sharp at any resolution), and the star points.

const SKY_BAKE = /* glsl */ `
uniform int uFace;
${NOISE}
${CUBE_DIR}
void main(){
  vec3 d = cubeDir(uFace, vUv * 2. - 1.);
  vec3 plane = normalize(vec3(.42, .55, .72));
  vec3 w = vec3(fbm(d * 1.7 + 3.1, 5), fbm(d * 1.7 + 11.7, 5), fbm(d * 1.7 + 23.9, 5));
  float lat = dot(d, plane) + .16 * w.x;
  // The bulge: the band is brightest towards one side of the sky.
  float bulge = .35 + .65 * smoothstep(-.3, 1., dot(d, normalize(vec3(-.55, -.45, .70))));
  float band = exp(-lat * lat / .07) * bulge;
  float core = exp(-lat * lat / .012) * bulge;
  float mottling = .55 + .9 * fbm(d * 7. + w * 2.5, 6);
  // Dust lanes cut out of the starlight, torn along the band.
  float lane = ridged(d * vec3(2.6, 2.6, 2.6) + w * 1.9 + 4., 6);
  float dust = smoothstep(.42, .86, lane) * exp(-lat * lat / .05);
  dust = max(dust, smoothstep(.10, .42, fbm(d * 4.3 + w * 3. + 9., 6)) * exp(-pow(lat - .03, 2.) / .008));
  vec3 star = mix(vec3(1., .80, .58), vec3(.80, .88, 1.), clamp(.5 + lat * 2.4 + w.y, 0., 1.));
  vec3 col = star * (band * .034 + core * .060) * max(mottling, 0.) * (1. - .94 * dust);
  col += vec3(.050, .021, .008) * dust * band * .55;
  // One region of reflection and emission, off the band: oxidised copper and iron.
  float at = smoothstep(.38, 1., dot(d, normalize(vec3(.25, .62, .74))));
  float body = smoothstep(-.12, .62, fbm(d * 2.3 + w * 1.5 + 31., 6) + .25 * at) * at;
  float fil = pow(ridged(d * 5.2 + w * 2.6 + 7., 7), 2.6);
  float shade = smoothstep(.05, .5, fbm(d * 6. + w * 3.4 + 51., 6));
  col += body * (vec3(.010, .029, .029) * (.55 + fil * .75) + vec3(.090, .026, .010) * fil * smoothstep(.0, .5, w.z + .15)) * (1. - .85 * shade);
  // Unresolved stars: grain that follows the starlight.
  float g = hash13(floor(d * 900.));
  col += star * pow(g, 60.) * .16 * (band + .06) * (1. - .9 * dust);
  outColor = vec4(max(col, 0.) + vec3(.00045, .0005, .0006), 1.);
}`;

const GIANT_BAKE = /* glsl */ `
${NOISE}
// Zonal wind by latitude: alternating jets that shear the cloud tops.
float jets(float y){ return sin(y * 17. + .7) * .55 + sin(y * 31. + 2.) * .30 + sin(y * 7.3) * .35; }
float storm(vec3 p, vec3 c, vec2 r){
  vec3 e = normalize(cross(vec3(0., 1., 0.), c)); vec3 n = cross(c, e);
  vec2 q = vec2(dot(p, e), dot(p, n)) / r;
  return dot(p, c) > 0. ? length(q) : 9.;
}
void main(){
  float lon = (vUv.x - .5) * 6.2831853, la = (vUv.y - .5) * 3.14159265;
  vec3 p = vec3(cos(la) * cos(lon), sin(la), cos(la) * sin(lon));
  vec3 q = p;
  vec3 s1 = normalize(vec3(-.45, -.36, .80)); vec3 s2 = normalize(vec3(.72, .30, .62)); vec3 s3 = normalize(vec3(-.95, .12, -.1));
  // Walk the sample back through the flow: jets plus eddies that grow at the shear lines.
  for (int i = 0; i < 22 + uZero; i++) {
    float j = jets(q.y);
    float shear = abs(jets(q.y + .012) - jets(q.y - .012)) * 9.;
    vec3 east = normalize(cross(vec3(0., 1., 0.), q) + 1e-5);
    vec3 a = q * 6.5 + 2.;
    float e = .02;
    float n0 = gnoise(a) + .5 * gnoise(a * 2.7 + 5.);
    vec3 up = cross(q, east);
    float nx = gnoise(a + east * e * 6.5) + .5 * gnoise((a + east * e * 6.5) * 2.7 + 5.);
    float ny = gnoise(a + up * e * 6.5) + .5 * gnoise((a + up * e * 6.5) * 2.7 + 5.);
    vec2 curl = vec2(ny - n0, -(nx - n0)) / e;
    vec2 v = vec2(j * .016, 0.) + curl * vec2(.00042, .00017) * (.25 + shear);
    for (int k = 0; k < 2; k++) {
      vec3 c = k == 0 ? s1 : s2; vec2 r = k == 0 ? vec2(.21, .105) : vec2(.10, .055);
      float m = storm(q, c, r); 
      vec3 ce = normalize(cross(vec3(0., 1., 0.), c)); vec3 cn = cross(c, ce);
      v += vec2(-dot(q, cn) / r.y, dot(q, ce) / r.x * .5) * .030 * exp(-m * m * .7) * (k == 0 ? 1. : -1.);
    }
    q = normalize(q + east * v.x + up * v.y);
  }
  float y = q.y + .010 * gnoise(q * 9.);
  float b = .5 + .5 * sin(y * 21. + 1.8 * sin(y * 6.1 + 1.));
  float b2 = .5 + .5 * sin(y * 49. + 2.2 * sin(y * 13.));
  float t = clamp(b * .62 + b2 * .30 + .06 + .55 * fbm(q * vec3(3., 44., 3.), 6), 0., 1.);
  vec3 bone = vec3(.80, .70, .555), ochre = vec3(.60, .375, .19), rust = vec3(.32, .135, .060), slate = vec3(.255, .30, .295);
  vec3 col = mix(rust, ochre, smoothstep(.05, .38, t));
  col = mix(col, bone, smoothstep(.36, .82, t));
  float pole = smoothstep(.52, .93, abs(p.y));
  col = mix(col, slate * (.7 + .7 * t), pole * .85);
  col = mix(col, slate * 1.25, smoothstep(.55, .95, b2) * smoothstep(.1, .4, gnoise(q * vec3(2., 9., 2.) + 4.)) * .55);
  float m1 = storm(p, s1, vec2(.17, .080));
  float curls = fbm(q * 24., 5);
  col = mix(col, mix(vec3(.55, .19, .085), vec3(.74, .46, .27), smoothstep(-.2, .4, curls + .4 * sin(m1 * 9.))), 1. - smoothstep(.75, 1.05, m1));
  col = mix(col, bone * 1.08, (1. - smoothstep(.0, .16, abs(m1 - 1.12))) * .5);
  col = mix(col, bone, (1. - smoothstep(.7, 1.1, storm(p, s2, vec2(.07, .036)))) * .8);
  col *= .92 + .34 * fbm(q * vec3(16., 52., 16.), 5);
  outColor = vec4(sqrt(clamp(col, 0., 1.)), 1.);
}`;

/** Shared by the sky surface, the star points and the haze: what the giant hides. */
const GIANT_GEOM = /* glsl */ `
uniform vec3 uGDir; uniform vec3 uGAxis; uniform float uGR;
`;

const SKY_VERT = /* glsl */ `
out vec3 vDir;
void main(){
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2) * 2. - 1.;
  // The third column is the sideways slide of the menu camera, 0 in a match.
  vec3 v = vec3((p + projectionMatrix[2].xy) / vec2(projectionMatrix[0][0], projectionMatrix[1][1]), -1.);
  vDir = v * mat3(viewMatrix);
#ifdef USE_REVERSED_DEPTH_BUFFER
  gl_Position = vec4(p, 0., 1.);
#else
  gl_Position = vec4(p, 1., 1.);
#endif
}`;

const SKY_FRAG = /* glsl */ `
precision highp float;
in vec3 vDir;
layout(location = 0) out vec4 outColor;
uniform samplerCube uSky; uniform sampler2D uBands; uniform sampler2D uRing;
uniform vec3 uSun; uniform vec3 uSunColor; uniform float uSpin; uniform float uSunDisc;
${GIANT_GEOM}
const float RI = ${WORLD.giant.ringInner.toFixed(3)}, RO = ${WORLD.giant.ringOuter.toFixed(3)};
vec4 ring(float r){ float u = (r - RI) / (RO - RI); return u < 0. || u > 1. ? vec4(0.) : texture(uRing, vec2(u, .5)); }
vec4 ringLod(float r){ float u = (r - RI) / (RO - RI); return u < 0. || u > 1. ? vec4(0.) : textureLod(uRing, vec2(u, .5), 2.); }
void main(){
  vec3 d = normalize(vDir);
  vec3 col = texture(uSky, d).rgb;
  float cosSun = dot(d, uSun);
  float sunClear = 1.;

  float b = dot(d, uGDir);
  float miss = sqrt(max(1. - b * b, 0.));
  // Sharp limb: coverage from the distance to the edge in pixels.
  float rel = miss / uGR;
  float px = max(fwidth(rel), 1e-5);
  float cover = b > 0. ? 1. - smoothstep(1. - px, 1. + px, rel) : 0.;
  float t = b - sqrt(max(uGR * uGR - miss * miss, 0.));

  if (cover > 0.) {
    vec3 n = normalize(d * t - uGDir);
    vec3 e = normalize(cross(vec3(0., 0., 1.), uGAxis)); vec3 f = cross(uGAxis, e);
    vec3 l = vec3(dot(n, e), dot(n, uGAxis), dot(n, f));
    vec2 uv = vec2(fract(atan(l.z, l.x) / 6.2831853 + .5 + uSpin), asin(clamp(l.y, -1., 1.)) / 3.14159265 + .5);
    vec3 alb = textureLod(uBands, uv, 0.).rgb; alb *= alb;
    float mu0 = dot(n, uSun), mu = max(dot(n, -d), 0.);
    float lit = smoothstep(-.10, .22, mu0) * (max(mu0, 0.) * .86 + .14) * pow(mu, .34);
    vec3 dusk = mix(vec3(1.25, .46, .16), vec3(1.), smoothstep(-.02, .34, mu0));
    float s = -dot(n, uGAxis) / dot(uSun, uGAxis);
    float sh = 0.;
    if (s > 0.) sh = ringLod(length(n + uSun * s)).a;
    vec3 body = alb * uSunColor * lit * dusk * (1. - .80 * sh) * .62;
    // Haze thickens towards the lit limb.
    body = mix(body, vec3(.50, .58, .64) * .40 * smoothstep(-.12, .5, mu0), pow(1. - mu, 3.) * .75);
    sunClear = 1. - cover;
    col = mix(col, body, cover);
  }
  // The last of the atmosphere outside the limb.
  if (b > 0. && rel > 1. - px) {
    vec3 n = normalize(d * b - uGDir);
    float a = exp(-(rel - 1.) * 170.) * smoothstep(-.25, .45, dot(n, uSun));
    col += vec3(.36, .58, .84) * a * .26 * (1. - cover);
  }
  float den = dot(d, uGAxis);
  float tr = dot(uGDir, uGAxis) / den;
  vec3 rp = (d * tr - uGDir) / uGR;
  float rr = length(rp);
  vec4 rg = ring(rr);
  if (tr > 0. && rg.a > 0.) {
    float hidden = tr > t ? cover : 0.;
    float bs = dot(rp, uSun);
    float off = sqrt(max(rr * rr - bs * bs, 0.));
    float shade = bs < 0. ? smoothstep(.965, 1.03, off) : 1.;
    float forward = pow(max(cosSun, 0.), 6.) * 1.2;
    vec3 rc = rg.rgb * rg.rgb * uSunColor * (.36 + forward) * mix(.012, 1., shade);
    float a = rg.a * (1. - hidden) * smoothstep(.10, .85, tr);
    col = mix(col, rc, a);
    sunClear *= 1. - a * .8;
  }
  // The sun: a disc with limb darkening and a tight corona. Bloom does the rest.
  float ang = acos(clamp(cosSun, -1., 1.));
  float disc = 1. - smoothstep(.0085, .0098, ang);
  float corona = exp(-ang * 46.) * .55 + exp(-ang * 11.) * .035;
  col += uSunColor * (disc * uSunDisc + corona) * sunClear;
  outColor = vec4(col, 1.);
}`;

const STAR_VERT = /* glsl */ `
in vec4 aStar; // rgb, magnitude
out vec3 vCol; out float vCore;
uniform float uPx;
${GIANT_GEOM}
void main(){
  vec3 d = position;
  gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * d, 1.);
#ifdef USE_REVERSED_DEPTH_BUFFER
  gl_Position.z = 0.;
#else
  gl_Position.z = gl_Position.w;
#endif
  float b = dot(d, uGDir);
  float hide = b > 0. && sqrt(max(1. - b * b, 0.)) < uGR * 1.004 ? 0. : 1.;
  float tr = dot(uGDir, uGAxis) / dot(d, uGAxis);
  float rr = length(d * tr - uGDir) / uGR;
  if (tr > 0. && rr > ${WORLD.giant.ringInner.toFixed(3)} && rr < ${WORLD.giant.ringOuter.toFixed(3)}) hide *= .25;
  float m = aStar.w;
  float size = (1.5 + 2.6 * smoothstep(.6, 6., m)) * uPx;
  gl_PointSize = max(size, 1.5);
  vCol = aStar.rgb * m * hide;
  vCore = size;
  if (hide == 0.) gl_Position = vec4(2., 2., 2., 1.);
}`;
const STAR_FRAG = /* glsl */ `
precision highp float;
in vec3 vCol; in float vCore;
layout(location = 0) out vec4 outColor;
void main(){
  vec2 q = gl_PointCoord * 2. - 1.;
  float r = dot(q, q);
  outColor = vec4(vCol * exp(-r * 3.4) * step(r, 1.), 0.);
}`;

/** The shaders createBackdrop bakes with, so they can compile before it runs. */
export const BACKDROP_BAKES = { 'sky bake': SKY_BAKE, 'giant bake': GIANT_BAKE };

function ringTexture(): THREE.DataTexture {
  const n = 2048;
  const data = new Uint8Array(n * 4);
  const r = rng(88);
  // Sum of random step densities at several scales gives sharp ringlets with soft drifts.
  const layers = [7, 19, 67, 210, 620].map((count) => Array.from({ length: count + 2 }, () => r()));
  const gaps: [number, number][] = [[0.245, 0.012], [0.585, 0.028], [0.655, 0.006], [0.865, 0.009]];
  for (let i = 0; i < n; i++) {
    const u = i / (n - 1);
    let v = 0;
    let amp = 0.30;
    layers.forEach((l, k) => {
      const x = u * (l.length - 2);
      const f = x - Math.floor(x);
      const s = k < 2 ? f * f * (3 - 2 * f) : f * f * (3 - 2 * f);
      v += amp * (l[Math.floor(x)]! * (1 - s) + l[Math.floor(x) + 1]! * s);
      amp *= 0.80;
    });
    let a = Math.min(1, Math.max(0, (v - 0.30) * 1.05 + 0.10));
    a *= Math.min(1, u / 0.18) * Math.min(1, (1 - u) / 0.05);
    if (u > 0.61) a *= 0.72;
    for (const [c, w] of gaps) if (Math.abs(u - c) < w) a *= 0.04;
    const warm = 0.5 + 0.5 * Math.sin(u * 13 + layers[1]![Math.floor(u * 22)]! * 2);
    const tone = 0.72 + 0.28 * v;
    data[i * 4] = 255 * Math.sqrt(tone * (0.60 + 0.08 * warm));
    data[i * 4 + 1] = 255 * Math.sqrt(tone * (0.50 + 0.02 * warm));
    data[i * 4 + 2] = 255 * Math.sqrt(tone * (0.40 - 0.06 * warm));
    data[i * 4 + 3] = 255 * Math.min(0.94, a);
  }
  const tex = new THREE.DataTexture(data, n, 1);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

function starPoints(uniforms: Record<string, THREE.IUniform>): THREE.Points {
  const r = rng(4242);
  const count = 8200;
  const pos = new Float32Array(count * 3);
  const star = new Float32Array(count * 4);
  const plane = new THREE.Vector3(0.42, 0.55, 0.72).normalize();
  const d = new THREE.Vector3();
  for (let i = 0; i < count; i++) {
    do {
      const z = r() * 2 - 1;
      const a = r() * Math.PI * 2;
      const s = Math.sqrt(1 - z * z);
      d.set(s * Math.cos(a), s * Math.sin(a), z);
    } while (r() > 0.32 + 0.68 * Math.exp(-(d.dot(plane) ** 2) / 0.06));
    d.toArray(pos, i * 3);
    // Real magnitudes: a great many faint stars and a handful that matter.
    const mag = Math.min(9, 0.24 / (r() + 0.0035) ** 0.68);
    const temp = r();
    const c: [number, number, number] = temp < 0.18 ? [1, 0.62, 0.36] : temp < 0.5 ? [1, 0.86, 0.68] : temp < 0.8 ? [0.95, 0.96, 1] : [0.66, 0.79, 1];
    star.set([c[0], c[1], c[2], mag], i * 4);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aStar', new THREE.BufferAttribute(star, 4));
  const points = new THREE.Points(g, new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, vertexShader: STAR_VERT, fragmentShader: STAR_FRAG, uniforms,
    transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
  }));
  points.frustumCulled = false;
  points.renderOrder = -9;
  return points;
}

export interface Backdrop {
  object: THREE.Group;
  /** The same sky for a second scene. */
  view(): THREE.Group;
  /** Image-based light: the same sky, prefiltered for reflections. */
  environment: THREE.Texture;
  update(dtSec: number, pixelScale: number): void;
  dispose(): void;
}

export function* createBackdrop(gl: THREE.WebGLRenderer, pmrem: THREE.PMREMGenerator, q: Quality, hurried: () => boolean): Generator<void, Backdrop> {
  const sky = new THREE.WebGLCubeRenderTarget(q.skyFace, { type: THREE.HalfFloatType, depthBuffer: false, generateMipmaps: false, minFilter: THREE.LinearFilter });
  const skyBake = fullscreenMaterial(SKY_BAKE, { uFace: { value: 0 } });
  yield* bake(gl, skyBake, sky, 2);
  skyBake.dispose();

  const bands = new THREE.WebGLRenderTarget(q.giant, q.giant / 2, { depthBuffer: false, wrapS: THREE.RepeatWrapping, minFilter: THREE.LinearFilter });
  const giantBake = fullscreenMaterial(GIANT_BAKE, {});
  yield* bake(gl, giantBake, bands, 3);
  giantBake.dispose();

  const ring = ringTexture();
  yield;
  const giant = {
    uGDir: { value: new THREE.Vector3(...WORLD.giant.dir).normalize() },
    uGAxis: { value: new THREE.Vector3(...WORLD.giant.ringNormal).normalize() },
    uGR: { value: Math.sin(WORLD.giant.angularRadius) },
  };
  const material = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, vertexShader: SKY_VERT, fragmentShader: SKY_FRAG, depthWrite: false, side: THREE.DoubleSide,
    uniforms: {
      ...giant,
      uSky: { value: sky.texture }, uBands: { value: bands.texture }, uRing: { value: ring },
      uSun: { value: SUN_DIR }, uSunColor: { value: SUN_COLOR }, uSpin: { value: 0 }, uSunDisc: { value: 90 },
    },
  });
  const tri = new THREE.BufferGeometry();
  tri.setAttribute('position', new THREE.BufferAttribute(new Float32Array(9), 3));
  const surface = new THREE.Mesh(tri, material);
  surface.frustumCulled = false;
  // After every opaque thing, so hidden sky pixels cost nothing.
  surface.renderOrder = 100;

  const starUniforms = { ...giant, uPx: { value: 1 } };
  const stars = starPoints(starUniforms);
  yield;

  // Prefilter for reflections without the sun disc: the key light already is the sun.
  const envScene = new THREE.Scene();
  const envSurface = surface.clone();
  envScene.add(envSurface);
  // The prefilter compiles its own shaders on the spot; the sky's need not add to that wait.
  let compiled = false;
  gl.setRenderTarget(sky);
  void gl.compileAsync(envScene, new THREE.PerspectiveCamera()).then(() => { compiled = true; });
  gl.setRenderTarget(null);
  while (!compiled && !hurried()) yield;
  material.uniforms.uSunDisc!.value = 0;
  const env = pmrem.fromScene(envScene, 0, 0.1, 10);
  material.uniforms.uSunDisc!.value = 90;

  const object = new THREE.Group();
  object.add(surface, stars);
  settle(object);
  return {
    object,
    view: () => object.clone(),
    environment: env.texture,
    update(dtSec, pixelScale) {
      material.uniforms.uSpin!.value = (material.uniforms.uSpin!.value + dtSec * 0.00006) % 1;
      starUniforms.uPx.value = pixelScale;
    },
    dispose() {
      sky.dispose(); bands.dispose(); ring.dispose(); env.dispose(); material.dispose(); tri.dispose();
      stars.geometry.dispose(); (stars.material as THREE.Material).dispose();
    },
  };
}
