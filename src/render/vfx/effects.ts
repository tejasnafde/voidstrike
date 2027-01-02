import * as THREE from 'three';
import type { ProjectileState, SimEvent, Team, WorldState } from '../../shared/types';
import { SHIP_SIZE, BREAK_Z, type CapitalView, type Fleet, type ShipView } from '../fleet';
import { TEAM_HDR } from '../palette';
import { POINT_LIGHTS } from '../lights';
import type { Quality } from '../quality';
import { settle } from '../still';
import { WORLD } from '../worldMap';
import { Bolts } from './bolts';
import { Debris } from './debris';
import { FIRE, FLASH, GLOW, Particles, PLASMA, SMOKE, SPARK } from './particles';
import { EXHAUST, newTrail, Ribbons, SMOKE_TRAIL, type TrailState, VAPOUR } from './ribbons';
import { Shields } from './shields';

/** What the effects ask of the rest of the renderer. */
export interface EffectHooks {
  /** Camera shake from a blast: strength 0..1 at the source, reach in metres. */
  shake(x: number, y: number, z: number, strength: number, reach: number): void;
  /** Screen-space distortion ring that starts at a world point. */
  shock(x: number, y: number, z: number, radius: number, life: number, strength: number): void;
  /** Damage to the local ship, 0..1. */
  hurt(amount: number): void;
  /** Brief change of exposure, for blasts big enough to blind. */
  dazzle(amount: number): void;
}

interface Streamer { trail: TrailState; x: number; y: number; z: number; vx: number; vy: number; vz: number; left: number; size: number }
/** point: the hardpoint that left it. It goes out once that is whole again. */
interface Emitter { view: CapitalView; point?: number; half: number; local: THREE.Vector3; size: number; next: number; until: number }
interface Timed { at: number; run: () => void }
interface Light { light: THREE.PointLight; peak: number; born: number; life: number }
interface MissileTrail { trail: TrailState; seen: number }

const TAU = Math.PI * 2;
const CAPITAL_SHELL = new THREE.Vector3(265, 175, 520);
const NO_OFFSET = new THREE.Vector3();
/** Pale version of each team colour, for vapour and shields. */
const TEAM_PALE = TEAM_HDR.map((c) => c.clone().lerp(new THREE.Color(0.8, 0.8, 0.8), 0.14)) as [THREE.Color, THREE.Color];

export class Effects {
  readonly object = new THREE.Group();
  time = 0;
  private readonly particles: Particles;
  private readonly ribbons: Ribbons;
  private readonly bolts = new Bolts();
  private readonly shields: Shields;
  private readonly debris: Debris;
  private readonly lights: Light[] = [];
  private readonly streamers: Streamer[] = Array.from({ length: 40 }, () => ({ trail: newTrail(), x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, left: 0, size: 1 }));
  private streamerHead = 0;
  private readonly missiles = new Map<number, MissileTrail>();
  private readonly spareTrails: MissileTrail[] = [];
  private emitters: Emitter[] = [];
  private timed: Timed[] = [];
  private frame = 0;
  private readonly v = new THREE.Vector3();
  private readonly w = new THREE.Vector3();
  private readonly dir = new THREE.Vector3();
  private readonly shell = new THREE.Vector3();

  constructor(noise: THREE.Texture, private readonly fleet: Fleet, private readonly hooks: EffectHooks, private readonly q: Quality) {
    this.particles = new Particles(noise, q.particles < 0.7 ? 5000 : 9000);
    this.ribbons = new Ribbons(noise, 8000);
    this.shields = new Shields(noise);
    this.debris = new Debris(700);
    this.object.add(this.debris.mesh, this.ribbons.mesh, this.shields.mesh, this.particles.mesh, this.bolts.object);
    settle(this.object);
    for (let i = 0; i < POINT_LIGHTS; i++) {
      const light = new THREE.PointLight(0xffffff, 0, 1500, 2);
      // The rest stay dark: they only make up the number.
      if (i < q.lights) this.lights.push({ light, peak: 0, born: 0, life: 1 });
      this.object.add(light);
    }
  }

  // -------------------------------------------------------------- building blocks

  private count(n: number): number {
    return Math.max(1, Math.round(n * this.q.particles));
  }

  /** Random unit vector into this.dir. */
  private spray(): THREE.Vector3 {
    const u = Math.random() * 2 - 1;
    const a = Math.random() * TAU;
    const s = Math.sqrt(1 - u * u);
    return this.dir.set(s * Math.cos(a), u, s * Math.sin(a));
  }

  private glow(x: number, y: number, z: number, r: number, g: number, b: number, intensity: number, life: number): void {
    if (this.lights.length === 0) return;
    let pick = this.lights[0]!;
    let least = Infinity;
    for (const l of this.lights) {
      const now = l.peak * Math.max(0, 1 - (this.time - l.born) / l.life);
      if (now < least) { least = now; pick = l; }
    }
    if (intensity < least) return;
    pick.light.position.set(x, y, z);
    pick.light.color.setRGB(r, g, b);
    pick.peak = intensity;
    pick.born = this.time;
    pick.life = life;
  }

