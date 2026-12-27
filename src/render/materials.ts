import * as THREE from 'three';
import { rng } from './worldMap';

/** Metres covered by one repeat of the plating texture. */
export const PLATE_METRES = 48;

function canvas(size: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  return [c, c.getContext('2d')!];
}

export interface Plating {
  map: THREE.Texture;
  bump: THREE.Texture;
  rough: THREE.Texture;
  dispose(): void;
}

/** Hull plating: irregular panels, seams, hatches, rivet rows, streaked grime. */
export function createPlating(seed = 5): Plating {
  const S = 1024;
  const r = rng(seed);
  const [mc, m] = canvas(S);
  const [bc, b] = canvas(S);
  const [rc, g] = canvas(S);
  const grey = (v: number): string => `rgb(${v | 0},${v | 0},${v | 0})`;
  m.fillStyle = grey(200); m.fillRect(0, 0, S, S);
  b.fillStyle = grey(128); b.fillRect(0, 0, S, S);
  g.fillStyle = grey(150); g.fillRect(0, 0, S, S);

  const panel = (x: number, y: number, w: number, h: number, depth: number): void => {
    const big = Math.max(w, h);
    if (big > 420 || (depth < 7 && big > 60 && r() < 0.80)) {
      // Off-centre cuts, snapped, so runs of seams line up the way real plating does.
      const t = [0.25, 0.333, 0.5, 0.5, 0.667, 0.75][Math.floor(r() * 6)]!;
      if (w > h * (0.7 + r() * 0.6)) {
        const k = Math.round((w * t) / 8) * 8;
        panel(x, y, k, h, depth + 1); panel(x + k, y, w - k, h, depth + 1);
      } else {
        const k = Math.round((h * t) / 8) * 8;
        panel(x, y, w, k, depth + 1); panel(x, y + k, w, h - k, depth + 1);
      }
      return;
    }
    const tone = 190 + (r() - 0.5) * 24 + (r() < 0.03 ? -22 : 0);
    m.fillStyle = grey(tone); m.fillRect(x, y, w, h);
    const lift = 128 + (r() - 0.5) * 26 + (r() < 0.12 ? -30 : 0);
    b.fillStyle = grey(lift); b.fillRect(x, y, w, h);
    g.fillStyle = grey(132 + r() * 62); g.fillRect(x, y, w, h);
    b.strokeStyle = grey(48); b.lineWidth = big > 150 ? 3 : 2; b.strokeRect(x, y, w, h);
    m.strokeStyle = 'rgba(40,36,32,0.34)'; m.lineWidth = 1.2; m.strokeRect(x, y, w, h);
    // Paint rubbed through along a few edges, bare metal below.
    for (let e = 0; e < 4; e++) if (r() < 0.30) {
      const run = 0.2 + r() * 0.7;
      const from = r() * (1 - run);
      m.fillStyle = `rgba(246,242,232,${0.25 + r() * 0.35})`;
      g.fillStyle = 'rgba(70,70,70,0.7)';
      const [ex, ey, ew, eh] = e < 2 ? [x + w * from, e ? y + h - 3 : y + 2, w * run, 1.5] : [e === 2 ? x + 2 : x + w - 3, y + h * from, 1.5, h * run];
      m.fillRect(ex, ey, ew, eh); g.fillRect(ex, ey, ew, eh);
    }
    if (w > 40 && h > 40 && r() < 0.5) {
      b.fillStyle = grey(lift + 26);
      const step = 12;
      for (let i = x + 8; i < x + w - 6; i += step) { b.fillRect(i, y + 5, 2, 2); b.fillRect(i, y + h - 7, 2, 2); }
    }
    if (w > 56 && h > 40 && r() < 0.11) {
      // Vent slats or a recessed hatch.
      const iw = w * 0.5; const ih = h * 0.5; const ix = x + w * 0.25; const iy = y + h * 0.25;
      b.fillStyle = grey(66); b.fillRect(ix, iy, iw, ih);
      m.fillStyle = grey(tone * 0.82); m.fillRect(ix, iy, iw, ih);
      b.fillStyle = grey(150);
      if (r() < 0.6) for (let k = iy + 3; k < iy + ih - 2; k += 6) b.fillRect(ix + 2, k, iw - 4, 3);
      else b.fillRect(ix + 5, iy + 5, iw - 10, ih - 10);
    }
  };
  for (let y = 0; y < 2; y++) for (let x = 0; x < 2; x++) panel(x * 512, y * 512, 512, 512, 0);

  // Grime runs along V from seams, and small impact scuffs.
  for (let i = 0; i < 420; i++) {
    const x = r() * S; const y = r() * S; const l = 20 + r() * 130; const w = 1 + r() * 7;
    const grad = m.createLinearGradient(0, y, 0, y + l);
    const a = 0.05 + r() * 0.17;
    grad.addColorStop(0, `rgba(44,34,24,${a})`); grad.addColorStop(1, 'rgba(44,34,24,0)');
    m.fillStyle = grad;
    m.fillRect(x, y, w, l); m.fillRect(x, y - S, w, l);
  }
  for (let i = 0; i < 700; i++) {
    const x = r() * S; const y = r() * S; const l = 2 + r() * 16;
    m.fillStyle = `rgba(${r() < 0.5 ? '235,230,220' : '30,26,22'},${0.1 + r() * 0.22})`;
    m.fillRect(x, y, l, 1);
    g.fillStyle = `rgba(90,90,90,${r() * 0.5})`; g.fillRect(x, y, l, 2);
  }
  const tex = (c: HTMLCanvasElement, srgb: boolean): THREE.Texture => {
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 8;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };
  const map = tex(mc, true);
  const bump = tex(bc, false);
  const rough = tex(rc, false);
  return { map, bump, rough, dispose() { map.dispose(); bump.dispose(); rough.dispose(); } };
}

