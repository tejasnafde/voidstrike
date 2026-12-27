import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Builder, createStencils, createWindows, hullMaterial, type Plating, STENCILS } from './materials';
import type { ArcCollider, BoxCollider, CapsuleCollider } from '../shared/map';
import { castShadow } from './shadow';
import { settle } from './still';
import { rng, WORLD } from './worldMap';

// The derelict ring, drawn over the sim's collider list part by part. Dead long
// enough that its plating has peeled off the frames; a few circuits still run.

const SIDES = 10;
/** Sides of the ring that carry the service trenches. */
const TRENCH = new Set([2, 7]);
/** Place across the trench, radius, BONE tone and gain of each pipe. */
const PIPES = [[0.30, 1.5, 0, 0.75], [0.40, 0.8, 2, 1.1], [0.47, 0.8, 3, 1.2], [0.66, 2.1, 1, 0.8]] as const;

export interface Station {
  object: THREE.Group;
  update(time: number): void;
  dispose(): void;
}

const BONE = [new THREE.Color(0.47, 0.46, 0.435), new THREE.Color(0.27, 0.275, 0.28), new THREE.Color(0.27, 0.125, 0.062), new THREE.Color(0.14, 0.165, 0.17)];
const STEEL = new THREE.Color(0.10, 0.094, 0.086);
const WARM = new THREE.Color(5.5, 2.9, 1.1);
const RED = new THREE.Color(9, 0.7, 0.25);
const COLD = new THREE.Color(1.6, 2.6, 2.7);