  private later(delay: number, run: () => void): void {
    this.timed.push({ at: this.time + delay, run });
  }

  /**
   * One layered blast: flash, team-tinted plasma, fireball, delayed pops, sparks,
   * wreckage and soot. s = 1 is a fighter.
   */
  blast(x: number, y: number, z: number, vx: number, vy: number, vz: number, team: Team, s: number, opts: { streamers?: number; chunks?: number; delay?: number } = {}): void {
    const p = this.particles;
    const c = TEAM_HDR[team];
    const t0 = opts.delay ?? 0;
    const slow = 0.75 + 0.25 * Math.sqrt(s);
    p.spawn(FLASH, x, y, z, vx, vy, vz, t0, 0.20 * slow, 34 * s, 58 * s, 24, 17, 10, 1);
    p.spawn(GLOW, x, y, z, vx * 0.7, vy * 0.7, vz * 0.7, t0, 0.85 * slow, 26 * s, 54 * s, 0.6, 0.22, 0.06, 1, 2.6);
    for (let i = this.count(4); i > 0; i--) {
      const d = this.spray();
      p.spawn(PLASMA, x, y, z, vx + d.x * 16 * s, vy + d.y * 16 * s, vz + d.z * 16 * s, t0, (0.32 + Math.random() * 0.25) * slow, 5 * s, (17 + Math.random() * 9) * s, c.r * 5, c.g * 5, c.b * 5, 1, 2.5, 0, 1);
    }
    for (let i = this.count(13); i > 0; i--) {
      const d = this.spray();
      const k = (6 + 27 * Math.random()) * s;
      p.spawn(FIRE, x + d.x * 2 * s, y + d.y * 2 * s, z + d.z * 2 * s, vx * 0.7 + d.x * k, vy * 0.7 + d.y * k, vz * 0.7 + d.z * k, t0 + Math.random() * 0.07, (0.65 + Math.random() * 0.75) * slow, 3.5 * s, (8.5 + Math.random() * 8) * s, 1, 1, 1, 1, 2.6, 0, (Math.random() - 0.5) * 1.6);
    }
    // Second wave: fuel and ammunition cooking off away from the centre.
    for (let i = this.count(5); i > 0; i--) {
      const d = this.spray();
      const k = (7 + 9 * Math.random()) * s;
      const at = t0 + (0.10 + Math.random() * 0.42) * slow;
      const px = x + d.x * k + vx * at * 0.6; const py = y + d.y * k + vy * at * 0.6; const pz = z + d.z * k + vz * at * 0.6;
      p.spawn(FLASH, px, py, pz, vx * 0.5, vy * 0.5, vz * 0.5, at, 0.12, 10 * s, 19 * s, 18, 11, 6, 1);
      for (let j = 0; j < 2; j++) p.spawn(FIRE, px, py, pz, vx * 0.5 + d.x * 9 * s, vy * 0.5 + d.y * 9 * s, vz * 0.5 + d.z * 9 * s, at, (0.5 + Math.random() * 0.5) * slow, 2 * s, (5 + Math.random() * 5) * s, 1, 1, 1, 1, 2, 0, 1);
    }
    for (let i = this.count(56); i > 0; i--) {
      const d = this.spray();
      const k = (34 + 190 * Math.random() ** 2) * Math.sqrt(s) * slow;
      p.spawn(SPARK, x, y, z, vx * 0.8 + d.x * k, vy * 0.8 + d.y * k, vz * 0.8 + d.z * k, t0, (0.45 + Math.random() * 1.25) * slow, 0.16 * Math.sqrt(s), 0.05, 9, 5.6, 2.6, 1, 0.9, 0.035);
    }
    for (let i = this.count(7); i > 0; i--) {
      const d = this.spray();
      const k = (4 + 11 * Math.random()) * s;
      p.spawn(SMOKE, x + d.x * 4 * s, y + d.y * 4 * s, z + d.z * 4 * s, vx * 0.35 + d.x * k, vy * 0.35 + d.y * k, vz * 0.35 + d.z * k, t0 + 0.12 + Math.random() * 0.3, (1.7 + Math.random() * 2) * slow, 6 * s, (15 + Math.random() * 11) * s, 0.075, 0.066, 0.058, 0.62, 1.1, 0, (Math.random() - 0.5) * 0.5);
    }
    for (let i = this.count(opts.chunks ?? 15); i > 0; i--) {
      const d = this.spray();
      const k = (14 + 60 * Math.random()) * Math.sqrt(s);
      this.debris.spawn(x, y, z, vx * 0.75 + d.x * k, vy * 0.75 + d.y * k, vz * 0.75 + d.z * k, t0, 3 + Math.random() * 5, (0.35 + 1.7 * Math.random() ** 2.5) * s, 0.7 + Math.random() * 0.6, team === 0 ? 0.55 + Math.random() * 0.45 : Math.random() * 0.4);
    }
    for (let i = opts.streamers ?? 0; i > 0; i--) {
      const st = this.streamers[this.streamerHead]!;
      this.streamerHead = (this.streamerHead + 1) % this.streamers.length;
      const d = this.spray();
      const k = (38 + 46 * Math.random()) * Math.sqrt(s);
      st.trail.active = false; st.trail.along = 0;
      st.x = x; st.y = y; st.z = z;
      st.vx = vx * 0.8 + d.x * k; st.vy = vy * 0.8 + d.y * k; st.vz = vz * 0.8 + d.z * k;
      st.left = 0.7 + Math.random() * 0.9; st.size = 0.75 * Math.sqrt(s);
    }
    if (t0 === 0) this.glow(x, y, z, 1, 0.62, 0.32, 26000 * s * s, 0.7 * slow);
  }

