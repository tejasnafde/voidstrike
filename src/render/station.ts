import * as THREE from 'three';
import { Builder, hullMaterial, type Plating } from './materials';
import type { ArcCollider, BoxCollider, CapsuleCollider } from './mapSnapshot';
import { rng, WORLD } from './worldMap';

// The derelict ring, drawn over the sim's collider list part by part. Dead long
// enough that its plating has peeled off the frames; a few circuits still run.

const SIDES = 10;

export interface Station {
  object: THREE.Group;
  update(time: number): void;
  dispose(): void;
}

const BONE = [new THREE.Color(0.42, 0.385, 0.33), new THREE.Color(0.32, 0.30, 0.265), new THREE.Color(0.215, 0.128, 0.078), new THREE.Color(0.17, 0.185, 0.17)];
const STEEL = new THREE.Color(0.10, 0.094, 0.086);
const WARM = new THREE.Color(5.5, 2.9, 1.1);
const COLD = new THREE.Color(1.6, 2.6, 2.7);

export function createStation(plating: Plating): Station {
  const { center, parts } = WORLD.station;
  const r = rng(31337);
  const object = new THREE.Group();
  object.position.set(center[0], center[1], center[2]);
  const shell = hullMaterial(plating, { metalness: 0.4, bump: 2.2 });
  const lamp = new THREE.MeshBasicMaterial({ vertexColors: true });
  // Interiors never see the sun, so their lamp light is baked into vertex colours.
  const inside = new THREE.MeshBasicMaterial({ vertexColors: true, map: plating.map });
  const geometries: THREE.BufferGeometry[] = [];

  const add = (hull: Builder, lights: Builder, lined?: Builder): void => {
    for (const [b, m] of [[hull, shell], [lights, lamp], [lined, inside]] as const) {
      if (!b || b.empty) continue;
      const g = b.build();
      geometries.push(g);
      const mesh = new THREE.Mesh(g, m);
      mesh.castShadow = mesh.receiveShadow = m === shell;
      object.add(mesh);
    }
  };
  const paint = (b: Builder): void => {
    const k = r();
    b.color.copy(BONE[k < 0.72 ? 0 : k < 0.95 ? 1 : k < 0.975 ? 3 : 2]!).multiplyScalar(0.80 + r() * 0.26);
  };

  function buildArc(c: ArcCollider): void {
    const R = c.ringRadius;
    const T = c.outer;
    const hollow = c.inner > 0;
    // Facets sag inside their corners; this puts the flats, not the corners, on the radius.
    const poly = 1 / Math.cos(Math.PI / SIDES);
    // Point on the tube: a along the ring, k around the tube, q from the tube's centre.
    const at = (a: number, k: number, q: number): THREE.Vector3 => {
      const t = ((k + 0.5) / SIDES) * Math.PI * 2;
      const rad = R + Math.cos(t) * q;
      return new THREE.Vector3(Math.cos(a) * rad, Math.sin(a) * rad, Math.sin(t) * q);
    };
    const step = 0.0262; // about 37 m
    const n = Math.round(c.sweep / step);
    const da = c.sweep / n;
    const gap = 1.1 / R;
    const CHUNK = 14;
    for (let first = 0; first < n; first += CHUNK) {
      const b = new Builder();
      const l = new Builder();
      const n1 = new Builder();
      n1.far = new THREE.Color();
      const last = Math.min(n, first + CHUNK);
      for (let i = first; i < last; i++) {
        const a0 = c.start + i * da;
        const a1 = a0 + da;
        // Damage grows towards the torn ends.
        const toEnd = Math.min(i, n - 1 - i);
        const torn = toEnd < 3 ? 0.62 - toEnd * 0.17 : 0.055;
        const band = r() < 0.05;
        for (let k = 0; k < SIDES; k++) {
          // Under-structure, always there: this is what the collider is.
          b.color.copy(STEEL).multiplyScalar(0.75 + r() * 0.3);
          b.quad(at(a0, k, T - 6), at(a1, k, T - 6), at(a1, k + 1, T - 6), at(a0, k + 1, T - 6), r(), r());
          if (r() > torn) {
            paint(b);
            if (band) b.color.copy(BONE[2]!);
            const q = T + 1 + (r() < 0.26 ? 2.4 : 0);
            const split = r() < 0.35 ? 0.5 : 1;
            for (let h = 0; h < 1; h += split) {
              const s0 = a0 + gap + (da - gap * 2) * h;
              const s1 = a0 + gap + (da - gap * 2) * (h + split) - (split < 1 ? gap : 0);
              const [p0, p1, p2, p3] = [at(s0, k + 0.02, q), at(s1, k + 0.02, q), at(s1, k + 0.98, q), at(s0, k + 0.98, q)];
              b.quad(p0, p1, p2, p3, r(), r());
              // Plate edges, so peeled plating shows its thickness.
              b.quad(at(s0, k + 0.02, q - 4), p0, p3, at(s0, k + 0.98, q - 4));
              b.quad(p1, at(s1, k + 0.02, q - 4), at(s1, k + 0.98, q - 4), p2);
            }
          } else if (r() < 0.6) {
            b.color.copy(STEEL).multiplyScalar(1.8);
            b.rod(at(a0, k, T - 3), at(a1, k + 1, T - 3), 1.4, 4);
          }
          b.color.copy(STEEL).multiplyScalar(1.5);
          b.rod(at(a0, k, T), at(a1, k, T), 1.8, 4);
        }
        // Frame hoop every step, a heavy one every fourth.
        const heavy = i % 4 === 0;
        b.color.copy(heavy ? BONE[1]! : STEEL).multiplyScalar(heavy ? 0.9 : 1.6);
        const w = (heavy ? 5 : 2) / R;
        const hq = T + (heavy ? 4 : 2);
        for (let k = 0; k < SIDES; k++) {
          b.quad(at(a0 - w, k, hq), at(a0 + w, k, hq), at(a0 + w, k + 1, hq), at(a0 - w, k + 1, hq));
          b.quad(at(a0 - w, k, T - 5), at(a0 - w, k, hq), at(a0 - w, k + 1, hq), at(a0 - w, k + 1, T - 5));
          b.quad(at(a0 + w, k, hq), at(a0 + w, k, T - 5), at(a0 + w, k + 1, T - 5), at(a0 + w, k + 1, hq));
        }
        if (hollow) {
          const q = (c.inner + 7) * poly;
          const lit = r() < 0.86;
          const flat = lit ? 1 : 0.22;
          // Light at side position k from the warm line (1.5) and the cold one (6.5).
          const bake = (k: number, alb: number, out: THREE.Color): void => {
            const fall = (x: number): number => { const d = Math.min(Math.abs(k - x), SIDES - Math.abs(k - x)); return 0.055 + 1.0 / (1 + d * d * 2.6); };
            const w = fall(1.5) * flat; const cd = fall(6.5) * flat * 0.8;
            out.setRGB(alb * (w * 0.62 + cd * 0.13), alb * (w * 0.33 + cd * 0.25), alb * (w * 0.13 + cd * 0.27));
          };
          for (let k = 0; k < SIDES; k++) {
            const alb = 0.42 + r() * 0.34;
            bake(k, alb, n1.color); bake(k + 1, alb, n1.far!);
            n1.quad(at(a1, k, q), at(a0, k, q), at(a0, k + 1, q), at(a1, k + 1, q), r(), r());
            for (const e of [0, 0.5]) {
              const m = a0 + da * e;
              const hw = 1.3 / R;
              const iq = (c.inner + (e ? 3.5 : 0.8)) * poly;
              bake(k, e ? 0.5 : 1.15, n1.color); bake(k + 1, e ? 0.5 : 1.15, n1.far!);
              n1.quad(at(m + hw, k, iq), at(m - hw, k, iq), at(m - hw, k + 1, iq), at(m + hw, k + 1, iq));
              n1.quad(at(m - hw, k, iq), at(m - hw, k, q), at(m - hw, k + 1, q), at(m - hw, k + 1, iq));
              n1.quad(at(m + hw, k, q), at(m + hw, k, iq), at(m + hw, k + 1, iq), at(m + hw, k + 1, q));
            }
          }
          // Two guide lines of lamps, with dead ones: they draw the curve ahead of you.
          for (const k of [1.5, 6.5]) if (lit) for (const e of [0.25, 0.75]) if (r() < 0.86) {
            l.color.copy(k < 4 ? WARM : COLD).multiplyScalar(k < 4 ? 0.9 : 0.6);
            const m = a0 + da * e;
            const hw = 5 / R;
            const iq = c.inner + 5.4;
            l.quad(at(m + hw, k - 0.035, iq), at(m - hw, k - 0.035, iq), at(m - hw, k + 0.035, iq), at(m + hw, k + 0.035, iq));
          }
        }
        // Low machinery on the plating.
        for (let j = 0; j < 3; j++) if (r() < 0.62) {
          const k = Math.floor(r() * SIDES);
          const m = a0 + da * (0.2 + 0.6 * r());
          const t = ((k + 1) / SIDES) * Math.PI * 2;
          const p = at(m, k + 0.5, T * 0.955 + 2);
          b.frame.makeRotationFromEuler(new THREE.Euler(0, 0, m, 'ZYX')).multiply(new THREE.Matrix4().makeRotationY(-t)).setPosition(p);
          paint(b);
          const h = 2 + r() * 6;
          const sy = 5 + r() * 16;
          const sz = 4 + r() * 16;
          b.box(h / 2, 0, 0, h, sy, sz);
          if (r() < 0.5) { b.color.copy(STEEL).multiplyScalar(1.4); b.box(h + 1, sy * 0.1, 0, 2.4, sy * 0.5, sz * 0.6); }
          b.frame.identity();
        }
        if (!hollow && r() < 0.30) for (let j = 0; j < 9; j++) if (r() < 0.55) {
          // Port lights that still draw power.
          const k = [1.5, 2.5, 6.5, 7.5][Math.floor(r() * 4)]!;
          l.color.copy(r() < 0.8 ? WARM : COLD).multiplyScalar(0.12 + r() * 0.35);
          const m = a0 + da * (0.1 + 0.09 * j);
          const hw = 0.9 / R;
          const q = T * 0.955 + 3.6;
          l.quad(at(m - hw, k - 0.012, q), at(m + hw, k - 0.012, q), at(m + hw, k + 0.012, q), at(m - hw, k + 0.012, q));
        }
      }
      // Torn ends: a bulkhead (or the open tunnel's lip) and bent longerons.
      for (const end of [0, 1]) {
        if ((end === 0 && first > 0) || (end === 1 && last < n)) continue;
        const a = c.start + c.sweep * end;
        const s = end ? 1 : -1;
        const inner = hollow ? c.inner + 7 : 0;
        for (let k = 0; k < SIDES; k++) {
          b.color.copy(STEEL).multiplyScalar(0.7 + r() * 0.7);
          const q = [at(a, k, inner), at(a, k, T - 6), at(a, k + 1, T - 6), at(a, k + 1, inner)] as const;
          if (end) b.quad(q[0], q[3], q[2], q[1], r(), r());
          else b.quad(q[0], q[1], q[2], q[3], r(), r());
          for (let j = 0; j < 3; j++) {
            b.color.copy(STEEL).multiplyScalar(1.9);
            const kk = k + r();
            const p = at(a, kk, T - 4 - r() * (T - inner - 8));
            const e = at(a + (s * (5 + r() ** 2 * 24)) / R, kk + (r() - 0.5) * 0.3, T - 6 + (r() - 0.6) * 14);
            b.rod(p, e, 0.7 + r() * 1.2, 4);
          }
        }
      }
      add(b, l, n1);
    }
  }

  function buildModule(c: BoxCollider): void {
    const b = new Builder();
    const l = new Builder();
    const [hx, hy, hz] = c.half;
    b.frame.compose(new THREE.Vector3(...c.pos), new THREE.Quaternion(...c.rot), new THREE.Vector3(1, 1, 1));
    l.frame.copy(b.frame);
    // Stacked decks with set-backs instead of one box.
    const decks = 4;
    for (let i = 0; i < decks; i++) {
      const y = -hy + (hy * 2 * (i + 0.5)) / decks;
      const inset = 1 - 0.10 * (i % 2) - r() * 0.06;
      paint(b);
      b.box(-hx * 0.06, y, 0, hx * 1.9 * inset, (hy * 2) / decks - 3, hz * 2 * inset);
      b.color.copy(STEEL);
      b.box(-hx * 0.06, y + hy / decks, 0, hx * 1.7, 4, hz * 1.8);
      for (let w = 0; w < 18; w++) if (r() < 0.32) {
        l.color.copy(r() < 0.8 ? WARM : COLD).multiplyScalar(0.12 + r() * 0.42);
        l.box(hx * (0.95 * inset - 0.06) + 0.2, y + (Math.floor(r() * 2) - 0.5) * 9, (w / 17 - 0.5) * hz * 1.8 * inset, 0.5, 1.8, 2.8);
      }
    }
    for (let i = 0; i < 46; i++) {
      const s = r() < 0.5 ? 1 : -1;
      const h = 2 + r() * 7;
      paint(b);
      if (r() < 0.5) b.box((r() - 0.5) * hx * 1.6, (r() - 0.5) * hy * 1.7, s * (hz * 0.92 + h / 2), 4 + r() * 16, 4 + r() * 20, h);
      else b.box(hx * 0.86 + h / 2, (r() - 0.5) * hy * 1.7, (r() - 0.5) * hz * 1.6, h, 4 + r() * 20, 4 + r() * 16);
    }
    // The stalk that carries it.
    b.color.copy(STEEL).multiplyScalar(1.3);
    b.box(-hx - 5, 0, 0, 22, hy * 0.9, hz * 0.8);
    add(b, l);
  }

  function buildSpoke(c: CapsuleCollider): void {
    const b = new Builder();
    const a = new THREE.Vector3(...c.a);
    const d = new THREE.Vector3(...c.b).sub(a);
    const len = d.length();
    d.normalize();
    const s = new THREE.Vector3(-d.y, d.x, 0);
    const W = c.radius * 0.74;
    const at = (q: number, u: number, v: number): THREE.Vector3 => a.clone().addScaledVector(d, q).addScaledVector(s, u).setZ(v);
    const n = Math.round(len / 38);
    const st = len / n;
    const corners = [[W, W], [-W, W], [-W, -W], [W, -W]] as const;
    for (let i = 0; i < n; i++) {
      b.color.copy(STEEL).multiplyScalar(1.7);
      for (let k = 0; k < 4; k++) {
        const [u0, v0] = corners[k]!;
        const [u1, v1] = corners[(k + 1) % 4]!;
        b.rod(at(i * st, u0, v0), at((i + 1) * st, u0, v0), 2.6, 5);
        b.rod(at(i * st, u0, v0), at(i * st, u1, v1), 1.6, 4);
        b.rod(at(i * st, u0, v0), at((i + 1) * st, u1, v1), 1.2, 4);
      }
    }
    b.color.copy(BONE[3]!);
    b.rod(at(-30, 0, 0), at(len, 0, 0), 8, 10);
    b.color.copy(BONE[2]!).multiplyScalar(0.8);
    b.rod(at(0, 8, 9), at(len, 8, 9), 2.2, 6);
    add(b, new Builder());
  }

  function buildHub(): void {
    const b = new Builder();
    const l = new Builder();
    const bore = new Builder();
    const p = (rad: number, z: number, j: number, sides: number): THREE.Vector3 =>
      new THREE.Vector3(Math.cos((j / sides) * Math.PI * 2) * rad, Math.sin((j / sides) * Math.PI * 2) * rad, z);
    // Surface of revolution, plate by plate; out = 1 faces outward.
    const band = (r0: number, z0: number, r1: number, z1: number, out: 1 | -1, sides = 32, dark = false): void => {
      for (let k = 0; k < sides; k++) {
        if (dark) b.color.copy(STEEL).multiplyScalar(0.9 + r() * 0.8); else paint(b);
        const q = [p(r0, z0, k, sides), p(r0, z0, k + 1, sides), p(r1, z1, k + 1, sides), p(r1, z1, k, sides)] as const;
        if (out > 0) b.quad(q[0], q[1], q[2], q[3], r(), r()); else b.quad(q[1], q[0], q[3], q[2], r(), r());
      }
    };
    // Central pipe: outer skin in stepped rings, flared mouths, lined bore.
    for (const s of [-1, 1] as const) {
      const o = s as 1 | -1;
      band(150, s * 90, 150, s * 128, o);
      band(150, s * 128, 138, s * 134, o, 32, true);
      band(138, s * 134, 138, s * 196, o);
      band(138, s * 196, 150, s * 204, o, 32, true);
      band(150, s * 204, 150, s * 248, o);
      band(150, s * 248, 132, s * 260, o);
      band(132, s * 260, 72, s * 260, o, 32, true);
      band(72, s * 260, 56, s * 236, o, 32, true);
    }
    for (let z = -236; z < 236; z += 59) {
      const lining = (r0: number, z0: number, r1: number, z1: number, out: 1 | -1, gain: number): void => {
        for (let k = 0; k < 20; k++) {
          // Four lamp lines, one per quarter.
          const near = 1 - Math.abs(((k + 0.5) % 5) - 2.5) / 2.5;
          const g = gain * (0.10 + 0.55 * near * near) * (0.75 + r() * 0.5);
          bore.color.setRGB(g * 0.60, g * 0.38, g * 0.19);
          const q = [p(r0, z0, k, 20), p(r0, z0, k + 1, 20), p(r1, z1, k + 1, 20), p(r1, z1, k, 20)] as const;
          if (out > 0) bore.quad(q[0], q[1], q[2], q[3], r(), r()); else bore.quad(q[1], q[0], q[3], q[2], r(), r());
        }
      };
      lining(58, z + 4, 58, z + 59, -1, 1);
      lining(56, z, 56, z + 4, -1, 1.7);
      lining(58, z, 56, z, 1, 0.8); lining(56, z + 4, 58, z + 4, 1, 0.8);
      for (let j = 0; j < 4; j++) if (r() < 0.88) {
        const a = (j / 4) * Math.PI * 2 + 0.785;
        l.color.copy(WARM).multiplyScalar(0.8);
        l.frame.makeRotationZ(a).setPosition(Math.cos(a) * 56.4, Math.sin(a) * 56.4, z + 32);
        l.box(0, 0, 0, 0.8, 1.6, 17);
      }
    }
    l.frame.identity();
    // Drum: a rim of habitation decks around the pipe.
    band(240, -34, 240, 34, 1, 40); band(240, 34, 232, 40, 1, 40, true); band(240, -34, 232, -40, -1, 40, true);
    band(232, 40, 232, 84, 1, 40); band(232, -84, 232, -40, 1, 40);
    band(232, 84, 214, 90, 1, 40); band(214, -90, 232, -84, 1, 40);
    band(214, 90, 150, 90, 1, 40); band(150, -90, 214, -90, 1, 40);
    for (let k = 0; k < 150; k++) {
      const a = r() * Math.PI * 2;
      const face = r() < 0.55;
      const s = r() < 0.5 ? 1 : -1;
      paint(b);
      const h = 2 + r() * 8;
      const rad = 160 + r() * 48;
      if (face) { b.frame.makeRotationZ(a).setPosition(Math.cos(a) * rad, Math.sin(a) * rad, s * (89 + h / 2)); b.box(0, 0, 0, 6 + r() * 22, 6 + r() * 22, h); }
      else { b.frame.makeRotationZ(a).setPosition(Math.cos(a) * (231 + h / 2), Math.sin(a) * (231 + h / 2), s * (46 + r() * 32)); b.box(0, 0, 0, h, 6 + r() * 26, 5 + r() * 14); }
    }
    b.frame.identity();
    for (let k = 0; k < 120; k++) if (r() < 0.4) {
      const a = (k / 120) * Math.PI * 2;
      const z = (Math.floor(r() * 4) - 1.5) * 14;
      l.color.copy(WARM).multiplyScalar(0.12 + r() * 0.4);
      l.frame.makeRotationZ(a).setPosition(Math.cos(a) * 240.4, Math.sin(a) * 240.4, z);
      l.box(0, 0, 0, 1.2, 4, 1.8);
    }
    l.frame.identity();
    add(b, l, bore);
  }

  for (const part of parts) {
    const c = part.collider;
    if (c.shape === 'arc') buildArc(c);
    else if (c.shape === 'capsule') buildSpoke(c);
    else if (c.shape === 'box') buildModule(c);
  }
  buildHub();

  return {
    object,
    update(time) {
      // One failing circuit for the whole ring: mostly steady, sometimes it dips.
      const f = Math.sin(time * 0.7) > 0.93 ? 0.35 + 0.65 * Math.abs(Math.sin(time * 41) * Math.sin(time * 23)) : 1;
      lamp.color.setScalar(f);
      inside.color.setScalar(f);
    },
    dispose() {
      for (const g of geometries) g.dispose();
      shell.dispose();
      lamp.dispose();
      inside.dispose();
    },
  };
}
