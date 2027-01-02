import * as THREE from 'three';
import { LAST_LIGHT } from '../../shared/constants';
import type { CapitalState, FrameResult, ProjectileState, ShipClassId, ShipState, SimEvent, Team, WorldState } from '../../shared/types';
import { EVADE } from '../../shared/ships';
import { moonHeight, rng, vec, WORLD } from '../worldMap';

// A scripted dogfight with no sim: five pairs chase each other on fixed curves
// through the arena, shoot, die and come back. Enough to judge the renderer.

type Path = (t: number, out: THREE.Vector3) => THREE.Vector3;
const TAU = Math.PI * 2;
const LASER_SPEED = 1100;
const MISSILE_SPEED = 330;

export const moonPoint = (u: number, v: number, alt: number, out: THREE.Vector3): THREE.Vector3 => {
  const { radius, frame, center } = WORLD.moon;
  const k = Math.sqrt(1 - (u * u + v * v) / (radius * radius));
  const h = radius + moonHeight(u, v) + alt;
  return out.set(
    center[0] + h * ((u / radius) * frame.u[0] + k * frame.pole[0]),
    center[1] + h * ((u / radius) * frame.u[1] + k * frame.pole[1]),
    center[2] + h * ((u / radius) * frame.u[2] + k * frame.pole[2] + v / radius),
  );
};

/** Where each pair flies. Speeds land near 120 to 220 m/s. */
const PATHS: Path[] = [
  // Weaving between the ring and the Helios flagship.
  (t, o) => o.set(620 * Math.sin(t * 0.21) + 260 * Math.sin(t * 0.37 + 1), 180 + 210 * Math.sin(t * 0.29), -1230 + 520 * Math.cos(t * 0.21)),
  // Around the ring's rim.
  (t, o) => o.set(Math.cos(t * 0.11 + 0.6) * (1400 + 220 * Math.sin(t * 0.33)), Math.sin(t * 0.11 + 0.6) * (1400 + 220 * Math.sin(t * 0.33)), 230 * Math.sin(t * 0.33 + 1.57)),
  // Strafing the Umbra flagship.
  (t, o) => o.set(760 * Math.sin(t * 0.19), 170 + 130 * Math.sin(t * 0.38), 1800 + 340 * Math.cos(t * 0.19)),
  // Through the asteroid stream.
  (t, o) => o.set(-2900 + 700 * Math.sin(t * 0.14), 300 + 320 * Math.sin(t * 0.23), 1150 * Math.cos(t * 0.13)),
  // Down in the long canyon.
  (t, o) => { const v = 2300 * Math.sin(t * 0.062); return moonPoint(-150 + 480 * Math.cos(v / 1050), v, 95 + 25 * Math.sin(t * 0.7), o); },
];

const NAMES = ['You', 'Brisk', 'Tallow', 'Quill', 'Marrow', 'Sable', 'Onager', 'Fenn', 'Cinder', 'Vesper'];
const CLASSES: ShipClassId[] = ['fighter', 'interceptor', 'bomber', 'interceptor', 'fighter'];

export class FakeBattle {
  readonly state: WorldState;
  time = 24;
  autoFire = true;
  boost = false;
  private events: SimEvent[] = [];
  private nextId = 1000;
  private readonly r = rng(3);
  private readonly fireAt: number[] = [];
  private readonly evading = new Map<number, { left: number; dir: number }>();
  private readonly shotAt = new Map<number, number>();
  /** Extra path time per pair, so boost really does fly faster. */
  private readonly lead: number[] = PATHS.map(() => 0);
  private readonly a = new THREE.Vector3();
  private readonly b = new THREE.Vector3();
  private readonly c = new THREE.Vector3();
  private readonly q = new THREE.Quaternion();
  private readonly m = new THREE.Matrix4();

