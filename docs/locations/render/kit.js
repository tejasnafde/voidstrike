// Shared parts for the location pictures: renderer, sky, ships, girders, ribbons, billboards.
// Concept code for stills. It draws with the game's own models, hull plating and post passes,
// so a picture shows what the engine can do; the scenery itself is not game code.
import * as THREE from 'three';
import { Post } from '/src/render/post.ts';
import { QUALITY } from '/src/render/quality.ts';
import { NOISE } from '/src/render/glsl.ts';
import { bakeNoise } from '/src/render/noise.ts';
import { Builder, createPlating, createWindows, hullMaterial, rockMaterial } from '/src/render/materials.ts';
import { rock } from '/src/render/asteroids.ts';
import { castShadow } from '/src/render/shadow.ts';
import { buildShipModel, preloadShipModels } from '/src/render/ships/index.ts';
import { buildCapitalModelGltf, gallerySpecs } from '/src/render/ships/gltf/index.ts';

export { THREE, Builder, NOISE, castShadow };
export const V = (x, y, z) => new THREE.Vector3(x, y, z);
export const hdr = (r, g, b, k = 1) => new THREE.Color(r * k, g * k, b * k);

/** Seeded, so every run draws the same picture. */
export function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export async function createKit(canvas, width, height) {
  const gl = new THREE.WebGLRenderer({ canvas, antialias: false, depth: false, stencil: false, reversedDepthBuffer: true, preserveDrawingBuffer: true });
  gl.setPixelRatio(1);
  gl.setSize(width, height, false);
  gl.toneMapping = THREE.NoToneMapping;
  gl.shadowMap.enabled = true;
  gl.shadowMap.type = THREE.PCFShadowMap;
  gl.info.autoReset = false;
  await preloadShipModels(gl);
  const plating = createPlating();
  const noise = bakeNoise(gl);
  const windows = createWindows();
  const post = new Post(gl, QUALITY.high, { works: () => true });
  post.setSize(width, height);
  for (const s of post.shocks) s.set(0, 0, 0, 0);
  return { gl, post, plating, windows, rocks: rockMaterial(noise.texture), width, height };
}

// ------------------------------------------------------------------- shaders

export function shader(vertexShader, fragmentShader, uniforms = {}, options = {}) {
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: `precision highp float;\n${vertexShader}`,
    fragmentShader: `precision highp float;\nlayout(location = 0) out vec4 outColor;\n${NOISE}\n${fragmentShader}`,
    uniforms,
    ...options,
  });
}

const PREMULTIPLIED = { transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendEquation: THREE.AddEquation, side: THREE.DoubleSide };

/** `body` defines vec3 sky(vec3 d), with uEye in metres. Returns the backdrop mesh and the light it throws. */
export function createSky(kit, scene, camera, body, uniforms = {}, envIntensity = 0.5) {
  const material = shader(
    'out vec3 vDir; void main(){ vDir = position; gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * position * 50., 1.); }',
    `in vec3 vDir; uniform vec3 uEye;\n${body}\nvoid main(){ vec3 c = sky(normalize(vDir)); outColor = vec4(min(max(c, 0.), vec3(60.)), 1.); }`,
    { uEye: { value: camera.position.clone() }, ...uniforms },
    { side: THREE.BackSide, depthTest: false, depthWrite: false },
  );
  const geometry = new THREE.SphereGeometry(1, 48, 32);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = -100;
  const only = new THREE.Scene();
  only.add(mesh);
  const pmrem = new THREE.PMREMGenerator(kit.gl);
  scene.environment = pmrem.fromScene(only, 0.02, 0.1, 100).texture;
  scene.environmentIntensity = envIntensity;
  scene.add(mesh);
  return mesh;
}

export const STARS = /* glsl */ `
float stars(vec3 d, float density){
  vec3 p = d * 260.; vec3 i = floor(p), f = fract(p) - .5;
  float h = hash13(i + 7.3); if (h > density) return 0.;
  vec3 o = (hash33(i) - .5) * .6;
  float b = pow(hash13(i + 91.), 6.) * 5. + .12;
  return b * exp(-dot(f - o, f - o) * 90.);
}`;

// --------------------------------------------------------------------- light

