import * as THREE from 'three';
import { DEFAULT_SETTINGS, saveSettings, type Settings } from '../../shared/settings';
import type { ShipClassId, Team } from '../../shared/types';
import { createRenderer } from '..';
import { buildCapitalModel, buildShipModel, preloadShipModels } from '../ships';
import { FakeBattle, moonPoint } from './battle';
import { placeholderModels } from './placeholders';
import { SimMatch, findFlares } from './simMatch';

const params = new URLSearchParams(location.search);
const canvas = document.getElementById('view') as HTMLCanvasElement;
const panel = document.getElementById('keys') as HTMLElement;
const status = document.getElementById('status') as HTMLElement;

// Real models as soon as they exist; stand-ins while the stub has no hardpoints.
const probe = buildCapitalModel(0, [{ id: 1, kind: 'turret', localPos: [0, 0, 0], hp: 1, hpMax: 1, alive: true }]);
const ready = probe.hardpoints.size > 0 && params.get('models') !== 'placeholder';
probe.dispose();

interface Spot { name: string; pos: [number, number, number]; at: [number, number, number]; fov: number; drift: [number, number, number] }
const ground = (u: number, v: number, alt: number): [number, number, number] => moonPoint(u, v, alt, new THREE.Vector3()).toArray();
const canyonU = (v: number): number => -150 + 480 * Math.cos(v / 1050);
/** Fixed cameras for judging the scenery. Each drifts slowly, for parallax. */
const SPOTS: Spot[] = [
  { name: 'Helios flagship and the giant', pos: [560, -120, -2560], at: [-150, 90, -1950], fov: 58, drift: [-6, 3, 4] },
  { name: 'Umbra flagship, engines', pos: [-640, 170, 1770], at: [0, 20, 2130], fov: 52, drift: [5, 1, -5] },
  { name: 'The ring from outside', pos: [1500, 900, -2100], at: [-150, -120, 0], fov: 56, drift: [-8, 0, 8] },
  { name: 'Ring close up', pos: [1010, 830, -330], at: [500, 1290, 0], fov: 62, drift: [-6, 5, 2] },
  { name: 'Inside the tunnel', pos: [-900, 1072, 0], at: [-1080, 890, 0], fov: 76, drift: [-10, -9, 0] },
  { name: 'Hub bore', pos: [0, 12, -620], at: [0, 0, 0], fov: 50, drift: [0, 0, 14] },
  { name: 'Asteroid stream', pos: [-2050, 260, -900], at: [-3000, 300, 300], fov: 58, drift: [-9, 0, 6] },
  { name: 'Canyon', pos: ground(canyonU(-1150) + 20, -1150, 85), at: ground(canyonU(-350), -350, 130), fov: 68, drift: [1, 0, 5] },
  { name: 'Moon horizon', pos: [1500, -2150, 2300], at: [-1500, -2640, -900], fov: 50, drift: [-10, 0, -10] },
  { name: 'Helios hangar mouth', pos: [95, 14, -1720], at: [40, 0, -2100], fov: 50, drift: [1, 0, 1] },
];

type View = 'chase' | 'spectate' | 'photo' | 'hangar';
let view: View = (params.get('view') as View | null) ?? 'chase';
let spot = Number(params.get('spot') ?? 0);
let spotTime = 0;
let paused = false;
let cls: ShipClassId = 'fighter';
let team: Team = 0;
let quality: Settings['quality'] = (params.get('quality') as Settings['quality'] | null) ?? DEFAULT_SETTINGS.quality;
saveSettings({ quality });