  private sparks(x: number, y: number, z: number, vx: number, vy: number, vz: number, n: number, speed: number, size: number): void {
    for (let i = this.count(n); i > 0; i--) {
      const d = this.spray();
      const k = speed * (0.25 + Math.random());
      this.particles.spawn(SPARK, x, y, z, vx + d.x * k, vy + d.y * k, vz + d.z * k, 0, 0.18 + Math.random() * 0.55, size, size * 0.3, 10, 6, 2.6, 1, 1.6, 0.03);
    }
  }

  // --------------------------------------------------------------------- events

  consume(events: readonly SimEvent[], localId: number | null): void {
    for (const e of events) {
      switch (e.type) {
        case 'fire': this.onFire(e); break;
        case 'hit': this.onHit(e, localId); break;
        case 'explode': this.onExplode(e, localId); break;
        case 'flare': this.onFlare(e.shipId, e.pos[0], e.pos[1], e.pos[2]); break;
        case 'evade': this.onEvade(e.shipId, e.dir); break;
        case 'spawn': this.onSpawn(e.shipId); break;
        case 'impact': this.onImpact(e.pos[0], e.pos[1], e.pos[2], e.kind === 'missile' ? 1 : 0); break;
        case 'flakburst': this.onFlak(e.pos[0], e.pos[1], e.pos[2]); break;
        case 'scrape': this.onScrape(e.shipId === localId, e.pos[0], e.pos[1], e.pos[2], e.speed); break;
      }
    }
  }

  private onFire(e: Extract<SimEvent, { type: 'fire' }>): void {
    const c = TEAM_HDR[e.team];
    const view = this.fleet.ships.get(e.ownerId);
    const v = view ? view.velocity : NO_OFFSET;
    const [x, y, z] = e.pos;
    const p = this.particles;
    if (e.kind === 'laser') {
      p.spawn(FLASH, x, y, z, v.x, v.y, v.z, 0, 0.055, 2.1, 2.9, c.r * 9 + 2.4, c.g * 9 + 2.4, c.b * 9 + 2.4, 1);
    } else if (e.kind === 'missile') {
      p.spawn(FLASH, x, y, z, v.x, v.y, v.z, 0, 0.12, 5, 8, 12, 7, 3.4, 1);
      for (let i = this.count(6); i > 0; i--) {
        const d = this.spray();
        p.spawn(SMOKE, x, y, z, v.x * 0.85 - e.dir[0] * 26 + d.x * 7, v.y * 0.85 - e.dir[1] * 26 + d.y * 7, v.z * 0.85 - e.dir[2] * 26 + d.z * 7, 0, 0.7 + Math.random() * 0.6, 0.8, 4.2, 0.22, 0.21, 0.20, 0.5, 2, 0, 1);
      }
    } else {
      p.spawn(FLASH, x, y, z, v.x, v.y, v.z, 0, 0.07, 9, 14, 13, 8, 4, 1);
      p.spawn(SMOKE, x, y, z, e.dir[0] * 16, e.dir[1] * 16, e.dir[2] * 16, 0, 0.8, 2, 9, 0.18, 0.17, 0.16, 0.35, 2);
    }
  }

  private capitalOf(targetId: number): CapitalView | undefined {
    const c = this.fleet.capitals.get(targetId);
    if (c) return c;
    for (const v of this.fleet.capitals.values()) if (v.alive.has(targetId)) return v;
    return undefined;
  }

  /** Shield shell half-sizes of this very ship. Good until the next call. */
  private shellOf(v: ShipView): THREE.Vector3 {
    return this.shell.copy(SHIP_SIZE[v.cls].shell).multiplyScalar(v.size);
  }

