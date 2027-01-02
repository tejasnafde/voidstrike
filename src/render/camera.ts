import * as THREE from 'three';
import type { ShipClassId, ShipState, WorldState } from '../shared/types';
import { clampCameraSegment } from './cameraClamp';
import { SHIP_SIZE } from './fleet';
import { moonSurfaceRadius, WORLD } from './worldMap';

const FOV = 66;
const SPECTATE_SECONDS = 11;

/** Smooth 1D noise for shake, -1..1. */
function wobble(t: number, seed: number): number {
  return (Math.sin(t * 1.0 + seed) + Math.sin(t * 2.3 + seed * 1.7) * 0.6 + Math.sin(t * 4.1 + seed * 2.9) * 0.35) / 1.95;
}
const ease = (rate: number, dt: number): number => 1 - Math.exp(-rate * dt);

/** Slides the picture, so what the camera looks at stands in the middle of the part the menu leaves free (0..1 of the width, and of the height for top). */
export function lookBeside(camera: THREE.PerspectiveCamera, clearLeft: number, clearRight = 0, clearTop = 0): void {
  const { aspect } = camera;
  camera.setViewOffset(aspect, 1, (-aspect * (clearLeft - clearRight)) / 2, -clearTop / 2, aspect, 1);
}

/**
 * Opens the lens until a ship fits the part the menu leaves free, then looks beside. The ship is measured as a
 * ball round its middle, so the lens does not breathe while the camera goes round.
 */
export function fitBeside(camera: THREE.PerspectiveCamera, cls: ShipClassId, fov: readonly [min: number, max: number], clearLeft: number, clearRight: number, clearTop: number): void {
  const { shell, length } = SHIP_SIZE[cls];
  const ball = Math.max(shell.x * 0.9, length / 2);
  const away = camera.position.length();
  const wide = ball / Math.sqrt(away * away - ball * ball);
  const open = 1.06 * Math.max(wide / (camera.aspect * Math.max(0.15, 1 - clearLeft - clearRight)), 4 / away / (1 - clearTop));
  camera.fov = THREE.MathUtils.clamp(THREE.MathUtils.radToDeg(Math.atan(open)) * 2, ...(fov as [number, number]));
  lookBeside(camera, clearLeft, clearRight, clearTop);
}

/**
 * Chase camera. The view turns a beat after the ship does, so the ship swings
 * across the frame in a turn and you feel its nose lead; speed pulls the camera
 * back and opens the lens.
 */
export class CameraRig {
  readonly camera = new THREE.PerspectiveCamera(FOV, 1.6, 0.5, 130000);
  /** Velocity of the viewpoint, for the dust streaks. */
  readonly velocity = new THREE.Vector3();
  /** 0..1, drives the speed smear. */
  rush = 0;
  /** 0..1 while the local pilot is dead. */
  dead = 0;
  private readonly look = new THREE.Quaternion();
  private readonly shipQ = new THREE.Quaternion();
  private readonly pos = new THREE.Vector3();
  private readonly base = new THREE.Vector3();
  private readonly last = new THREE.Vector3();
  private readonly a = new THREE.Vector3();
  private readonly b = new THREE.Vector3();
  private readonly nose = new THREE.Vector3();
  private readonly m = new THREE.Matrix4();
  private readonly shakeQ = new THREE.Quaternion();
  private readonly e = new THREE.Euler();
  private readonly up = new THREE.Vector3(0, 1, 0);
  private mode: 'none' | 'chase' | 'death' | 'spectate' = 'none';
  private following = -1;
  private pull = 0;
  private camFrac = 1;
  private kick = 0;
  private boost = 0;
  private trauma = 0;
  private speed = 0;
  private time = 0;
  private deathAt = 0;
  private spectateFor = 0;
  private readonly wreck = new THREE.Vector3();
  private readonly wreckVel = new THREE.Vector3();

  /** Blast at a point: strength 0..1 there, fading to nothing at reach. */
  shake(x: number, y: number, z: number, strength: number, reach: number): void {
    const d = this.base.distanceTo(this.a.set(x, y, z));
    const f = Math.max(0, 1 - d / reach);
    this.trauma = Math.min(1, this.trauma + strength * f * f);
  }

  update(state: WorldState, localId: number | null, dt: number): void {
    this.time += dt;
    let ship: ShipState | null = null;
    if (localId !== null) for (const s of state.ships) if (s.id === localId) ship = s;
    if (ship?.alive) this.chase(ship, dt);
    else if (ship) this.death(ship, dt);
    else this.spectate(state, dt);

    this.dead += ((ship && !ship.alive ? 1 : 0) - this.dead) * ease(ship?.alive ? 6 : 1.4, dt);
    this.finish(dt);
  }

