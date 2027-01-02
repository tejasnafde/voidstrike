// A plain backdrop for dev/ui.html. It is not the game's renderer (src/render is):
// it only puts honest shapes at honest places, so markers have something to sit on.

import * as THREE from 'three';
import { TEAM_COLORS } from '../../shared/constants';
import { ASTEROIDS, CAPITAL_HULL, CAPITALS, type Collider, MOON, STATION } from '../../shared/map';
import type { FrameResult, ShipClassId, ShipState, SimEvent, Team, Vec3 } from '../../shared/types';
import { shipPlan } from '../plans';

const HULL = [0xb9b7ab, 0x4a4143] as const;

function shipMesh(cls: ShipClassId, team: Team): THREE.Group {
  const g = new THREE.Group();
  const skin = new THREE.MeshStandardMaterial({ color: HULL[team], roughness: 0.55, metalness: 0.35, flatShading: true });
  const plan = shipPlan(cls, team);
  plan.plates.forEach((plate, i) => {
    const body = i === plan.plates.length - 1;
    const shape = new THREE.Shape(plate.map(([x, y]) => new THREE.Vector2(x, -y)));
    const depth = body ? 1.5 : 0.3;
    const geo = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelSize: body ? 0.25 : 0.08, bevelThickness: body ? 0.6 : 0.12, bevelSegments: 1 });
    g.add(new THREE.Mesh(geo.translate(0, 0, -depth / 2).rotateX(-Math.PI / 2), skin));
  });
  const glow = new THREE.MeshBasicMaterial({ color: new THREE.Color(TEAM_COLORS[team]).lerp(new THREE.Color(0xffffff), 0.4) });
  for (const s of [-1, 1]) {
    const e = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.6, 0.3, 8).rotateX(Math.PI / 2), glow);
    e.position.set(s * plan.halfWidth * 0.33, 0, plan.halfLength * 0.86);
    g.add(e);
  }
  return g;
}

function solid(c: Collider): THREE.BufferGeometry {
  switch (c.shape) {
    case 'sphere':
      return new THREE.SphereGeometry(c.radius, 16, 12).translate(...c.pos);
    case 'box':
      return new THREE.BoxGeometry(c.half[0] * 2, c.half[1] * 2, c.half[2] * 2).applyQuaternion(new THREE.Quaternion(...c.rot)).translate(...c.pos);
    case 'arc':
      return new THREE.TorusGeometry(c.ringRadius, c.outer, 10, 48, c.sweep).rotateZ(c.start).translate(...c.center);
    case 'capsule':
    case 'tube': {
      const a = new THREE.Vector3(...c.a);
      const b = new THREE.Vector3(...c.b);
      const l = a.distanceTo(b);
      const r = c.shape === 'tube' ? c.outer : c.radius;
      const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
      const mid = a.add(b).multiplyScalar(0.5);
      return new THREE.CylinderGeometry(r, r, l, 20, 1, c.shape === 'tube' && c.inner > 0).applyQuaternion(q).translate(mid.x, mid.y, mid.z);
    }
  }
}