export function keyLight(scene, dir, color, intensity, centre, half, map = 4096) {
  const sun = new THREE.DirectionalLight(color, intensity);
  const d = dir.clone().normalize();
  sun.position.copy(centre).addScaledVector(d, half * 2.5);
  sun.target.position.copy(centre);
  sun.castShadow = true;
  sun.shadow.mapSize.setScalar(map);
  Object.assign(sun.shadow.camera, { left: -half, right: half, top: half, bottom: -half, near: 1, far: half * 5 });
  sun.shadow.bias = -0.0003;
  sun.shadow.normalBias = (half * 2) / map;
  scene.add(sun, sun.target);
  return sun;
}

export function fillLight(scene, dir, color, intensity) {
  const l = new THREE.DirectionalLight(color, intensity);
  l.position.copy(dir);
  scene.add(l);
}

/** Irradiance `power` at `at` metres, falling off with the square of the distance. */
export function lamp(scene, pos, color, power, at) {
  const l = new THREE.PointLight(color, power * at * at, 0, 2);
  l.position.copy(pos);
  scene.add(l);
}

// --------------------------------------------------------------------- ships

const solid = (o) => {
  const m = o.material;
  return o.isMesh && !m.transparent && !m.isShaderMaterial;
};

/** look: direction of flight. roll in radians. */
export function addShip(scene, cls, team, pos, look, { roll = 0, throttle = 0.8, boost = false, hull = 1, scale = 1 } = {}) {
  const ship = buildShipModel(cls, team);
  const o = new THREE.Group();
  o.add(ship.root);
  o.position.copy(pos);
  o.lookAt(pos.clone().sub(look));
  o.rotateZ(roll);
  o.scale.setScalar(scale);
  ship.root.traverse((c) => { if (c.isMesh && solid(c)) castShadow(c); });
  for (let i = 0; i < 90; i++) ship.update(1 / 30, { throttle, boosting: boost, hullFrac: hull });
  scene.add(o);
  return { object: o, engines: ship.engines };
}

/** yaw 0 points the bow at -Z. */
export function addCapital(scene, team, pos, yaw, { pitch = 0, roll = 0, hull = 1 } = {}) {
  const c = buildCapitalModelGltf(team, gallerySpecs(team));
  c.root.position.copy(pos);
  c.root.rotation.set(pitch, yaw, roll, 'YXZ');
  c.root.traverse((m) => { if (m.isMesh && solid(m)) { castShadow(m); m.receiveShadow = true; } });
  c.update(0.5, { hullFrac: hull, shielded: true });
  scene.add(c.root);
  return c.root;
}

// ------------------------------------------------------------------ hardware

export const PAINT = {
  bone: new THREE.Color(0.47, 0.45, 0.42), grey: new THREE.Color(0.27, 0.275, 0.28), rust: new THREE.Color(0.27, 0.12, 0.06),
  dark: new THREE.Color(0.11, 0.105, 0.10), soot: new THREE.Color(0.05, 0.047, 0.045), copper: new THREE.Color(0.14, 0.24, 0.20),
};

/** Hull steel, lamps and cabin windows of one place, each a single mesh. */
export class Works {
  constructor(kit, opts = {}) {
    this.kit = kit;
    this.hull = new Builder();
    this.lamps = new Builder();
    this.cabins = new Builder();
    this.opts = opts;
  }

  frame(m) {
    for (const b of [this.hull, this.lamps, this.cabins]) b.frame.copy(m);
    return this;
  }

  meshes() {
    // Plates of kilometre-wide works are larger than those of a ship.
    const { plates = 0.35, ...opts } = this.opts;
    const big = Object.fromEntries(['map', 'bump', 'rough'].map((k) => { const t = this.kit.plating[k].clone(); t.repeat.set(plates, plates); return [k, t]; }));
    const steel = hullMaterial(big, { metalness: 0.6, roughness: 0.78, bump: 2.6, ...opts });
    const glow = new THREE.MeshBasicMaterial({ vertexColors: true });
    return [[this.hull, steel], [this.lamps, glow], [this.cabins, this.kit.windows.material]].filter(([b]) => !b.empty).map(([b, m]) => {
      const mesh = new THREE.Mesh(b.build(), m);
      if (m === steel) { castShadow(mesh); mesh.receiveShadow = true; }
      return mesh;
    });
  }

  addTo(scene) {
    const g = new THREE.Group();
    g.add(...this.meshes());
    scene.add(g);
    return g;
  }

  paint(c, k = 1) {
    this.hull.color = c.clone().multiplyScalar(k);
    return this.hull;
  }

