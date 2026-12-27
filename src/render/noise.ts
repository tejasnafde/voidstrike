import * as THREE from 'three';
import { blit, fullscreenMaterial } from './fullscreen';

/** One tiling texture for fire, smoke, dust and light shafts: billow, ridges, fine wisps, cells. */
export const NOISE_BAKE = /* glsl */ `
float h2(vec2 p, float m, float s){ p = mod(p, m) + s; vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float vn(vec2 p, float m, float s){ vec2 i = floor(p), f = fract(p); f = f*f*f*(f*(f*6.-15.)+10.);
  return mix(mix(h2(i, m, s), h2(i+vec2(1,0), m, s), f.x), mix(h2(i+vec2(0,1), m, s), h2(i+vec2(1,1), m, s), f.x), f.y); }
float fb(vec2 u, float m, float s){ float a = .5, r = 0.; for (int i = 0; i < 6; i++) { r += a * vn(u * m, m, s + float(i) * 7.); m *= 2.; a *= .54; } return r; }
float rid(vec2 u, float m, float s){ float a = .5, r = 0.; for (int i = 0; i < 6; i++) { float n = 1. - abs(vn(u * m, m, s + float(i) * 7.) * 2. - 1.); r += a * n * n; m *= 2.; a *= .54; } return r; }
float cell(vec2 u, float m, float s){ vec2 p = u * m, c = floor(p); float d = 9.;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { vec2 o = c + vec2(x, y); d = min(d, length(p - o - vec2(h2(o, m, s), h2(o, m, s + 50.)))); } return d; }
void main(){
  vec2 w = vec2(fb(vUv, 4., 3.), fb(vUv, 4., 19.)) - .5;
  float bill = 1. - (cell(vUv + w * .10, 5., 1.) * .55 + cell(vUv + w * .08, 11., 5.) * .3 + cell(vUv + w * .05, 23., 9.) * .15);
  outColor = vec4(clamp(bill, 0., 1.), rid(vUv + w * .15, 4., 40.) , fb(vUv + w * .2, 6., 70.), fb(vUv, 24., 90.));
}`;

export function bakeNoise(gl: THREE.WebGLRenderer): THREE.WebGLRenderTarget {
  const target = new THREE.WebGLRenderTarget(512, 512, { depthBuffer: false, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
  const bake = fullscreenMaterial(NOISE_BAKE, {});
  blit(gl, bake, target);
  gl.setRenderTarget(null);
  bake.dispose();
  return target;
}
