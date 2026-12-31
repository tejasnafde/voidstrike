import * as THREE from 'three';
import { CAPITAL_HARDPOINTS, HANGAR } from '../../../shared/map';
import type { HardpointState, Team } from '../../../shared/types';
import type { CapitalModel } from '../index';
import { buildFx, type LampSpec, type ShipFx } from './fx';
import { DAMAGE, grainTexture, METAL_READ, NOISE, pickHits } from './hull';
import { CAPITAL_LIVERY, liveryOf } from './livery';
import { mergeParts, type Part } from './parts';

// A capital ship: one hull mesh, one mesh for all hardpoints, effects. The hull shader
// adds what tiling sheets cannot hold: hangar light, burner light, battle damage.

const LOD_DISTANCE = 3200;
const LAMPS_PER_MESH = 12;
/** Burner face of the main engines in the hardpoint's own space; see nozzle() in vslib/capital.py. */
const BURNER = { z: -13.4, radius: 20.6, lip: 28 };
const HANGAR_LIGHT = [new THREE.Color(1.0, 0.86, 0.66), new THREE.Color(1.0, 0.5, 0.26)] as const;

/** What a mesh is, as the shader's uRole; `parts` reads it from each corner instead. */
const ROLES = ['mount', 'hull', 'engine', 'shieldgen', 'parts'] as const;
type Role = (typeof ROLES)[number];

/** Full-health hardpoints as the sim makes them, for the gallery. */
export function gallerySpecs(team: Team = 0): HardpointState[] {
  return CAPITAL_HARDPOINTS.map((h, i) => ({ id: (team + 1) * 100 + 1 + i, kind: h.kind, localPos: h.localPos, hp: h.hp, hpMax: h.hp, alive: true }));
}

interface Uniforms {
  uTime: { value: number };
  uDamage: { value: number };
  uPower: { value: number };
  uShield: { value: number };
}

/** Chunks that read a sheet. Each read is moved by gShift; the mip level comes from the hardware. */
const READS = ['map_fragment', 'roughnessmap_fragment', 'normal_fragment_maps', 'aomap_fragment', 'emissivemap_fragment'] as const;

/**
 * Both sheets tile every 64 m, on a hull of 800. So the hull is cut into sections of 13 to 38 m and
 * each reads the sheet from a place of its own: nothing lines up twice. A section is also what
 * a yard would weld on in one piece, so it has its own tone and gloss, a seam, and now and then
 * a painted walkway or work zone. That is the scale between a plate and the whole ship.
 * The jump in the read at a border picks a small mip there, a plain pixel or two under the seam.
 */
const SECTIONS = /* glsl */ `
uniform int uTrim;
vec2 gShift = vec2(0.0);
vec3 gPaint = vec3(1.0);
float gGloss = 0.0;
void sections(vec2 uv) {
  if (uRole != 1) return;
  vec2 m = uv * 64.0;
  // Rows of the trim sheet, in metres from its top: decks to 16, then machinery, pipes and vents to 38.
  // What lies below that has doors and control rooms no seam should cut.
  if (uTrim == 1 && fract(uv.y) * 64.0 > 38.0) return;
  float px = max(fwidth(m.x) + fwidth(m.y), 1e-4);
  float row, dy = 1e3;
  if (uTrim == 1) {
    row = floor(uv.y) * 32.0 + min(floor(fract(uv.y) * 16.0), 4.0);
  } else {
    float y = m.y / 19.0;
    row = floor(y);
    float lo = row + (vh(vec3(row, 3.0, 1.0)) - 0.5) * 0.5, hi = row + 1.0 + (vh(vec3(row + 1.0, 3.0, 1.0)) - 0.5) * 0.5;
    if (y < lo) { row -= 1.0; dy = lo - y; } else if (y > hi) { row += 1.0; dy = y - hi; } else dy = min(y - lo, hi - y);
    dy *= 19.0;
  }
  float x = m.x / 26.0 + vh(vec3(row, 7.0, 2.0)) * 7.0;
  float c = floor(x), dx;
  float a = c + (vh(vec3(c, row, 5.0)) - 0.5) * 0.5, b = c + 1.0 + (vh(vec3(c + 1.0, row, 5.0)) - 0.5) * 0.5;
  if (x < a) { c -= 1.0; dx = a - x; } else if (x > b) { c += 1.0; dx = x - b; } else dx = min(x - a, b - x);
  dx *= 26.0;
  float h = vh(vec3(c, row, 11.0)), k = vh(vec3(row, c, 23.0)), t = vh(vec3(c, row, 37.0));
  // The trim sheet may only move along its rows.
  gShift = uTrim == 1 ? vec2(h, 0.0) : vec2(h, k);
  gPaint = (1.0 + (t - 0.5) * 0.2) * mix(vec3(1.03, 1.0, 0.96), vec3(0.96, 1.0, 1.04), k);
  gGloss = (h - 0.5) * 0.16;
  float d = min(dx, dy);
  float wide = uTrim == 1 ? 0.3 : 0.16;
  float seam = (1.0 - smoothstep(wide, wide + px, d)) * min(1.0, wide * 2.0 / px);
  float lip = (1.0 - smoothstep(wide * 0.8, wide * 0.8 + px, abs(d - wide * 2.0))) * min(1.0, wide / px);
  gPaint *= (1.0 - 0.62 * seam) * (1.0 + 0.16 * lip);
  if (uTrim == 0) {
    float zone = t > 0.72 ? 1.0 - smoothstep(0.14, 0.14 + px, abs(d - 1.7)) : t < 0.2 ? 1.0 - smoothstep(1.5, 1.5 + px, abs(dy - 5.0)) : 0.0;
    gPaint *= 1.0 - zone * (t > 0.72 ? 0.5 * min(1.0, 0.3 / px) : 0.2);
  }
}`;