  private onHit(e: Extract<SimEvent, { type: 'hit' }>, localId: number | null): void {
    const [x, y, z] = e.pos;
    const p = this.particles;
    const ship = this.fleet.ships.get(e.targetId);
    if (ship) {
      const v = ship.velocity;
      const local = e.targetId === localId;
      const power = Math.min(1, e.damage / 45);
      if (e.onShield) {
        this.shields.impact(ship.root, this.shellOf(ship), NO_OFFSET, x, y, z, TEAM_PALE[ship.team], 1.1 + power * 1.9, 1.2 + power * 1.2);
        p.spawn(FLASH, x, y, z, v.x, v.y, v.z, 0, 0.08, 3, 5, 6, 6, 6, 1);
      } else {
        p.spawn(FLASH, x, y, z, v.x, v.y, v.z, 0, 0.09, 3.5, 6, 16, 10, 5, 1);
        this.sparks(x, y, z, v.x * 0.9, v.y * 0.9, v.z * 0.9, 9 + power * 16, 55, 0.09);
        for (let i = 0; i < 2; i++) p.spawn(FIRE, x, y, z, v.x * 0.9, v.y * 0.9, v.z * 0.9, i * 0.04, 0.3 + Math.random() * 0.2, 0.7, 2.6 + power * 2, 1, 1, 1, 1, 0.5, 0, 2);
        for (let i = 0; i < 2; i++) {
          const d = this.spray();
          this.debris.spawn(x, y, z, v.x * 0.9 + d.x * 24, v.y * 0.9 + d.y * 24, v.z * 0.9 + d.z * 24, 0, 1.5 + Math.random() * 1.5, 0.16 + Math.random() * 0.3, 1, ship.team === 0 ? 0.8 : 0.2);
        }
      }
      if (local) {
        this.hooks.hurt((e.onShield ? 0.22 : 0.5) + power * 0.5);
        this.hooks.shake(x, y, z, (e.onShield ? 0.16 : 0.30) + power * 0.35, 200);
      }
      return;
    }
    const cap = this.capitalOf(e.targetId);
    if (!cap) return;
    if (e.onShield) {
      this.shields.impact(cap.root, CAPITAL_SHELL, NO_OFFSET, x, y, z, TEAM_PALE[cap.team], 2.4, 0.18 + Math.min(0.22, e.damage / 400));
      return;
    }
    const s = 0.10 + Math.min(0.5, e.damage / 160);
    p.spawn(FLASH, x, y, z, 0, 0, 0, 0, 0.1, 30 * s, 52 * s, 14, 9, 5, 1);
    for (let i = 0; i < 3; i++) {
      const d = this.spray();
      p.spawn(FIRE, x, y, z, d.x * 12, d.y * 12, d.z * 12, i * 0.05, 0.4 + Math.random() * 0.5, 4 * s, 24 * s, 1, 1, 1, 1, 1.5, 0, 1);
    }
    this.sparks(x, y, z, 0, 0, 0, 10, 70, 0.16);
  }

  private onExplode(e: Extract<SimEvent, { type: 'explode' }>, localId: number | null): void {
    const [x, y, z] = e.pos;
    if (e.what === 'ship') {
      const view = this.fleet.ships.get(e.id);
      const s = view ? { interceptor: 0.85, fighter: 1, bomber: 1.35 }[view.cls] * view.size : 1;
      const v = view?.velocity ?? NO_OFFSET;
      this.blast(x, y, z, v.x * 0.55, v.y * 0.55, v.z * 0.55, e.team, s, { streamers: 5 });
      this.hooks.shake(x, y, z, 0.75, 260);
      this.hooks.shock(x, y, z, 80 * s, 0.55, e.id === localId ? 0.9 : 0.6);
    } else if (e.what === 'missile') {
      this.blast(x, y, z, 0, 0, 0, e.team, 0.42, { chunks: 4 });
      this.hooks.shake(x, y, z, 0.45, 120);
    } else if (e.what === 'hardpoint') this.hardpointDown(e.id, x, y, z, e.team);
    else this.capitalDown(e.id, e.team);
  }

  private hardpointDown(id: number, x: number, y: number, z: number, team: Team): void {
    const v = this.capitalOf(id);
    this.blast(x, y, z, 0, 0, 0, team, 2.3, { streamers: 7, chunks: 26 });
    this.hooks.shake(x, y, z, 0.8, 520);
    this.hooks.shock(x, y, z, 190, 0.8, 0.8);
    for (let i = 0; i < 3; i++) {
      const d = this.spray();
      const [px, py, pz] = [x + d.x * 26, y + d.y * 16, z + d.z * 26];
      this.later(0.35 + i * 0.32 + Math.random() * 0.15, () => {
        this.blast(px, py, pz, 0, 0, 0, team, 1.0 + Math.random() * 0.5, { chunks: 8 });
        this.hooks.shake(px, py, pz, 0.35, 380);
      });
    }
    if (v) {
      const local = new THREE.Vector3(x, y, z).sub(v.root.position).applyQuaternion(v.root.quaternion.clone().invert());
      this.emitters.push({ view: v, point: id, half: -1, local, size: 1, next: this.time + 0.9, until: this.time + 1e6 });
    }
  }

