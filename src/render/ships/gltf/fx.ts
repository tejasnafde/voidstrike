import * as THREE from 'three';

// Everything on a ship that emits light and moves: nozzle cores, plumes, damage
// fires and running lights. One mesh and one additive draw call per ship.

export interface EngineSpec {
  pos: THREE.Vector3;
  radius: number;
  /** Distance from the core to the nozzle lip. */
  depth: number;
  /** Plume length against a fighter's; capital ships need more. */
  stretch?: number;
}

export interface LampSpec {
  pos: THREE.Vector3;
  color: THREE.Color;
  /** Flashes per second; 0 is steady. */
  blink: number;
  phase: number;
  size: number;
  /** Moving part it is fixed to, if any. */
  parent?: THREE.Object3D;
}

export interface ShipFx {
  mesh: THREE.Mesh;
  update(time: number, power: number, boost: number, damage: number): void;
  dispose(): void;
}

const CORE = 0;
const PLUME_IN = 1;
const PLUME_OUT = 2;
const LAMP = 3;
const FIRE = 4;
const MAX_LAMPS = 12;

const vertexShader = /* glsl */ `
attribute vec3 aCenter;
attribute vec4 aInfo; // kind, radius, depth or lamp index, seed
attribute vec3 aTint;
attribute vec2 aBlink;
uniform float uTime, uPower, uBoost, uDamage;
uniform vec3 uLamps[${MAX_LAMPS}];
varying vec3 vN, vV, vTint;
varying float vAlong, vKind, vSeed, vGain;
varying vec2 vDisc;
#include <common>
#include <logdepthbuf_pars_vertex>
void main() {
  vKind = aInfo.x; vSeed = aInfo.w; vTint = aTint; vGain = 1.0; vAlong = position.z; vDisc = position.xy;
  float r = aInfo.y;
  vec3 p = position, n = normal, c = aCenter;
  float flick = 0.94 + 0.06 * sin(uTime * 61.0 + vSeed * 40.0) * sin(uTime * 37.0 + vSeed * 9.0);
  if (vKind < 0.5) {
    p.xy *= r;
  } else if (vKind < 2.5) {
    bool inner = vKind < 1.5;
    float len = pow(r, 0.7) * 0.86 * (inner ? mix(2.2, 4.2, uPower) + uBoost * 3.6 : mix(2.6, 6.5, uPower) + uBoost * 6.0) * flick * max(1.0, aBlink.x);
    float t = position.z;
    // Held by the nozzle at first, then a slight swell and a long taper.
    float w = inner ? 0.62 * (1.0 - 0.9 * pow(t, 1.3)) : mix(0.86, 1.05, smoothstep(0.0, 0.16, t)) * (1.0 - 0.72 * pow(t, 1.5));
    p.xy *= r * w;
    p.z = t * len + (inner ? 0.0 : aInfo.z * 0.55);
    n = normalize(vec3(normal.xy, 0.12));
    vGain = uPower;
  } else if (vKind < 3.5) {
    c = uLamps[int(aInfo.z + 0.5)];
    p *= r;
    float on = aBlink.x > 0.0 ? smoothstep(0.86, 0.9, sin(6.2832 * (uTime * aBlink.x + aBlink.y))) : 1.0;
    vGain = on;
  } else {
    float on = smoothstep(aInfo.z, aInfo.z + 0.12, uDamage);
    float t = position.z;
    p.xy *= r * (0.5 + 1.3 * t) * (1.0 - t * t * 0.7) * on;
    p.x += sin(uTime * 19.0 + t * 7.0 + vSeed * 30.0) * r * 0.5 * t;
    p.y += sin(uTime * 15.0 + t * 9.0 + vSeed * 50.0) * r * 0.5 * t;
    p.z = t * r * 13.0 * on;
    vGain = on;
  }
  vec4 mv = modelViewMatrix * vec4(c + p, 1.0);
  vN = normalize(normalMatrix * n);
  vV = normalize(-mv.xyz);
  gl_Position = projectionMatrix * mv;
  #include <logdepthbuf_vertex>
}`;