export function hullMaterial(p: Plating, opts: { color?: number; metalness?: number; roughness?: number; bump?: number; fine?: boolean } = {}): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({
    color: opts.color ?? 0xffffff, vertexColors: true, map: p.map, bumpMap: p.bump, bumpScale: opts.bump ?? 1.6,
    roughnessMap: p.rough, roughness: opts.roughness ?? 1, metalness: opts.metalness ?? 0.35,
  });
  if (opts.fine === false) return m;
  // The same plating again at two other sizes: small fittings when you skim the
  // hull, broad weathering when you see all of it.
  m.onBeforeCompile = (s) => {
    s.fragmentShader = s.fragmentShader
      .replace('#include <map_fragment>', `#include <map_fragment>
        #ifdef USE_MAP
        vec2 fineUv = vMapUv * 4.37 + .31;
        float fineK = 1. - smoothstep(.0, .035, max(length(dFdx(vMapUv)), length(dFdy(vMapUv))));
        float fineT = texture2D(map, fineUv).g;
        float wash = texture2D(map, vMapUv.yx * .173 + .7).g * .6 + texture2D(map, vMapUv * .061 + .2).g * .4;
        diffuseColor.rgb *= mix(1., fineT * 1.85, .26 * fineK) * mix(.70, 1.16, smoothstep(.34, .60, wash));
        #endif`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        #if defined(USE_ROUGHNESSMAP) && defined(USE_MAP)
          roughnessFactor = clamp(roughnessFactor * mix(1., .55 + texture2D(roughnessMap, fineUv).g * .75, fineK), .16, 1.);
        #endif`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        #if defined(USE_BUMPMAP) && defined(USE_MAP)
        {
          float hgt = texture2D(bumpMap, fineUv).x * .34 * fineK;
          vec3 dpx = dFdx(-vViewPosition), dpy = dFdy(-vViewPosition);
          vec3 c1 = cross(dpy, normal), c2 = cross(normal, dpx);
          float det = dot(dpx, c1) * faceDirection;
          normal = normalize(abs(det) * normal - sign(det) * (dFdx(hgt) * c1 + dFdy(hgt) * c2));
        }
        #endif`);
  };
  return m;
}

