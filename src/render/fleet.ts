import * as THREE from 'three';
import type { CapitalState, HardpointState, ShipClassId, ShipState, Team, WorldState } from '../shared/types';
import type { CapitalModel, ShipModel } from './ships';
import { WORLD } from './worldMap';
import { newTrail, type TrailState } from './vfx/ribbons';

export interface ModelBuilders {
  ship(cls: ShipClassId, team: Team): ShipModel;
  capital(team: Team, hardpoints: readonly HardpointState[]): CapitalModel;
}

/** Shield shell half-sizes and chase distances by class. */
export const SHIP_SIZE: Record<ShipClassId, { shell: THREE.Vector3; length: number }> = {
  interceptor: { shell: new THREE.Vector3(8, 4.2, 9), length: 13 },
  fighter: { shell: new THREE.Vector3(9.5, 4.8, 11), length: 16 },
  bomber: { shell: new THREE.Vector3(13, 6.4, 15), length: 23 },
};

export class ShipView {
  readonly root = new THREE.Group();
  readonly trails: TrailState[];
  readonly tips: [TrailState, TrailState] = [newTrail(), newTrail()];
  readonly smoke = newTrail();
  readonly velocity = new THREE.Vector3();
  evadeLeft = 0;
  boosting = false;
  /** 0 cruising .. 1 boosting, eased, for the exhaust. */
  burn = 0;
  hullFrac = 1;
  throttle = 0;
  /** Countdown to the next damage spark burst. */
  sparkIn = 0;

  constructor(readonly cls: ShipClassId, readonly team: Team, readonly model: ShipModel) {
    this.root.add(model.root);
    this.trails = model.engines.slice(0, 4).map(newTrail);
  }

  /** Stop trails so the next frame starts fresh ones. */
  cut(): void {
    for (const t of this.trails) t.active = false;
    this.tips[0].active = this.tips[1].active = this.smoke.active = false;
    this.evadeLeft = this.burn = 0;
    this.sparkIn = 0;
  }
}

export class CapitalView {
  readonly root = new THREE.Group();
  readonly alive = new Map<number, boolean>();
  hullFrac = 1;
  /** True once the hull has broken and the halves have replaced the model. */
  broken = false;
  /** Frames left to draw the unbroken halves instead, so their shaders compile at load. */
  warm = 2;
  halves: { root: THREE.Object3D; plane: THREE.Plane; drift: THREE.Vector3; axis: THREE.Vector3; rate: number }[] = [];

  constructor(readonly id: number, readonly team: Team, readonly model: CapitalModel) {
    this.root.add(model.root);
  }
}

function shadows(o: THREE.Object3D): void {
  o.traverse((c) => {
    const m = c as THREE.Mesh;
    if (!m.isMesh) return;
    const mat = Array.isArray(m.material) ? m.material[0]! : m.material;
    const solid = !mat.transparent && !(mat as THREE.ShaderMaterial).isShaderMaterial;
    m.castShadow = m.receiveShadow = solid;
  });
}

/** Scene objects for ships and capital ships, kept in step with the world state. */
export class Fleet {
  readonly object = new THREE.Group();
  readonly ships = new Map<number, ShipView>();
  readonly capitals = new Map<number, CapitalView>();
  private readonly spare: ShipView[] = [];

  constructor(private readonly build: ModelBuilders) {}

  private take(s: ShipState): ShipView {
    const i = this.spare.findIndex((v) => v.cls === s.cls && v.team === s.team);
    if (i >= 0) return this.spare.splice(i, 1)[0]!;
    const view = new ShipView(s.cls, s.team, this.build.ship(s.cls, s.team));
    shadows(view.root);
    this.object.add(view.root);
    return view;
  }

  sync(state: WorldState, dt: number): void {
    for (const s of state.ships) {
      let v = this.ships.get(s.id);
      if (!v || v.cls !== s.cls || v.team !== s.team) {
        if (v) this.release(v);
        v = this.take(s);
        this.ships.set(s.id, v);
      }
      if (s.alive !== v.root.visible) {
        v.root.visible = s.alive;
        v.cut();
      }
      v.root.position.set(s.pos[0], s.pos[1], s.pos[2]);
      v.root.quaternion.set(s.rot[0], s.rot[1], s.rot[2], s.rot[3]);
      v.velocity.set(s.vel[0], s.vel[1], s.vel[2]);
      v.throttle = s.throttle;
      v.hullFrac = s.hull / s.hullMax;
      if (s.alive) v.model.update(dt, { throttle: s.throttle, boosting: s.boosting, hullFrac: v.hullFrac });
    }
    for (const [id, v] of this.ships) {
      let found = false;
      for (const s of state.ships) if (s.id === id) { found = true; break; }
      if (!found) {
        this.ships.delete(id);
        this.release(v);
      }
    }
    for (const c of state.capitals) this.syncCapital(c, dt);
    for (const [id, v] of this.capitals) {
      let found = false;
      for (const c of state.capitals) if (c.id === id) { found = true; break; }
      if (!found) this.dropCapital(id, v);
    }
  }