  constructor() {
    const ships: ShipState[] = [];
    for (let pair = 0; pair < 5; pair++) for (const role of [0, 1]) {
      const team = (role === 0 ? pair % 2 : 1 - (pair % 2)) as Team;
      const cls = CLASSES[(pair + role) % 5]!;
      ships.push({
        id: pair * 2 + role, pilotId: pair === 0 && role === 0 ? 'local' : null, name: NAMES[pair * 2 + role]!, team, cls,
        pos: [0, 0, 0], rot: [0, 0, 0, 1], vel: [0, 0, 0], throttle: 0.7, boosting: false,
        hull: 100, hullMax: 100, shield: 60, shieldMax: 60, energy: 1, heat: 0, missiles: 4, lockTargetId: -1, lockProgress: 0,
        alive: true, respawnIn: 0, kills: 0, deaths: 0,
      });
      this.fireAt.push(1 + this.r() * 3);
    }
    const capitals: CapitalState[] = WORLD.capitals.map((c) => ({
      id: c.id, team: c.team, pos: vec(c.pos), rot: [...c.rot], hull: 6000, hullMax: 6000, shielded: true, alive: true,
      hardpoints: WORLD.capitalHardpoints.map((h, i) => ({ id: c.id + 1 + i, kind: h.kind, localPos: vec(h.localPos), hp: h.hp, hpMax: h.hp, alive: true })),
    }));
    this.state = { tick: 0, phase: 'battle', timeLeft: 600, score: [0, 0], winner: null, ships, projectiles: [], capitals };
    this.step(0);
  }

  openReactor(capital: number): void {
    this.state.momentum = { bar: 0, attacker: capital === 0 ? 1 : 0, strength: 0.5, finale: true };
  }

  ship(id: number): ShipState {
    return this.state.ships[id]!;
  }

  private place(s: ShipState, dt: number): void {
    const pair = s.id >> 1;
    const chaser = (s.id & 1) === 0;
    const path = PATHS[pair]!;
    const t = this.time + this.lead[pair]! - (chaser ? 1.05 : 0);
    const h = 0.05;
    path(t, this.a); path(t + h, this.b); path(t - h, this.c);
    // Chasers fly a little off the line, as people do.
    if (chaser) { this.a.y += 7 * Math.sin(t * 0.9); this.b.y += 7 * Math.sin((t + h) * 0.9); this.c.y += 7 * Math.sin((t - h) * 0.9); }
    const vx = (this.b.x - this.c.x) / (2 * h); const vy = (this.b.y - this.c.y) / (2 * h); const vz = (this.b.z - this.c.z) / (2 * h);
    const ax = (this.b.x + this.c.x - 2 * this.a.x) / (h * h); const ay = (this.b.y + this.c.y - 2 * this.a.y) / (h * h); const az = (this.b.z + this.c.z - 2 * this.a.z) / (h * h);
    const rate = 1 + (s.boosting ? 1.0 : 0);
    s.pos = [this.a.x, this.a.y, this.a.z];
    s.vel = [vx * rate, vy * rate, vz * rate];
    const dir = this.b.set(vx, vy, vz).normalize();
    // Bank into the turn: up leans towards the acceleration.
    const up = this.c.set(ax * 0.085, 1 + ay * 0.02, az * 0.085).normalize();
    this.m.lookAt(ORIGIN, dir, up);
    this.q.setFromRotationMatrix(this.m);
    const ev = this.evading.get(s.id);
    if (ev) {
      ev.left -= dt;
      s.evadeTime = Math.max(0, ev.left);
      const k = 1 - s.evadeTime / EVADE.time;
      this.q.multiply(ROLL.setFromAxisAngle(Z, -ev.dir * TAU * k * k * (3 - 2 * k)));
      if (ev.left <= 0) this.evading.delete(s.id);
    }
    s.rot = [this.q.x, this.q.y, this.q.z, this.q.w];
  }

