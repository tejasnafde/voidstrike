import * as THREE from 'three';
import { getSettings, onSettingsChange, type Settings } from '../shared/settings';
import type { FrameResult, GameRenderer, Showcase } from '../shared/types';
import { createAsteroids, type Asteroids, type ShadowBox } from './asteroids';
import { BACKDROP_BAKES, createBackdrop, type Backdrop } from './backdrop';
import { CameraRig } from './camera';
import { createDust, type Dust } from './dust';
import { compileFullscreen, fullscreenMaterial } from './fullscreen';
import { Fleet, type ModelBuilders } from './fleet';
import { createHangar, type Hangar } from './hangar';
import { createPlating, type Plating } from './materials';
import { bakeNoise, NOISE_BAKE } from './noise';
import { createHealth, type Stage } from './health';
import { shortenLights } from './lights';
import { createMoon, MOON_BAKES, type Moon } from './moon';
import { createFlotsam, type Flotsam } from './flotsam';
import { FILL_COLOR, FILL_DIR, HAZE_COLOR, HAZE_DENSITY, SUN_COLOR, SUN_DIR, SUN_INTENSITY } from './palette';
import { Pace } from './pace';
import { createPlainMenu, type PlainMenu } from './plain';
import { type FrameLook, Post } from './post';
import { QUALITY, type Quality } from './quality';
import { buildCapitalModel, buildShipModel, shipModelsSettled, shipModelTextures } from './ships';
import { createStation, type Station } from './station';
import { Effects } from './vfx/effects';
import { advance, hurry, type Steps, uploadTextures, warmScene, warmFilter } from './warm';

export type { ModelBuilders } from './fleet';

export interface RendererOptions {
  /** Swap in other model builders (the dev page does, while the real ones are stubs). */
  models?: ModelBuilders;
  /** Override the camera after the rig has run: photo mode for the dev page. */
  cameraOverride?: (camera: THREE.PerspectiveCamera, dtSec: number) => boolean;
  /** Turn the frame-time governor off, for measurements at a fixed size. */
  fixedResolution?: boolean;
  /** Draw from the first call on, whatever stalls that costs: for scripts that step the clock themselves. */
  immediate?: boolean;
}

export interface SceneRenderer extends GameRenderer {
  readonly gl: THREE.WebGLRenderer;
  /** Internal pixels per CSS pixel right now. */
  readonly scale: number;
  /** The match scene once built, for the dev page and profiling. */
  readonly scene: THREE.Scene | null;
}

const REAL_MODELS: ModelBuilders = { ship: buildShipModel, capital: buildCapitalModel, ready: shipModelsSettled, textures: shipModelTextures };
/** Half the side of the shadow box that travels with the camera, metres. */
const SHADOW_HALF = 720;

/** Steps named with health.begin() before the bay can be drawn, from the first shaders to the bay's first draw. */
const BAY_STEPS = 6;
/** How long the menu waits for its bay before it shows the ship plainly, ms. */
const BAY_PATIENCE = 6000;
/** And how long an empty bay waits for the model files before it takes a code-built ship. */
const MODEL_PATIENCE = 15000;

/** Leaves a mark in the browser's timeline, so a probe can read where loading time goes. */
function timed<T>(name: string, run: () => T): T {
  const start = performance.now();
  const out = run();
  performance.measure(`build ${name}`, { start });
  return out;
}

/** Runs two builders side by side, a step of each per frame. */
function* together<A, B>(a: Generator<void, A>, b: Generator<void, B>): Generator<void, [A, B]> {
  let x = a.next();
  let y = b.next();
  while (!x.done || !y.done) {
    yield;
    if (!x.done) x = a.next();
    if (!y.done) y = b.next();
  }
  return [x.value as A, y.value as B];
}

interface Shock { x: number; y: number; z: number; radius: number; life: number; age: number; strength: number }

/** What the menu draws. It is ready first; the rest of the world is built behind it. */
interface Front {
  q: Quality;
  backdrop: Backdrop;
  post: Post;
  hangar: Hangar | null;
}