/** Pauses after each stretch of hull. */
export function* createStation(plating: Plating): Generator<void, Station> {
  const { center, parts } = WORLD.station;
  const r = rng(31337);
  const object = new THREE.Group();
  object.position.set(center[0], center[1], center[2]);
  const shell = hullMaterial(plating, { metalness: 0.7, roughness: 0.74, bump: 2.6 });
  const lamp = new THREE.MeshBasicMaterial({ vertexColors: true });
  // Interiors never see the sun, so their lamp light is baked into vertex colours.
  const inside = new THREE.MeshBasicMaterial({ vertexColors: true, map: plating.map });
  const cabins = createWindows();
  const stencils = createStencils();
  /** Obstruction lights: they blink together, slowly. */
  const beacon = new THREE.MeshBasicMaterial({ vertexColors: true });
  const beacons = new Builder();
  const marks: { p: THREE.Vector3[]; cell: number }[] = [];
  const geometries: THREE.BufferGeometry[] = [];
  /** Lamps, cabins and lit interiors of all parts: little to draw, so one mesh each for the whole ring. */
  const small = new Map<THREE.Material, THREE.BufferGeometry[]>([[lamp, []], [cabins.material, []], [inside, []]]);

  const add = (hull: Builder, lights: Builder, windows?: Builder, lined?: Builder): void => {
    for (const [b, m] of [[hull, shell], [lights, lamp], [windows, cabins.material], [lined, inside]] as const) {
      if (!b || b.empty) continue;
      const g = b.build();
      if (m !== shell) {
        small.get(m)!.push(g);
        continue;
      }
      geometries.push(g);
      const mesh = new THREE.Mesh(g, m);
      castShadow(mesh);
      mesh.receiveShadow = true;
      object.add(mesh);
    }
  };
  const paint = (b: Builder): void => {
    const k = r();
    b.color.copy(BONE[k < 0.72 ? 0 : k < 0.95 ? 1 : k < 0.975 ? 3 : 2]!).multiplyScalar(0.86 + r() * 0.16);
  };
  /** Power reaching a stretch of cabins: most of the ring is dark, a few circuits still run. */
  const power = (w: Builder): void => {
    const k = r();
    const v = k < 0.34 ? 0.015 : k < 0.6 ? 0.25 + r() * 0.3 : 0.7 + r() * 0.6;
    w.color.setRGB(v, v, v);
  };

  function* buildArc(c: ArcCollider): Generator<void, void> {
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
    const tone: THREE.Color[] = [];
    const decks: boolean[] = [];
    for (let first = 0; first < n; first += CHUNK) {
      const b = new Builder();
      const l = new Builder();
      const w = new Builder();
      const n1 = new Builder();
      n1.far = new THREE.Color();
      const last = Math.min(n, first + CHUNK);
      for (let i = first; i < last; i++) {
        const a0 = c.start + i * da;
        const a1 = a0 + da;
        // Damage grows towards the torn ends.
        const toEnd = Math.min(i, n - 1 - i);
        const torn = toEnd < 3 ? 0.62 - toEnd * 0.17 : 0.055;
        // Paint and purpose change by sector, not by plate, so the ring reads as built, not tiled.
        if (i % 7 === 0 || i === first) for (let k = 0; k < SIDES; k++) {
          const p = r();
          tone[k] = (p < 0.62 ? BONE[0]! : p < 0.90 ? BONE[1]! : p < 0.95 ? BONE[3]! : BONE[2]!).clone().multiplyScalar(0.86 + r() * 0.2);
          decks[k] = !hollow && !TRENCH.has(k) && r() < 0.42;
        }
        for (let k = 0; k < SIDES; k++) {
          // Under-structure, always there: this is what the collider is.
          b.color.copy(STEEL).multiplyScalar(0.75 + r() * 0.3);
          b.quad(at(a0, k, T - 6), at(a1, k, T - 6), at(a1, k + 1, T - 6), at(a0, k + 1, T - 6), r(), r());
          if (TRENCH.has(k) && toEnd > 1) {
            // Service trench: two walls, and pipes and conduit running the whole way round.
            b.color.copy(tone[k]!).multiplyScalar(0.9);
            for (const [e0, e1] of [[0.02, 0.2], [0.8, 0.98]] as const) b.quad(at(a0, k + e0, T + 1), at(a1, k + e0, T + 1), at(a1, k + e1, T + 1), at(a0, k + e1, T + 1), r(), r());
            b.color.copy(STEEL).multiplyScalar(1.3);
            b.quad(at(a0, k + 0.2, T + 1), at(a1, k + 0.2, T + 1), at(a1, k + 0.2, T - 6), at(a0, k + 0.2, T - 6));
            b.quad(at(a0, k + 0.8, T - 6), at(a1, k + 0.8, T - 6), at(a1, k + 0.8, T + 1), at(a0, k + 0.8, T + 1));
            PIPES.forEach(([kk, rad, c0, gain]) => {
              b.color.copy(BONE[c0]!).multiplyScalar(gain);
              b.rod(at(a0, k + kk, T - 5 + rad), at(a1, k + kk, T - 5 + rad), rad, 6);
            });
            for (let j = 0; j < 4; j++) {
              // Pipe clamps and junction boxes, a couple of metres each.
              const m = a0 + da * ((j + 0.5) / 4);
              b.color.copy(j % 2 ? STEEL : BONE[1]!).multiplyScalar(1.1);
              const kk = 0.24 + r() * 0.44;
              const [m0, m1] = [m - 1.6 / R, m + (1 + r() * 4) / R];
              const kq = kk + 0.10 + r() * 0.06;
              const top = T - 1.6 + r() * 1.6;
              b.quad(at(m0, kk, top), at(m1, kk, top), at(m1, kq, top), at(m0, kq, top), r(), r());
              b.quad(at(m0, kk, T - 6), at(m0, kk, top), at(m0, kq, top), at(m0, kq, T - 6));
              b.quad(at(m1, kk, top), at(m1, kk, T - 6), at(m1, kq, T - 6), at(m1, kq, top));
              if (r() < 0.16) { l.color.copy(WARM).multiplyScalar(0.7); l.quad(at(m0, kk, top + 0.2), at(m0 + 0.7 / R, kk, top + 0.2), at(m0 + 0.7 / R, kk + 0.02, top + 0.2), at(m0, kk + 0.02, top + 0.2)); }
            }
          } else if (r() > torn) {
            b.color.copy(tone[k]!).multiplyScalar(0.96 + r() * 0.08);
            const q = T + 1 + (r() < 0.2 ? 1.6 : 0);
            const wide = decks[k]! && toEnd > 2;
            // A plate, or two strips of plate with decks of cabins set back between them.
            for (const [k0, k1] of wide ? [[0.02, 0.17], [0.83, 0.98]] as const : [[0.02, 0.98]] as const) {
              const [s0, s1] = [a0 + gap * 0.6, a1 - gap * 0.6];
              const [p0, p1, p2, p3] = [at(s0, k + k0, q), at(s1, k + k0, q), at(s1, k + k1, q), at(s0, k + k1, q)];
              b.quad(p0, p1, p2, p3, r(), r());
              // Plate edges, so peeled plating shows its thickness.
              b.quad(at(s0, k + k0, q - 4), p0, p3, at(s0, k + k1, q - 4));
              b.quad(p1, at(s1, k + k0, q - 4), at(s1, k + k1, q - 4), p2);
              if (wide) {
                b.quad(at(s0, k + k0, q - 4), at(s1, k + k0, q - 4), p1, p0);
                b.quad(p3, p2, at(s1, k + k1, q - 4), at(s0, k + k1, q - 4));
              }
            }
            if (wide) {
              power(w);
              w.quad(at(a0, k + 0.17, T - 2), at(a1, k + 0.17, T - 2), at(a1, k + 0.83, T - 2), at(a0, k + 0.83, T - 2), Math.floor(r() * 32) / 32, Math.floor(r() * 16) / 16);
              b.color.copy(tone[k]!).multiplyScalar(0.7);
              // Mullions between the bays.
              for (let j = 0; j < 4; j++) {
                const m = a0 + (da * (j + 0.5)) / 4;
                b.quad(at(m - 0.5 / R, k + 0.17, T), at(m + 0.5 / R, k + 0.17, T), at(m + 0.5 / R, k + 0.83, T), at(m - 0.5 / R, k + 0.83, T));
              }
            } else if (r() < 0.06 && toEnd > 3) {
              marks.push({ cell: Math.floor(r() * STENCILS.length), p: [at(a0 + da * 0.12, k + 0.68, q + 0.15), at(a0 + da * 0.88, k + 0.68, q + 0.15), at(a0 + da * 0.88, k + 0.40, q + 0.15), at(a0 + da * 0.12, k + 0.40, q + 0.15)] });
            }
          } else if (r() < 0.6) {
            b.color.copy(STEEL).multiplyScalar(1.8);
            b.rod(at(a0, k, T - 3), at(a1, k + 1, T - 3), 1.4, 4);
          }
          b.color.copy(STEEL).multiplyScalar(1.5);
          b.rod(at(a0, k, T), at(a1, k, T), 1.2, 4);
        }
        // Masts on the outer rim, each with an obstruction light: they give the ring its true size.
        if (i % 5 === 2 && toEnd > 3) {
          const k = r() < 0.5 ? 0 : 9;
          const h = 12 + r() * 20;
          b.color.copy(STEEL).multiplyScalar(1.6);
          b.rod(at(a0, k, T), at(a0, k, T + h), 0.55, 4);
          b.rod(at(a0 + 5 / R, k, T), at(a0, k, T + h * 0.6), 0.3, 3);
          b.rod(at(a0, k, T + h * 0.7), at(a0 + 4 / R, k, T + h * 0.7), 0.25, 3);
          beacons.color.copy(RED);
          beacons.frame.setPosition(at(a0, k, T + h + 0.6));
          beacons.box(0, 0, 0, 1.3, 1.3, 1.3);
        }
        // Frame hoop every step, a heavy one every seventh, where the sectors meet.
        const heavy = i % 7 === 0;
        b.color.copy(heavy ? BONE[1]! : STEEL).multiplyScalar(heavy ? 0.9 : 1.6);
        const hw = (heavy ? 4 : 0.8) / R;
        const hq = T + (heavy ? 4 : 1.6);
        for (let k = 0; k < SIDES; k++) {
          b.quad(at(a0 - hw, k, hq), at(a0 + hw, k, hq), at(a0 + hw, k + 1, hq), at(a0 - hw, k + 1, hq));
          b.quad(at(a0 - hw, k, T - 5), at(a0 - hw, k, hq), at(a0 - hw, k + 1, hq), at(a0 - hw, k + 1, T - 5));
          b.quad(at(a0 + hw, k, hq), at(a0 + hw, k, T - 5), at(a0 + hw, k + 1, T - 5), at(a0 + hw, k + 1, hq));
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
      add(b, l, w, n1);
      yield;
    }
  }

  function buildModule(c: BoxCollider): void {
    const b = new Builder();
    const l = new Builder();
    const w = new Builder();
    const [hx, hy, hz] = c.half;
    b.frame.compose(new THREE.Vector3(...c.pos), new THREE.Quaternion(...c.rot), new THREE.Vector3(1, 1, 1));
    l.frame.copy(b.frame);
    w.frame.copy(b.frame);
    // Stacked decks with set-backs instead of one box.
    const decks = 4;
    for (let i = 0; i < decks; i++) {
      const y = -hy + (hy * 2 * (i + 0.5)) / decks;
      const inset = 1 - 0.10 * (i % 2) - r() * 0.06;
      paint(b);
      b.box(-hx * 0.06, y, 0, hx * 1.9 * inset, (hy * 2) / decks - 3, hz * 2 * inset);
      b.color.copy(STEEL);
      b.box(-hx * 0.06, y + hy / decks, 0, hx * 1.7, 4, hz * 1.8);
      // Cabin decks on the three open faces of every storey.
      const yh = hy / decks - 6;
      const face = (p: [number, number, number][]): void => {
        power(w);
        const q = p.map((x) => new THREE.Vector3(...x));
        w.quad(q[0]!, q[1]!, q[2]!, q[3]!, Math.floor(r() * 32) / 32, Math.floor(r() * 16) / 16);
      };
      const fx = hx * (0.95 * inset - 0.06) + 0.25;
      const bx = hx * (-0.95 * inset - 0.06);
      const fz = hz * inset + 0.25;
      if (yh > 1) {
        if (r() < 0.8) face([[fx, y - yh, fz * 0.86], [fx, y - yh, -fz * 0.86], [fx, y + yh, -fz * 0.86], [fx, y + yh, fz * 0.86]]);
        if (r() < 0.6) face([[bx * 0.8, y - yh, fz], [fx * 0.86, y - yh, fz], [fx * 0.86, y + yh, fz], [bx * 0.8, y + yh, fz]]);
        if (r() < 0.6) face([[fx * 0.86, y - yh, -fz], [bx * 0.8, y - yh, -fz], [bx * 0.8, y + yh, -fz], [fx * 0.86, y + yh, -fz]]);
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
    beacons.frame.copy(b.frame);
    beacons.color.copy(RED);
    for (const z of [-1, 1]) beacons.box(hx * 0.8, hy + 4, z * hz * 0.8, 1.4, 1.4, 1.4);
    add(b, l, w);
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
    const w = new Builder();
    const bore = new Builder();
    const p = (rad: number, z: number, j: number, sides: number): THREE.Vector3 =>
      new THREE.Vector3(Math.cos((j / sides) * Math.PI * 2) * rad, Math.sin((j / sides) * Math.PI * 2) * rad, z);
    // Surface of revolution, plate by plate; out = 1 faces outward.
    const band = (r0: number, z0: number, r1: number, z1: number, out: 1 | -1, sides = 32, dark = false): void => {
      // One coat of paint per eighth of a turn, and seams that run on from plate to plate.
      const uo = r();
      const vo = r();
      const arc = (Math.max(r0, r1) * Math.PI * 2) / sides / 48;
      for (let k = 0; k < sides; k++) {
        if (dark) b.color.copy(STEEL).multiplyScalar(1.2);
        else if (k % (sides / 8) === 0) paint(b);
        const q = [p(r0, z0, k, sides), p(r0, z0, k + 1, sides), p(r1, z1, k + 1, sides), p(r1, z1, k, sides)] as const;
        if (out > 0) b.quad(q[0], q[1], q[2], q[3], uo + k * arc, vo); else b.quad(q[1], q[0], q[3], q[2], uo - k * arc, vo);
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
    // Ribs over the drum faces and hoops round the pipe: frames first, plating second.
    for (let k = 0; k < 24; k++) {
      const a = (k / 24) * Math.PI * 2;
      const big = k % 3 === 0;
      for (const z of [-1, 1]) {
        b.frame.makeRotationZ(a).setPosition(Math.cos(a) * 192, Math.sin(a) * 192, z * 91);
        b.color.copy(big ? BONE[0]! : STEEL).multiplyScalar(big ? 0.8 : 1.5);
        b.box(0, 0, 0, 84, big ? 7 : 2.4, big ? 11 : 5);
        if (big) { b.color.copy(STEEL).multiplyScalar(1.4); b.box(38, 0, z * -4, 14, 13, 18); }
      }
      b.frame.makeRotationZ(a).setPosition(Math.cos(a) * 241, Math.sin(a) * 241, 0);
      b.color.copy(STEEL).multiplyScalar(1.5);
      b.box(0, 0, 0, big ? 9 : 4, big ? 6 : 2, 78);
      b.frame.makeRotationZ(a).setPosition(Math.cos(a) * 140, Math.sin(a) * 140, 0);
      for (const z of [-1, 1]) b.box(0, 0, z * 165, big ? 9 : 4, big ? 4 : 1.4, 62);
    }
    b.frame.identity();
    for (const [rad, z, h] of [[205, 92, 3], [176, 92, 3], [160, 92, 5], [242, 0, 4], [152, 110, 4], [152, 238, 4]] as const) for (const s of z ? [-1, 1] : [1]) for (let k = 0; k < 64; k++) {
      b.color.copy(STEEL).multiplyScalar(1.7);
      b.rod(p(rad, s * z, k, 64), p(rad, s * z, k + 1, 64), h / 2, 5);
    }
    // Two bands of cabins on the drum's rim, and one around each neck of the pipe.
    const belt = (rad: number, z0: number, z1: number, sides: number): void => {
      for (let k = 0; k < sides; k++) {
        if (r() < 0.16) continue;
        power(w);
        w.quad(p(rad, z0, k + 0.06, sides), p(rad, z0, k + 0.94, sides), p(rad, z1, k + 0.94, sides), p(rad, z1, k + 0.06, sides), Math.floor(r() * 32) / 32, Math.floor(r() * 16) / 16);
      }
    };
    belt(240.5, -27, -6, 40);
    belt(240.5, 6, 27, 40);
    belt(138.6, 142, 190, 32);
    belt(138.6, -190, -142, 32);
    belt(150.6, 212, 224, 32);
    belt(150.6, -224, -212, 32);
    beacons.color.copy(RED);
    for (let k = 0; k < 12; k++) for (const z of [-1, 1]) {
      const a = (k / 12) * Math.PI * 2;
      beacons.frame.setPosition(Math.cos(a) * 153, Math.sin(a) * 153, z * 246);
      beacons.box(0, 0, 0, 1.3, 1.3, 1.3);
    }
    add(b, l, w, bore);
  }

  for (const part of parts) {
    const c = part.collider;
    if (c.shape === 'arc') yield* buildArc(c);
    else if (c.shape === 'capsule') buildSpoke(c);
    else if (c.shape === 'box') buildModule(c);
    if (c.shape !== 'arc') yield;
  }
  yield;
  buildHub();
  yield;
  for (const [m, list] of small) {
    const g = mergeGeometries(list);
    for (const l of list) l.dispose();
    geometries.push(g);
    g.computeBoundingSphere();
    const mesh = new THREE.Mesh(g, m);
    mesh.receiveShadow = m === cabins.material;
    object.add(mesh);
  }
  yield;
  {
    const g = beacons.build();
    geometries.push(g);
    object.add(new THREE.Mesh(g, beacon));
    const pos: number[] = [];
    const uv: number[] = [];
    for (const m of marks) {
      const u0 = (m.cell % 4) / 4;
      const v0 = 1 - Math.floor(m.cell / 4) / 2;
      const t = [[u0, v0], [u0 + 0.25, v0], [u0 + 0.25, v0 - 0.5], [u0, v0 - 0.5]] as const;
      for (const i of [0, 3, 2, 0, 2, 1]) { pos.push(...m.p[i]!.toArray()); uv.push(...t[i]!); }
    }
    const d = new THREE.BufferGeometry();
    d.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    d.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    d.computeVertexNormals();
    geometries.push(d);
    const mesh = new THREE.Mesh(d, stencils.material);
    mesh.receiveShadow = true;
    object.add(mesh);
  }

  settle(object);

  return {
    object,
    update(time) {
      // One failing circuit for the whole ring: mostly steady, sometimes it dips.
      const f = Math.sin(time * 0.7) > 0.93 ? 0.35 + 0.65 * Math.abs(Math.sin(time * 41) * Math.sin(time * 23)) : 1;
      lamp.color.setScalar(f);
      inside.color.setScalar(f);
      cabins.material.emissiveIntensity = 2.6 * f;
      beacon.color.setScalar(0.06 + 1.1 * Math.max(0, Math.sin(time * 2.3)) ** 6);
    },
    dispose() {
      for (const g of geometries) g.dispose();
      shell.dispose();
      lamp.dispose();
      cabins.dispose();
      stencils.dispose();
      beacon.dispose();
      inside.dispose();
    },
  };
}