let black: THREE.DataTexture | null = null;
function dark(): THREE.DataTexture {
  if (!black) {
    black = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
    black.colorSpace = THREE.SRGBColorSpace;
    black.needsUpdate = true;
  }
  return black;
}

export function capitalMaterial(source: THREE.MeshStandardMaterial, role: Role, shared: Uniforms, tint: THREE.Color, light: THREE.Color, hits: THREE.Vector4[], livery: number): THREE.MeshStandardMaterial {
  const m = source.clone();
  // Only one of the two sheets glows. With a black one for the other they share a shader.
  m.emissiveMap ??= dark();
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, shared, {
      uGrain: { value: grainTexture() },
      uHits: { value: hits },
      uScale: { value: 14 },
      uTint: { value: tint },
      uLivery: { value: livery },
      uLight: { value: light },
      uRole: { value: ROLES.indexOf(role) },
      uTrim: { value: source.name === 'trim' ? 1 : 0 },
      uBay: { value: new THREE.Vector3(...HANGAR.half) },
      uBayAt: { value: new THREE.Vector3(...HANGAR.center) },
      uBurner: { value: new THREE.Vector2(BURNER.z, BURNER.radius) },
    });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 aPart;\nuniform int uRole;\nvarying vec3 vHull;\nvarying float vRole;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvHull = uRole == 4 ? aPart.xyz : position;\nvRole = uRole == 4 ? aPart.w : float(uRole);');
    // Last of all the edits, so the ones below still find the chunks they follow.
    const open = (code: string): string => READS.reduce((all, name) => all.replace(`#include <${name}>`, (THREE.ShaderChunk as Record<string, string>)[name]!.replace(/texture2D\( (\w+), (\w+Uv) \)/g, 'texture2D( $1, $2 + gShift )')), code);
    sh.fragmentShader = open(sh.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vHull;
varying float vRole;
uniform float uTime, uDamage, uPower, uShield;
uniform int uRole;
uniform vec3 uTint, uLight, uBay, uBayAt;
uniform vec2 uBurner;
uniform sampler2D uGrain;
${NOISE}
${DAMAGE}
${SECTIONS}
${CAPITAL_LIVERY}`,
      )
      .replace('#include <map_fragment>', '#ifdef USE_MAP\nsections(vMapUv);\n#endif\n#include <map_fragment>')
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
{
  // Two scales of grain, faded with distance by the mip chain.
#ifdef USE_MAP
  float g = texture2D(uGrain, vMapUv * 23.0).z - 0.5 + (texture2D(uGrain, vMapUv * 2.7).z - 0.5) * 0.8;
  diffuseColor.rgb *= 1.0 + g * 0.2;
#endif
  diffuseColor.rgb *= gPaint;
  // Broad fading, so the tiling sheet never reads as a repeat from far away.
  diffuseColor.rgb *= 0.8 + 0.4 * vnoise(vHull * vec3(0.021, 0.034, 0.013) + 3.0);
}`,
      )
      .replace(
        '#include <metalnessmap_fragment>',
        `${METAL_READ.replace('vMetalnessMapUv', 'vMetalnessMapUv + gShift')}
livery(diffuseColor.rgb, roughnessFactor, metalnessFactor);
if (uRole == 1) diffuseColor.rgb = battleDamage(diffuseColor.rgb);
roughnessFactor = clamp(roughnessFactor + gGloss + gScorch * 0.35 - gRim * 0.3, 0.05, 1.0);`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
{
  // Rooms go dark, a few at a time, as the ship is shot up.
  float room = vh(floor(vHull / vec3(5.0, 4.0, 7.0)) + 0.5);
  totalEmissiveRadiance *= 1.9 * step(uDamage * 0.75, room) * (1.0 - gScorch) * (1.0 - gHole);
  if (uRole == 1) {
    vec3 q = vHull - uBayAt;
    vec3 out3 = max(abs(q) - uBay - vec3(0.4), 0.0);
    float inside = exp(-dot(out3, vec3(0.05, 1.4, 1.4)));
    vec3 n = normalize(cross(dFdx(vHull), dFdy(vHull)));
    float facing = 0.5 + 0.5 * n.y;
    float bars = 0.75 + 0.25 * cos(q.x * 0.2856);
    totalEmissiveRadiance += diffuseColor.rgb * uLight * inside * (0.45 + 0.95 * facing) * bars * (1.0 - uDamage * 0.5);
  } else if (abs(vRole - 2.0) < 0.5) {
    float d = max(vHull.z - uBurner.x, 0.0) / uBurner.y;
    float r = length(vHull.xy) / uBurner.y;
    float open = smoothstep(1.32, 1.2, r) * step(uBurner.x - 0.5, vHull.z);
    totalEmissiveRadiance += (diffuseColor.rgb * 2.0 + 0.04) * mix(uTint, vec3(1.0), 0.2 * exp(-d * 2.0)) * open * exp(-d * 1.3) * uPower * 2.6;
  } else if (abs(vRole - 3.0) < 0.5) {
    float core = smoothstep(10.5, 9.0, length(vHull.xz)) * smoothstep(-8.0, -6.0, vHull.y) * smoothstep(14.5, 13.0, vHull.y);
    totalEmissiveRadiance = totalEmissiveRadiance * 0.4 + uTint * core * uShield * (1.1 + 0.35 * sin(vHull.y * 1.4 - uTime * 5.0));
  }
  totalEmissiveRadiance += LIT * gLit * (1.0 - gScorch) * (1.0 - gHole);
  totalEmissiveRadiance += gGlow;
}`,
      ));
  };
  m.customProgramCacheKey = () => 'voidstrike-capital';
  return m;
}

export function buildCapitalFrom(template: THREE.Group, team: Team, tint: THREE.Color, hardpoints: readonly HardpointState[]): CapitalModel {
  const scene = template.clone(true);
  scene.updateMatrixWorld(true);
  const ship = scene.children[0] ?? scene;
  const shared: Uniforms = { uTime: { value: 0 }, uDamage: { value: 0 }, uPower: { value: 0.5 }, uShield: { value: 1 } };
  const skin = ship.children.find((c) => c.name === 'lod1');
  let sample: THREE.Mesh | null = null;
  skin?.traverse((c) => { if (!sample && c instanceof THREE.Mesh) sample = c; });
  const hits = sample ? pickHits(sample, 28, 8, team + 3) : [];
  while (hits.length < 8) hits.push(new THREE.Vector4());
  const materials = new Map<string, THREE.MeshStandardMaterial>();
  const materialFor = (source: THREE.MeshStandardMaterial, role: Role): THREE.MeshStandardMaterial => {
    const key = `${role}:${source.name}`;
    let m = materials.get(key);
    if (!m) materials.set(key, (m = capitalMaterial(source, role, shared, tint, HANGAR_LIGHT[team], hits, liveryOf(team))));
    return m;
  };
  const paint = (o: THREE.Object3D, role: Role): void =>
    o.traverse((c) => {
      if (!(c instanceof THREE.Mesh)) return;
      c.material = materialFor(c.material as THREE.MeshStandardMaterial, role);
      c.castShadow = c.receiveShadow = true;
    });

  const root = new THREE.Group();
  const lod = new THREE.LOD();
  root.name = ship.name;
  root.add(lod);
  const mounts: Part[] = [];
  const spins: { node: THREE.Object3D; rate: number }[] = [];
  const lamps: LampSpec[] = [];
  const effects: ShipFx[] = [];
  const plumes: [THREE.Object3D, THREE.Object3D][] = [];
  for (const o of [...ship.children]) {
    const u = o.userData as Record<string, unknown>;
    if (o.name.startsWith('light')) lamps.push({ pos: o.position.clone(), color: new THREE.Color(String(u.color)), blink: Number(u.blink), phase: Number(u.phase), size: Number(u.size) * 0.5 });
    else if (u.hardpoint !== undefined) {
      const kind = String(u.kind);
      mounts.push({ node: o, role: ROLES.indexOf(kind === 'engine' || kind === 'shieldgen' ? kind : 'mount') });
      if (kind === 'engine') {
        const fx = buildFx([{ pos: new THREE.Vector3(0, 0, BURNER.z), radius: BURNER.radius, depth: BURNER.lip, stretch: 3.4 }], [], [], tint);
        effects.push(fx);
        plumes.push([o, fx.mesh]);
      }
      root.add(o);
    } else if (u.spin !== undefined) {
      paint(o, 'mount');
      spins.push({ node: o, rate: Number(u.spin) });
      root.add(o);
    } else if (o.name === 'body' || o.name === 'lod1') {
      paint(o, 'hull');
      lod.addLevel(o, o.name === 'body' ? 0 : LOD_DISTANCE);
    }
  }
  for (let i = 0; i < lamps.length; i += LAMPS_PER_MESH) {
    const fx = buildFx([], lamps.slice(i, i + LAMPS_PER_MESH), [], tint);
    effects.push(fx);
    root.add(fx.mesh);
  }

  const parts = mergeParts(mounts, (source) => materialFor(source as THREE.MeshStandardMaterial, 'parts'));
  for (const m of parts.meshes) {
    m.name = 'parts';
    m.castShadow = m.receiveShadow = true;
    root.add(m);
  }
  for (const [o, plume] of plumes) o.add(plume);

  // Match by place, not by name: ids are the sim's to choose.
  const objects = new Map<number, THREE.Object3D>();
  for (const h of hardpoints) {
    const at = new THREE.Vector3(...h.localPos);
    const o = mounts.find((m) => m.node.position.distanceTo(at) < 1)?.node;
    if (!o) {
      console.warn(`Capital ship has no mount for hardpoint ${h.id} (${h.kind})`);
      continue;
    }
    o.visible = h.alive;
    objects.set(h.id, o);
  }

  parts.sync();

  let time = 0;
  let shield = 1;
  return {
    root,
    hardpoints: objects,
    update(dt, s) {
      parts.sync();
      time += dt;
      shield += ((s.shielded ? 1 : 0) - shield) * (1 - Math.exp(-3 * dt));
      const damage = THREE.MathUtils.clamp(1 - s.hullFrac, 0, 1);
      // The gallery passes its throttle through the same call.
      const throttle = 'throttle' in s ? Number(s.throttle) : 0.5;
      const boost = 'boosting' in s && s.boosting ? 1 : 0;
      const power = Math.max(boost, 0.25 + 0.6 * throttle);
      shared.uTime.value = time;
      shared.uDamage.value = damage;
      shared.uPower.value = power;
      shared.uShield.value = shield;
      for (const p of spins) {
        p.node.rotation.y = time * p.rate;
        // The ship around it lies still and is skipped by the scene's own pass.
        p.node.updateMatrixWorld(true);
      }
      for (const fx of effects) fx.update(time, power, boost, damage);
    },
    dispose() {
      for (const fx of effects) fx.dispose();
      parts.dispose();
      for (const m of materials.values()) m.dispose();
    },
  };
}