/**
 * Decks of cabin windows behind dark glass, as emissive light. The vertex colour is
 * the circuit's power, so one mesh holds lit, dim and dead stretches.
 */
export function createWindows(seed = 21): { material: THREE.MeshStandardMaterial; dispose(): void } {
  const W = 1024;
  const r = rng(seed);
  const [ec, e] = canvas(W);
  e.fillStyle = '#000';
  e.fillRect(0, 0, W, W);
  const DECKS = 16;
  const COLS = 32;
  const dh = W / DECKS;
  const cw = W / COLS;
  for (let d = 0; d < DECKS; d++) {
    // A deck is one kind of space: cabins, a long gallery, or plant with a few work lights.
    const kind = r();
    const density = kind < 0.5 ? 0.34 : kind < 0.75 ? 0.8 : 0.09;
    let mood = r();
    for (let c = 0; c < COLS; c++) {
      if (r() < 0.25) mood = r();
      if (r() > density) continue;
      const cold = kind >= 0.5 && kind < 0.75 ? 0.25 : 0.12;
      const [cr, cg, cb] = mood < cold ? [170, 214, 235] : mood < 0.8 ? [255, 190, 112] : [255, 142, 62];
      const k = 0.35 + 0.65 * r();
      const x = c * cw + cw * 0.2;
      const y = d * dh + dh * 0.32;
      const w = cw * (kind >= 0.5 && kind < 0.75 ? 0.72 : 0.5);
      const h = dh * 0.34;
      const fall = e.createLinearGradient(0, y, 0, y + h);
      fall.addColorStop(0, `rgb(${cr * k},${cg * k},${cb * k})`);
      fall.addColorStop(1, `rgb(${cr * k * 0.45},${cg * k * 0.4},${cb * k * 0.35})`);
      e.fillStyle = fall;
      e.fillRect(x, y, w, h);
      // Someone or something standing in the light.
      if (r() < 0.3) { e.fillStyle = 'rgba(0,0,0,0.75)'; e.fillRect(x + w * r() * 0.7, y + h * 0.35, w * 0.26, h * 0.65); }
    }
  }
  const map = new THREE.CanvasTexture(ec);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  const material = new THREE.MeshStandardMaterial({ color: 0x0b0c0d, emissive: 0xffffff, emissiveIntensity: 2.6, emissiveMap: map, roughness: 0.28, metalness: 0.7, vertexColors: true });
  material.onBeforeCompile = (s) => {
    s.fragmentShader = s.fragmentShader
      .replace('#include <color_fragment>', '')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n totalEmissiveRadiance *= vColor.rgb;');
  };
  return { material, dispose() { map.dispose(); material.dispose(); } };
}

/** Stencilled sector numbers. Eight cells, four across and two down. */
export const STENCILS = ['A1 07', 'A1 12', 'B2 03', 'B2 19', 'C3 08', 'C3 14', 'D4 02', 'D4 21'];
export function createStencils(seed = 9): { material: THREE.MeshStandardMaterial; dispose(): void } {
  const r = rng(seed);
  const c = document.createElement('canvas');
  c.width = 2048;
  c.height = 256;
  const g = c.getContext('2d')!;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  STENCILS.forEach((t, i) => {
    const x = (i % 4) * 512;
    const y = Math.floor(i / 4) * 128;
    g.fillStyle = '#fff';
    g.font = '700 104px "Avenir Next Condensed", "Arial Narrow", Arial, sans-serif';
    g.fillText(t, x + 286, y + 68, 400);
    // Warning bars beside the number.
    for (let k = 0; k < 4; k++) { g.beginPath(); g.moveTo(x + 14 + k * 18, y + 108); g.lineTo(x + 24 + k * 18, y + 108); g.lineTo(x + 40 + k * 18, y + 24); g.lineTo(x + 30 + k * 18, y + 24); g.fill(); }
  });
  // Flaked paint.
  g.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < 2600; i++) { g.fillStyle = `rgba(0,0,0,${0.3 + r() * 0.7})`; g.fillRect(r() * 2048, r() * 256, 1 + r() * 9, 1 + r() * 3); }
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  const material = new THREE.MeshStandardMaterial({ map, color: 0x8f3a18, transparent: true, opacity: 0.86, depthWrite: false, roughness: 0.75, metalness: 0.1, polygonOffset: true, polygonOffsetFactor: 2, polygonOffsetUnits: 2 });
  return { material, dispose() { map.dispose(); material.dispose(); } };
}