  private capitalDown(id: number, team: Team): void {
    const v = this.fleet.capitals.get(id);
    if (!v) return;
    const parts = WORLD.capitalHull;
    const at = (local: THREE.Vector3): THREE.Vector3 => local.applyQuaternion(v.root.quaternion).add(v.root.position);
    // Stage 1: fires run along the hull towards the break, faster and bigger.
    const N = 24;
    for (let i = 0; i < N; i++) {
      const t = 4.6 * (i / N) ** 0.72;
      const box = parts[Math.floor(Math.random() * 6)]!.collider;
      if (box.shape !== 'box') continue;
      const side = Math.random() < 0.5 ? 1 : -1;
      const onTop = Math.random() < 0.5;
      const l = new THREE.Vector3(
        box.pos[0] + (onTop ? (Math.random() * 1.6 - 0.8) * box.half[0] : side * box.half[0]),
        box.pos[1] + (onTop ? side * box.half[1] : (Math.random() * 1.6 - 0.8) * box.half[1]),
        THREE.MathUtils.lerp(box.pos[2] + (Math.random() * 2 - 1) * box.half[2], BREAK_Z, (i / N) * 0.6),
      );
      this.later(t, () => {
        const w = at(l);
        const s = 1.2 + 2.4 * (i / N) + Math.random();
        this.blast(w.x, w.y, w.z, 0, 0, 0, team, s, { chunks: 12, streamers: i % 3 === 0 ? 3 : 0 });
        this.hooks.shake(w.x, w.y, w.z, 0.3 + 0.3 * (i / N), 900);
      });
    }
    // Stage 2: light leaks through the seam before it lets go.
    for (let i = 0; i < 26; i++) this.later(3.0 + i * 0.075, () => {
      const a = Math.random() * TAU;
      const w = at(new THREE.Vector3(Math.cos(a) * 92, Math.sin(a) * 66, BREAK_Z + (Math.random() - 0.5) * 22));
      this.v.set(Math.cos(a), Math.sin(a), 0).applyQuaternion(v.root.quaternion);
      const k = 60 + i * 9;
      this.particles.spawn(PLASMA, w.x, w.y, w.z, this.v.x * k, this.v.y * k, this.v.z * k, 0, 0.7, 10, 44 + i, 7, 4.4, 2.2, 1, 1.5, 0, 1);
      this.particles.spawn(FIRE, w.x, w.y, w.z, this.v.x * k * 0.6, this.v.y * k * 0.6, this.v.z * k * 0.6, 0, 0.9, 6, 30, 1.2, 1.2, 1.2, 1, 1.5, 0, 1);
      this.sparks(w.x, w.y, w.z, this.v.x * k, this.v.y * k, this.v.z * k, 7, 90, 0.4);
    });
    // Stage 3: the spine goes.
    this.later(5.1, () => {
      const c = at(new THREE.Vector3(0, 0, BREAK_Z));
      this.fleet.breakCapital(v);
      const p = this.particles;
      p.spawn(FLASH, c.x, c.y, c.z, 0, 0, 0, 0, 0.55, 620, 1050, 46, 34, 23, 1);
      p.spawn(GLOW, c.x, c.y, c.z, 0, 0, 0, 0, 2.2, 380, 700, 2.4, 1.1, 0.42, 1);
      this.blast(c.x, c.y, c.z, 0, 0, 0, team, 9, { streamers: 16, chunks: 70 });
      // Fire thrown out in the plane of the break.
      for (let i = this.count(46); i > 0; i--) {
        const a = Math.random() * TAU;
        this.v.set(Math.cos(a), Math.sin(a), (Math.random() - 0.5) * 0.55).applyQuaternion(v.root.quaternion);
        const k = 60 + Math.random() * 190;
        p.spawn(FIRE, c.x + this.v.x * 50, c.y + this.v.y * 40, c.z + this.v.z * 50, this.v.x * k, this.v.y * k, this.v.z * k, Math.random() * 0.25, 1.7 + Math.random() * 1.9, 34, 95 + Math.random() * 85, 1.15, 1.15, 1.15, 1, 1.3, 0, (Math.random() - 0.5) * 0.7);
      }
      for (let i = this.count(130); i > 0; i--) {
        const a = Math.random() * TAU;
        this.v.set(Math.cos(a), Math.sin(a), (Math.random() - 0.5) * 0.9).applyQuaternion(v.root.quaternion);
        const k = 130 + Math.random() * 520;
        p.spawn(SPARK, c.x, c.y, c.z, this.v.x * k, this.v.y * k, this.v.z * k, 0, 1.2 + Math.random() * 2.6, 0.9, 0.3, 12, 7, 3.2, 1, 0.5, 0.05);
      }
      this.glow(c.x, c.y, c.z, 1, 0.68, 0.40, 5e6, 2.6);
      this.hooks.shake(c.x, c.y, c.z, 1, 6000);
      this.hooks.shock(c.x, c.y, c.z, 1500, 2.2, 1);
      this.hooks.dazzle(1);
      // Both faces of the break burn from now on, and drift with their half.

      for (const e of this.emitters) if (e.view === v) e.half = e.local.z < BREAK_Z ? 0 : 1;
      for (let half = 0; half < 2; half++) for (let i = 0; i < 6; i++) {
        const a = (i / 6) * TAU + half;
        this.emitters.push({ view: v, half, local: new THREE.Vector3(Math.cos(a) * 58, Math.sin(a) * 38, BREAK_Z + (half ? 8 : -8)), size: 1.6, next: this.time + 0.4 + Math.random() * 0.5, until: this.time + 1e6 });
      }
    });
    // Stage 4: magazines in the halves.
    for (let i = 0; i < 7; i++) this.later(6.4 + i * 0.8 + Math.random() * 0.5, () => {
      const half = v.halves[i % 2];
      if (!half || !v.broken) return;
      const w = new THREE.Vector3((Math.random() - 0.5) * 110, (Math.random() - 0.5) * 80, i % 2 ? 130 + Math.random() * 150 : -60 - Math.random() * 240).applyQuaternion(half.root.quaternion).add(half.root.position);
      this.blast(w.x, w.y, w.z, 0, 0, 0, team, 2.2 + Math.random() * 2, { streamers: 3, chunks: 14 });
      this.hooks.shake(w.x, w.y, w.z, 0.4, 1200);
    });
  }

