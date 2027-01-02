import * as THREE from 'three';
import { CAPITAL_HARDPOINTS, CAPITALS, REACTOR } from '../shared/map';
import type { CapitalState, HardpointState, ShipClassId, ShipState, Team, WorldState } from '../shared/types';
import type { CapitalModel, ShipModel } from './ships';
import { castShadow } from './shadow';
import { Still } from './still';
import type { Steps } from './warm';
import { WORLD } from './worldMap';
import { newTrail, type TrailState } from './vfx/ribbons';

export interface ModelBuilders {
  ship(cls: ShipClassId, team: Team): ShipModel;
  capital(team: Team, hardpoints: readonly HardpointState[]): CapitalModel;
  /** False while model files are still loading; absent when there are none to wait for. */
  ready?(): boolean;
  /** Pictures the models of one side, or all of them, will draw with. */
  textures?(cls?: ShipClassId, team?: Team): THREE.Texture[];
}

/** Ships kept ready per side: the usual bots, plus one more of whichever class the pilot picks. */
const STOCK: readonly ShipClassId[] = ['fighter', 'fighter', 'interceptor', 'interceptor', 'interceptor', 'bomber', 'bomber'];

/** Shield shell half-sizes and chase distances by class. */
export const SHIP_SIZE: Record<ShipClassId, { shell: THREE.Vector3; length: number }> = {
  interceptor: { shell: new THREE.Vector3(8, 4.2, 9), length: 13 },
  fighter: { shell: new THREE.Vector3(9.5, 4.8, 11), length: 16 },
  bomber: { shell: new THREE.Vector3(13, 6.4, 15), length: 23 },
};

export class ShipView {
  /** Still while hidden: a dead or spare ship costs nothing. */
  readonly root = new Still();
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

  /** 1, or how many times its class a boss is. */
  size = 1;
  /** The parts that size was given to. */
  private sized: THREE.Object3D | undefined;
  /** Hot lamps at the engines of a boss. */
  private readonly lamps = new THREE.Group();

  constructor(readonly cls: ShipClassId, readonly team: Team, readonly model: ShipModel) {
    this.root.add(model.root);
    this.trails = model.engines.slice(0, 4).map(newTrail);
    for (const e of model.engines) {
      const lamp = new THREE.Mesh(CORE, CORE_HALO);
      lamp.position.copy(e);
      lamp.scale.setScalar(1.7 / REACTOR.radius);
      this.lamps.add(lamp);
    }
    this.lamps.visible = false;
    this.root.add(this.lamps);
  }

  /** A boss is larger than its class, nearly black, and burns hot. Any other size but 1 is a boss. */
  setSize(size: number): void {
    // A model whose file came late swaps its parts in place, and the new ones are not dark yet.
    const parts = this.model.root.children[0];
    if (size === this.size && parts === this.sized) return;
    this.size = size;
    this.sized = parts;
    this.root.scale.setScalar(size);
    this.lamps.visible = size !== 1;
    this.model.root.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
      // Only the hull has a material of its own for each ship.
      if (m?.userData.shade) m.userData.shade.value = size === 1 ? 1 : 0.3;
      if (size !== 1 && m) { const tag = `${this.cls}/${this.team} ${o.type} ${o.name}`; console.error('DIAG set', tag, m.type, 'shade' in m.userData, m.userData.shade?.value); setTimeout(() => console.error('DIAG later', tag, this.size, (o as THREE.Mesh).material === m, m.userData.shade?.value, o.visible, o.parent?.visible, !!o.parent), 6000); }
    });
  }

  /** Stop trails so the next frame starts fresh ones. */
  cut(): void {
    for (const t of this.trails) t.active = false;
    this.tips[0].active = this.tips[1].active = this.smoke.active = false;
    this.evadeLeft = this.burn = 0;
    this.sparkIn = 0;
  }
}

const CORE = new THREE.IcosahedronGeometry(REACTOR.radius, 2);
// Above 1, so the bloom pass picks it up. Transparent, so it casts no shadow.
const CORE_HOT = new THREE.MeshBasicMaterial({ color: new THREE.Color(5, 3.2, 1.1), transparent: true });
const CORE_HALO = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 0.5, 0.12), transparent: true, opacity: 0.45, blending: THREE.AdditiveBlending, depthWrite: false });

export class CapitalView {
  /** Capital ships hold their place, so their matrices are built only when the pose changes. */
  readonly root = new Still();
  readonly alive = new Map<number, boolean>();
  hullFrac = 1;
  /** True once the hull has broken and the halves have replaced the model. */
  broken = false;
  /** Hardpoints hidden on the halves, because they were gone when the ship broke. */
  lost: THREE.Object3D[] = [];
  halves: { root: Still; plane: THREE.Plane; drift: THREE.Vector3; axis: THREE.Vector3; rate: number }[] = [];

  /** The open reactor in the hangar: a hot core in a fainter halo. Shown only in the finale. */
  readonly reactor = new THREE.Group();

  constructor(readonly id: number, readonly team: Team, readonly model: CapitalModel) {
    this.root.add(model.root);
    this.reactor.position.set(...REACTOR.localPos);
    this.reactor.add(new THREE.Mesh(CORE, CORE_HOT), new THREE.Mesh(CORE, CORE_HALO));
    this.reactor.children[0]!.scale.setScalar(0.62);
    this.reactor.visible = false;
    this.root.add(this.reactor);
  }
}