  /** Turn the view after the ship. An evade spins rot through a full circle, so then only the nose counts. */
  private follow(s: ShipState, rate: number, dt: number): void {
    if ((s.evadeTime ?? 0) > 0) {
      this.nose.set(0, 0, -1).applyQuaternion(this.look);
      this.b.set(0, 0, -1).applyQuaternion(this.shipQ);
      this.shipQ.setFromUnitVectors(this.nose, this.b).multiply(this.look);
    }
    this.look.slerp(this.shipQ, ease(rate, dt));
  }

  private cut(): void {
    this.last.set(Infinity, 0, 0);
    this.camFrac = 1;
  }

  private chase(s: ShipState, dt: number): void {
    const length = SHIP_SIZE[s.cls].length * (s.scale ?? 1);
    this.shipQ.set(s.rot[0], s.rot[1], s.rot[2], s.rot[3]);
    const speed = Math.hypot(s.vel[0], s.vel[1], s.vel[2]);
    this.a.set(s.pos[0], s.pos[1], s.pos[2]);
    if (this.mode !== 'chase' || this.following !== s.id || this.a.distanceTo(this.wreck) > 600) {
      // Respawn or first frame: start wide and settle in.
      this.mode = 'chase';
      this.following = s.id;
      this.look.copy(this.shipQ);
      this.speed = speed;
      this.pull = 1.6;
      this.cut();
    }
    this.wreck.copy(this.a);
    // The lag is turn rate over this: at full stick the nose must stay in the frame.
    this.follow(s, 11.4, dt);

    const accel = dt > 0 ? (speed - this.speed) / dt : 0;
    this.speed += (speed - this.speed) * ease(9, dt);
    this.boost += ((s.boosting ? 1 : 0) - this.boost) * ease(s.boosting ? 7 : 2.4, dt);
    const wantPull = this.boost * 0.42 + THREE.MathUtils.clamp(accel / 900, -0.16, 0.3) + speed / 1500;
    this.pull += (wantPull - this.pull) * ease(3.2, dt);

    const back = length * (1.38 + this.pull) + 4.5;
    const high = length * 0.27 + 1.5;
    this.b.set(0, high, back).applyQuaternion(this.look);
    this.pos.copy(this.a).add(this.b);
    const clear = clampCameraSegment(this.a, this.pos);
    // Pull in immediately so the camera never enters a wall; ease back out in open space.
    if (clear < this.camFrac) this.camFrac = clear;
    else this.camFrac += (clear - this.camFrac) * ease(8, dt);
    if (this.camFrac < 1) this.pos.copy(this.a).addScaledVector(this.b, this.camFrac);
    this.camera.quaternion.copy(this.look);
    // Aim a little above the ship so the crosshair has clear sky.
    this.camera.rotateX(-0.035);

    const wantFov = FOV + this.boost * 15 + Math.min(5, speed / 60);
    this.kick += (wantFov - this.kick) * ease(s.boosting ? 6 : 3, dt);
    if (this.kick < 20) this.kick = wantFov;
    this.rush = Math.max(0, Math.min(1, this.boost * 0.85 + (speed - 180) / 900));
    if (s.boosting) this.trauma = Math.max(this.trauma, 0.20);
  }

  private death(s: ShipState, dt: number): void {
    if (this.mode !== 'death') {
      this.mode = 'death';
      this.following = s.id;
      this.deathAt = this.time;
      this.wreck.set(s.pos[0], s.pos[1], s.pos[2]);
      this.wreckVel.set(s.vel[0], s.vel[1], s.vel[2]).multiplyScalar(0.45);
      this.wreckVel.clampLength(0, 90);
      this.boost = 0;
    }
    const t = this.time - this.deathAt;
    this.wreckVel.multiplyScalar(Math.exp(-0.9 * dt));
    this.wreck.addScaledVector(this.wreckVel, dt);
    // Drift back from the fireball in an arc, still watching it.
    const r = 34 + 62 * (1 - Math.exp(-t * 0.8));
    const a = t * 0.16;
    this.b.set(Math.sin(a) * r, r * 0.26 + t * 2, Math.cos(a) * r).applyQuaternion(this.look);
    this.a.copy(this.wreck).add(this.b);
    const clear = clampCameraSegment(this.wreck, this.a);
    if (clear < 1) this.a.copy(this.wreck).addScaledVector(this.b, clear);
    this.pos.lerp(this.a, ease(2.6, dt));
    this.m.lookAt(this.pos, this.wreck, this.b.set(0, 1, 0).applyQuaternion(this.look));
    this.shipQ.setFromRotationMatrix(this.m);
    this.camera.quaternion.slerp(this.shipQ, ease(5, dt));
    this.kick += (54 - this.kick) * ease(1.6, dt);
    this.rush *= Math.exp(-4 * dt);
  }

