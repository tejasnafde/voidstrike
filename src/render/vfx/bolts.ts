import * as THREE from 'three';
import type { ProjectileState } from '../../shared/types';
import { FLARE } from '../../shared/ships';
import { TEAM_HDR } from '../palette';
import { PREMULTIPLIED, QUAD } from './pool';

const MAX = 700;
/** Burning pieces one flare breaks into, and how far they spread, metres. */
const FAN = 6;
const SPREAD = 24;

const VERT = /* glsl */ `
in vec4 aPos;  // xyz, half length
in vec4 aDir;  // xyz, half width
in vec4 aTint; // rgb, core gain
out vec2 vQ; out vec4 vTint; out float vAspect;
uniform float uPxAngle;
void main(){
  vec3 c = (viewMatrix * vec4(aPos.xyz, 1.)).xyz;
  vec3 d = mat3(viewMatrix) * aDir.xyz;
  vec3 side = cross(d, normalize(c));
  float sl = length(side);
  side /= max(sl, 1e-3);
  float dist = -c.z;
  float w = max(aDir.w, dist * uPxAngle * 2.6);
  // End-on, a bolt becomes a round spot instead of vanishing.
  vec3 along = d * aPos.w + (sl < .999 ? cross(normalize(c), side) * w * (1. - sl) : vec3(0.));
  gl_Position = projectionMatrix * vec4(c + along * position.y * 1.08 + side * position.x * w, 1.);
  vQ = position.xy; vTint = vec4(aTint.rgb * mix(1., aDir.w / w, .55), aTint.a);
  vAspect = aPos.w / w;
}`;
const FRAG = /* glsl */ `
precision highp float;
in vec2 vQ; in vec4 vTint; in float vAspect;
layout(location = 0) out vec4 outColor;
void main(){
  // Distance to a capsule spine, in half widths.
  vec2 p = vec2(vQ.x, max(abs(vQ.y) * vAspect * 1.08 - vAspect + 1., 0.));
  float r = length(p);
  if (r > 1.) discard;
  float taper = mix(.45, 1., smoothstep(-1., .6, vQ.y));
  float core = exp(-pow(r / (.20 * taper), 2.));
  float halo = exp(-r * r * 7.) * (1. - r) * taper;
  outColor = vec4(vTint.rgb * (halo * 5. + core * vTint.a) + vec3(core * vTint.a * .62), 0.);
}`;

/** Lasers, flak shells, missile motors and flares: rewritten every frame from the world state. */
export class Bolts {
  readonly object = new THREE.Group();
  private readonly geometry = new THREE.InstancedBufferGeometry();
  private readonly data = new Float32Array(MAX * 12);
  private readonly buffer: THREE.InstancedInterleavedBuffer;
  private readonly material: THREE.ShaderMaterial;
  private readonly bodies: THREE.InstancedMesh;
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly p = new THREE.Vector3();
  private readonly d = new THREE.Vector3();
  private readonly one = new THREE.Vector3(1, 1, 1);
  private readonly forward = new THREE.Vector3(0, 0, -1);