  private shoot(s: ShipState, kind: 'laser' | 'missile', target: ShipState): void {
    const side = (this.nextId & 1 ? 1 : -1) * (kind === 'laser' ? 3.4 : 2);
    this.q.set(s.rot[0], s.rot[1], s.rot[2], s.rot[3]);
    const p = this.a.set(side, kind === 'laser' ? 0 : -1, -7).applyQuaternion(this.q);
    p.x += s.pos[0]; p.y += s.pos[1]; p.z += s.pos[2];
    const speed = kind === 'laser' ? LASER_SPEED : MISSILE_SPEED;
    const d = Math.hypot(target.pos[0] - p.x, target.pos[1] - p.y, target.pos[2] - p.z) / speed;
    const miss = this.r() < 0.45 ? 14 : 3;
    const dir = this.b.set(
      target.pos[0] + target.vel[0] * d - p.x + (this.r() - 0.5) * miss,
      target.pos[1] + target.vel[1] * d - p.y + (this.r() - 0.5) * miss,
      target.pos[2] + target.vel[2] * d - p.z + (this.r() - 0.5) * miss,
    ).normalize();
    const id = this.nextId++;
    this.state.projectiles.push({ id, kind, ownerId: s.id, team: s.team, pos: [p.x, p.y, p.z], vel: [dir.x * speed, dir.y * speed, dir.z * speed], targetId: target.id });
    this.shotAt.set(id, this.time);
    this.events.push({ type: 'fire', ownerId: s.id, kind, pos: [p.x, p.y, p.z], dir: [dir.x, dir.y, dir.z], team: s.team });
  }

  private flak(c: CapitalState): void {
    const guns = c.hardpoints.filter((h) => h.kind === 'turret' && h.alive);
    const g = guns[Math.floor(this.r() * guns.length)];
    const foes = this.state.ships.filter((s) => s.team !== c.team && s.alive);
    if (!g || !c.alive) return;
    this.q.set(...c.rot);
    const p = this.a.set(...g.localPos).applyQuaternion(this.q);
    p.x += c.pos[0]; p.y += c.pos[1] + 8; p.z += c.pos[2];
    foes.sort((x, y) => dist2(x, p) - dist2(y, p));
    const f = foes[0];
    if (!f || dist2(f, p) > 1500 ** 2) return;
    const d = Math.sqrt(dist2(f, p)) / 620;
    const dir = this.b.set(f.pos[0] + f.vel[0] * d - p.x + (this.r() - 0.5) * 90, f.pos[1] + f.vel[1] * d - p.y + (this.r() - 0.5) * 90, f.pos[2] + f.vel[2] * d - p.z + (this.r() - 0.5) * 90).normalize();
    const id = this.nextId++;
    this.state.projectiles.push({ id, kind: 'flak', ownerId: g.id, team: c.team, pos: [p.x, p.y, p.z], vel: [dir.x * 620, dir.y * 620, dir.z * 620], targetId: f.id });
    this.shotAt.set(id, this.time + d - 100);
    this.events.push({ type: 'fire', ownerId: g.id, kind: 'flak', pos: [p.x, p.y, p.z], dir: [dir.x, dir.y, dir.z], team: c.team });
  }

  private damage(s: ShipState, byId: number, pos: [number, number, number], amount: number): void {
    const onShield = s.shield > 0;
    this.events.push({ type: 'hit', targetId: s.id, byId, pos, onShield, damage: amount });
    if (onShield) s.shield = Math.max(0, s.shield - amount);
    else s.hull -= amount;
    if (s.hull <= 0) this.kill(s, byId);
  }

  kill(s: ShipState, byId: number): void {
    if (!s.alive) return;
    s.alive = false; s.hull = 0; s.respawnIn = 4.5; s.deaths++;
    this.events.push({ type: 'explode', what: 'ship', id: s.id, pos: vec(s.pos), team: s.team }, { type: 'kill', killerId: byId, victimId: s.id });
  }

