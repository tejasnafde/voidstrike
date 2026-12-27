// Shared GLSL. Hashes are arithmetic (no sin), so every GPU draws the same world.

/**
 * uZero is never set, so it is 0. A loop that runs to n + uZero is one the compiler cannot
 * unroll: the same picture from a shader several times shorter, which a driver finishes
 * much sooner. Not for loops that read textures: Direct3D wants to unroll those.
 */
export const ZERO = /* glsl */ `
#ifndef HAS_ZERO
#define HAS_ZERO
uniform highp int uZero;
#endif
`;

export const NOISE = /* glsl */ `
${ZERO}
float hash13(vec3 p){ p = fract(p * .1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
vec3 hash33(vec3 p){ p = fract(p * vec3(.1031, .1030, .0973)); p += dot(p, p.yxz + 33.33); return fract((p.xxy + p.yxx) * p.zyx); }
float hash12(vec2 p){ vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float gnoise(vec3 p){
  vec3 i = floor(p), f = fract(p);
  vec3 u = f*f*f*(f*(f*6.-15.)+10.);
  #define G(o) dot(hash33(i + o) * 2. - 1., f - o)
  return 1.15 * mix(mix(mix(G(vec3(0,0,0)), G(vec3(1,0,0)), u.x), mix(G(vec3(0,1,0)), G(vec3(1,1,0)), u.x), u.y),
             mix(mix(G(vec3(0,0,1)), G(vec3(1,0,1)), u.x), mix(G(vec3(0,1,1)), G(vec3(1,1,1)), u.x), u.y), u.z);
  #undef G
}
float fbm(vec3 p, int oct){
  float a = .5, s = 0.;
  for (int i = 0; i < oct + uZero; i++) { s += a * gnoise(p); p = p * 2.03 + vec3(17.1, 9.2, 5.7); a *= .5; }
  return s;
}
float ridged(vec3 p, int oct){
  float a = .5, s = 0., w = 1.;
  for (int i = 0; i < oct + uZero; i++) { float n = 1. - abs(gnoise(p)) * 1.6; n *= n; s += a * n * w; w = clamp(n * 1.4, 0., 1.); p = p * 2.07 + vec3(3.1, 11.7, 7.3); a *= .5; }
  return s;
}
`;

/** Fullscreen triangle; vUv in 0..1. */
export const FULLSCREEN_VERT = /* glsl */ `
out vec2 vUv;
void main(){
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  vUv = p;
  gl_Position = vec4(p * 2. - 1., 0., 1.);
}
`;

/** GL cube face index and -1..1 face coordinates to a direction. */
export const CUBE_DIR = /* glsl */ `
vec3 cubeDir(int f, vec2 q){
  if (f == 0) return normalize(vec3(1., -q.y, -q.x));
  if (f == 1) return normalize(vec3(-1., -q.y, q.x));
  if (f == 2) return normalize(vec3(q.x, 1., q.y));
  if (f == 3) return normalize(vec3(q.x, -1., -q.y));
  if (f == 4) return normalize(vec3(q.x, -q.y, 1.));
  return normalize(vec3(-q.x, -q.y, -1.));
}
`;
