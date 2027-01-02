import * as THREE from 'three';
import { ZERO } from '../../glsl';
import { SHIP_LIVERY } from './livery';

// The baked hull material plus what a texture cannot hold: fine grain for close
// views, light from the burners inside the nozzles, and battle damage.

export interface HullUniforms {
  uTime: { value: number };
  uDamage: { value: number };
  uPower: { value: number };
  uEngineTint: { value: THREE.Color };
  /** xyz the burner face, w the nozzle radius. */
  uEngines: { value: THREE.Vector4[] };
}

let grain: THREE.DataTexture | null = null;

/** Tiling 256 px sheet: rg a fine bump slope (scratches and orange peel), b a gloss mottle. */
export function grainTexture(): THREE.DataTexture {
  if (grain) return grain;
  const n = 256;
  const h = new Float32Array(n * n);
  let s = 1234567;
  const rnd = (): number => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
  const at = (x: number, y: number): number => ((y & (n - 1)) * n + (x & (n - 1))) | 0;
  for (const [cell, amp] of [[32, 0.5], [16, 0.4], [8, 0.35], [4, 0.3], [2, 0.18]] as const) {
    const k = n / cell;
    const v = Float32Array.from({ length: k * k }, rnd);
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++) {
        const fx = (x % cell) / cell;
        const fy = (y % cell) / cell;
        const ix = (x / cell) | 0;
        const iy = (y / cell) | 0;
        const g = (a: number, b: number): number => v[((iy + b) % k) * k + ((ix + a) % k)]!;
        h[at(x, y)]! += amp * ((g(0, 0) * (1 - fx) + g(1, 0) * fx) * (1 - fy) + (g(0, 1) * (1 - fx) + g(1, 1) * fx) * fy);
      }
  }
  for (let k = 0; k < 90; k++) {
    let x = rnd() * n;
    let y = rnd() * n;
    const a = (rnd() - 0.5) * 0.9 + (rnd() < 0.3 ? 1.5 : 0);
    const len = 12 + rnd() * 70;
    const d = 0.25 + rnd() * 0.5;
    for (let t = 0; t < len; t++) {
      h[at(Math.round(x), Math.round(y))]! -= d * Math.sin((Math.PI * t) / len);
      x += Math.cos(a);
      y += Math.sin(a);
    }
  }
  const px = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const i = at(x, y);
      const dx = h[at(x + 1, y)]! - h[at(x - 1, y)]!;
      const dy = h[at(x, y + 1)]! - h[at(x, y - 1)]!;
      px[i * 4] = 128 + Math.max(-127, Math.min(127, dx * 150));
      px[i * 4 + 1] = 128 + Math.max(-127, Math.min(127, dy * 150));
      px[i * 4 + 2] = Math.max(0, Math.min(255, h[i]! * 150));
      px[i * 4 + 3] = 255;
    }
  grain = new THREE.DataTexture(px, n, n);
  grain.wrapS = grain.wrapT = THREE.RepeatWrapping;
  grain.magFilter = THREE.LinearFilter;
  grain.minFilter = THREE.LinearMipmapLinearFilter;
  grain.generateMipmaps = true;
  grain.anisotropy = 4;
  grain.needsUpdate = true;
  return grain;
}

/** three's metalness chunk, reading alpha: assets/blender/pack.mjs stores metal there to keep its edges clean. */
export const METAL_READ = (THREE.ShaderChunk as Record<string, string>)['metalnessmap_fragment']!.replace('texelMetalness.b', 'texelMetalness.a');

export const NOISE = /* glsl */ `
${ZERO}
float vh(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float vnoise(vec3 x) {
  vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(vh(i), vh(i + vec3(1,0,0)), f.x), mix(vh(i + vec3(0,1,0)), vh(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(vh(i + vec3(0,0,1)), vh(i + vec3(1,0,1)), f.x), mix(vh(i + vec3(0,1,1)), vh(i + vec3(1,1,1)), f.x), f.y), f.z);
}`;

export const HITS = 8;

/**
 * Battle damage around a few hit points: a hole that shows the frames, a torn bright
 * rim, scorch, and soot drawn aft by the airless wash of the ship's own thrust.
 * uScale is the size of one frame bay relative to a fighter's.
 * Sets gScorch, gHole, gRim, gGlow; needs vHull, uHits, uDamage, uTime, uScale and NOISE.
 */