  constructor() {
    this.geometry.index = QUAD.index;
    this.geometry.setAttribute('position', QUAD.getAttribute('position'));
    this.buffer = new THREE.InstancedInterleavedBuffer(this.data, 12, 1);
    this.buffer.setUsage(THREE.DynamicDrawUsage);
    this.geometry.setAttribute('aPos', new THREE.InterleavedBufferAttribute(this.buffer, 4, 0));
    this.geometry.setAttribute('aDir', new THREE.InterleavedBufferAttribute(this.buffer, 4, 4));
    this.geometry.setAttribute('aTint', new THREE.InterleavedBufferAttribute(this.buffer, 4, 8));
    this.material = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: VERT, fragmentShader: FRAG, ...PREMULTIPLIED, uniforms: { uPxAngle: { value: 0.001 } } });
    const mesh = new THREE.Mesh(this.geometry, this.material);
    mesh.frustumCulled = false;
    mesh.renderOrder = 25;
    // Missile body: a finned dart, 3.4 m.
    const body = new THREE.LatheGeometry([[0, -1.7], [0.1, -1.45], [0.2, -1.0], [0.2, 1.3], [0.27, 1.45], [0.27, 1.7], [0, 1.6]].map(([x, y]) => new THREE.Vector2(x!, y!)), 8).rotateX(Math.PI / 2);
    this.bodies = new THREE.InstancedMesh(body, new THREE.MeshStandardMaterial({ color: 0xb8b2a4, roughness: 0.5, metalness: 0.5, side: THREE.DoubleSide }), 64);
    this.bodies.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.bodies.frustumCulled = false;
    this.object.add(mesh, this.bodies);
  }

  update(projectiles: readonly ProjectileState[], pixelAngle: number): void {
    let n = 0;
    const a = this.data;
    let missiles = 0;
    for (let i = 0; i < projectiles.length && n < MAX; i++) {
      const p = projectiles[i]!;
      const v = p.vel;
      const s = 1 / Math.max(1e-3, Math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]));
      const c = TEAM_HDR[p.team];
      if (p.kind === 'flare') {
        n = this.fan(p, n);
        continue;
      }
      const o = n++ * 12;
      const laser = p.kind === 'laser';
      const missile = p.kind === 'missile';
      // Missiles: the motor sits behind the body.
      const back = missile ? -2.6 : 0;
      a[o] = p.pos[0] + v[0] * s * back;
      a[o + 1] = p.pos[1] + v[1] * s * back;
      a[o + 2] = p.pos[2] + v[2] * s * back;
      a[o + 3] = laser ? 11 : missile ? 1.9 : 4.5;
      a[o + 4] = v[0] * s; a[o + 5] = v[1] * s; a[o + 6] = v[2] * s;
      a[o + 7] = laser ? 0.62 : missile ? 1.1 : 0.8;
      if (laser) { a[o + 8] = c.r; a[o + 9] = c.g; a[o + 10] = c.b; a[o + 11] = 15; }
      else if (missile) { a[o + 8] = 1.3; a[o + 9] = 0.62; a[o + 10] = 0.24; a[o + 11] = 22; }
      else { a[o + 8] = 0.75 * c.r + 0.45; a[o + 9] = 0.6 * c.g + 0.22; a[o + 10] = 0.6 * c.b + 0.06; a[o + 11] = 7; }
      if (missile && missiles < 64) {
        this.d.set(v[0] * s, v[1] * s, v[2] * s);
        this.p.set(p.pos[0], p.pos[1], p.pos[2]);
        this.bodies.setMatrixAt(missiles++, this.m.compose(this.p, this.q.setFromUnitVectors(this.forward, this.d), this.one));
      }
    }
    this.geometry.instanceCount = n;
    this.buffer.clearUpdateRanges();
    this.object.children[0]!.visible = n > 0;
    if (n > 0) {
      this.buffer.addUpdateRange(0, n * 12);
      this.buffer.needsUpdate = true;
    }
    this.bodies.count = missiles;
    this.bodies.visible = missiles > 0;
    if (missiles > 0) this.bodies.instanceMatrix.needsUpdate = true;
    this.material.uniforms.uPxAngle!.value = pixelAngle;
  }

  /**
   * The pieces of one flare, from its state alone, so a player who joins in the middle
   * sees the same. They open like a fan across its way and lag behind it.
   */
  private fan(p: ProjectileState, from: number): number {
    const a = this.data;
    const left = p.life ?? 0;
    const age = Math.max(0, FLARE.life - left);
    const open = SPREAD * (1 - Math.exp(-2.2 * age));
    const fade = Math.min(1, left / 0.5);
    this.d.set(p.vel[0], p.vel[1], p.vel[2]).normalize();
    this.p.set(this.d.z, 0, -this.d.x);
    if (this.p.lengthSq() < 1e-4) this.p.set(1, 0, 0);
    this.p.normalize();
    // Across the way it goes: p, and d x p.
    const ux = this.d.y * this.p.z - this.d.z * this.p.y;
    const uy = this.d.z * this.p.x - this.d.x * this.p.z;
    const uz = this.d.x * this.p.y - this.d.y * this.p.x;
    let n = from;
    for (let k = 0; k < FAN && n < MAX; k++) {
      const turn = k * 2.4 + 0.7;
      // The first stays in the middle: that is where the missile goes.
      const r = open * Math.sqrt(k / FAN);
      const c = Math.cos(turn) * r;
      const s = Math.sin(turn) * r;
      const back = -open * 0.5 * (k / FAN);
      const flicker = 0.75 + 0.25 * Math.sin(age * 47 + k * 2.1 + p.ownerId);
      const o = n++ * 12;
      a[o] = p.pos[0] + this.p.x * c + ux * s + this.d.x * back;
      a[o + 1] = p.pos[1] + this.p.y * c + uy * s + this.d.y * back;
      a[o + 2] = p.pos[2] + this.p.z * c + uz * s + this.d.z * back;
      a[o + 3] = 1;
      a[o + 4] = this.d.x; a[o + 5] = this.d.y; a[o + 6] = this.d.z;
      a[o + 7] = (k === 0 ? 5 : 3.2) * (0.4 + 0.6 * fade);
      const gain = fade * flicker;
      a[o + 8] = 1.5 * gain; a[o + 9] = 0.95 * gain; a[o + 10] = 0.5 * gain; a[o + 11] = 30 * gain;
    }
    return n;
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
    this.bodies.geometry.dispose();
    (this.bodies.material as THREE.Material).dispose();
    this.bodies.dispose();
  }
}