  /** Hull on rock or metal: a spray of sparks, and a short knock for the pilot who did it. */
  private onScrape(local: boolean, x: number, y: number, z: number, speed: number): void {
    const hard = Math.min(1, speed / 90);
    this.sparks(x, y, z, 0, 0, 0, 10 + 34 * hard, 40 + 40 * hard, 0.12);
    this.particles.spawn(FLASH, x, y, z, 0, 0, 0, 0, 0.07, 2 + 4 * hard, 4 + 6 * hard, 12, 7, 3, 1);
    if (!local) return;
    this.hooks.hurt(0.6 * hard);
    this.hooks.shake(x, y, z, 0.38 + 0.4 * hard, 160);
  }

  private onEvade(id: number, dir: -1 | 1): void {
    const v = this.fleet.ships.get(id);
    if (!v) return;
    v.evadeLeft = 0.62;
    v.tips[0].active = v.tips[1].active = false;
    // Thruster kick on the side it leaves.
    const shell = this.shellOf(v);
    const c = TEAM_HDR[v.team];
    this.v.set(-dir * shell.x * 0.7, 0, 0).applyQuaternion(v.root.quaternion);
    for (let i = 0; i < 5; i++) {
      const k = 18 + i * 9;
      this.w.copy(this.v).setLength(k);
      this.particles.spawn(PLASMA, v.root.position.x + this.v.x, v.root.position.y + this.v.y, v.root.position.z + this.v.z, v.velocity.x + this.w.x, v.velocity.y + this.w.y, v.velocity.z + this.w.z, i * 0.02, 0.12, 0.4, 1.7, c.r * 0.9 + 0.3, c.g * 0.9 + 0.3, c.b * 0.9 + 0.3, 0.6, 1, 0, 2);
    }
  }

  /** The pop that throws a pair of flares out. */
  private onFlare(id: number, x: number, y: number, z: number): void {
    const v = this.fleet.ships.get(id)?.velocity ?? NO_OFFSET;
    const p = this.particles;
    p.spawn(FLASH, x, y, z, v.x * 0.7, v.y * 0.7, v.z * 0.7, 0, 0.14, 7, 12, 16, 11, 6, 1);
    for (let i = this.count(5); i > 0; i--) {
      const d = this.spray();
      p.spawn(SMOKE, x, y, z, v.x * 0.4 + d.x * 14, v.y * 0.4 + d.y * 14, v.z * 0.4 + d.z * 14, 0, 0.6 + Math.random() * 0.5, 1, 6, 0.24, 0.22, 0.2, 0.5, 2, 0, 1);
    }
    this.glow(x, y, z, 1, 0.75, 0.45, 9000, 1.2);
  }

  /** Burning drops that fall off a flare, about 30 a second each. */
  private flareSparks(projectiles: readonly ProjectileState[], dt: number): void {
    for (const p of projectiles) {
      if (p.kind !== 'flare' || Math.random() > 30 * dt * this.q.particles) continue;
      const d = this.spray();
      const k = 12 + 30 * Math.random();
      this.particles.spawn(SPARK, p.pos[0], p.pos[1], p.pos[2], p.vel[0] * 0.5 + d.x * k, p.vel[1] * 0.5 + d.y * k, p.vel[2] * 0.5 + d.z * k, 0, 0.4 + Math.random() * 0.6, 0.3, 0.1, 13, 8, 3.6, 1, 0.8, 0.05);
    }
  }

  private onSpawn(id: number): void {
    this.fleet.ships.get(id)?.cut();
  }