const custom: { on: boolean; pos: THREE.Vector3; at: THREE.Vector3; fov: number } = { on: false, pos: new THREE.Vector3(), at: new THREE.Vector3(), fov: 55 };
const up = new THREE.Vector3(0, 1, 0);
const renderer = createRenderer(canvas, {
  models: ready ? { ship: buildShipModel, capital: buildCapitalModel } : placeholderModels(),
  fixedResolution: params.has('fixed'),
  immediate: true,
  cameraOverride(camera, dt) {
    if (burst && burst.view !== 'chaser') {
      const near = burst.view === 'near';
      const f = match!.state.projectiles.filter((p) => p.kind === 'flare' && p.ownerId === burst.shipId);
      if (f[0]) burst.at.fromArray(f[0].pos).lerp(new THREE.Vector3().fromArray(f[1]?.pos ?? f[0].pos), 0.5);
      camera.position.copy(burst.at).add(new THREE.Vector3(0.75, 0.3, 0.6).setLength(near ? 230 : 1000));
      camera.up.copy(up);
      camera.lookAt(burst.at);
      camera.fov = 55;
      camera.updateProjectionMatrix();
      return true;
    }
    if (view !== 'photo') return false;
    spotTime += dt;
    if (custom.on) {
      camera.position.copy(custom.pos);
      camera.up.copy(up);
      camera.lookAt(custom.at);
      camera.fov = custom.fov;
    } else {
      const s = SPOTS[spot]!;
      const k = Math.sin(spotTime * 0.08) * 12;
      camera.position.set(s.pos[0] + s.drift[0] * k, s.pos[1] + s.drift[1] * k, s.pos[2] + s.drift[2] * k);
      camera.up.copy(up);
      camera.lookAt(s.at[0], s.at[1], s.at[2]);
      camera.fov = s.fov;
    }
    camera.updateProjectionMatrix();
    return true;
  },
});
// ?real: the model files of the game, which take the place of the code-built ships once loaded.
if (params.has('real')) void preloadShipModels(renderer.gl);
/**
 * ?flares=near|far|chaser&age=0.9: a burst that fools a missile in a real bots match, seen from 230 m, from 1000 m
 * or by the pilot who fired. Flies up to that many seconds after it and stops; body[data-ok] is set then.
 */
const burst = params.has('flares') ? { view: params.get('flares'), at: new THREE.Vector3(), ...findFlares(Number(params.get('seed') ?? 7)) } : null;
let battle = new FakeBattle();
/** A real bots-only match, when it is the one on screen. The effect keys only drive the scripted battle. */
let match: SimMatch | null = burst ? burst.match : params.has('sim') ? new SimMatch() : null;
let follow = burst?.shooterId ?? 0;

/** Whichever flagship the current view can see. */
const nearCapital = (): number => (view === 'photo' && spot === 1 ? 1 : 0);

const KEYS: [key: string, label: string, run: () => void][] = [
  ['1', 'Laser on shield', () => battle.shieldHit()],
  ['2', 'Laser on hull', () => battle.hullHit()],
  ['3', 'Destroy target', () => battle.explodeTarget()],
  ['4', 'Fire missile', () => battle.missile()],
  ['5', 'Flak burst', () => battle.flakBurst()],
  ['6', 'Destroy a hardpoint', () => battle.hardpoint(nearCapital())],
  ['7', 'Destroy the flagship', () => battle.capital(nearCapital())],
  ['8', 'Flagship shield hit', () => battle.capitalHit(nearCapital())],
  ['T', 'Open the reactor', () => battle.openReactor(nearCapital())],
  ['B', 'Target is a boss, other side', () => battle.boss()],
  ['9', 'Shot hits rock', () => battle.impact()],
  ['0', 'You die', () => battle.dieNow()],
  ['Q', 'Evade left', () => battle.evade(-1)],
  ['E', 'Evade right', () => battle.evade(1)],
  ['Shift', 'Boost (hold)', () => { battle.boost = true; }],
  ['X', 'Take damage', () => battle.hurtMe()],
  ['Z', 'Cripple, repair', () => battle.cripple()],
  ['C', 'Next view: chase, spectate, scenery, hangar', () => { const all: View[] = ['chase', 'spectate', 'photo', 'hangar']; view = all[(all.indexOf(view) + 1) % 4]!; spotTime = 0; }],
  ['M', 'Scripted battle, real bots match', () => { match = match ? null : new SimMatch(); follow = 0; }],
  ['N', 'Next scenery, hangar ship or bot', () => {
    if (view === 'hangar') { const all: ShipClassId[] = ['interceptor', 'fighter', 'bomber']; const i = all.indexOf(cls); cls = all[(i + 1) % 3]!; if (i === 2) team = team === 0 ? 1 : 0; }
    else if (view === 'chase') follow = (follow + 1) % 10;
    else { view = 'photo'; spot = (spot + 1) % SPOTS.length; spotTime = 0; }
  }],
  ['F', 'Guns on, off', () => { battle.autoFire = !battle.autoFire; }],
  ['G', 'Quality tier', () => { const all: Settings['quality'][] = ['low', 'medium', 'high']; quality = all[(all.indexOf(quality) + 1) % 3]!; saveSettings({ quality }); }],
  ['P', 'Pause', () => { paused = !paused; }],
  ['R', 'Restart', () => { if (match) { match = new SimMatch(match.seed + 1); return; } battle.revive(); battle = new FakeBattle(); }],
  ['H', 'Hide this list', () => { document.body.classList.toggle('bare'); }],
];
for (const [key, label, run] of KEYS) {
  const b = document.createElement('button');
  const k = document.createElement('kbd');
  k.textContent = key;
  b.append(k, label);
  if (key === 'Shift') {
    b.addEventListener('pointerdown', run);
    for (const e of ['pointerup', 'pointerleave']) b.addEventListener(e, () => { battle.boost = false; });
  } else b.addEventListener('click', () => { run(); b.blur(); });
  panel.append(b);
}
addEventListener('keydown', (e) => {
  if (e.repeat || e.metaKey || e.ctrlKey) return;
  const hit = KEYS.find(([k]) => k.toLowerCase() === e.key.toLowerCase());
  if (hit) hit[2]();
});
addEventListener('keyup', (e) => { if (e.key === 'Shift') battle.boost = false; });