  step(dt: number): void {
    this.time += dt;
    this.state.tick += Math.round(dt * 60);
    const me = this.ship(0);
    me.boosting = this.boost;
    if (this.boost) this.lead[0]! += dt * 1.0;
    for (const s of this.state.ships) {
      if (!s.alive) {
        s.respawnIn -= dt;
        if (s.respawnIn <= 0) {
          s.alive = true; s.hull = s.hullMax; s.shield = s.shieldMax;
          this.place(s, dt);
          this.events.push({ type: 'spawn', shipId: s.id });
        }
        continue;
      }
      s.throttle = 0.72 + 0.2 * Math.sin(this.time * 0.4 + s.id);
      if (s.id > 1) {
        s.boosting = Math.sin(this.time * 0.31 + s.id * 2.1) > 0.86;
      }
      s.shield = Math.min(s.shieldMax, s.shield + dt * 3);
      this.place(s, dt);
    }
    if (this.autoFire && dt > 0) {
      for (const s of this.state.ships) {
        if ((s.id & 1) === 1 || !s.alive) continue;
        const target = this.ship(s.id + 1);
        if (!target.alive) continue;
        // Bursts of about a second with a pause between them.
        const beat = (this.time * 0.42 + s.id * 0.37) % 1;
        this.fireAt[s.id]! -= dt;
        if (beat < 0.45 && this.fireAt[s.id]! <= 0) { this.fireAt[s.id] = 0.12; this.shoot(s, 'laser', target); }
        if (this.r() < dt * 0.05) this.shoot(s, 'missile', target);
      }
      for (const c of this.state.capitals) if (this.r() < dt * 2.2) this.flak(c);
    }
    this.fly(dt);
  }

  private fly(dt: number): void {
    const ps = this.state.projectiles;
    for (let i = ps.length - 1; i >= 0; i--) {
      const p: ProjectileState = ps[i]!;
      const target = this.state.ships[p.targetId];
      const age = this.time - (this.shotAt.get(p.id) ?? 0);
      if (p.kind === 'missile' && target?.alive) {
        this.a.set(target.pos[0] - p.pos[0], target.pos[1] - p.pos[1], target.pos[2] - p.pos[2]).normalize().multiplyScalar(MISSILE_SPEED);
        const k = 1 - Math.exp(-2.6 * dt);
        this.b.set(...p.vel).lerp(this.a, k);
        // A little corkscrew, so the smoke has something to say.
        this.b.x += Math.sin(age * 9 + p.id) * 90 * dt; this.b.y += Math.cos(age * 9 + p.id) * 90 * dt;
        this.b.setLength(MISSILE_SPEED);
        p.vel = [this.b.x, this.b.y, this.b.z];
      }
      const before = this.a.set(...p.pos);
      p.pos = [p.pos[0] + p.vel[0] * dt, p.pos[1] + p.vel[1] * dt, p.pos[2] + p.vel[2] * dt];
      let gone = age > (p.kind === 'missile' ? 6 : 2.2) && p.kind !== 'flak';
      if (p.kind === 'flak') {
        const end = (this.shotAt.get(p.id) ?? 0) + 100;
        if (this.time >= end) { this.events.push({ type: 'flakburst', pos: vec(p.pos), team: p.team }); gone = true; }
      } else if (target?.alive && dt > 0) {
        // Closest point of this step's segment to the target.
        const seg = this.b.set(...p.pos).sub(before);
        const to = this.c.set(...target.pos).sub(before);
        const k = THREE.MathUtils.clamp(to.dot(seg) / Math.max(1e-6, seg.lengthSq()), 0, 1);
        const miss = to.addScaledVector(seg, -k);
        if (miss.length() < 7.5) {
          const at: [number, number, number] = [before.x + seg.x * k, before.y + seg.y * k, before.z + seg.z * k];
          if (p.kind === 'missile') this.events.push({ type: 'explode', what: 'missile', id: p.id, pos: at, team: p.team });
          this.damage(target, p.ownerId, at, p.kind === 'missile' ? 60 : 8);
          gone = true;
        }
      }
      if (gone) { ps.splice(i, 1); this.shotAt.delete(p.id); }
    }
  }

  // ------------------------------------------------------------ one key, one effect

  /** Ships ahead of the player for the triggered effects to land on. */
  private get mark(): ShipState {
    return this.ship(1);
  }
  private near(s: ShipState, x: number, y: number, z: number): [number, number, number] {
    this.a.set(x, y, z).applyQuaternion(this.q.set(...s.rot));
    return [s.pos[0] + this.a.x, s.pos[1] + this.a.y, s.pos[2] + this.a.z];
  }