  private onImpact(x: number, y: number, z: number, big: number): void {
    const s = big ? 1 : 0.3;
    this.particles.spawn(FLASH, x, y, z, 0, 0, 0, 0, 0.09, 14 * s, 22 * s, 10, 7, 4, 1);
    for (let i = this.count(5); i > 0; i--) {
      const d = this.spray();
      this.particles.spawn(SMOKE, x, y, z, d.x * 16, d.y * 16, d.z * 16, 0, 0.8 + Math.random() * 1.1, 2 * s, 15 * s, 0.20, 0.17, 0.14, 0.55, 1.6, 0, 1);
    }
    this.sparks(x, y, z, 0, 0, 0, 7, 45, 0.12);
    if (big) this.blast(x, y, z, 0, 0, 0, 0, 0.4, { chunks: 6 });
  }

  private onFlak(x: number, y: number, z: number): void {
    const p = this.particles;
    p.spawn(FLASH, x, y, z, 0, 0, 0, 0, 0.09, 12, 20, 18, 11, 5.5, 1);
    for (let i = 0; i < 2; i++) p.spawn(FIRE, x, y, z, 0, 0, 0, 0, 0.32, 2, 7.5, 1, 1, 1, 1, 0, 0, 1);
    for (let i = this.count(6); i > 0; i--) {
      const d = this.spray();
      p.spawn(SMOKE, x + d.x * 2, y + d.y * 2, z + d.z * 2, d.x * 9, d.y * 9, d.z * 9, 0.04, 1.6 + Math.random() * 1.4, 3, 9 + Math.random() * 5, 0.045, 0.042, 0.040, 0.85, 2.4, 0, 0.5);
    }
    this.sparks(x, y, z, 0, 0, 0, 12, 95, 0.11);
    this.hooks.shake(x, y, z, 0.22, 90);
  }

  // ------------------------------------------------------------------ every frame

  update(state: WorldState, dt: number, camera: THREE.PerspectiveCamera, pixelAngle: number): void {
    this.time += dt;
    this.frame++;
    this.particles.time = this.ribbons.time = this.shields.time = this.debris.time = this.time;
    for (let i = this.timed.length - 1; i >= 0; i--) {
      const t = this.timed[i]!;
      if (t.at > this.time) continue;
      this.timed.splice(i, 1);
      t.run();
    }
    for (const v of this.fleet.ships.values()) if (v.root.visible) this.shipTrails(v, dt);
    this.shipStates(state);
    this.smokeTrails(state.projectiles);
    this.flareSparks(state.projectiles, dt);
    for (const s of this.streamers) {
      if (s.left <= 0) continue;
      s.left -= dt;
      const k = Math.exp(-0.7 * dt);
      s.vx *= k; s.vy *= k; s.vz *= k;
      s.x += s.vx * dt; s.y += s.vy * dt; s.z += s.vz * dt;
      this.ribbons.extend(s.trail, SMOKE_TRAIL, s.x, s.y, s.z, s.size * Math.min(1, s.left + 0.3), 1, 1, 1, 1.6, 1.5);
    }
    this.burn();
    for (const l of this.lights) {
      const f = Math.max(0, 1 - (this.time - l.born) / l.life);
      l.light.intensity = l.peak * f * f;
    }
    this.particles.update(camera, pixelAngle);
    this.ribbons.update(pixelAngle);
    this.bolts.update(state.projectiles, pixelAngle);
    this.shields.update();
    this.debris.update();
  }

  private shipStates(state: WorldState): void {
    for (const s of state.ships) {
      const v = this.fleet.ships.get(s.id);
      if (!v || !s.alive) continue;
      if (s.boosting && !v.boosting) {
        // Boost light-up: a hard pop behind the nozzles.
        const c = TEAM_HDR[v.team];
        for (const e of v.model.engines) {
          this.v.copy(e).multiplyScalar(v.size).applyQuaternion(v.root.quaternion).add(v.root.position);
          this.particles.spawn(FLASH, this.v.x, this.v.y, this.v.z, v.velocity.x, v.velocity.y, v.velocity.z, 0, 0.12, 1.6, 4, c.r * 6 + 1, c.g * 6 + 1, c.b * 6 + 1, 1);
        }
      }
      v.boosting = s.boosting;
    }
  }