/** Everything that depends on the quality tier; rebuilt when it changes. */
interface World extends Front {
  scene: THREE.Scene;
  moon: Moon;
  station: Station;
  asteroids: Asteroids;
  dust: Dust;
  flotsam: Flotsam;
  sun: THREE.DirectionalLight;
  fleet: Fleet;
  effects: Effects;
  plating: Plating;
  noise: THREE.WebGLRenderTarget;
  /** What is still to be made ready for a match; null when all is. */
  warm: Steps | null;
}

export function createRenderer(canvas: HTMLCanvasElement, options: RendererOptions = {}): SceneRenderer {
  shortenLights();
  const models = options.models ?? REAL_MODELS;
  const gl = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, depth: false, stencil: false, powerPreference: 'high-performance', reversedDepthBuffer: true });
  gl.toneMapping = THREE.NoToneMapping;
  gl.shadowMap.type = THREE.PCFShadowMap;
  gl.localClippingEnabled = true;
  gl.autoClear = false;
  gl.info.autoReset = false;
  // Reading back every shader's log stalls the first draw of each.
  gl.debug.checkShaderErrors = import.meta.env.DEV;

  // The model loader asks for these later, when the driver is busy compiling, and would wait for it. three keeps the answers.
  for (const name of ['astc', 'etc1', 'etc', 's3tc', 'pvrtc']) gl.extensions.has(`WEBGL_compressed_texture_${name}`);
  gl.extensions.has('EXT_texture_compression_bptc');
  gl.extensions.has('WEBKIT_WEBGL_compressed_texture_pvrtc');

  const rig = new CameraRig();
  const look: FrameLook = { time: 0, speed: 0, hurt: 0, fade: 0, exposure: 1 };
  const shadowBox: ShadowBox = { center: new THREE.Vector3(), right: new THREE.Vector3(), up: new THREE.Vector3(), half: SHADOW_HALF };
  const shocks: Shock[] = Array.from({ length: 3 }, () => ({ x: 0, y: 0, z: 0, radius: 0, life: 1, age: 9, strength: 0 }));
  let dazzle = 0;
  let showcase: Showcase = { cls: 'fighter', team: 0 };
  let quality: Settings['quality'] = getSettings().quality;
  let world: World | null = null;
  let building: Generator<void, World> | null = null;
  /** The menu's part of a world that is still being built. */
  let front: Front | null = null;
  let hurried = false;
  let camera: THREE.PerspectiveCamera = rig.camera;
  let cssW = 1280;
  let cssH = 800;
  let ratio = 1;
  let governor = 1;
  let slow = 0;
  let smooth = 0;
  /** Seconds since the last climb, and how smooth it must run before the next. */
  let steady = Infinity;
  let climbAfter = 25;
  const pace = new Pace();
  /** The menu's stand-in, made only once the bay is late: its shader holds up a first launch too. */
  let plain: PlainMenu | null = null;
  /** The bay cannot be drawn on this machine: the stand-in stays. */
  let broken = false;
  let menuSince = 0;
  let bayAt = 0;
  let plainShown = false;
  const health = createHealth(gl, canvas);
  /** Looks at the finished menu: once the bay shows, and again with its ship. */
  let checking: Generator<void, void> | null = null;
  const checks = ['menu check, empty bay', 'menu check, with the ship'];
  let lastTick = -1;
  const v = new THREE.Vector3();
  const w = new THREE.Vector3();
  const right = new THREE.Vector3();
  const upv = new THREE.Vector3();

  /**
   * Builds the world in steps between frames, so the title answers while it loads.
   * Shaders compile in the background first. withHangar: the menu's bay as well, and before
   * all it does not need: the moon's shaders alone can take seconds on Direct3D.
   */
  function* assemble(withHangar: boolean): Generator<void, World> {
    const q = QUALITY[quality];
    const post = new Post(gl, q, health);
    post.setSize(canvas.width, canvas.height);
    // Shared, or its shaders would compile twice.
    const pmrem = new THREE.PMREMGenerator(gl);
    const bakes: THREE.ShaderMaterial[] = [];
    const until = function* (work: Promise<unknown>): Generator<void, void> {
      let done = false;
      void work.finally(() => { done = true; });
      while (!done && !hurried) yield;
    };
    health.begin('first shaders');
    // One a frame: on a first launch the driver reads each source before it goes to the background.
    const compile = function* (sources: Record<string, string>): Generator<void, Promise<unknown>> {
      const compiling: Promise<void>[] = [];
      for (const [name, source] of Object.entries(sources)) {
        const m = fullscreenMaterial(source, {}, name);
        bakes.push(m);
        compiling.push(compileFullscreen(gl, [m], post.target));
        if (!hurried) yield;
      }
      return Promise.all(compiling);
    };
    const first = yield* compile({ ...BACKDROP_BAKES, 'noise bake': NOISE_BAKE });
    const passes = post.prepare();
    yield;
    const filter = warmFilter(gl, pmrem, () => hurried);
    filter.next();
    yield* until(Promise.all([first, passes]));
    gl.shadowMap.enabled = q.shadowMap > 0;
    health.begin('reflection filter');
    yield* filter;
    health.begin('sky');
    const backdrop = yield* createBackdrop(gl, pmrem, q, () => hurried);
    yield;
    const plating = timed('plating', () => createPlating());
    yield;
    const noise = timed('noise', () => bakeNoise(gl));
    let hangar: Hangar | null = null;
    let moonBakes: Promise<unknown> | null = null;
    let ship: Steps | null = null;
    if (withHangar) {
      health.begin('bay shaders');
      yield;
      const made = timed('hangar', () => createHangar(pmrem, plating, noise.texture, backdrop.environment, models, q));
      hangar = made;
      const sky = backdrop.view();
      const menu: Front = { q, backdrop, post, hangar };
      size(menu);
      gl.setRenderTarget(post.target);
      const compiled = [gl.compileAsync(made.scene, made.camera), gl.compileAsync(sky, made.camera, made.scene)];
      gl.setRenderTarget(null);
      yield;
      // Behind the bay's own, so they keep the driver busy while the bay is finished.
      moonBakes = yield* compile(MOON_BAKES);
      yield* until(Promise.all(compiled));
      health.begin('bay light');
      timed('hangar light', () => made.light(sky));
      yield;
      // The first picture of the bay would otherwise wait for all its shaders at once.
      health.begin('bay first draw');
      const draws = warmScene(gl, made.scene, [made.scene], () => post.target);
      while (!hurried && !advance(gl, draws)) yield;
      if (!hurried) yield* post.warm();
      front = menu;
      yield;
      ship = warmShip(made, post);
      // Files that are late are not waited for here: the rest of the world goes first then.
      while (!hurried && models.ready?.() !== false && !advance(gl, ship)) yield;
      if (hurried) made.open();
    }
    const scene = new THREE.Scene();
    scene.matrixAutoUpdate = false;
    scene.fog = new THREE.FogExp2(0, HAZE_DENSITY);
    scene.fog.color.copy(HAZE_COLOR);
    scene.environment = backdrop.environment;
    scene.environmentIntensity = 0.85;
    health.begin('moon shaders');
    yield* until(moonBakes ?? (yield* compile(MOON_BAKES)));
    health.begin('moon and station');
    // The moon keeps the GPU busy, the station this thread.
    const [moon, station] = yield* together(createMoon(gl, q), createStation(plating));
    yield;
    health.begin('rocks');
    const asteroids = yield* createAsteroids(moon.detail, q);
    yield;
    for (const m of bakes) m.dispose();
    const dust = timed('dust', () => createDust(noise.texture, q));
    const flotsam = timed('flotsam', () => createFlotsam(q));
    const rim = new THREE.DirectionalLight(FILL_COLOR, 1.9);
    rim.position.copy(FILL_DIR);
    const sun = new THREE.DirectionalLight(SUN_COLOR, SUN_INTENSITY);
    if (q.shadowMap > 0) {
      sun.castShadow = true;
      sun.shadow.mapSize.setScalar(q.shadowMap);
      const c = sun.shadow.camera;
      c.left = c.bottom = -SHADOW_HALF; c.right = c.top = SHADOW_HALF; c.near = 1; c.far = 5200;
      sun.shadow.bias = -0.0002; sun.shadow.normalBias = 0.7; sun.shadow.radius = 1.4;
    }
    const fleet = new Fleet(models, q.detail);
    const effects = new Effects(noise.texture, fleet, {
      shake: (x, y, z, s, r) => rig.shake(x, y, z, s, r),
      shock(x, y, z, radius, life, strength) {
        let pick = shocks[0]!;
        for (const s of shocks) if (s.age / s.life > pick.age / pick.life) pick = s;
        Object.assign(pick, { x, y, z, radius, life, strength, age: 0 });
      },
      hurt: (a) => { look.hurt = Math.min(1, look.hurt + a); },
      dazzle: (a) => { dazzle = a; },
    }, q);
    scene.add(backdrop.object, moon.object, station.object, asteroids.object, dust.object, flotsam.object, rim, sun, sun.target, fleet.object, effects.object);
    const made: World = { q, scene, backdrop, moon, station, asteroids, dust, flotsam, sun, fleet, effects, post, plating, noise, hangar, warm: null };
    size(made);
    health.begin('ship models');
    pmrem.dispose();
    made.warm = warmUp(made, ship);
    return made;
  }

  /** The showcased ship, then the bay may show it. */
  function* warmShip(hangar: Hangar, post: Post): Steps {
    health.begin('ship shaders');
    const { cls, team } = showcase;
    yield* uploadTextures(gl, models.textures?.(cls, team) ?? []);
    yield 1;
    const ship = hangar.stage({ cls, team });
    yield 1;
    yield* warmScene(gl, hangar.scene, [ship], () => post.target);
    hangar.open();
  }

  /** What is left of the ship, then everything a match can draw. One share of it runs each frame. */
  function* warmUp(x: World, ship: Steps | null): Steps {
    const start = performance.now();
    while (models.ready && !models.ready() && performance.now() - start < MODEL_PATIENCE) yield 1;
    const target = (): THREE.WebGLRenderTarget => x.post.target;
    if (ship) yield* ship;
    health.begin('match');
    yield* uploadTextures(gl, models.textures?.() ?? []);
    yield* x.fleet.stock();
    yield* warmScene(gl, x.scene, [x.scene], target);
  }

  /** The world, or null while it is still being built. now: finish it in this call. */
  function ready(withHangar: boolean, now: boolean): World | null {
    if (world && !(withHangar && !world.hangar)) return world;
    if (world) drop(world);
    world = null;
    hurried = now || !!options.immediate;
    building ??= assemble(withHangar);
    let step = building.next();
    while (hurried && !step.done) step = building.next();
    if (!step.done) return null;
    building = front = null;
    performance.mark('world built');
    return (world = step.value);
  }

  function warm(x: World): void {
    if (!x.warm || !advance(gl, x.warm)) return;
    x.warm = null;
    health.begin(null);
    performance.mark('match ready');
  }

  function drop(x: World): void {
    x.hangar?.dispose();
    x.backdrop.dispose(); x.moon.dispose(); x.station.dispose(); x.asteroids.dispose(); x.dust.dispose(); x.flotsam.dispose();
    x.sun.dispose(); x.fleet.dispose(); x.effects.dispose(); x.post.dispose(); x.plating.dispose(); x.noise.dispose();
  }

  /** Gives the canvas its size; returns its pixels per CSS pixel. */
  function fit(): number {
    const full = Math.min(devicePixelRatioCap, QUALITY[quality].maxPixelRatio);
    // Resizing the canvas blocks for 50 to 130 ms, so the governor only scales the picture
    // behind it: the last post pass stretches that over the canvas.
    const pw = Math.round(cssW * full);
    const ph = Math.round(cssH * full);
    if (canvas.width !== pw || canvas.height !== ph) gl.setSize(pw, ph, false);
    return full;
  }

  function size(x: Front): void {
    ratio = fit() * governor;
    x.post.setSize(cssW * ratio, cssH * ratio);
    for (const c of [rig.camera, x.hangar?.camera]) if (c) {
      c.aspect = cssW / cssH;
      c.updateProjectionMatrix();
    }
  }
  let devicePixelRatioCap = 1;

  /** Hold the frame rate by trading resolution: quick to drop, slow to climb back. */
  function govern(dt: number): void {
    // Loading stalls say nothing about how the match will run.
    if (options.fixedResolution || !world || world.warm || dt <= 0) return;
    pace.add(dt);
    const { average } = pace;
    const budget = pace.budget((getSettings() as { fpsCap?: number }).fpsCap);
    steady += dt;
    slow = average > budget * 1.115 ? slow + dt : 0;
    smooth = average < budget * 1.03 ? smooth + dt : 0;
    if (slow > 1.2 && governor > world.q.minScale) {
      governor = Math.max(world.q.minScale, governor - 0.12);
      // Climbed too soon last time: wait longer before the next try, so the picture does not pump.
      climbAfter = steady < 12 ? Math.min(200, climbAfter * 2) : 25;
      performance.mark(`governor ${governor.toFixed(2)} at ${average.toFixed(1)} ms`);
      slow = smooth = 0;
      pace.average = budget;
      size(world);
    } else if (smooth > climbAfter && governor < 1) {
      governor = Math.min(1, governor + 0.12);
      smooth = steady = 0;
      performance.mark(`governor ${governor.toFixed(2)} at ${average.toFixed(1)} ms`);
      size(world);
    }
  }

  const onRestored = (): void => {
    // The pictures the ships came with are gone from memory by now, so the page starts over.
    // Not in a match, and once: a driver that keeps failing must not reload for ever.
    if (menuSince === 0 || sessionStorage.getItem('voidstrike.lost')) return;
    sessionStorage.setItem('voidstrike.lost', '1');
    location.reload();
  };
  canvas.addEventListener('webglcontextrestored', onRestored);

  /** The bay if it can be shown now. Whatever goes wrong is reported, and leaves the stand-in. */
  function bay(): Front | null {
    // One bad shader spoils the bay, not the match: the world behind it is still built.
    if (broken && !world && !building) return null;
    try {
      const x = ready(true, false);
      if (health.shaders()) broken = true;
      return x ?? front;
    } catch (e) {
      health.warn(`the menu scene could not be built: ${e instanceof Error ? e.stack ?? e.message : String(e)}`);
      building = front = null;
      broken = true;
      return null;
    }
  }

  function showPlain(dt: number): void {
    if (!plainShown) {
      plainShown = true;
      health.warn(`plain menu shown because ${broken ? 'the bay cannot be drawn' : 'the bay is late'}: ${health.waiting()}`);
    }
    fit();
    gl.info.reset();
    plain!.render(showcase, canvas.width, canvas.height, dt);
  }

  /** Everything between the lights and the canvas, in the order it is made. */
  const stages = (): Stage[] => {
    const x = world ?? front;
    if (!x?.hangar) return [];
    const { hangar, backdrop, post } = x;
    return [{ name: 'sky light', texture: backdrop.environment }, { name: 'bay light', texture: hangar.scene.environment! }, ...post.stages()];
  };

  function inspect(now: number): void {
    if (!bayAt) {
      bayAt = now;
      health.note(`menu shown ${((now - menuSince) / 1000).toFixed(1)} s after it was asked for: ${health.spent()}`);
    }
    if (!checking && checks.length && (checks.length === 2 ? now - bayAt > (world ? 1000 : 4000) : world && !world.warm)) {
      checking = health.inspect(checks.shift()!, stages, () => { broken = true; });
    }
    if (checking?.next().done) checking = null;
  }

  const stopListening = onSettingsChange((s) => {
    if (s.quality === quality) return;
    quality = s.quality;
    governor = 1;
    // Half built: finish it first, so all it holds can be let go.
    if (building) ready(true, true);
    if (world) drop(world);
    world = null;
  });

  /** Vertical angle of one pixel: thin things never get thinner than this. */
  const pixelAngle = (c: THREE.PerspectiveCamera): number => (2 * Math.tan(THREE.MathUtils.degToRad(c.fov) / 2)) / (cssH * ratio);

  function placeShadow(x: World): void {
    if (!x.sun.castShadow) {
      x.sun.position.copy(camera.position).addScaledVector(SUN_DIR, 1000);
      x.sun.target.position.copy(camera.position);
    } else {
      // Ahead of the camera, snapped to whole texels so edges do not crawl.
      camera.getWorldDirection(v).multiplyScalar(SHADOW_HALF * 0.72).add(camera.position);
      right.crossVectors(Math.abs(SUN_DIR.y) < 0.95 ? upv.set(0, 1, 0) : upv.set(1, 0, 0), SUN_DIR).normalize();
      upv.crossVectors(SUN_DIR, right);
      shadowBox.center.copy(v);
      shadowBox.right.copy(right);
      shadowBox.up.copy(upv);
      const texel = (SHADOW_HALF * 2) / x.q.shadowMap;
      const a = Math.round(v.dot(right) / texel) * texel;
      const b = Math.round(v.dot(upv) / texel) * texel;
      const c = v.dot(SUN_DIR);
      v.copy(right).multiplyScalar(a).addScaledVector(upv, b).addScaledVector(SUN_DIR, c);
      x.sun.target.position.copy(v);
      x.sun.position.copy(v).addScaledVector(SUN_DIR, 2600);
    }
    x.sun.target.updateMatrixWorld();
  }

  function sunOnScreen(x: Front): void {
    v.copy(camera.position).addScaledVector(SUN_DIR, 1000);
    w.copy(SUN_DIR).transformDirection(camera.matrixWorldInverse);
    if (w.z > -0.2) { x.post.sunScreen.z = 0; return; }
    v.project(camera);
    const m = Math.max(Math.abs(v.x), Math.abs(v.y));
    x.post.sunScreen.set(v.x * 0.5 + 0.5, v.y * 0.5 + 0.5, 1 - THREE.MathUtils.smoothstep(m, 0.96, 1.02));
  }

  function shockRings(x: Front, dt: number): void {
    const half = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
    shocks.forEach((s, i) => {
      const out = x.post.shocks[i]!;
      s.age += dt;
      const t = s.age / s.life;
      v.set(s.x, s.y, s.z).applyMatrix4(camera.matrixWorldInverse);
      if (t >= 1 || v.z > -2) { out.w = 0; return; }
      const r = (s.radius * (1 - (1 - t) ** 2)) / (-v.z * half * 2);
      const strength = s.strength * (1 - t) ** 1.5 * Math.min(1, (s.radius / -v.z) * 1.4);
      v.applyMatrix4(camera.projectionMatrix);
      out.set(v.x * 0.5 + 0.5, v.y * 0.5 + 0.5, r, strength);
    });
  }

  function draw(x: Front, scene: THREE.Scene, dt: number): void {
    look.time += dt;
    look.hurt = Math.max(0, look.hurt - dt * 2.6);
    dazzle = Math.max(0, dazzle - dt * 0.42);
    // A bright blast first burns out, then the eye has stopped down and recovers.
    look.exposure = dazzle > 0 ? 1 + 1.3 * Math.max(0, dazzle - 0.86) / 0.14 - 0.42 * Math.sin(Math.min(1, (1 - dazzle) * 1.6) * Math.PI) * dazzle : 1;
    x.backdrop.update(dt, Math.max(0.8, ratio));
    sunOnScreen(x);
    shockRings(x, dt);
    gl.info.reset();
    x.post.render(scene, camera, look);
  }

  // A bay that cannot be built never warms the world either: waiting would gain nothing.
  const matchReady = (): boolean => (world ? !world.warm : broken && !building);

  return {
    gl,
    get scale() {
      return ratio;
    },
    get scene() {
      return world?.scene ?? null;
    },
    get matchReady() {
      return matchReady();
    },
    prepareMatch() {
      hurry(() => {
        bay();
        if (world) warm(world);
      }, matchReady);
    },
    get menuProgress() {
      return bayAt || plainShown ? 1 : Math.min(0.99, health.finished / BAY_STEPS);
    },
    renderMatch(frame: FrameResult, localShipId, dtSec) {
      const x = ready(false, true)!;
      menuSince = 0;
      govern(dtSec);
      const { state, events } = frame;
      if (state.tick < lastTick - 120) {
        x.effects.reset();
        rig.reset();
      }
      lastTick = state.tick;
      x.fleet.sync(state, dtSec);
      x.effects.consume(events, localShipId);
      rig.update(state, localShipId, dtSec);
      camera = rig.camera;
      const photo = options.cameraOverride?.(camera, dtSec) ?? false;
      if (photo) camera.updateMatrixWorld(true);
      const px = pixelAngle(camera);
      x.effects.update(state, dtSec, camera, px);
      x.moon.update(camera);
      placeShadow(x);
      x.asteroids.update(camera, look.time, px, x.sun.castShadow ? shadowBox : null);
      x.station.update(look.time);
      x.dust.update(camera, rig.velocity, px);
      x.flotsam.update(camera, look.time);
      look.speed = photo ? 0 : rig.rush;
      look.fade = photo ? 0 : rig.dead;
      warm(x);
      draw(x, x.scene, dtSec);
    },
    renderMenu(choice: Showcase, dtSec) {
      showcase = choice;
      const now = performance.now();
      menuSince ||= now;
      const x = bay();
      if (broken || !x?.hangar) {
        if (world) warm(world);
        // Asked for ahead of time, so it can compile in the background.
        if (broken || now - menuSince > BAY_PATIENCE / 2) plain ??= createPlainMenu(gl, models);
        if (broken || now - menuSince > BAY_PATIENCE) showPlain(dtSec);
        return;
      }
      govern(dtSec);
      x.hangar.update(showcase, dtSec);
      camera = x.hangar.camera;
      look.speed = look.fade = look.hurt = 0;
      if (world) warm(world);
      draw(x, x.hangar.scene, dtSec);
      inspect(now);
    },
    project(p) {
      v.set(p[0], p[1], p[2]).applyMatrix4(camera.matrixWorldInverse);
      const behind = v.z >= 0;
      v.applyMatrix4(camera.projectionMatrix);
      return { x: (v.x * 0.5 + 0.5) * cssW, y: (0.5 - v.y * 0.5) * cssH, behind };
    },
    diagnostics() {
      return { ...health.report(), quality, scale: ratio, canvas: [canvas.width, canvas.height], frameMs: pace.average, budgetMs: pace.budget((getSettings() as { fpsCap?: number }).fpsCap), menu: broken ? 'plain, bay broken' : bayAt ? 'bay' : plainShown ? 'plain, bay late' : 'waiting' };
    },
    resize(width, height, pixelRatio) {
      cssW = Math.max(1, width);
      cssH = Math.max(1, height);
      devicePixelRatioCap = pixelRatio;
      pace.forget();
      const x = world ?? front;
      if (x) size(x);
    },
    dispose() {
      stopListening();
      canvas.removeEventListener('webglcontextrestored', onRestored);
      health.dispose();
      plain?.dispose();
      if (world) drop(world);
      world = null;
      gl.dispose();
    },
  };
}