const fragmentShader = /* glsl */ `
uniform float uTime, uPower, uBoost;
varying vec3 vN, vV, vTint;
varying float vAlong, vKind, vSeed, vGain;
varying vec2 vDisc;
#include <common>
#include <logdepthbuf_pars_fragment>
float h(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vn(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), f.x), f.y);
}
void main() {
  #include <logdepthbuf_fragment>
  vec3 col;
  float face = abs(dot(normalize(vN), normalize(vV)));
  if (vKind < 0.5) {
    // Burner face: white hot in the middle, broken by the flame holders.
    float r = length(vDisc), a = atan(vDisc.y, vDisc.x);
    float ring = 0.75 + 0.25 * cos(r * 26.0);
    float spokes = 0.82 + 0.18 * cos(a * 12.0);
    float heat = smoothstep(1.0, 0.15, r);
    col = mix(vTint * 1.6, vec3(1.0), heat * heat) * ring * spokes * (0.35 + 4.0 * uPower + 1.6 * uBoost) * smoothstep(1.02, 0.8, r);
  } else if (vKind < 2.5) {
    bool inner = vKind < 1.5;
    float t = clamp(vAlong, 0.0, 1.0);
    float soft = pow(face, inner ? 1.6 : 2.2);
    float fall = pow(1.0 - t, inner ? 1.5 : 2.3) * smoothstep(0.0, inner ? 0.02 : 0.05, t);
    float ang = atan(vDisc.y, vDisc.x);
    float wisps = 0.7 + 0.6 * vn(vec2(ang * 3.0 + vSeed * 17.0, t * 5.0 - uTime * 16.0));
    float rings = 1.0 + uBoost * 0.7 * pow(0.5 + 0.5 * cos(t * 50.0), 5.0) * (1.0 - t);
    vec3 hue = inner ? mix(vec3(1.0), vTint, 0.35 + 0.65 * t) : vTint;
    col = hue * soft * fall * wisps * rings * vGain * (inner ? 2.0 + 0.7 * uBoost : 0.55 + 0.25 * uBoost);
  } else if (vKind < 3.5) {
    col = vTint * (0.35 + 1.65 * face * face) * vGain * 5.0;
  } else {
    float t = clamp(vAlong, 0.0, 1.0);
    float n = vn(vec2(vDisc.x * 2.0 + vSeed * 9.0, t * 5.0 - uTime * 11.0)) * vn(vec2(vDisc.y * 3.0, t * 9.0 - uTime * 17.0));
    col = mix(vec3(3.2, 1.7, 0.6), vec3(0.8, 0.1, 0.02), smoothstep(0.0, 0.6, t)) * pow(face, 1.5) * (1.0 - t) * smoothstep(0.08, 0.5, n) * vGain * 1.7;
  }
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

function tag(g: THREE.BufferGeometry, center: THREE.Vector3, info: [number, number, number, number], tint: THREE.Color, blink: [number, number] = [0, 0]) {
  const n = g.getAttribute('position').count;
  const fill = (v: number[]): THREE.BufferAttribute => {
    const a = new Float32Array(n * v.length);
    for (let i = 0; i < a.length; i++) a[i] = v[i % v.length]!;
    return new THREE.BufferAttribute(a, v.length);
  };
  g.deleteAttribute('uv');
  g.setAttribute('aCenter', fill(center.toArray()));
  g.setAttribute('aInfo', fill(info));
  g.setAttribute('aTint', fill(tint.toArray()));
  g.setAttribute('aBlink', fill(blink));
  return g;
}

/** Joins indexed geometries that share one attribute layout. */
function merge(list: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const out = new THREE.BufferGeometry();
  const index: number[] = [];
  let base = 0;
  for (const g of list) {
    for (const i of g.index!.array) index.push(i + base);
    base += g.getAttribute('position').count;
  }
  for (const name of Object.keys(list[0]!.attributes)) {
    const size = list[0]!.getAttribute(name).itemSize;
    const a = new Float32Array(base * size);
    let o = 0;
    for (const g of list) {
      a.set(g.getAttribute(name).array, o);
      o += g.getAttribute(name).array.length;
    }
    out.setAttribute(name, new THREE.BufferAttribute(a, size));
  }
  out.setIndex(index);
  for (const g of list) g.dispose();
  return out;
}

export function buildFx(engines: EngineSpec[], lamps: LampSpec[], fires: THREE.Vector3[], tint: THREE.Color): ShipFx {
  const parts: THREE.BufferGeometry[] = [];
  const plume = (): THREE.BufferGeometry => new THREE.CylinderGeometry(1, 1, 1, 12, 6, true).rotateX(Math.PI / 2).translate(0, 0, 0.5);
  engines.forEach((e, i) => {
    parts.push(tag(new THREE.CircleGeometry(0.96, 16), e.pos, [CORE, e.radius, e.depth, i * 0.37], tint));
    parts.push(tag(plume(), e.pos, [PLUME_IN, e.radius, e.depth, i * 0.37], tint, [e.stretch ?? 1, 0]));
    parts.push(tag(plume(), e.pos, [PLUME_OUT, e.radius, e.depth, i * 0.37 + 0.2], tint, [e.stretch ?? 1, 0]));
  });
  lamps.slice(0, MAX_LAMPS).forEach((l, i) => {
    parts.push(tag(new THREE.SphereGeometry(1, 10, 7), new THREE.Vector3(), [LAMP, l.size, i, 0], l.color, [l.blink, l.phase]));
  });
  fires.forEach((f, i) => {
    parts.push(tag(plume(), f, [FIRE, 0.22, 0.45 + 0.22 * i, i * 0.61 + 0.1], tint));
  });
  const geometry = merge(parts);
  // Bounds of the longest flame the shader can draw, so a ship out of view is skipped.
  const box = new THREE.Box3();
  const reach = (p: THREE.Vector3, side: number, aft: number): void => {
    box.expandByPoint(new THREE.Vector3(p.x - side, p.y - side, p.z - side));
    box.expandByPoint(new THREE.Vector3(p.x + side, p.y + side, p.z + aft));
  };
  for (const e of engines) reach(e.pos, e.radius * 1.1, e.radius ** 0.7 * 0.86 * 12.5 * Math.max(1, e.stretch ?? 1) + e.depth);
  for (const l of lamps) reach(l.pos, l.size + (l.parent ? 3 : 0), l.size + (l.parent ? 3 : 0));
  for (const f of fires) reach(f, 1, 4);
  geometry.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
  const uniforms = {
    uTime: { value: 0 },
    uPower: { value: 0 },
    uBoost: { value: 0 },
    uDamage: { value: 0 },
    uLamps: { value: Array.from({ length: MAX_LAMPS }, (_, i) => lamps[i]?.pos.clone() ?? new THREE.Vector3()) },
  };
  const material = new THREE.ShaderMaterial({
    vertexShader,
    fragmentShader,
    uniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'fx';
  mesh.renderOrder = 2;
  const rest = lamps.map((l) => l.parent?.worldToLocal(l.pos.clone()));
  return {
    mesh,
    update(time, power, boost, damage) {
      uniforms.uTime.value = time;
      uniforms.uPower.value = power;
      uniforms.uBoost.value = boost;
      uniforms.uDamage.value = damage;
      lamps.forEach((l, i) => {
        const p = uniforms.uLamps.value[i];
        const r = rest[i];
        if (!p || !r || !l.parent) return;
        l.parent.updateMatrix();
        p.copy(r).applyMatrix4(l.parent.matrix);
      });
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}