  light(pos, size, color) {
    this.lamps.color = color;
    this.lamps.box(pos.x, pos.y, pos.z, size, size, size);
  }

  /** A closed cylinder. */
  drum(a, b, radius, sides = 10) {
    const h = this.hull;
    h.rod(a, b, radius, sides);
    const d = V(0, 0, 0).subVectors(b, a).normalize();
    const u = V(0, 0, 0).crossVectors(Math.abs(d.y) < 0.9 ? V(0, 1, 0) : V(1, 0, 0), d).normalize();
    const v = V(0, 0, 0).crossVectors(d, u);
    const at = (o, k) => { const t = (k / sides) * Math.PI * 2; return o.clone().addScaledVector(u, Math.cos(t) * radius).addScaledVector(v, Math.sin(t) * radius); };
    for (let k = 0; k < sides; k++) {
      h.quad(b, at(b, k), at(b, k + 1), at(b, k + 1));
      h.quad(a, at(a, k + 1), at(a, k), at(a, k));
    }
  }

  /** Square girder with cross bracing. */
  truss(a, b, width, rod, bays, color = PAINT.grey) {
    const h = this.paint(color);
    const d = V(0, 0, 0).subVectors(b, a);
    const len = d.length();
    d.normalize();
    const u = V(0, 0, 0).crossVectors(Math.abs(d.y) < 0.9 ? V(0, 1, 0) : V(1, 0, 0), d).normalize();
    const v = V(0, 0, 0).crossVectors(d, u);
    const at = (k, t) => a.clone().addScaledVector(d, t * len).addScaledVector(u, ((k + 1) & 2 ? 0.5 : -0.5) * width).addScaledVector(v, (k & 2 ? 0.5 : -0.5) * width);
    for (let k = 0; k < 4; k++) {
      h.rod(at(k, 0), at(k, 1), rod, 5);
      for (let i = 0; i < bays; i++) {
        h.rod(at(k, i / bays), at((k + 1) % 4, (i + 1) / bays), rod * 0.5, 4);
        h.rod(at(k, i / bays), at((k + 1) % 4, i / bays), rod * 0.6, 4);
      }
    }
  }

  /** Open pipe with walls, ribs and a lit bore. */
  pipe(a, b, outer, inner, sides, ribs, color = PAINT.grey, bore = null) {
    const h = this.paint(color);
    const d = V(0, 0, 0).subVectors(b, a);
    const len = d.length();
    d.normalize();
    h.rod(a, b, outer, sides);
    const u = V(0, 0, 0).crossVectors(Math.abs(d.y) < 0.9 ? V(0, 1, 0) : V(1, 0, 0), d).normalize();
    const v = V(0, 0, 0).crossVectors(d, u);
    const at = (o, k, r) => { const t = (k / sides) * Math.PI * 2; return o.clone().addScaledVector(u, Math.cos(t) * r).addScaledVector(v, Math.sin(t) * r); };
    for (let k = 0; k < sides; k++) {
      h.quad(at(a, k + 1, outer), at(a, k, outer), at(a, k, inner), at(a, k + 1, inner));
      h.quad(at(b, k, outer), at(b, k + 1, outer), at(b, k + 1, inner), at(b, k, inner));
      const wall = bore ? this.lamps : h;
      if (bore) wall.color = k % 4 === 0 ? bore : bore.clone().multiplyScalar(0.06);
      wall.quad(at(a, k + 1, inner), at(a, k, inner), at(b, k, inner), at(b, k + 1, inner));
    }
    for (let i = 0; i <= ribs; i++) {
      this.paint(i % 3 ? color : PAINT.rust, 0.8);
      const p = a.clone().addScaledVector(d, (i / ribs) * len * 0.97 + len * 0.01);
      const q = p.clone().addScaledVector(d, Math.min(len * 0.02, 22));
      h.rod(p, q, outer * 1.07, sides);
      for (const [o, s] of [[p, 1], [q, -1]]) for (let k = 0; k < sides; k++) {
        const c = [at(o, k, outer * 1.07), at(o, k + 1, outer * 1.07), at(o, k + 1, outer), at(o, k, outer)];
        if (s > 0) c.reverse();
        h.quad(...c);
      }
    }
  }

