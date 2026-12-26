import * as THREE from 'three';
import { PREMULTIPLIED } from './pool';

const MAX = 48;
const LIFE = 0.75;

const VERT = /* glsl */ `
in vec4 aHit;  // unit direction to the impact in the shell's space, birth time
in vec4 aTint; // rgb, ripple reach in radians
out vec3 vN; out vec3 vW; out vec4 vHit; out vec4 vTint; out vec3 vNW;
void main(){
  vec4 w = instanceMatrix * vec4(position, 1.);
  vN = position; vW = (viewMatrix * w).xyz; vHit = aHit; vTint = aTint;
  // The matrix is rotation times scale: normals need the inverse scale.
  vec3 s2 = vec3(dot(instanceMatrix[0].xyz, instanceMatrix[0].xyz), dot(instanceMatrix[1].xyz, instanceMatrix[1].xyz), dot(instanceMatrix[2].xyz, instanceMatrix[2].xyz));
  vNW = mat3(viewMatrix) * (mat3(instanceMatrix) * (position / s2));
  gl_Position = projectionMatrix * vec4(vW, 1.);
}`;
const FRAG = /* glsl */ `
precision highp float;
in vec3 vN; in vec3 vW; in vec4 vHit; in vec4 vTint; in vec3 vNW;
layout(location = 0) out vec4 outColor;
uniform float uTime; uniform sampler2D uNoise;
void main(){
  float age = (uTime - vHit.w) / ${LIFE.toFixed(2)};
  if (age < 0. || age > 1.) discard;
  vec3 n = normalize(vN);
  float th = acos(clamp(dot(n, vHit.xyz), -1., 1.)) / vTint.a;
  // Local frame around the impact, so the pattern radiates from it.
  vec3 t = normalize(cross(abs(vHit.y) < .9 ? vec3(0,1,0) : vec3(1,0,0), vHit.xyz)); vec3 b = cross(vHit.xyz, t);
  float an = atan(dot(n, b), dot(n, t)) / 6.2831853;
  float cells = texture(uNoise, vec2(an * 2., th * .45 - age * .35)).y;
  float fine = texture(uNoise, vec2(an * 5., th * 1.1 + age * .2)).z;
  float front = 1. - pow(1. - age, 2.);
  float ring = exp(-pow((th - front * 1.05) / (.018 + .035 * age), 2.));
  float ring2 = exp(-pow((th - front * .62) / (.02 + .04 * age), 2.)) * .3;
  // Thin discharge lines that run out behind the front, not a filled bubble.
  float line = smoothstep(.80, .97, cells) * (.4 + fine);
  float web = line * smoothstep(front * 1.15, front * .5, th) * exp(-th * 2.2) * pow(1. - age, 2.) * 2.2;
  float spot = exp(-th * th * 60.) * pow(1. - age, 4.) * 5.;
  float rim = pow(1. - abs(dot(normalize(vNW), normalize(vW))), 2.5);
  float shell = rim * (1. - rim * .8) * .22 * pow(1. - age, 2.) * exp(-th * 1.6);
  float k = ((ring + ring2) * (.35 + fine) + web) * (1. - smoothstep(.75, 1.25, th)) * pow(1. - age, 1.3);
  outColor = vec4(vTint.rgb * (k * .62 + shell) + (vTint.rgb * .5 + .5) * spot * .7, 0.);
}`;

/** Impact ripples on an ellipsoid shell that travels with the ship. */
export class Shields {
  readonly mesh: THREE.InstancedMesh;
  time = 0;
  private readonly hit = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4);
  private readonly tint = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4);
  /** Object each slot follows, and its shell radii. */
  private readonly host: (THREE.Object3D | null)[] = new Array<THREE.Object3D | null>(MAX).fill(null);
  private readonly radii = Array.from({ length: MAX }, () => new THREE.Vector3(1, 1, 1));
  private readonly offset = Array.from({ length: MAX }, () => new THREE.Vector3());
  private readonly material: THREE.ShaderMaterial;
  private readonly m = new THREE.Matrix4();
  private readonly v = new THREE.Vector3();
  private readonly w = new THREE.Vector3();
  private readonly q = new THREE.Quaternion();
  private head = 0;
  /** Drawn empty for the first frames, so the shader compiles at load. */
  private warm = 2;

  constructor(noise: THREE.Texture) {
    const g = new THREE.IcosahedronGeometry(1, 12);
    this.hit.array.fill(-1e6);
    g.setAttribute('aHit', this.hit);
    g.setAttribute('aTint', this.tint);
    this.material = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: VERT, fragmentShader: FRAG, ...PREMULTIPLIED, side: THREE.FrontSide, uniforms: { uTime: { value: 0 }, uNoise: { value: noise } } });
    this.mesh = new THREE.InstancedMesh(g, this.material, MAX);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 18;
  }

  /**
   * Ripple at a world point. offset moves the shell's centre in the host's space;
   * reach is how far the ripple runs over the shell, in radians.
   */
  impact(host: THREE.Object3D, radii: THREE.Vector3, offset: THREE.Vector3, x: number, y: number, z: number, color: THREE.Color, gain: number, reach: number): void {
    // Rapid fire on one ship: restart its newest ripple instead of stacking dozens.
    let i = this.head;
    for (let k = 0; k < MAX; k++) if (this.host[k] === host && this.time - this.hit.getW(k) < 0.07) i = k;
    if (i === this.head) this.head = (this.head + 1) % MAX;
    this.host[i] = host;
    this.radii[i]!.copy(radii);
    this.offset[i]!.copy(offset);
    this.v.set(x, y, z).sub(host.position).applyQuaternion(this.q.copy(host.quaternion).invert()).sub(offset).divide(radii).normalize();
    this.hit.setXYZW(i, this.v.x, this.v.y, this.v.z, this.time);
    this.tint.setXYZW(i, color.r * gain, color.g * gain, color.b * gain, reach);
    this.hit.needsUpdate = this.tint.needsUpdate = true;
  }

  update(): void {
    let live = 0;
    for (let i = 0; i < MAX; i++) {
      const h = this.host[i];
      if (h && (this.time - this.hit.getW(i) > LIFE || !h.visible)) this.host[i] = null;
      if (!this.host[i]) this.m.makeScale(0, 0, 0);
      else {
        live++;
        this.w.copy(this.offset[i]!).applyQuaternion(h!.quaternion).add(h!.position);
        this.m.compose(this.w, h!.quaternion, this.radii[i]!);
      }
      this.mesh.setMatrixAt(i, this.m);
    }
    this.mesh.visible = live > 0 || this.warm-- > 0;
    this.mesh.instanceMatrix.needsUpdate = live > 0;
    this.material.uniforms.uTime!.value = this.time;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.material.dispose();
    this.mesh.dispose();
  }
}
