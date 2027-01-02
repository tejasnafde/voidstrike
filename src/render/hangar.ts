import * as THREE from 'three';
import type { Showcase } from '../shared/types';
import { lookBeside } from './camera';
import type { ModelBuilders } from './fleet';
import { SHIP_SIZE } from './fleet';
import { Builder, hullMaterial, type Plating } from './materials';
import { SUN_COLOR, SUN_DIR, SUN_INTENSITY, TEAM_HDR } from './palette';
import type { Quality } from './quality';
import type { ShipModel } from './ships';
import { castShadow } from './shadow';
import { PREMULTIPLIED } from './vfx/pool';
import { rng, WORLD } from './worldMap';

// The menu backdrop: a service bay with its mouth open on the gas giant and hard
// sun falling through the roof louvres in bars.

const HALF_W = 34;
const HEIGHT = 27;
const DEPTH = 62;
const LOUVRES = 5;
/** The lens, and the widest it opens for a long ship between two panels. */
const FOV = 36;
const FOV_MAX = 64;
/** Seconds between two drawings of the shadows in a bay at rest. */
const SHADOW_EVERY = 0.25;

/** Umbra's dark hulls need far more of it than white ones in front of the same walls. */
const RIM = [{ near: 60, far: 0.6 }, { near: 900, far: 9 }] as const;

const SHAFT_FRAG = /* glsl */ `
precision highp float;
in vec2 vUv; in vec3 vP;
layout(location = 0) out vec4 outColor;
uniform vec3 uColor; uniform float uTime; uniform sampler2D uNoise;
void main(){
  float x = vUv.x * 2. - 1.;
  float a = (1. - x * x) * (1. - x * x) * smoothstep(0., .08, vUv.y) * smoothstep(1., .35, vUv.y);
  float d = .30 + 1.3 * texture(uNoise, vP.xy * .021 + vec2(vP.z * .013, uTime * .006)).z;
  outColor = vec4(uColor * a * d, 0.);
}`;

export interface Hangar {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  /** Lights the bay by its own reflections and hangs up the sky. Draws the whole bay, so compile the scene first. */
  light(sky: THREE.Object3D): void;
  /** Puts a ship in the bay unseen, so its shaders can be made ready first. */
  stage(showcase: Showcase): THREE.Object3D;
  /** From now on ships are shown; until then the cradle stands empty. */
  open(): void;
  update(showcase: Showcase, dt: number): void;
  dispose(): void;
}