  /** Blocks of plant on a flat deck: machine halls, tanks, stacks, cabins with lit windows. */
  town(r, count, half, { top = 90, tone = 1, window = WARM } = {}) {
    for (let i = 0; i < count; i++) {
      const x = (r() * 2 - 1) * half.x;
      const z = (r() * 2 - 1) * half.z;
      const w = 18 + r() * 60;
      const l = 18 + r() * 70;
      const y = 10 + top * r() ** 2.2;
      const c = [PAINT.grey, PAINT.dark, PAINT.bone, PAINT.rust][Math.floor(r() * 3.5)];
      this.paint(c, tone * (0.6 + r() * 0.5));
      if (r() < 0.25) this.drum(V(x, 0, z), V(x, y * 1.3, z), w * 0.35, 10);
      else this.hull.box(x, y / 2, z, w, y, l);
      if (r() < 0.45) this.hull.box(x + w * 0.1, y + 6, z, w * 0.5, 12, l * 0.6);
      if (r() < 0.3) this.hull.rod(V(x, y, z), V(x, y + 20 + r() * 60, z), 1.6, 4);
      if (r() < 0.4) {
        this.cabins.color = window.clone().multiplyScalar(0.3 + r() * 0.7);
        this.cabins.box(x, y * 0.55, z, w + 1, y * 0.5, l + 1);
      }
      if (r() < 0.4) this.light(V(x + w * 0.5, y + 3, z + l * 0.5), 3.4, r() < 0.3 ? RED : LAMP);
    }
  }
}
export const WARM = new THREE.Color(1, 0.72, 0.42);
export const LAMP = new THREE.Color(9, 5, 2.2);
export const RED = new THREE.Color(12, 0.9, 0.4);

/** Instanced rocks, kept away from `avoid` spheres. */
export function addRocks(kit, scene, list, detail = 24) {
  for (let s = 0; s < 3; s++) {
    const mine = list.filter((_, i) => i % 3 === s);
    if (!mine.length) continue;
    const mesh = new THREE.InstancedMesh(rock(s, detail), kit.rocks, mine.length);
    const q = new THREE.Quaternion();
    mine.forEach((a, i) => {
      q.setFromEuler(new THREE.Euler(a.spin * 6, a.spin * 17, a.spin * 29));
      mesh.setMatrixAt(i, new THREE.Matrix4().compose(a.pos, q, V(1, a.flat ?? 1, 1).multiplyScalar(a.radius)));
      if (a.tint) mesh.setColorAt(i, a.tint);
    });
    castShadow(mesh);
    mesh.receiveShadow = true;
    mesh.computeBoundingSphere();
    scene.add(mesh);
  }
}

// ------------------------------------------------------------ light and smoke

/** Soft ribbons of light that face the camera: bolts, trails, lightning, poured metal. One draw call. */
export class Ribbons {
  constructor(eye) { this.eye = eye; this.p = []; this.a = []; this.c = []; }

  /** width and gain may be functions of 0..1 along the line. */
  add(points, width, color, { gain = () => 1, core = 1, flow = 0 } = {}) {
    const wide = typeof width === 'function' ? width : () => width;
    // Never thinner than a pixel, or it breaks into dashes: it gets fainter instead.
    const least = (p) => p.distanceTo(this.eye) * 0.0009;
    const n = points.length;
    let run = 0;
    const rows = points.map((p, i) => {
      const t = points[Math.min(n - 1, i + 1)].clone().sub(points[Math.max(0, i - 1)]);
      const s = V(0, 0, 0).crossVectors(t, this.eye.clone().sub(p)).normalize();
      const want = wide(i / (n - 1));
      const w = Math.max(want, least(p));
      s.multiplyScalar(w);
      if (i) run += p.distanceTo(points[i - 1]);
      const g = (gain(i / (n - 1)) * want) / w;
      return { l: p.clone().sub(s), r: p.clone().add(s), run, col: [color.r * g, color.g * g, color.b * g] };
    });
    const put = (v, side, row) => { this.p.push(v.x, v.y, v.z); this.a.push(side, row.run, core, flow); this.c.push(...row.col); };
    for (let i = 1; i < n; i++) {
      const a = rows[i - 1];
      const b = rows[i];
      put(a.l, -1, a); put(a.r, 1, a); put(b.r, 1, b);
      put(a.l, -1, a); put(b.r, 1, b); put(b.l, -1, b);
    }
  }