export const DAMAGE = /* glsl */ `
uniform vec4 uHits[${HITS}];
uniform float uScale;
float gScorch = 0.0, gHole = 0.0, gRim = 0.0;
vec3 gGlow = vec3(0.0);
vec3 battleDamage(vec3 color) {
  if (uDamage < 0.02) return color;
  vec3 p = vHull / uScale;
  float coarse = vnoise(p * 3.1), fine = vnoise(p * 11.0);
  float heat = 0.0;
  for (int i = 0; i < ${HITS} + uZero; i++) {
    if (uHits[i].w <= 0.0) continue;
    // Hits land one after another as the hull goes.
    float on = smoothstep(0.08 + 0.095 * float(i), 0.2 + 0.095 * float(i), uDamage);
    if (on <= 0.0) continue;
    vec3 d = vHull - uHits[i].xyz;
    float r = uHits[i].w * (0.55 + 0.45 * on);
    if (d.z < -r * 2.2 || d.z > r * 9.0) continue;
    float q = length(d) / r + (coarse - 0.5) * 0.55 + (fine - 0.5) * 0.28;
    gHole = max(gHole, smoothstep(0.5, 0.44, q) * on);
    gRim = max(gRim, smoothstep(0.42, 0.5, q) * smoothstep(0.62, 0.52, q) * on);
    float scorch = smoothstep(2.4, 0.7, q + (fine - 0.5) * 0.2);
    float t = max(d.z, 0.0) / (r * 8.0);
    float side = length(d.xy) / (r * (1.05 + t * 1.1));
    float trail = smoothstep(1.0, 0.0, t) * smoothstep(1.0, 0.25, side + (vnoise(p * vec3(7.0, 7.0, 0.7)) - 0.5) * 0.9) * step(0.0, d.z);
    gScorch = max(gScorch, max(scorch * 0.95, trail * 0.93) * on);
    float beat = vh(vec3(float(i), floor(uTime * 13.0), 2.0));
    heat = max(heat, smoothstep(0.95, 0.2, q) * on * (0.45 + 0.55 * beat));
  }
  gHole *= smoothstep(0.12, 0.3, uDamage);
  // Inside: frames and stringers over the dark.
  vec3 g = abs(fract(p * vec3(3.4, 3.4, 2.6)) - 0.5);
  float ribs = max(smoothstep(0.36, 0.42, g.z), smoothstep(0.4, 0.45, max(g.x, g.y)) * 0.7);
  vec3 inside = mix(vec3(0.006), vec3(0.16, 0.145, 0.13), ribs);
  color *= 1.0 - 0.12 * uDamage;
  color = mix(color, color * 0.07 + vec3(0.006, 0.005, 0.0045), gScorch);
  color = mix(color, vec3(0.2, 0.18, 0.165) * (0.3 + 1.1 * fine), gRim * 0.8);
  color = mix(color, inside, gHole);
  // Heat in the hole, live wires that spit now and then.
  float bad = smoothstep(0.25, 0.75, uDamage);
  float deep = vnoise(p * 7.0 + vec3(0.0, uTime * 0.6, 0.0));
  gGlow = mix(vec3(0.5, 0.045, 0.004), vec3(2.6, 0.75, 0.14), pow(deep, 4.0)) * gHole * (1.0 - ribs) * heat * smoothstep(0.45, 0.8, deep) * bad;
  vec3 cell = floor(p * 16.0);
  float wire = step(0.965, vh(cell + 0.5)) * step(0.86, vh(cell + floor(uTime * 17.0) * 0.37));
  gGlow += vec3(3.4, 4.2, 6.0) * wire * max(gHole, gRim * 0.6) * bad;
  return color;
}`;

/** Points on the hull that take the hits: spread out, and away from the cockpit if one is given. */
export function pickHits(mesh: THREE.Mesh, radius: number, count: number, seed: number, avoid?: THREE.Box3): THREE.Vector4[] {
  const pos = mesh.geometry.getAttribute('position');
  let s = seed * 7919 + 17;
  const rnd = (): number => (s = (s * 16807) % 2147483647) / 2147483647;
  const out: THREE.Vector4[] = [];
  const p = new THREE.Vector3();
  for (let k = 0; k < count; k++) {
    let best = -1;
    let pick = new THREE.Vector3();
    for (let t = 0; t < 24; t++) {
      p.fromBufferAttribute(pos, Math.floor(rnd() * pos.count));
      if (avoid?.distanceToPoint(p)! < radius * 2.4) continue;
      const near = out.reduce((m, h) => Math.min(m, Math.hypot(h.x - p.x, h.y - p.y, h.z - p.z)), 1e9);
      const score = out.length ? near : rnd();
      if (score > best) {
        best = score;
        pick = p.clone();
      }
    }
    out.push(new THREE.Vector4(pick.x, pick.y, pick.z, radius * (0.75 + 0.6 * rnd())));
  }
  while (out.length < HITS) out.push(new THREE.Vector4());
  return out;
}