/** Banded cloud tops, drawn once. */
function giantTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 8;
  c.height = 512;
  const g = c.getContext('2d')!;
  for (let y = 0; y < 512; y++) {
    const v = 0.5 + 0.22 * Math.sin(y * 0.05) + 0.16 * Math.sin(y * 0.13 + 1) + 0.1 * Math.sin(y * 0.31);
    g.fillStyle = `rgb(${(120 + 90 * v) | 0},${(96 + 66 * v) | 0},${(74 + 40 * v) | 0})`;
    g.fillRect(0, y, 8, 1);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function createBackdrop(canvas: HTMLCanvasElement) {
  const gl = new THREE.WebGLRenderer({ canvas, antialias: true, logarithmicDepthBuffer: true });
  gl.toneMapping = THREE.ACESFilmicToneMapping;
  const camera = new THREE.PerspectiveCamera(66, 1, 1, 200000);
  const scene = new THREE.Scene();
  const sun = new THREE.DirectionalLight(0xfff2df, 3.4);
  sun.position.set(-0.6, 0.5, 0.45);
  scene.add(sun, new THREE.HemisphereLight(0xa9b4bc, 0x6b625c, 1.5));

  const stars = new Float32Array(2600 * 3);
  for (let i = 0; i < 2600; i++) {
    const z = Math.sin(i * 12.9898) * 43758.5453;
    const a = Math.sin(i * 78.233) * 12543.123;
    const h = (z - Math.floor(z)) * 2 - 1;
    const t = (a - Math.floor(a)) * Math.PI * 2;
    const r = Math.sqrt(1 - h * h);
    stars.set([Math.cos(t) * r * 150000, h * 150000, Math.sin(t) * r * 150000], i * 3);
  }
  const sky = new THREE.Group();
  sky.add(new THREE.Points(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(stars, 3)), new THREE.PointsMaterial({ color: 0xb8c0c4, size: 1.5, sizeAttenuation: false })));
  const giant = new THREE.Mesh(new THREE.SphereGeometry(46000, 96, 64), new THREE.MeshStandardMaterial({ map: giantTexture(), roughness: 1 }));
  giant.position.set(-20000, 26000, -110000);
  giant.rotation.z = 0.32;
  sky.add(giant);
  scene.add(sky);

  const arena = new THREE.Group();
  const stone = new THREE.MeshStandardMaterial({ color: 0x77706a, roughness: 1, flatShading: true });
  const metal = new THREE.MeshStandardMaterial({ color: 0x6b6f70, roughness: 0.7, metalness: 0.4, flatShading: true, side: THREE.DoubleSide });
  arena.add(new THREE.Mesh(new THREE.SphereGeometry(MOON.radius, 128, 96).translate(...MOON.center), stone));
  for (const p of STATION.parts) arena.add(new THREE.Mesh(solid(p.collider), metal));
  for (const a of ASTEROIDS) arena.add(new THREE.Mesh(new THREE.IcosahedronGeometry(a.radius, 1).rotateX(a.variant * 6).translate(...a.pos), stone));
  for (const c of CAPITALS) {
    const g = new THREE.Group();
    const skin = new THREE.MeshStandardMaterial({ color: HULL[c.team], roughness: 0.6, metalness: 0.3, flatShading: true });
    for (const p of CAPITAL_HULL) g.add(new THREE.Mesh(solid(p.collider), skin));
    g.position.set(...c.pos);
    g.quaternion.set(...c.rot);
    arena.add(g);
  }
  scene.add(arena);

  const ships = new Map<number, { mesh: THREE.Group; key: string }>();
  const shots = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ vertexColors: true }));
  shots.frustumCulled = false;
  scene.add(shots);
  const blasts: { mesh: THREE.Mesh<THREE.SphereGeometry, THREE.MeshBasicMaterial>; age: number; size: number }[] = [];

  const show = new Map<string, THREE.Group>();
  let shown: THREE.Group | null = null;
  const follow = new THREE.Quaternion();
  let following = -1;
  let turn = 0.5;
  let w = 1;
  let h = 1;

  function blast(e: SimEvent & { type: 'explode' }): void {
    const size = { ship: 34, missile: 12, hardpoint: 60, capital: 400 }[e.what];
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 12), new THREE.MeshBasicMaterial({ color: 0xffe2b0, transparent: true }));
    mesh.position.set(...e.pos);
    scene.add(mesh);
    blasts.push({ mesh, age: 0, size });
  }

  return {
    match(frame: FrameResult, local: ShipState | undefined, dt: number): void {
      arena.visible = shots.visible = true;
      if (shown) shown.visible = false;
      camera.clearViewOffset();
      for (const s of frame.state.ships) {
        const key = s.cls + s.team;
        let v = ships.get(s.id);
        if (!v || v.key !== key) {
          if (v) scene.remove(v.mesh);
          v = { mesh: shipMesh(s.cls, s.team), key };
          scene.add(v.mesh);
          ships.set(s.id, v);
        }
        v.mesh.visible = s.alive;
        v.mesh.scale.setScalar(s.scale ?? 1);
        v.mesh.position.set(...s.pos);
        v.mesh.quaternion.set(...s.rot);
      }
      const at: number[] = [];
      const col: number[] = [];
      for (const p of frame.state.projectiles) {
        const l = Math.hypot(...p.vel) || 1;
        const k = p.kind === 'laser' ? 26 : 12;
        at.push(...p.pos, ...(p.pos.map((x, i) => x - (p.vel[i]! / l) * k) as Vec3));
        const c = new THREE.Color(p.kind === 'missile' || p.kind === 'flare' ? 0xffffff : TEAM_COLORS[p.team]);
        col.push(c.r, c.g, c.b, c.r, c.g, c.b);
      }
      shots.geometry.dispose();
      shots.geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(at, 3)).setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      for (const e of frame.events) if (e.type === 'explode') blast(e);
      for (let i = blasts.length - 1; i >= 0; i--) {
        const b = blasts[i]!;
        b.age += dt;
        b.mesh.scale.setScalar(b.size * (0.3 + b.age * 1.4));
        b.mesh.material.opacity = Math.max(0, 1 - b.age * 1.6);
        if (b.age > 0.65) {
          scene.remove(b.mesh);
          blasts.splice(i, 1);
        }
      }
      if (local) {
        const q = new THREE.Quaternion(...local.rot);
        if (following !== local.id) follow.copy(q);
        following = local.id;
        follow.slerp(q, Math.min(1, dt * 7));
        const back = { interceptor: 24, fighter: 29, bomber: 40 }[local.cls];
        camera.quaternion.copy(follow);
        camera.position.set(0, back * 0.3, back).applyQuaternion(follow).add(new THREE.Vector3(...local.pos));
        camera.rotateX(-0.05);
      }
      sky.position.copy(camera.position);
      camera.updateMatrixWorld();
      gl.render(scene, camera);
    },
    menu(cls: ShipClassId, team: Team, dt: number): void {
      arena.visible = shots.visible = false;
      for (const v of ships.values()) v.mesh.visible = false;
      const key = cls + team;
      if (!show.has(key)) {
        const m = shipMesh(cls, team);
        scene.add(m);
        show.set(key, m);
      }
      if (shown) shown.visible = false;
      shown = show.get(key)!;
      shown.visible = true;
      shown.position.set(0, 0, 0);
      turn += dt * 0.12;
      camera.position.set(Math.sin(turn) * 26, 11, Math.cos(turn) * 26);
      camera.lookAt(0, 1, 0);
      sky.position.set(0, 0, 0);
      sky.quaternion.copy(camera.quaternion);
      // The plate covers the left, so the ship stands in the open part.
      camera.setViewOffset(w, h, -w * 0.22, 0, w, h);
      gl.render(scene, camera);
      sky.quaternion.identity();
    },
    project(p: Vec3) {
      const v = new THREE.Vector3(...p).applyMatrix4(camera.matrixWorldInverse);
      const behind = v.z > -0.5;
      v.applyMatrix4(camera.projectionMatrix);
      return { x: ((v.x + 1) / 2) * w, y: ((1 - v.y) / 2) * h, behind };
    },
    resize(width: number, height: number): void {
      w = width;
      h = height;
      gl.setPixelRatio(Math.min(devicePixelRatio, 2));
      gl.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    },
  };
}