  private shipTrails(v: ShipView, dt: number): void {
    const c = TEAM_HDR[v.team];
    const q = v.root.quaternion;
    const o = v.root.position;
    // Ease between cruise and boost, or the ribbon shows a step where the burn began.
    v.burn += ((v.boosting ? 1 : 0) - v.burn) * (1 - Math.exp(-5 * dt));
    const cruise = 1 - v.burn;
    const gain = 0.42 * v.burn + (0.16 + 0.34 * v.throttle) * cruise;
    const life = 0.24 * v.burn + (0.14 + 0.18 * v.throttle) * cruise;
    const width = (0.40 - 0.04 * v.burn) * (v.cls === 'bomber' ? 1.4 : 1) * v.size;
    for (let i = 0; i < v.trails.length; i++) {
      this.v.copy(v.model.engines[i]!).multiplyScalar(v.size).applyQuaternion(q).add(o);
      this.ribbons.extend(v.trails[i]!, EXHAUST, this.v.x, this.v.y, this.v.z, width, c.r * gain, c.g * gain, c.b * gain, life, 1.6);
    }
    if (v.evadeLeft > 0) {
      v.evadeLeft -= dt;
      const p = TEAM_PALE[v.team];
      const tip = this.shellOf(v).x * 0.72;
      for (let i = 0; i < 2; i++) {
        this.v.set(i ? tip : -tip, 0, 2).applyQuaternion(q).add(o);
        this.ribbons.extend(v.tips[i]!, VAPOUR, this.v.x, this.v.y, this.v.z, 0.07, p.r * 0.42, p.g * 0.42, p.b * 0.42, 0.45, 1.2);
      }
    }
    if (v.hullFrac < 0.42) {
      const bad = 1 - v.hullFrac / 0.42;
      this.v.set(1.2, 0.8, 2).multiplyScalar(v.size).applyQuaternion(q).add(o);
      this.ribbons.extend(v.smoke, SMOKE_TRAIL, this.v.x, this.v.y, this.v.z, 0.7 + bad * 0.7, 1, 1, 1, 0.9 + bad * 0.8, 2.5);
      v.sparkIn -= dt;
      if (v.sparkIn <= 0) {
        v.sparkIn = 0.12 + Math.random() * (1.1 - bad * 0.8);
        this.sparks(this.v.x, this.v.y, this.v.z, v.velocity.x * 0.92, v.velocity.y * 0.92, v.velocity.z * 0.92, 5 + bad * 8, 22, 0.07);
      }
    } else v.smoke.active = false;
  }

  /** Missiles, and flares with less and shorter smoke. */
  private smokeTrails(projectiles: readonly ProjectileState[]): void {
    for (const p of projectiles) {
      const flare = p.kind === 'flare';
      if (p.kind !== 'missile' && !flare) continue;
      let m = this.missiles.get(p.id);
      if (!m) {
        m = this.spareTrails.pop() ?? { trail: newTrail(), seen: 0 };
        m.trail.active = false;
        m.trail.along = 0;
        this.missiles.set(p.id, m);
      }
      m.seen = this.frame;
      this.ribbons.extend(m.trail, SMOKE_TRAIL, p.pos[0], p.pos[1], p.pos[2], flare ? 0.9 : 0.62, 1, 1, 1, flare ? 1.1 : 2.1, 4);
    }
    for (const [id, m] of this.missiles) if (m.seen !== this.frame) {
      this.missiles.delete(id);
      this.spareTrails.push(m);
    }
  }

  /** Fires that keep going on damaged capital ships. */
  private burn(): void {
    for (let i = this.emitters.length - 1; i >= 0; i--) {
      const e = this.emitters[i]!;
      if (e.until < this.time || !this.fleet.capitals.has(e.view.id)) { this.emitters.splice(i, 1); continue; }
      if (this.time < e.next) continue;
      // Repaired between two waves.
      if (e.point !== undefined && e.view.alive.get(e.point)) { this.emitters.splice(i, 1); continue; }
      e.next = this.time + 0.09 + Math.random() * 0.09;
      const host = e.half >= 0 && e.view.broken ? e.view.halves[e.half]!.root : e.view.root;
      this.v.copy(e.local).applyQuaternion(host.quaternion).add(host.position);
      this.w.set(0, 0, 0).copy(e.local).setZ(0).normalize().applyQuaternion(host.quaternion);
      const k = 13 * e.size;
      const p = this.particles;
      const d = this.spray();
      const j = 5 * e.size;
      p.spawn(FIRE, this.v.x + d.x * j, this.v.y + d.y * j, this.v.z + d.z * j, this.w.x * k + d.x * 4, this.w.y * k + d.y * 4, this.w.z * k + d.z * 4, 0, 0.8 + Math.random() * 0.8, 5 * e.size, 15 * e.size, 0.9, 0.9, 0.9, 1, 0.3, 0, (Math.random() - 0.5) * 2);
      if (Math.random() < 0.45) p.spawn(SMOKE, this.v.x, this.v.y, this.v.z, this.w.x * k * 1.4 + d.x * 5, this.w.y * k * 1.4 + d.y * 5, this.w.z * k * 1.4 + d.z * 5, 0.3, 4 + Math.random() * 3, 9 * e.size, 34 * e.size, 0.055, 0.050, 0.046, 0.6, 0.12, 0, (Math.random() - 0.5) * 0.4);
      if (Math.random() < 0.07) this.sparks(this.v.x, this.v.y, this.v.z, this.w.x * 30, this.w.y * 30, this.w.z * 30, 9, 40, 0.25);
    }
  }

  /** A new match started: drop everything still in the air. */
  reset(): void {
    this.particles.clear();
    this.ribbons.clear();
    this.debris.clear();
    this.timed = [];
    this.emitters = [];
    for (const s of this.streamers) s.left = 0;
  }

  dispose(): void {
    this.particles.dispose();
    this.ribbons.dispose();
    this.bolts.dispose();
    this.shields.dispose();
    this.debris.dispose();
    for (const l of this.lights) l.light.dispose();
  }
}