function resize(): void {
  renderer.resize(innerWidth, innerHeight, Math.min(devicePixelRatio, 2));
}
addEventListener('resize', resize);
resize();

function step(dt: number): void {
  if (view === 'hangar') { renderer.renderMenu({ cls, team }, dt); return; }
  const source = match ?? battle;
  source.step(dt);
  renderer.renderMatch(source.frame(), view === 'spectate' ? null : follow, dt);
}

let last = performance.now();
let ms = 16;
let shown = 0;
function loop(now: number): void {
  const dt = Math.min((now - last) / 1000, 0.1);
  last = now;
  ms += (dt * 1000 - ms) * 0.05;
  if (burst && !paused) {
    step(1 / 20);
    if (match!.state.tick >= burst.tick + 60 * Number(params.get('age') ?? 0.9)) {
      paused = true;
      document.body.dataset.ok = '1';
    }
  } else step(paused ? 0 : dt);
  if (now - shown > 400) {
    shown = now;
    const name = view === 'photo' ? SPOTS[spot]!.name : view === 'hangar' ? 'Hangar' : view === 'chase' ? 'Chase camera' : 'Spectate';
    const i = renderer.gl.info.render;
    const who = match ? `Bots match, ${match.state.phase} ${match.state.score.join(' : ')}   ` : '';
    status.textContent = `${who}${name}   ${(1000 / ms).toFixed(0)} fps   ${quality} x${renderer.scale.toFixed(2)}   ${i.calls} draws   ${(i.triangles / 1e6).toFixed(2)}M tris${ready ? '' : '   stand-in ships'}`;
  }
  requestAnimationFrame(loop);
}
// ?manual hands the clock to a test script through window.dev.
if (params.has('manual')) document.body.classList.add('bare');
else requestAnimationFrame(loop);

const dev = {
  step,
  /** Run several fixed frames; draws every one, so pools and cameras evolve as in play. */
  run(frames: number, dt = 1 / 60) { for (let i = 0; i < frames; i++) step(dt); },
  battle: () => battle,
  match: () => match,
  /** Which ship the chase camera rides with. */
  follow(id: number) { follow = id; view = 'chase'; },
  view(v: View, s = 0) { view = v; spot = s; spotTime = 0; custom.on = false; },
  camera(pos: number[], at: number[], fov = 55) { view = 'photo'; custom.on = true; custom.pos.fromArray(pos); custom.at.fromArray(at); custom.fov = fov; },
  showcase(c: ShipClassId, t: Team) { view = 'hangar'; cls = c; team = t; },
  renderer,
};
export type Dev = typeof dev;
(window as unknown as { dev: Dev }).dev = dev;