  private spectate(state: WorldState, dt: number): void {
    this.spectateFor -= dt;
    let target: ShipState | null = null;
    for (const s of state.ships) if (s.id === this.following && s.alive) target = s;
    if (this.mode !== 'spectate' || !target || this.spectateFor <= 0) {
      // Cut to whoever is closest to an enemy.
      let best = Infinity;
      let pick: ShipState | null = null;
      for (const s of state.ships) {
        if (!s.alive || (s.id === this.following && state.ships.length > 1)) continue;
        for (const o of state.ships) {
          if (!o.alive || o.team === s.team) continue;
          const d = Math.hypot(s.pos[0] - o.pos[0], s.pos[1] - o.pos[1], s.pos[2] - o.pos[2]) + 400 * Math.random();
          if (d < best) { best = d; pick = s; }
        }
        pick ??= s;
      }
      target = pick ?? target;
      this.spectateFor = SPECTATE_SECONDS;
      this.mode = 'spectate';
      this.following = target?.id ?? -1;
      if (target) this.shipQ.set(target.rot[0], target.rot[1], target.rot[2], target.rot[3]);
      this.look.copy(this.shipQ);
      this.cut();
    }
    this.kick += (50 - this.kick) * (this.kick < 20 ? 1 : ease(2, dt));
    this.rush = 0;
    if (!target) {
      // Nobody flying: a slow turn around the station.
      const a = this.time * 0.02;
      this.pos.set(Math.sin(a) * 2300, 620, Math.cos(a) * 2300);
      this.m.lookAt(this.pos, this.a.set(0, 0, 0), this.up);
      this.camera.quaternion.setFromRotationMatrix(this.m);
      return;
    }
    const length = SHIP_SIZE[target.cls].length * (target.scale ?? 1);
    this.shipQ.set(target.rot[0], target.rot[1], target.rot[2], target.rot[3]);
    this.follow(target, 1.5, dt);
    const t = SPECTATE_SECONDS - this.spectateFor;
    this.b.set(Math.sin(0.7 + t * 0.09) * length * 2.7, length * (0.55 + t * 0.03), Math.cos(0.7 + t * 0.09) * length * 2.7).applyQuaternion(this.look);
    this.a.set(target.pos[0], target.pos[1], target.pos[2]);
    this.pos.copy(this.a).add(this.b);
    const clear = clampCameraSegment(this.a, this.pos);
    if (clear < 1) this.pos.copy(this.a).addScaledVector(this.b, clear);
    this.b.set(target.vel[0], target.vel[1], target.vel[2]).multiplyScalar(0.05);
    this.m.lookAt(this.pos, this.a.add(this.b), this.b.set(0, 1, 0).applyQuaternion(this.look));
    this.camera.quaternion.setFromRotationMatrix(this.m);
  }

  /** Terrain, shake, lens, and the matrices the other modules read. */
  private finish(dt: number): void {
    const c = WORLD.moon.center;
    const ground = moonSurfaceRadius(this.pos.x, this.pos.y, this.pos.z) + 5;
    this.a.set(this.pos.x - c[0], this.pos.y - c[1], this.pos.z - c[2]);
    const alt = this.a.length();
    if (alt < ground) this.pos.addScaledVector(this.a.normalize(), ground - alt);

    if (dt > 0 && Number.isFinite(this.last.x)) this.velocity.subVectors(this.pos, this.last).divideScalar(dt);
    else this.velocity.set(0, 0, 0);
    this.last.copy(this.pos);
    this.base.copy(this.pos);

    this.trauma = Math.max(0, this.trauma - dt * 1.35);
    const s = this.trauma * this.trauma;
    const t = this.time * 31;
    this.camera.position.copy(this.pos);
    if (s > 0.0005) {
      this.shakeQ.setFromEuler(this.e.set(wobble(t, 1) * s * 0.055, wobble(t, 7) * s * 0.055, wobble(t, 13) * s * 0.09));
      this.camera.quaternion.multiply(this.shakeQ);
      this.camera.position.add(this.a.set(wobble(t, 19), wobble(t, 23), 0).multiplyScalar(s * 0.9).applyQuaternion(this.camera.quaternion));
    }
    this.apply(this.kick);
  }

  apply(fov: number): void {
    const cam = this.camera;
    if (Math.abs(cam.fov - fov) > 0.001) {
      cam.fov = fov;
      cam.updateProjectionMatrix();
    }
    cam.updateMatrixWorld(true);
  }

  reset(): void {
    this.mode = 'none';
    this.camFrac = 1;
    this.trauma = 0;
    this.kick = 0;
    this.boost = 0;
    this.dead = 0;
  }
}