  bolt(from, dir, length, team, width = 1.1) {
    const to = from.clone().addScaledVector(dir, length);
    this.add([from, from.clone().lerp(to, 0.5), to], width, team ? hdr(1, 0.105, 0.035, 9) : hdr(0.05, 0.62, 1, 9), { core: 3 });
  }

  /** Forked lightning. */
  lightning(a, b, color, width, r, { depth = 3, jag = 0.16, steps = 6 } = {}) {
    let line = [a.clone(), b.clone()];
    let amp = a.distanceTo(b) * jag;
    for (let s = 0; s < steps; s++) {
      const next = [line[0]];
      for (let i = 1; i < line.length; i++) {
        next.push(line[i - 1].clone().lerp(line[i], 0.35 + r() * 0.3).add(V(r() - 0.5, (r() - 0.5) * 0.6, r() - 0.5).multiplyScalar(amp)), line[i]);
      }
      line = next;
      amp *= 0.53;
    }
    this.add(line, (t) => width * (1 - 0.3 * t), color, { core: 4 });
    this.add(line, width * 9, color, { gain: () => 0.045 });
    if (depth > 0) for (let i = 0; i < 3 + depth; i++) {
      const k = Math.floor((0.1 + r() * 0.75) * line.length);
      const d = b.clone().sub(a).multiplyScalar(0.16 + r() * 0.24);
      const len = d.length();
      d.add(V(r() - 0.5, r() - 0.5, r() - 0.5).multiplyScalar(len * 1.5));
      this.lightning(line[k], line[k].clone().add(d), color.clone().multiplyScalar(0.5), width * 0.5, r, { depth: depth - 2, jag, steps: 5 });
    }
  }

  addTo(scene, order = 5) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('aRun', new THREE.Float32BufferAttribute(this.a, 4));
    g.setAttribute('aColor', new THREE.Float32BufferAttribute(this.c, 3));
    const m = shader(
      'in vec4 aRun; in vec3 aColor; out vec4 vRun; out vec3 vC; void main(){ vRun = aRun; vC = aColor; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.); }',
      `in vec4 vRun; in vec3 vC; void main(){
        float x = vRun.x; float k = exp(-x * x * 5.) * (1. - x * x);
        float hot = exp(-x * x * 40.) * (vRun.z - 1.) * .25;
        if (vRun.w > 0.) k *= .35 + 1.3 * smoothstep(-.25, .5, gnoise(vec3(x * 1.7, vRun.y * vRun.w, 3.)) + .4 * gnoise(vec3(x * 4., vRun.y * vRun.w * 3.1, 8.)));
        outColor = vec4(vC * k + (vC + dot(vC, vec3(.33))) * hot * .6, 0.); }`,
      {}, PREMULTIPLIED,
    );
    const mesh = new THREE.Mesh(g, m);
    mesh.frustumCulled = false;
    mesh.renderOrder = order;
    scene.add(mesh);
  }
}

export const GLOW = 0;
export const FIRE = 1;
export const SMOKE = 2;

/** Quads that face the camera: glows, fireballs, smoke and cloud. Sorted far to near. One draw call. */
export class Billboards {
  constructor(camera) { this.camera = camera; this.list = []; }

  add(pos, size, color, kind = GLOW, { seed = 0, light = null, alpha = 1, stretch = 1, roll = 0 } = {}) {
    this.list.push({ pos, size, color, kind, seed, light: light ?? color, alpha, stretch, roll });
  }