export function createHangar(pmrem: THREE.PMREMGenerator, plating: Plating, noise: THREE.Texture, environment: THREE.Texture, build: ModelBuilders, q: Quality): Hangar {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(FOV, 1.6, 0.3, 130000);
  // Bay space: -Z out of the mouth, towards the giant; +Y as close to the sun as that allows.
  const out = new THREE.Vector3(...WORLD.giant.dir).normalize();
  const up = SUN_DIR.clone().addScaledVector(out, -SUN_DIR.dot(out)).normalize();
  out.addScaledVector(up, -0.10).normalize();
  up.addScaledVector(out, -up.dot(out)).normalize();
  const basis = new THREE.Matrix4().makeBasis(new THREE.Vector3().crossVectors(up, out.clone().negate()), up, out.clone().negate());
  const bay = new THREE.Group();
  bay.quaternion.setFromRotationMatrix(basis);
  scene.add(bay);
  bay.updateMatrixWorld(true);
  const sun = SUN_DIR.clone().applyQuaternion(bay.quaternion.clone().invert());

  const r = rng(404);
  const paint = [new THREE.Color(0.21, 0.20, 0.185), new THREE.Color(0.135, 0.13, 0.125), new THREE.Color(0.085, 0.10, 0.097), new THREE.Color(0.27, 0.15, 0.045)];
  const b = new Builder();
  const l = new Builder();
  const V = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z);

  // Deck: large plates with worn guide lines.
  const deck = new Builder();
  for (let x = -4; x < 4; x++) for (let z = -8; z < 8; z++) {
    deck.color.setScalar(0.105 + r() * 0.035);
    const [w, d] = [HALF_W / 4, DEPTH / 8];
    const g = 0.05;
    deck.quad(V(x * w + g, 0, (z + 1) * d - g), V((x + 1) * w - g, 0, (z + 1) * d - g), V((x + 1) * w - g, 0, z * d + g), V(x * w + g, 0, z * d + g), r(), r());
  }
  deck.color.setScalar(0.03);
  deck.quad(V(-HALF_W, -0.12, DEPTH), V(HALF_W, -0.12, DEPTH), V(HALF_W, -0.12, -DEPTH), V(-HALF_W, -0.12, -DEPTH));
  // Landing ring and centre line, chipped.
  for (let i = 0; i < 72; i++) if (r() > 0.13) {
    const a0 = (i / 72) * Math.PI * 2; const a1 = ((i + 0.86) / 72) * Math.PI * 2;
    deck.color.copy(paint[3]!).multiplyScalar(1.1);
    const p = (a: number, q2: number): THREE.Vector3 => V(Math.sin(a) * q2, 0.03, Math.cos(a) * q2);
    deck.quad(p(a0, 15.6), p(a1, 15.6), p(a1, 15.1), p(a0, 15.1));
  }
  for (let z = -DEPTH; z < -17; z += 5) if (r() > 0.1) {
    deck.color.setScalar(0.42);
    deck.quad(V(-0.22, 0.03, z + 3), V(0.22, 0.03, z + 3), V(0.22, 0.03, z), V(-0.22, 0.03, z));
  }

  // Walls: ribs every 12 m with recessed bays of machinery.
  for (const s of [-1, 1]) {
    const x = s * HALF_W;
    for (let z = -DEPTH; z < DEPTH; z += 12.4) {
      b.color.copy(paint[1]!);
      b.box(x, HEIGHT / 2, z, 5, HEIGHT, 1.8);
      b.box(x - s * 2.0, HEIGHT - 3.5, z, 5, 7, 1.5, new THREE.Euler(0, 0, s * 0.6));
      b.color.copy(paint[r() < 0.7 ? 0 : 2]!).multiplyScalar(0.75);
      b.box(x + s * 1.5, HEIGHT / 2, z + 6.2, 1, HEIGHT, 11);
      for (let k = 0; k < 9; k++) {
        b.color.copy(paint[Math.floor(r() * 3)]!).multiplyScalar(0.6 + r() * 0.6);
        const h = 1 + r() * 5;
        b.box(x - s * 0.3, 1.2 + r() * (HEIGHT - 9), z + 2.3 + r() * 8, 1.4 + r() * 2.2, h, 1 + r() * 3.4);
      }
      b.color.copy(paint[2]!).multiplyScalar(0.8);
      for (let k = 0; k < 3; k++) b.rod(V(x - s * (0.9 + k * 0.55), 17.2 + k * 0.7, z), V(x - s * (0.9 + k * 0.55), 17.2 + k * 0.7, z + 12.4), 0.24, 8);
      // Work lights: one slim warm tube per bay, a few dead.
      if (r() < 0.8) {
        l.color.setRGB(7.5, 4.9, 2.6);
        l.box(x - s * 2.6, 9.2, z + 6.2, 0.14, 0.16, 5.4);
      }
      // Catwalk.
      b.color.copy(paint[1]!).multiplyScalar(0.7);
      b.box(x - s * 3.4, 12.4, z + 6.2, 3.6, 0.22, 12.4);
      b.rod(V(x - s * 5.1, 13.6, z), V(x - s * 5.1, 13.6, z + 12.4), 0.06, 4);
      for (let k = 0; k < 5; k++) b.rod(V(x - s * 5.1, 12.4, z + k * 2.5), V(x - s * 5.1, 13.6, z + k * 2.5), 0.05, 4);
    }
  }
  // Back wall with a blast door.
  b.color.copy(paint[1]!).multiplyScalar(0.8);
  b.box(0, HEIGHT / 2, DEPTH + 1, HALF_W * 2, HEIGHT, 2);
  for (let k = 0; k < 6; k++) { b.color.copy(paint[0]!).multiplyScalar(0.6 + 0.06 * k); b.box(0, 2 + k * 3.1, DEPTH - 0.6, 36, 2.8, 1.2 + (k % 2) * 0.4); }
  for (const s of [-1, 1]) { b.color.copy(paint[3]!); b.box(s * 19, 10, DEPTH - 0.8, 1.6, 20, 2.2); }

  // Roof: louvres that let the sun in, carried on trusses.
  const slotZ: number[] = [];
  const span = 15;
  for (let i = 0; i < LOUVRES; i++) slotZ.push(-26 + i * 13);
  let prev = -DEPTH - 2;
  const roof = (z0: number, z1: number): void => {
    b.color.copy(paint[2]!).multiplyScalar(0.7);
    b.box(0, HEIGHT + 0.6, (z0 + z1) / 2, HALF_W * 2 + 6, 1.2, z1 - z0);
  };
  for (const z of slotZ) {
    roof(prev, z - 1.9);
    b.box(-(HALF_W + span) / 2 - 1.5, HEIGHT + 0.6, z, HALF_W - span + 3, 1.2, 3.8);
    b.box((HALF_W + span) / 2 + 1.5, HEIGHT + 0.6, z, HALF_W - span + 3, 1.2, 3.8);
    prev = z + 1.9;
  }
  roof(prev, DEPTH + 2);
  for (let z = -56; z <= 56; z += 14) {
    b.color.copy(paint[1]!).multiplyScalar(0.9);
    b.box(0, HEIGHT - 1.4, z, HALF_W * 2, 0.35, 0.5); b.box(0, HEIGHT - 3.6, z, HALF_W * 2, 0.35, 0.5);
    for (let x = -HALF_W; x < HALF_W; x += 4) b.rod(V(x, HEIGHT - 1.4, z), V(x + (x % 8 === 0 ? 4 : -4) * 0.5 + 2, HEIGHT - 3.6, z), 0.13, 4);
  }
  // Mouth frame.
  b.color.copy(paint[1]!);
  for (const s of [-1, 1]) b.box(s * (HALF_W - 1), HEIGHT / 2, -DEPTH, 9, HEIGHT, 3);
  b.box(0, HEIGHT - 2, -DEPTH, HALF_W * 2, 6, 3);
  for (let x = -26; x <= 26; x += 4) { b.color.copy(x % 8 === 2 || x % 8 === -6 ? paint[3]! : paint[2]!); b.box(x, 0.12, -DEPTH + 1.2, 3.9, 0.24, 1.2); }
  for (const s of [-1, 1]) for (let y = 4; y < 22; y += 4.4) { l.color.setRGB(3.6, 0.42, 0.12); l.box(s * (HALF_W - 5.6), y, -DEPTH + 1.55, 0.35, 1.0, 0.1); }

  // Ground clutter: crates, a cart, a boom with hoses.
  for (let i = 0; i < 26; i++) {
    const s = r() < 0.5 ? -1 : 1;
    const h = 0.8 + r() * 1.8;
    b.color.copy(paint[Math.floor(r() * 4)]!).multiplyScalar(0.7 + r() * 0.4);
    const x = s * (21 + r() * 7); const z = -40 + r() * 92;
    b.box(x, h / 2, z, 1.4 + r() * 2.2, h, 1.4 + r() * 3, new THREE.Euler(0, r() * 0.7, 0));
    if (r() < 0.4) b.box(x, h + 0.5, z, 1.2, 1, 1.3, new THREE.Euler(0, r() * 2, 0));
  }
  // Cradle under the ship.
  for (const s of [-1, 1]) {
    b.color.copy(paint[3]!).multiplyScalar(0.8);
    b.box(s * 2.3, 0.5, 0.6, 0.7, 1.0, 9);
    b.color.copy(paint[1]!);
    b.rod(V(s * 2.3, 1.0, -2.4), V(s * 1.1, 3.0, -2.0), 0.16, 8); b.rod(V(s * 2.3, 1.0, 3.6), V(s * 1.1, 3.0, 3.2), 0.16, 8);
  }

  const wallMat = hullMaterial(plating, { fine: false, metalness: 0.3, bump: 0.7 });
  wallMat.map = plating.map.clone(); wallMat.map.repeat.setScalar(3.2);
  wallMat.bumpMap = plating.bump.clone(); wallMat.bumpMap.repeat.setScalar(3.2);
  // Plain white, not none: then the walls share the deck's shader.
  const even = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  even.needsUpdate = true;
  wallMat.roughnessMap = even; wallMat.roughness = 0.62;
  const deckMat = hullMaterial(plating, { fine: false, metalness: 0.55, roughness: 0.42, bump: 0.25 });
  deckMat.map = wallMat.map; deckMat.bumpMap = wallMat.bumpMap;
  deckMat.roughnessMap = plating.rough.clone(); deckMat.roughnessMap.repeat.setScalar(1.3); deckMat.roughness = 0.62;
  const lampMat = new THREE.MeshBasicMaterial({ vertexColors: true });
  const geometries = [b.build(), deck.build(), l.build()];
  const walls = new THREE.Mesh(geometries[0], wallMat);
  const deckMesh = new THREE.Mesh(geometries[1], deckMat);
  castShadow(walls);
  walls.receiveShadow = deckMesh.receiveShadow = true;
  bay.add(walls, deckMesh, new THREE.Mesh(geometries[2], lampMat));

  // Light: the real sun through the louvres, plus what the deck and lamps throw back.
  const key = new THREE.DirectionalLight(SUN_COLOR, SUN_INTENSITY * 1.7);
  key.position.copy(SUN_DIR).multiplyScalar(90);
  key.target.position.set(0, 0, 0);
  if (q.shadowMap > 0) {
    key.castShadow = true;
    key.shadow.mapSize.setScalar(2048);
    const c = key.shadow.camera;
    c.left = c.bottom = -52; c.right = c.top = 52; c.near = 1; c.far = 200;
    // The bay stands still, so its shadows are redrawn only now and then. See update().
    key.shadow.autoUpdate = false;
    key.shadow.needsUpdate = true;
    key.shadow.bias = -0.0004; key.shadow.normalBias = 0.03; key.shadow.radius = 2.2;
  }
  scene.add(key, key.target);
  // Two lights stand behind the ship, seen from the camera, and draw its outline in the side's colour: this one
  // far off and low, so that it reaches edges and not the deck, and `rim` close by. A match has as many lights
  // and a fog too, so the bay asks for the same shaders. See POINT_LIGHTS.
  const back = new THREE.DirectionalLight(0xffffff, 0);
  scene.add(back, back.target);
  scene.fog = new THREE.FogExp2(0, 0);
  const lampLight = (x: number, y: number, z: number, i: number, c: number): void => {
    const p = new THREE.PointLight(c, i, 90, 2);
    p.position.set(x, y, z).applyQuaternion(bay.quaternion);
    scene.add(p);
  };
  lampLight(-22, 9, 8, 620, 0xffc890);
  lampLight(22, 9, -6, 620, 0xffc890);
  lampLight(0, 13, -46, 900, 0xe9d2b0);

  // Dark until a ship stands here, but counted from the start: the number of lights is part of every shader.
  const rim = new THREE.PointLight(0xffffff, 0, 60, 2);
  bay.add(rim);

  // Visible shafts under each louvre.
  const shaftMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, ...PREMULTIPLIED,
    vertexShader: 'out vec2 vUv; out vec3 vP; void main(){ vUv = uv; vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
    fragmentShader: SHAFT_FRAG, uniforms: { uColor: { value: SUN_COLOR.clone().multiplyScalar(0.030) }, uNoise: { value: noise }, uTime: { value: 0 } },
  });
  const sg: number[] = []; const su: number[] = [];
  const drop = sun.clone().multiplyScalar(-HEIGHT / Math.max(0.2, sun.y));
  for (const z of slotZ) for (let k = 0; k < 3; k++) {
    const zz = z - 1.3 + k * 1.3;
    const a = V(-span, HEIGHT, zz); const c = V(span, HEIGHT, zz);
    const [a2, c2] = [a.clone().add(drop), c.clone().add(drop)];
    for (const [p, u, v] of [[a, 0, 0], [c, 1, 0], [c2, 1, 1], [a, 0, 0], [c2, 1, 1], [a2, 0, 1]] as const) { sg.push(p.x, p.y, p.z); su.push(u, v); }
  }
  const shaftGeo = new THREE.BufferGeometry();
  shaftGeo.setAttribute('position', new THREE.Float32BufferAttribute(sg, 3));
  shaftGeo.setAttribute('uv', new THREE.Float32BufferAttribute(su, 2));
  const shafts = new THREE.Mesh(shaftGeo, shaftMat);
  shafts.renderOrder = 10;
  bay.add(shafts);

  // Reflections come from the bay itself, so hulls pick up the lamps and the mouth.
  scene.environment = environment;
  scene.environmentIntensity = 1;
  let probe: THREE.WebGLRenderTarget | null = null;
  const light = (sky: THREE.Object3D): void => {
    shafts.visible = false;
    probe = pmrem.fromScene(scene, 0, 0.1, 400, { position: V(0, 7, 0).applyQuaternion(bay.quaternion) });
    shafts.visible = true;
    scene.environment = probe.texture;
    scene.environmentIntensity = 0.8;
    scene.add(sky);
  };

  const toBay = bay.quaternion.clone().invert();
  const models = new Map<string, ShipModel>();
  let shown: ShipModel | null = null;
  let shownKey = '';
  const stand = new THREE.Group();
  stand.position.y = 4.4;
  bay.add(stand);
  let time = 0;
  let shadowAge = 0;
  let swap = 1;
  let opened = false;
  let clear: [left: number, right: number, top: number] | null = null;
  const stage = (s: Showcase): ShipModel => {
    const name = `${s.cls}/${s.team}`;
    let m = models.get(name);
    if (!m) {
      m = build.ship(s.cls, s.team);
      m.root.traverse((o) => { const x = o as THREE.Mesh; if (x.isMesh && !(x.material as THREE.Material).transparent) { castShadow(x); x.receiveShadow = true; } });
      m.root.visible = false;
      stand.add(m.root);
      models.set(name, m);
    }
    return m;
  };

  return {
    scene,
    camera,
    light,
    stage: (s) => stage(s).root,
    open() {
      opened = true;
    },
    update(showcase, dt) {
      time += dt;
      swap = Math.min(1, swap + dt * 1.6);
      const key2 = `${showcase.cls}/${showcase.team}`;
      if (opened && key2 !== shownKey) {
        if (shown) shown.root.visible = false;
        shown = stage(showcase);
        shown.root.visible = true;
        shownKey = key2;
        swap = 0;
      }
      shown?.update(dt, { throttle: 0.08 + 0.03 * Math.sin(time * 1.3), boosting: false, hullFrac: 1 });
      // A new ship is lowered the last metre onto its cradle.
      const e = 1 - (1 - swap) ** 3;
      stand.position.y = 4.4 + (1 - e) * 1.6;
      // Every frame while a ship comes down; otherwise for what it moves, and a model that arrives late.
      shadowAge += dt;
      if (swap < 1 || shadowAge > SHADOW_EVERY) {
        key.shadow.needsUpdate = true;
        shadowAge = 0;
      }
      const len = SHIP_SIZE[showcase.cls].length;
      shaftMat.uniforms.uTime!.value = time;
      const a = 0.62 + time * 0.055;
      // Moves over with the plate when a wider or narrower screen opens.
      const goal = [showcase.clearLeft ?? 0, showcase.clearRight ?? 0, showcase.clearTop ?? 0] as const;
      if (!clear) clear = [...goal];
      else for (let i = 0; i < 3; i++) clear[i]! += (goal[i]! - clear[i]!) * (1 - Math.exp(-7 * dt));
      const [left, right, top] = clear;
      // Metres of free picture per metre of distance. Step back when the wings would not fit.
      const free = 2 * Math.tan(THREE.MathUtils.degToRad(FOV / 2)) * camera.aspect * (1 - left - right);
      const dist = Math.max(len * 1.55 + 7, (len * 1.3) / free) + (1 - e) * 2;
      // A bomber's circle is wider than the bay: slide along the wall, not into it.
      const side = THREE.MathUtils.clamp(Math.sin(a) * dist, 7 - HALF_W, HALF_W - 7);
      camera.position.set(side, 4.2 + len * 0.13 + 1.3 * Math.sin(time * 0.071), Math.cos(a) * dist).applyQuaternion(bay.quaternion);
      const target = tmp.set(0, 4.5, 0).applyQuaternion(bay.quaternion);
      camera.up.copy(up);
      camera.lookAt(target);
      camera.updateMatrixWorld(true);
      // The walls may have kept the camera too near for a long ship: then the lens opens until all of it is in the free part.
      const half = SHIP_SIZE[showcase.cls].shell.x * 0.9;
      let [wide, high] = [0, 0];
      toView.copy(camera.matrixWorldInverse).multiply(bay.matrixWorld);
      for (let i = 0; i < 8; i++) {
        corner.set(i & 1 ? half : -half, 4.4 + (i & 2 ? 2.2 : -1.6), i & 4 ? len / 2 : -len / 2).applyMatrix4(toView);
        wide = Math.max(wide, Math.abs(corner.x / corner.z));
        high = Math.max(high, Math.abs(corner.y / corner.z));
      }
      const open = 1.08 * Math.max(wide / (camera.aspect * Math.max(0.15, 1 - left - right)), high / (1 - top));
      camera.fov = THREE.MathUtils.clamp(THREE.MathUtils.radToDeg(Math.atan(open)) * 2, FOV, FOV_MAX);
      lookBeside(camera, left, right, top);
      const c = TEAM_HDR[showcase.team];
      const away = corner.copy(camera.position).applyQuaternion(toBay).setY(0).normalize().negate();
      const strength = RIM[showcase.team];
      rim.color.setRGB(c.r, c.g, c.b);
      rim.position.copy(away).multiplyScalar(len * 0.55 + 2).setY(6.5);
      rim.intensity = strength.near;
      back.color.setRGB(c.r, c.g, c.b);
      back.position.copy(away).setY(0.16).applyQuaternion(bay.quaternion).multiplyScalar(60);
      back.intensity = strength.far;
      camera.updateMatrixWorld(true);
    },
    dispose() {
      for (const g of geometries) g.dispose();
      for (const m of models.values()) m.dispose();
      shaftGeo.dispose(); shaftMat.dispose(); probe?.dispose();
      wallMat.map?.dispose(); wallMat.bumpMap?.dispose(); deckMat.roughnessMap?.dispose(); even.dispose();
      wallMat.dispose(); deckMat.dispose(); lampMat.dispose(); key.dispose();
    },
  };
}
const tmp = new THREE.Vector3();
const corner = new THREE.Vector3();
const toView = new THREE.Matrix4();