/** One material per ship, so damage and throttle differ; all share one compiled program. */
export function hullMaterial(source: THREE.MeshStandardMaterial, tint: THREE.Color, engines: THREE.Vector4[], hits: THREE.Vector4[], livery: number, detail = 70): { material: THREE.MeshStandardMaterial; uniforms: HullUniforms } {
  const material = source.clone();
  const list = engines.slice(0, 4);
  while (list.length < 4) list.push(new THREE.Vector4(0, 0, 1e6, 0.001));
  const uniforms: HullUniforms = {
    uTime: { value: 0 },
    uDamage: { value: 0 },
    uPower: { value: 0 },
    uEngineTint: { value: tint },
    uEngines: { value: list },
  };
  const extra = { uGrain: { value: grainTexture() }, uDetail: { value: detail }, uHits: { value: hits }, uScale: { value: 1 }, uLivery: { value: livery }, uShade: { value: 1 } };
  // A boss darkens its hull here: the colour of the material lies under the paint.
  material.userData.shade = extra.uShade;
  material.envMapIntensity = 1;
  material.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms, extra);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 aNode;\nvarying vec3 vHull;\nvarying vec3 vPaint;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvHull = position;\nvPaint = position + aNode;');
    sh.fragmentShader = sh.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vHull;
uniform float uTime, uDamage, uPower, uDetail, uShade;
uniform vec3 uEngineTint;
uniform vec4 uEngines[4];
uniform sampler2D uGrain;
vec3 gGrain = vec3(0.0);
${NOISE}
${DAMAGE}
${SHIP_LIVERY}`,
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
#ifdef USE_MAP
  gGrain = texture2D(uGrain, vMapUv * uDetail).xyz - vec3(0.5);
  diffuseColor.rgb *= 1.0 + gGrain.z * 0.16;
#endif`,
      )
      .replace(
        '#include <metalnessmap_fragment>',
        `${METAL_READ}
livery(diffuseColor.rgb, roughnessFactor, metalnessFactor);
diffuseColor.rgb *= uShade;
diffuseColor.rgb = battleDamage(diffuseColor.rgb);
roughnessFactor = clamp(roughnessFactor + gGrain.z * 0.22 + gScorch * 0.35 - gRim * 0.4, 0.05, 1.0);
metalnessFactor = mix(metalnessFactor * (1.0 - gScorch * 0.8), 0.9, gRim * 0.7);`,
      )
      .replace(
        'mapN.xy *= normalScale;',
        'mapN.xy *= normalScale;\nmapN.xy += gGrain.xy * 0.16;',
      )
      .replace(
        '#include <normal_fragment_maps>',
        (THREE.ShaderChunk as Record<string, string>)['normal_fragment_maps']!.replace('mapN.xy *= normalScale;', 'mapN.xy *= normalScale;\n\tmapN.xy += gGrain.xy * 0.16;'),
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
for (int i = 0; i < 4 + uZero; i++) {
  vec3 d = vHull - uEngines[i].xyz;
  float r = uEngines[i].w;
  float q = length(d.xy) / r;
  float inside = smoothstep(1.13, 1.02, q) * smoothstep(-0.9 * r, -0.2 * r, d.z);
  totalEmissiveRadiance += mix(uEngineTint, vec3(1.0), 0.25 * exp(-max(d.z, 0.0) / r * 2.0)) * inside * exp(-max(d.z, 0.0) / r * 1.5) * uPower * 1.7 * (0.3 + diffuseColor.r);
}
totalEmissiveRadiance += LIT * gLit * (0.55 + 0.45 * uPower) * (1.0 - gScorch);
totalEmissiveRadiance = totalEmissiveRadiance * (1.0 - gHole) + gGlow;`,
      );
  };
  material.customProgramCacheKey = () => 'voidstrike-hull';
  return { material, uniforms };
}