/** Rock with triplanar close-up relief, in object space so instances keep their own grain. */
export function rockMaterial(detail: THREE.Texture, plain = false): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.96, metalness: 0.02, vertexColors: true });
  if (plain) m.defines = { ...m.defines, PLAIN: '' };
  m.onBeforeCompile = (s) => {
    s.uniforms.uDetail = { value: detail };
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vObj; varying vec3 vObjN; varying float vScale;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vScale = 1.;
        #ifdef USE_INSTANCING
          vScale = length(instanceMatrix[0].xyz);
        #endif
        vObj = position * vScale; vObjN = normal;`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform sampler2D uDetail; varying vec3 vObj; varying vec3 vObjN; varying float vScale;
        vec4 tri(vec3 p, vec3 w){ return texture2D(uDetail, p.zy) * w.x + texture2D(uDetail, p.xz) * w.y + texture2D(uDetail, p.xy) * w.z; }
        vec4 gRock;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec3 bw = pow(abs(normalize(vObjN)), vec3(4.)); bw /= bw.x + bw.y + bw.z;
        vec4 r0 = tri(vObj / 260. + .3, bw), r1 = tri(vObj / 70., bw), r2 = tri(vObj / 11., bw);
        #ifdef PLAIN
        vec4 r3 = vec4(.5);
        #else
        vec4 r3 = tri(vObj / 2.3, bw);
        #endif
        float nearR = 1. - smoothstep(90., 420., length(vViewPosition));
        gRock = r1 * .6 + r2 * .4;
        // Dust in the hollows, bare dark stone on the crowns, and a few iron seams.
        float hollow = smoothstep(.62, .34, r1.z * .65 + r0.z * .35);
        diffuseColor.rgb *= (.42 + 1.15 * mix(r1.w, r1.z, .6) * (.6 + .8 * r2.w)) * mix(1., .72 + .56 * r3.z, nearR);
        diffuseColor.rgb *= vec3(.86, .92, .98) * mix(vec3(.82), vec3(1.16, 1.10, 1.02), hollow);
        float seam = smoothstep(.035, .0, abs(r0.w - .5 + (r1.z - .5) * .22));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.15, .070, .036) * (.5 + r2.z), seam * .5);`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        {
          float hgt = r0.z * 9. + r1.z * 4.6 + r2.z * .95 + r3.z * .17 * nearR;
          vec3 dpx = dFdx(-vViewPosition), dpy = dFdy(-vViewPosition);
          vec3 c1 = cross(dpy, normal), c2 = cross(normal, dpx);
          float det = dot(dpx, c1) * faceDirection;
          vec3 grd = sign(det) * (dFdx(hgt) * c1 + dFdy(hgt) * c2);
          normal = normalize(abs(det) * normal - grd * .9);
        }`);
  };
  return m;
}

/** Collects boxes, plates and tubes into one geometry with metre UVs and vertex colours. */
export class Builder {
  private readonly pos: number[] = [];
  private readonly nor: number[] = [];
  private readonly uv: number[] = [];
  private readonly col: number[] = [];
  private readonly m = new THREE.Matrix4();
  private readonly a = new THREE.Vector3();
  private readonly b = new THREE.Vector3();
  private readonly c = new THREE.Vector3();
  private readonly d = new THREE.Vector3();
  private readonly n = new THREE.Vector3();
  private readonly e = new THREE.Vector3();
  /** Transform applied to everything added. */
  readonly frame = new THREE.Matrix4();
  color = new THREE.Color(1, 1, 1);
  /** Colour of a quad's far edge (its last two corners); null for a flat quad. */
  far: THREE.Color | null = null;

  quad(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3, uo = 0, vo = 0): void {
    const [A, B, C, D] = [this.a.copy(a).applyMatrix4(this.frame), this.b.copy(b).applyMatrix4(this.frame), this.c.copy(c).applyMatrix4(this.frame), this.d.copy(d).applyMatrix4(this.frame)];
    this.n.subVectors(B, A).cross(this.e.subVectors(D, A)).normalize();
    if (this.n.lengthSq() < 0.5) this.n.subVectors(C, B).cross(this.e.subVectors(D, B)).normalize();
    const w = A.distanceTo(B) / PLATE_METRES;
    const h = A.distanceTo(D) / PLATE_METRES;
    const put = (p: THREE.Vector3, u: number, v: number): void => {
      const k = v > 0 && this.far ? this.far : this.color;
      this.pos.push(p.x, p.y, p.z);
      this.nor.push(this.n.x, this.n.y, this.n.z);
      this.uv.push(uo + u, vo + v);
      this.col.push(k.r, k.g, k.b);
    };
    put(A, 0, 0); put(B, w, 0); put(C, w, h); put(A, 0, 0); put(C, w, h); put(D, 0, h);
  }

  /** Box with optional taper: the +Z end is scaled by taper. */
  box(cx: number, cy: number, cz: number, sx: number, sy: number, sz: number, rot?: THREE.Euler, taper = 1): void {
    const m = this.m.makeRotationFromEuler(rot ?? ZERO).setPosition(cx, cy, cz);
    const p = CORNERS.map((c) => {
      const t = c.z > 0 ? taper : 1;
      return new THREE.Vector3(c.x * sx * t, c.y * sy * t, c.z * sz).applyMatrix4(m);
    });
    const uo = ((cx * 7.31 + cz * 3.17) % 1 + 1) % 1;
    const vo = ((cy * 5.77 + cz * 1.91) % 1 + 1) % 1;
    for (const f of FACES) this.quad(p[f[0]]!, p[f[1]]!, p[f[2]]!, p[f[3]]!, uo, vo);
  }

  /** Tube from a to b. */
  rod(a: THREE.Vector3, b: THREE.Vector3, radius: number, sides = 6): void {
    const dir = new THREE.Vector3().subVectors(b, a).normalize();
    const u = new THREE.Vector3().crossVectors(Math.abs(dir.y) < 0.9 ? UP : RIGHT, dir).normalize();
    const v = new THREE.Vector3().crossVectors(dir, u);
    const at = (p: THREE.Vector3, k: number): THREE.Vector3 => {
      const t = (k / sides) * Math.PI * 2;
      return p.clone().addScaledVector(u, Math.cos(t) * radius).addScaledVector(v, Math.sin(t) * radius);
    };
    for (let k = 0; k < sides; k++) this.quad(at(a, k), at(a, k + 1), at(b, k + 1), at(b, k));
  }

  get empty(): boolean {
    return this.pos.length === 0;
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.computeBoundingSphere();
    return g;
  }
}

const UP = new THREE.Vector3(0, 1, 0);
const RIGHT = new THREE.Vector3(1, 0, 0);
const ZERO = new THREE.Euler();
const CORNERS = Array.from({ length: 8 }, (_, i) => new THREE.Vector3(i & 1 ? 0.5 : -0.5, i & 2 ? 0.5 : -0.5, i & 4 ? 0.5 : -0.5));
const FACES: [number, number, number, number][] = [[4, 5, 7, 6], [1, 0, 2, 3], [5, 1, 3, 7], [0, 4, 6, 2], [6, 7, 3, 2], [0, 1, 5, 4]];
