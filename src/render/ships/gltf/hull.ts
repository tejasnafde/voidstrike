import * as THREE from 'three';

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

export const NOISE = /* glsl */ `
float vh(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float vnoise(vec3 x) {
  vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(vh(i), vh(i + vec3(1,0,0)), f.x), mix(vh(i + vec3(0,1,0)), vh(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(vh(i + vec3(0,0,1)), vh(i + vec3(1,0,1)), f.x), mix(vh(i + vec3(0,1,1)), vh(i + vec3(1,1,1)), f.x), f.y), f.z);
}`;

/** One material per ship, so damage and throttle differ; all share one compiled program. */
export function hullMaterial(source: THREE.MeshStandardMaterial, tint: THREE.Color, engines: THREE.Vector4[], detail = 70): { material: THREE.MeshStandardMaterial; uniforms: HullUniforms } {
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
  const extra = { uGrain: { value: grainTexture() }, uDetail: { value: detail } };
  material.envMapIntensity = 1;
  material.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms, extra);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vHull;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvHull = position;');
    sh.fragmentShader = sh.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vHull;
uniform float uTime, uDamage, uPower, uDetail;
uniform vec3 uEngineTint;
uniform vec4 uEngines[4];
uniform sampler2D uGrain;
float gScorch = 0.0, gEmber = 0.0;
vec3 gGrain = vec3(0.0);
${NOISE}`,
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
{
  gGrain = texture2D(uGrain, vMapUv * uDetail).xyz - vec3(0.5);
  diffuseColor.rgb *= 1.0 + gGrain.z * 0.16;
  if (uDamage > 0.02) {
    float a = vnoise(vHull * 0.9) * 0.55 + vnoise(vHull * 2.7 + 4.0) * 0.3 + vnoise(vHull * 9.0) * 0.15;
    float edge = 1.0 - uDamage * 0.4;
    gScorch = smoothstep(edge - 0.14, edge + 0.03, a + 0.14);
    float core = smoothstep(edge + 0.0, edge + 0.09, a + 0.05);
    float lines = smoothstep(0.05, 0.0, abs(vnoise(vHull * 5.0) * 0.7 + vnoise(vHull * 17.0) * 0.3 - 0.5)) * vnoise(vHull * 11.0 + 7.0);
    gEmber = core * lines * (0.55 + 0.45 * sin(uTime * 7.0 + a * 40.0)) * smoothstep(0.25, 0.7, uDamage);
    diffuseColor.rgb *= mix(vec3(1.0), vec3(0.07, 0.06, 0.055), gScorch * 0.93);
  }
}`,
      )
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = clamp(roughnessFactor + gGrain.z * 0.22 + gScorch * 0.35, 0.05, 1.0);')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor *= 1.0 - gScorch * 0.8;')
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
for (int i = 0; i < 4; i++) {
  vec3 d = vHull - uEngines[i].xyz;
  float r = uEngines[i].w;
  float q = length(d.xy) / r;
  float inside = smoothstep(1.13, 1.02, q) * smoothstep(-0.9 * r, -0.2 * r, d.z);
  totalEmissiveRadiance += mix(uEngineTint, vec3(1.0), 0.25 * exp(-max(d.z, 0.0) / r * 2.0)) * inside * exp(-max(d.z, 0.0) / r * 1.5) * uPower * 1.7 * (0.3 + diffuseColor.r);
}
totalEmissiveRadiance += vec3(3.0, 0.55, 0.06) * gEmber;`,
      );
  };
  material.customProgramCacheKey = () => 'voidstrike-hull';
  return { material, uniforms };
}