  private syncCapital(c: CapitalState, dt: number): void {
    let v = this.capitals.get(c.id);
    // A living ship in the state after a wreck here means a new match: rebuild.
    if (v && (v.team !== c.team || (c.alive && v.broken))) {
      this.dropCapital(c.id, v);
      v = undefined;
    }
    if (!v) {
      v = new CapitalView(c.id, c.team, this.build.capital(c.team, c.hardpoints));
      shadows(v.root);
      this.object.add(v.root);
      this.capitals.set(c.id, v);
      this.makeHalves(v);
    }
    v.root.position.set(c.pos[0], c.pos[1], c.pos[2]);
    v.root.quaternion.set(c.rot[0], c.rot[1], c.rot[2], c.rot[3]);
    v.hullFrac = c.alive ? c.hull / c.hullMax : 0;
    for (const h of c.hardpoints) {
      if (v.alive.get(h.id) === h.alive) continue;
      v.alive.set(h.id, h.alive);
      const o = v.model.hardpoints.get(h.id);
      if (o) o.visible = h.alive;
    }
    v.model.update(dt, { hullFrac: v.hullFrac, shielded: c.shielded && c.alive });
    if (v.warm > 0) {
      v.warm--;
      // Closed up, the two halves look exactly like the whole ship.
      for (const h of v.halves) {
        h.root.position.copy(v.root.position);
        h.root.quaternion.copy(v.root.quaternion);
      }
      this.moveHalves(v, 0);
    } else if (v.broken) this.moveHalves(v, dt);
    v.root.visible = !v.broken && v.warm === 0;
    for (const h of v.halves) h.root.visible = !v.root.visible;
  }

  /** Swap the model for its halves, as damaged as the model is now, and let them drift apart. */
  breakCapital(v: CapitalView): void {
    if (v.broken) return;
    v.broken = true;
    const lost = new Set<string>();
    for (const [id, o] of v.model.hardpoints) if (v.alive.get(id) === false) lost.add(o.uuid);
    for (const h of v.halves) {
      h.root.position.copy(v.root.position);
      h.root.quaternion.copy(v.root.quaternion);
      h.root.traverse((o) => { if (lost.has(o.userData.source as string)) o.visible = false; });
    }
    this.moveHalves(v, 0);
  }

  /** Two copies of the model, each clipped to its side of the break. */
  private makeHalves(v: CapitalView): void {
    for (const o of v.model.hardpoints.values()) o.userData.source = o.uuid;
    v.halves = [-1, 1].map((side) => {
      const plane = new THREE.Plane();
      const copy = v.model.root.clone(true);
      const swapped = new Map<THREE.Material, THREE.Material>();
      copy.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        const src = m.material as THREE.Material;
        // Glowing gas and engine plumes die with the ship.
        if (src.transparent) { m.visible = false; return; }
        let mat = swapped.get(src);
        if (!mat) {
          mat = src.clone();
          mat.onBeforeCompile = src.onBeforeCompile;
          mat.customProgramCacheKey = src.customProgramCacheKey;
          mat.clippingPlanes = [plane];
          mat.clipShadows = true;
          // The torn hull is open: show its inside, but cast shadows as before.
          mat.side = THREE.DoubleSide;
          mat.shadowSide = THREE.BackSide;
          swapped.set(src, mat);
        }
        m.material = mat;
      });
      const root = new THREE.Group();
      root.add(copy);
      root.position.copy(v.root.position);
      root.quaternion.copy(v.root.quaternion);
      this.object.add(root);
      const drift = new THREE.Vector3(side * 0.6, side * -1.6, side * 7.5).applyQuaternion(v.root.quaternion);
      const axis = new THREE.Vector3(1, side * 0.35, 0.25 * side).normalize().applyQuaternion(v.root.quaternion);
      return { root, plane, drift, axis, rate: side * 0.021 };
    });
  }

  private moveHalves(v: CapitalView, dt: number): void {
    v.halves.forEach((h, i) => {
      const side = i === 0 ? -1 : 1;
      h.root.position.addScaledVector(h.drift, dt);
      h.root.rotateOnWorldAxis(h.axis, h.rate * dt);
      h.root.updateMatrixWorld(true);
      // Each half keeps its own side of a tilted break just behind the hangar.
      h.plane.normal.set(side * 0.22, side * 0.30, side).normalize();
      h.plane.constant = -side * BREAK_Z * Math.abs(h.plane.normal.z);
      h.plane.applyMatrix4(h.root.matrixWorld);
    });
  }

  private dropCapital(id: number, v: CapitalView): void {
    this.capitals.delete(id);
    this.object.remove(v.root);
    for (const h of v.halves) {
      this.object.remove(h.root);
      h.root.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh && (m.material as THREE.Material).clippingPlanes) (m.material as THREE.Material).dispose(); });
    }
    v.model.dispose();
  }

  private release(v: ShipView): void {
    v.root.visible = false;
    v.cut();
    this.spare.push(v);
  }

  dispose(): void {
    for (const v of [...this.ships.values(), ...this.spare]) v.model.dispose();
    for (const [id, v] of this.capitals) this.dropCapital(id, v);
    this.ships.clear();
  }
}

/** Where a dying capital ship breaks, along its local Z. */
export const BREAK_Z = WORLD.hangar.center[2] + WORLD.hangar.half[2] + 14;