  addTo(scene, lightDir = V(0, 1, 0), order = 4) {
    const { camera } = this;
    const right = V(1, 0, 0).applyQuaternion(camera.quaternion);
    const up = V(0, 1, 0).applyQuaternion(camera.quaternion);
    const sorted = [...this.list].sort((a, b) => b.pos.distanceToSquared(camera.position) - a.pos.distanceToSquared(camera.position));
    const P = []; const Q = []; const K = []; const C = []; const L = [];
    for (const s of sorted) {
      const ca = Math.cos(s.roll); const sa = Math.sin(s.roll);
      for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]]) {
        const a = x * s.size * s.stretch; const b = y * s.size;
        const p = s.pos.clone().addScaledVector(right, a * ca - b * sa).addScaledVector(up, a * sa + b * ca);
        P.push(p.x, p.y, p.z); Q.push(x * Math.max(1, s.stretch), y); K.push(s.kind, s.seed, s.alpha, s.stretch); C.push(s.color.r, s.color.g, s.color.b); L.push(s.light.r, s.light.g, s.light.b);
      }
    }
    const g = new THREE.BufferGeometry();
    for (const [n, a, k] of [['position', P, 3], ['aQ', Q, 2], ['aK', K, 4], ['aColor', C, 3], ['aLight', L, 3]]) g.setAttribute(n, new THREE.Float32BufferAttribute(a, k));
    const ld = lightDir.clone().normalize().transformDirection(camera.matrixWorldInverse);
    const m = shader(
      'in vec2 aQ; in vec4 aK; in vec3 aColor; in vec3 aLight; out vec2 vQ; flat out vec4 vK; flat out vec3 vC; flat out vec3 vL; void main(){ vQ = aQ; vK = aK; vC = aColor; vL = aLight; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.); }',
      `in vec2 vQ; flat in vec4 vK; flat in vec3 vC; flat in vec3 vL; uniform vec3 uL;
      float puff(vec2 q){ return fbm(vec3(q * 1.7, vK.y * 13.7), 5); }
      void main(){
        vec2 q = vec2(vQ.x / max(1., vK.w), vQ.y); float r = length(q);
        if (r > 1.) discard;
        if (vK.x < .5) { float e = (1. - r); outColor = vec4(vC * (e * e * e * .5 + exp(-r * r * 60.) * 2.), 0.); return; }
        float n = puff(vQ);
        if (vK.x < 1.5) {
          float body = smoothstep(.95, .1, r + n * 1.1);
          float heat = clamp(body * 1.5 - r * .8 + n * 1.2, 0., 1.);
          vec3 c = mix(vec3(.02, .012, .01), vC * .5, smoothstep(.1, .45, heat));
          c = mix(c, vC * 2.2 + vec3(1.2, .8, .3), smoothstep(.45, .95, heat));
          float a = smoothstep(.02, .4, body) * vK.z;
          outColor = vec4(c * a, a * .9); return;
        }
        float dens = smoothstep(.0, .75, (1. - r) * 1.25 + n * 1.15 - .12);
        float toward = puff(vQ + uL.xy * .22);
        float lit = clamp(.45 + (n - toward) * 2.6 + dot(q, uL.xy) * .35, 0., 1.);
        float a = dens * vK.z;
        outColor = vec4((vC + vL * lit * lit) * a, a);
      }`,
      { uL: { value: ld } }, PREMULTIPLIED,
    );
    const mesh = new THREE.Mesh(g, m);
    mesh.frustumCulled = false;
    mesh.renderOrder = order;
    scene.add(mesh);
  }

  /** A ship or a tank going up. */
  blast(pos, size, r, color = hdr(1, 0.34, 0.07, 3.4)) {
    for (let i = 0; i < 5; i++) this.add(pos.clone().add(V(r() - 0.5, r() - 0.5, r() - 0.5).multiplyScalar(size * 1.1)), size * (0.45 + r() * 0.5), color, FIRE, { seed: r() * 50 });
    for (let i = 0; i < 4; i++) this.add(pos.clone().add(V(r() - 0.5, r() * 0.8, r() - 0.5).multiplyScalar(size * 2)), size * (0.5 + r() * 0.5), hdr(0.02, 0.015, 0.013), SMOKE, { seed: r() * 50, light: hdr(0.5, 0.16, 0.05), alpha: 0.75 });
    this.add(pos, size * 3.4, color.clone().multiplyScalar(0.55), GLOW);
  }
}

/** Trails from a fighter's engines back along its flight path. */
export function trail(ribbons, ship, team, length, { bend = V(0, 0, 0), gain = 1 } = {}) {
  const width = THREE.MathUtils.clamp(ship.object.position.distanceTo(ribbons.eye) / 260, 0.34, 7);
  ship.object.updateMatrixWorld(true);
  const back = V(0, 0, 1).applyQuaternion(ship.object.quaternion);
  const tint = team ? hdr(1, 0.10, 0.04, 2.4 * gain) : hdr(0.05, 0.42, 1, 1.9 * gain);
  for (const e of ship.engines) {
    const from = e.clone().applyMatrix4(ship.object.matrixWorld);
    const pts = Array.from({ length: 14 }, (_, i) => { const t = i / 13; return from.clone().addScaledVector(back, t * length).addScaledVector(bend, t * t); });
    ribbons.add(pts, (t) => width * (1 - t * 0.4), tint, { gain: (t) => (1 - t) ** 1.6 });
  }
}