function shadows(o: THREE.Object3D): void {
  o.traverse((c) => {
    const m = c as THREE.Mesh;
    if (!m.isMesh) return;
    const mat = Array.isArray(m.material) ? m.material[0]! : m.material;
    const solid = !mat.transparent && !(mat as THREE.ShaderMaterial).isShaderMaterial;
    m.receiveShadow = solid;
    if (solid) castShadow(m);
    else m.castShadow = false;
  });
}

/** Scene objects for ships and capital ships, kept in step with the world state. */
export class Fleet {
  readonly object = new THREE.Group();
  readonly ships = new Map<number, ShipView>();
  readonly capitals = new Map<number, CapitalView>();
  private readonly spare: ShipView[] = [];

  constructor(private readonly build: ModelBuilders, private readonly detail = 1) {
    this.object.matrixAutoUpdate = false;
  }

  /** Builds the ships of a usual match ahead of time, one per step. */
  *stock(): Steps {
    for (const team of [0, 1] as const) for (const cls of STOCK) {
      if (this.ships.size > 0) return; // a match has begun and made its own
      const v = this.make(cls, team);
      v.root.visible = false;
      this.spare.push(v);
      yield 0.5;
    }
    for (const c of CAPITALS) {
      if (this.capitals.has(c.id)) continue;
      this.makeCapital(c.id, c.team, CAPITAL_HARDPOINTS.map((h, i) => ({ id: c.id + 1 + i, kind: h.kind, localPos: h.localPos, hp: h.hp, hpMax: h.hp, alive: true })));
      yield 1;
    }
  }

  private scaleDetail(root: THREE.Object3D): void {
    root.traverse((o) => { if (o instanceof THREE.LOD) for (const l of o.levels) l.distance *= this.detail; });
  }

  private take(s: ShipState): ShipView {
    const i = this.spare.findIndex((v) => v.cls === s.cls && v.team === s.team);
    if (i >= 0) return this.spare.splice(i, 1)[0]!;
    return this.make(s.cls, s.team);
  }

  private make(cls: ShipClassId, team: Team): ShipView {
    const view = new ShipView(cls, team, this.build.ship(cls, team));
    this.scaleDetail(view.root);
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
      v.root.still = !s.alive;
      v.setSize(s.scale ?? 1);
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
    for (const c of state.capitals) {
      this.syncCapital(c, dt);
      const m = state.momentum;
      this.capitals.get(c.id)!.reactor.visible = !!m?.finale && m.attacker !== c.team && c.alive;
    }
    for (const [id, v] of this.capitals) {
      let found = false;
      for (const c of state.capitals) if (c.id === id) { found = true; break; }
      if (!found) this.dropCapital(id, v);
    }
  }

  private syncCapital(c: CapitalState, dt: number): void {
    let v = this.capitals.get(c.id);
    const fits = v && v.team === c.team && (v.alive.size > 0 || c.hardpoints.every((h) => v!.model.hardpoints.has(h.id)));
    if (v && !fits) {
      this.dropCapital(c.id, v);
      v = undefined;
    }
    v ??= this.makeCapital(c.id, c.team, c.hardpoints);
    // A living ship in the state after a wreck here means a new match.
    if (c.alive && v.broken) this.mend(v);
    const { position, quaternion } = v.root;
    if (position.x !== c.pos[0] || position.y !== c.pos[1] || position.z !== c.pos[2] || quaternion.x !== c.rot[0] || quaternion.y !== c.rot[1] || quaternion.z !== c.rot[2] || quaternion.w !== c.rot[3]) {
      position.set(c.pos[0], c.pos[1], c.pos[2]);
      quaternion.set(c.rot[0], c.rot[1], c.rot[2], c.rot[3]);
      v.root.updateMatrixWorld(true);
    }
    v.hullFrac = c.alive ? c.hull / c.hullMax : 0;
    for (const h of c.hardpoints) {
      if (v.alive.get(h.id) === h.alive) continue;
      v.alive.set(h.id, h.alive);
      const o = v.model.hardpoints.get(h.id);
      if (o) o.visible = h.alive;
    }
    v.model.update(dt, { hullFrac: v.hullFrac, shielded: c.shielded && c.alive });
    if (v.broken) this.moveHalves(v, dt);
    v.root.visible = !v.broken;
    for (const h of v.halves) h.root.visible = v.broken;
  }

  private makeCapital(id: number, team: Team, hardpoints: readonly HardpointState[]): CapitalView {
    const v = new CapitalView(id, team, this.build.capital(team, hardpoints));
    this.scaleDetail(v.root);
    shadows(v.root);
    v.root.visible = false;
    this.object.add(v.root);
    this.capitals.set(id, v);
    this.makeHalves(v);
    return v;
  }

  /** Whole again for the next match. */
  private mend(v: CapitalView): void {
    v.broken = false;
    for (const o of v.lost) o.visible = true;
    v.lost = [];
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
      // Which way they drift depends on where the ship lies now.
      const side = h.rate < 0 ? -1 : 1;
      h.drift.set(side * 0.6, side * -1.6, side * 7.5).applyQuaternion(v.root.quaternion);
      h.axis.set(1, side * 0.35, 0.25 * side).normalize().applyQuaternion(v.root.quaternion);
      h.root.traverse((o) => {
        if (!lost.has(o.userData.source as string)) return;
        o.visible = false;
        v.lost.push(o);
      });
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
        if (m.castShadow) castShadow(m);
      });
      const root = new Still();
      root.visible = false;
      root.add(copy);
      this.object.add(root);
      return { root, plane, drift: new THREE.Vector3(), axis: new THREE.Vector3(), rate: side * 0.021 };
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
    v.root.still = true;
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
