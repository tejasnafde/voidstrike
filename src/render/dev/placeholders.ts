import * as THREE from 'three';
import type { ShipClassId, Team } from '../../shared/types';
import type { ModelBuilders } from '../fleet';
import { Builder, createPlating, hullMaterial } from '../materials';
import { TEAM_HDR } from '../palette';
import { rng, WORLD } from '../worldMap';

// Simple stand-in shapes for dev/render.html until the ship models land. Not
// imported by the game.

const DOT = new THREE.BufferGeometry();
DOT.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
DOT.setIndex([0, 1, 2, 0, 2, 3]);

export function placeholderModels(): ModelBuilders {
  const plating = createPlating(9);

  const fighterGeometry = (cls: ShipClassId, team: Team): { hull: THREE.BufferGeometry; engines: THREE.Vector3[]; span: number } => {
    const b = new Builder();
    const main = new THREE.Color().setHex(team === 0 ? 0xc9c2b2 : 0x33302f);
    const trim = new THREE.Color().setHex(team === 0 ? 0xb07a28 : 0x7a1f18);
    const dark = new THREE.Color(0.05, 0.05, 0.052);
    const L = { interceptor: 13, fighter: 16, bomber: 23 }[cls];
    const wide = { interceptor: 0.8, fighter: 1, bomber: 1.5 }[cls];
    const flip = new THREE.Euler(0, Math.PI, 0);
    b.color.copy(main);
    b.box(0, 0, -L * 0.24, 2.0 * wide, 1.3, L * 0.5, flip, 0.22);
    b.box(0, 0.05, L * 0.16, 2.3 * wide, 1.7, L * 0.42);
    b.color.copy(dark);
    b.box(0, 0.75, -L * 0.10, 1.0, 0.7, L * 0.2, flip, 0.4);
    b.color.copy(trim);
    b.box(0, 0.98, L * 0.18, 0.5, 0.35, L * 0.34);
    const engines: THREE.Vector3[] = [];
    for (const s of [-1, 1]) {
      const sweep = team === 0 ? 0.42 : -0.30;
      b.color.copy(main).multiplyScalar(0.9);
      b.box(s * 3.4 * wide, 0, L * 0.16, 5.4 * wide, 0.32, L * 0.24, new THREE.Euler(0, -s * sweep, s * (team === 0 ? 0.10 : -0.20)));
      b.color.copy(trim);
      b.box(s * 5.6 * wide, team === 0 ? 0.55 : -1.0, L * 0.22, 0.34, team === 0 ? 1.6 : 2.4, L * 0.34);
      b.color.copy(dark).multiplyScalar(2);
      b.box(s * 1.5 * wide, -0.1, L * 0.36, 1.5, 1.5, L * 0.26);
      engines.push(new THREE.Vector3(s * 1.5 * wide, -0.1, L * 0.5));
    }
    return { hull: b.build(), engines, span: 5.6 * wide };
  };

  return {
    ship(cls, team) {
      const { hull, engines, span } = fighterGeometry(cls, team);
      const mat = hullMaterial(plating, { metalness: 0.45, roughness: 0.8, bump: 0.35 });
      mat.map = plating.map.clone(); mat.map.repeat.setScalar(9);
      mat.bumpMap = plating.bump.clone(); mat.bumpMap.repeat.setScalar(9);
      mat.roughnessMap = null; mat.roughness = 0.46;
      const root = new THREE.Group();
      root.add(new THREE.Mesh(hull, mat));
      const c = TEAM_HDR[team];
      const glow = new THREE.MeshBasicMaterial({ color: new THREE.Color(c.r * 6 + 0.6, c.g * 6 + 0.6, c.b * 6 + 0.6), side: THREE.DoubleSide });
      const jets = engines.map((e) => {
        const m = new THREE.Mesh(new THREE.CircleGeometry(0.55, 16), glow);
        m.position.copy(e).setZ(e.z + 0.03);
        root.add(m);
        return m;
      });
      return {
        root, engines,
        muzzles: [new THREE.Vector3(-span * 0.7, 0, -4), new THREE.Vector3(span * 0.7, 0, -4)],
        update(_dt, s) {
          const k = (0.5 + s.throttle * 0.9) * (s.boosting ? 2.2 : 1);
          glow.color.setRGB(c.r * 6 * k + 0.5 * k, c.g * 6 * k + 0.5 * k, c.b * 6 * k + 0.5 * k);
          for (const j of jets) j.scale.setScalar(s.boosting ? 1.2 : 1);
        },
        dispose() { hull.dispose(); mat.map?.dispose(); mat.bumpMap?.dispose(); mat.dispose(); glow.dispose(); for (const j of jets) j.geometry.dispose(); },
      };
    },

    capital(team, hardpoints) {
      const r = rng(team + 60);
      const b = new Builder();
      const l = new Builder();
      const tones = team === 0
        ? [new THREE.Color(0.50, 0.475, 0.42), new THREE.Color(0.40, 0.38, 0.345), new THREE.Color(0.40, 0.25, 0.075)]
        : [new THREE.Color(0.070, 0.066, 0.066), new THREE.Color(0.115, 0.105, 0.10), new THREE.Color(0.20, 0.045, 0.032)];
      const windows = team === 0 ? new THREE.Color(4.2, 3.0, 1.7) : new THREE.Color(4.0, 0.9, 0.5);
      const V = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z);
      for (const p of WORLD.capitalHull) {
        const c = p.collider;
        b.color.copy(tones[0]!);
        if (c.shape === 'tube') { b.color.copy(tones[1]!); b.rod(V(...c.a), V(...c.b), c.outer, 16); continue; }
        const [x, y, z] = c.pos;
        const [hx, hy, hz] = c.half;
        if (p.name === 'prow') b.box(x, y, z, hx * 2, hy * 2, hz * 2, new THREE.Euler(0, Math.PI, 0), 0.35);
        else {
          // Three stacked strakes read as armour rather than one crate.
          b.box(x, y, z, hx * 2, hy * 0.9, hz * 2);
          b.color.copy(tones[1]!);
          b.box(x, y + hy * 0.7, z, hx * 1.84, hy * 0.62, hz * 1.95);
          b.box(x, y - hy * 0.7, z, hx * 1.84, hy * 0.62, hz * 1.95);
        }
        for (let i = 0; i < 70; i++) {
          b.color.copy(tones[r() < 0.86 ? (r() < 0.5 ? 0 : 1) : 2]!).multiplyScalar(0.8 + r() * 0.4);
          const h = 1.5 + 8 * r() ** 2;
          const s = r() < 0.5 ? 1 : -1;
          if (r() < 0.6) b.box(x + (r() * 2 - 1) * hx * 0.85, y + s * (hy + h / 2 - 0.4), z + (r() * 2 - 1) * hz * 0.92, 3 + r() * 16, h, 3 + r() * 24);
          else if (!p.name.startsWith('hangar')) b.box(x + s * (hx + h / 2 - 0.4), y + (r() * 2 - 1) * hy * 0.4, z + (r() * 2 - 1) * hz * 0.92, h, 2 + r() * 10, 3 + r() * 26);
        }
        for (let i = 0; i < hz * 1.3; i++) if (r() < 0.45) for (const s of [-1, 1]) {
          l.color.copy(windows).multiplyScalar(0.15 + r() * 0.5);
          l.box(x + s * (hx + 0.15), y + (Math.floor(r() * 3) - 1) * hy * 0.24, z + (r() * 2 - 1) * hz * 0.95, 0.5, 0.9, 1.9);
        }
      }
      for (const s of [-1, 1]) for (let i = 0; i < 12; i++) { l.color.copy(windows).multiplyScalar(1.2); l.box(s * 60, 35.5, -120 + i * 14.5, 30, 0.5, 1.2); }
      const hull = b.build();
      const lights = l.build();
      const mat = hullMaterial(plating, { metalness: 0.4, bump: 2.0 });
      const lamp = new THREE.MeshBasicMaterial({ vertexColors: true });
      const root = new THREE.Group();
      root.add(new THREE.Mesh(hull, mat), new THREE.Mesh(lights, lamp));
      const c = TEAM_HDR[team];
      const plume = new THREE.MeshBasicMaterial({ color: new THREE.Color(c.r * 5 + 0.7, c.g * 5 + 0.7, c.b * 5 + 0.7), side: THREE.DoubleSide });
      const map = new Map<number, THREE.Object3D>();
      const own: THREE.BufferGeometry[] = [hull, lights];
      for (const h of hardpoints) {
        const g = new THREE.Group();
        g.position.set(...h.localPos);
        const hb = new Builder();
        hb.color.copy(tones[1]!);
        if (h.kind === 'turret') { hb.rod(V(0, -5, 0), V(0, 5, 0), 9, 12); hb.box(-3, 5, -10, 2, 2, 20); hb.box(3, 5, -10, 2, 2, 20); }
        else if (h.kind === 'shieldgen') { hb.rod(V(0, -20, 0), V(0, 4, 0), 24, 18); hb.color.copy(tones[2]!); hb.rod(V(0, 4, 0), V(0, 15, 0), 15, 18); hb.box(0, 15, 0, 20, 4, 20); }
        else if (h.kind === 'bridge') hb.box(0, 0, 0, 30, 12, 16);
        else hb.rod(V(0, 0, -8), V(0, 0, 14), 27, 20);
        const geo = hb.build();
        own.push(geo);
        g.add(new THREE.Mesh(geo, mat));
        if (h.kind === 'engine') { const d = new THREE.Mesh(new THREE.CircleGeometry(23, 28), plume); d.position.z = 14.2; own.push(d.geometry); g.add(d); }
        root.add(g);
        map.set(h.id, g);
      }
      return { root, hardpoints: map, update() {}, dispose() { for (const g of own) g.dispose(); mat.dispose(); lamp.dispose(); plume.dispose(); } };
    },
  };
}