  shieldHit(): void {
    this.mark.shield = 60;
    this.events.push({ type: 'hit', targetId: 1, byId: 0, pos: this.near(this.mark, 3, 3, 7), onShield: true, damage: 30 });
  }
  hullHit(): void {
    this.events.push({ type: 'hit', targetId: 1, byId: 0, pos: this.near(this.mark, 1, 1, 4), onShield: false, damage: 30 });
  }
  hurtMe(): void {
    this.damage(this.ship(0), 1, this.near(this.ship(0), 5, 2, -4), 18);
  }
  explodeTarget(): void {
    this.kill(this.mark, 0);
  }
  /** The ship ahead becomes a boss of Last Light; again, and it is one of the other side. */
  boss(): void {
    const s = this.mark;
    if (s.scale) s.team = s.team === 0 ? 1 : 0;
    Object.assign(s, { cls: 'bomber', scale: LAST_LIGHT.boss.scale });
  }
  dieNow(): void {
    this.kill(this.ship(0), 1);
  }
  missile(): void {
    if (this.mark.alive) this.shoot(this.ship(0), 'missile', this.mark);
  }
  flakBurst(): void {
    const p = this.near(this.ship(0), (this.r() - 0.5) * 60, (this.r() - 0.2) * 30, -90 - this.r() * 60);
    this.events.push({ type: 'flakburst', pos: p, team: 1 });
  }
  impact(): void {
    this.events.push({ type: 'impact', kind: 'laser', pos: this.near(this.ship(0), 8, -4, -70) });
  }
  evade(dir: -1 | 1): void {
    this.evading.set(0, { left: EVADE.time, dir });
    this.events.push({ type: 'evade', shipId: 0, dir });
  }
  cripple(): void {
    const s = this.ship(0);
    s.shield = 0;
    s.hull = s.hull < 40 ? 100 : 18;
  }
  hardpoint(cap = 0): void {
    const c = this.state.capitals[cap]!;
    const h = c.hardpoints.find((x) => x.alive && x.kind !== 'engine');
    if (!h) return;
    h.alive = false; h.hp = 0;
    this.q.set(...c.rot);
    this.a.set(...h.localPos).applyQuaternion(this.q);
    this.events.push({ type: 'explode', what: 'hardpoint', id: h.id, pos: [c.pos[0] + this.a.x, c.pos[1] + this.a.y, c.pos[2] + this.a.z], team: c.team });
    c.shielded = c.hardpoints.some((x) => x.kind === 'shieldgen' && x.alive);
  }
  capitalHit(cap = 0): void {
    const c = this.state.capitals[cap]!;
    this.q.set(...c.rot);
    this.a.set(-262, 20 + this.r() * 60, this.r() * 300 - 60).applyQuaternion(this.q);
    this.events.push({ type: 'hit', targetId: c.id, byId: 0, pos: [c.pos[0] + this.a.x, c.pos[1] + this.a.y, c.pos[2] + this.a.z], onShield: true, damage: 60 });
  }
  capital(cap = 0): void {
    const c = this.state.capitals[cap]!;
    if (!c.alive) return;
    c.alive = false; c.hull = 0; c.shielded = false;
    this.events.push({ type: 'explode', what: 'capital', id: c.id, pos: vec(c.pos), team: c.team });
  }
  revive(): void {
    for (const c of this.state.capitals) {
      c.alive = true; c.hull = c.hullMax; c.shielded = true;
      for (const h of c.hardpoints) { h.alive = true; h.hp = h.hpMax; }
    }
  }

  private readonly out: FrameResult = { state: null as unknown as WorldState, events: [] };
  frame(): FrameResult {
    this.out.state = this.state;
    this.out.events = this.events;
    this.events = [];
    return this.out;
  }
}

const ORIGIN = new THREE.Vector3();
const Z = new THREE.Vector3(0, 0, 1);
const ROLL = new THREE.Quaternion();
const dist2 = (s: ShipState, p: THREE.Vector3): number => (s.pos[0] - p.x) ** 2 + (s.pos[1] - p.y) ** 2 + (s.pos[2] - p.z) ** 2;
