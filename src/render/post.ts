import * as THREE from 'three';
import { blit, compileFullscreen, fullscreenMaterial } from './fullscreen';
import { NOISE } from './glsl';
import type { Health, Stage } from './health';
import type { Quality } from './quality';

// HDR scene -> bloom pyramid -> one composite pass (bloom, flare veil, shock
// distortion, speed blur, exposure, tone curve, grade, grain).

const DOWN = /* glsl */ `
uniform sampler2D uTex; uniform vec2 uTexel; uniform float uThreshold; uniform bool uFirst;
vec3 s(vec2 o){ vec3 c = texture(uTex, vUv + o * uTexel).rgb; return any(isnan(c)) ? vec3(0.) : min(c, vec3(400.)); }
float karis(vec3 c){ return 1. / (1. + max(c.r, max(c.g, c.b)) * .25); }
vec3 bright(vec3 c){
  float m = max(c.r, max(c.g, c.b));
  float k = clamp(m - uThreshold + .8, 0., 1.6); k = k * k / 3.2;
  return c * max(k, m - uThreshold) / max(m, 1e-4);
}
void main(){
  vec3 a = s(vec2(-2,-2)), b = s(vec2(0,-2)), c = s(vec2(2,-2)), d = s(vec2(-2,0)), e = s(vec2(0)), f = s(vec2(2,0)),
       g = s(vec2(-2,2)), h = s(vec2(0,2)), i = s(vec2(2,2)), j = s(vec2(-1,-1)), k = s(vec2(1,-1)), l = s(vec2(-1,1)), m = s(vec2(1,1));
  if (uFirst) {
    // Weighted average on the first step stops single hot pixels from flickering.
    vec3 q0 = (j+k+l+m)*.25, q1 = (a+b+d+e)*.25, q2 = (b+c+e+f)*.25, q3 = (d+e+g+h)*.25, q4 = (e+f+h+i)*.25;
    float w0 = karis(q0)*.5, w1 = karis(q1)*.125, w2 = karis(q2)*.125, w3 = karis(q3)*.125, w4 = karis(q4)*.125;
    outColor = vec4(bright((q0*w0+q1*w1+q2*w2+q3*w3+q4*w4)/(w0+w1+w2+w3+w4)), 1.);
  } else {
    outColor = vec4(e*.125 + (a+c+g+i)*.03125 + (b+d+f+h)*.0625 + (j+k+l+m)*.125, 1.);
  }
}`;

const UP = /* glsl */ `
uniform sampler2D uTex; uniform sampler2D uBase; uniform vec2 uTexel; uniform float uSpread;
void main(){
  vec3 c = texture(uTex, vUv).rgb * 4.;
  c += (texture(uTex, vUv + vec2(-1,0)*uTexel).rgb + texture(uTex, vUv + vec2(1,0)*uTexel).rgb + texture(uTex, vUv + vec2(0,-1)*uTexel).rgb + texture(uTex, vUv + vec2(0,1)*uTexel).rgb) * 2.;
  c += texture(uTex, vUv + vec2(-1,-1)*uTexel).rgb + texture(uTex, vUv + vec2(1,-1)*uTexel).rgb + texture(uTex, vUv + vec2(-1,1)*uTexel).rgb + texture(uTex, vUv + vec2(1,1)*uTexel).rgb;
  outColor = vec4(texture(uBase, vUv).rgb + c / 16. * uSpread, 1.);
}`;

const COMPOSITE = /* glsl */ `
uniform sampler2D uScene; uniform sampler2D uBloom; uniform sampler2D uGlare;
uniform float uTime, uAspect, uSpeed, uHurt, uFade, uExposure, uBloomGain;
uniform vec3 uSunScreen; // uv, visibility by facing
uniform vec4 uShock[3];  // uv, radius, strength
${NOISE}
// ACES filmic (Stephen Hill's fit of the RRT and ODT): linear in, display linear out.
vec3 curve(vec3 x){
  const mat3 IN = mat3(.59719, .07600, .02840, .35458, .90834, .13383, .04823, .01566, .83777);
  const mat3 OUT = mat3(1.60475, -.10208, -.00327, -.53108, 1.10813, -.07276, -.07367, -.00605, 1.07602);
  x = IN * x;
  x = (x * (x + .0245786) - .000090537) / (x * (.983729 * x + .4329510) + .238081);
  return clamp(OUT * x, 0., 1.);
}
void main(){
  vec2 uv = vUv;
  float ring = 0.;
  for (int i = 0; i < 3; i++) {
    vec4 s = uShock[i];
    if (s.w <= 0.) continue;
    vec2 q = (uv - s.xy) * vec2(uAspect, 1.);
    float r = length(q);
    float x = (r - s.z) / (.018 + s.z * .22);
    float g = exp(-x * x) * s.w;
    uv -= normalize(q + 1e-5) / vec2(uAspect, 1.) * g * .035;
    ring += g;
  }
  vec2 c = uv - .5;
  float edge = dot(c * vec2(uAspect, 1.) * .8, c * vec2(uAspect, 1.) * .8);
  vec3 col;
  float smear = uSpeed * smoothstep(.06, .42, edge);
  float split = uHurt * .010 * edge + ring * .0025;
  if (smear > .002) {
    col = vec3(0.);
    float jitter = hash12(gl_FragCoord.xy + fract(uTime) * 61.);
    for (int i = 0; i < 6; i++) col += min(texture(uScene, uv - c * smear * .075 * (float(i) + jitter) / 6.).rgb, vec3(60.));
    col /= 6.;
  } else col = texture(uScene, uv).rgb;
  if (split > .0002) {
    col.r = texture(uScene, uv + c * split).r;
    col.b = texture(uScene, uv - c * split).b;
  }
  vec3 bloom = texture(uBloom, uv).rgb;
  // One bad sample at a triangle edge poisons a resolved pixel: borrow a neighbour.
  if (any(isnan(col))) {
    vec2 px = 1.5 / vec2(textureSize(uScene, 0));
    col = texture(uScene, uv + px).rgb;
    if (any(isnan(col))) col = texture(uScene, uv + vec2(px.x, -px.y) * 2.).rgb;
    if (any(isnan(col))) col = bloom;
  }
  col += bloom * uBloomGain;
  // Veiling glare: looking near the sun washes the frame a little, only while it is visible.
  if (uSunScreen.z > 0.) {
    vec3 src = texture(uGlare, clamp(uSunScreen.xy, .002, .998)).rgb;
    vec2 sd = (vUv - uSunScreen.xy) * vec2(uAspect, 1.);
    float sr = length(sd);
    float ang = atan(sd.y, sd.x);
    float spikes = pow(abs(cos(ang * 3. + .35)), 240.) * exp(-sr * 10.) * .7 + pow(abs(cos(ang * 3. + .35)), 30.) * exp(-sr * 26.) * .5;
    col += min(src, vec3(3.)) * uSunScreen.z * vec3(1., .84, .62) * (exp(-sr * 3.4) * .016 + exp(-sr * 12.) * .10 + spikes * .12);
  }
  col *= uExposure * 1.85 * (1. - .26 * smoothstep(.12, .75, edge));
  col = curve(col);
  // Split tone: cold in the shadows, warm in the lights.
  float l = dot(col, vec3(.2126, .7152, .0722));
  col = mix(vec3(l), col, 1.06);
  col *= mix(vec3(.94, 1.0, 1.055), vec3(1.02, 1.0, .965), smoothstep(.02, .55, l));
  col = mix(col, vec3(l * 1.1, l * .55, l * .45), clamp(uHurt * .5 * smoothstep(.05, .5, edge), 0., .8));
  col = mix(col, vec3(l) * vec3(.80, .86, .90), uFade * .72);
  col = pow(max(col, 0.), vec3(1. / 2.2));
  float grain = hash12(gl_FragCoord.xy + fract(uTime * 7.13) * 317.) - .5;
  col += grain * (.022 * (1. - l) + .004);
  outColor = vec4(col, 1.);
}`;

/** Packed HDR colour, 4 bytes a pixel instead of 8. Nothing reads the frame's alpha, and the grain hides its steps. */
let HDR: Pick<THREE.RenderTargetOptions, 'type' | 'format'> = { type: THREE.UnsignedInt101111Type, format: THREE.RGBFormat };
let tried = false;

export interface FrameLook {
  time: number;
  /** 0..1 speed smear at the frame edges. */
  speed: number;
  /** 0..1 pulse from damage to the local ship. */
  hurt: number;
  /** 0..1 desaturation while dead. */
  fade: number;
  exposure: number;
}

export class Post {
  /** uv, radius (screen heights), strength; the effects module writes them. */
  readonly shocks = [new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector4()];
  readonly sunScreen = new THREE.Vector3();
  private scene!: THREE.WebGLRenderTarget;
  private levels: THREE.WebGLRenderTarget[] = [];
  private ups: THREE.WebGLRenderTarget[] = [];
  private readonly down = fullscreenMaterial(DOWN, { uTex: { value: null }, uTexel: { value: new THREE.Vector2() }, uThreshold: { value: 1.7 }, uFirst: { value: true } });
  private readonly up = fullscreenMaterial(UP, { uTex: { value: null }, uBase: { value: null }, uTexel: { value: new THREE.Vector2() }, uSpread: { value: 0.72 } });
  private readonly comp: THREE.ShaderMaterial;

  constructor(private readonly gl: THREE.WebGLRenderer, private readonly q: Quality, private readonly health: Health) {
    this.comp = fullscreenMaterial(COMPOSITE, {
      uScene: { value: null }, uBloom: { value: null }, uGlare: { value: null }, uTime: { value: 0 }, uAspect: { value: 1 }, uSpeed: { value: 0 },
      uHurt: { value: 0 }, uFade: { value: 0 }, uExposure: { value: 1 }, uBloomGain: { value: 0.15 },
      uSunScreen: { value: this.sunScreen }, uShock: { value: this.shocks },
    });
  }

  /** Compiles its shaders in the background. */
  async prepare(): Promise<void> {
    await Promise.all([compileFullscreen(this.gl, [this.down, this.up], this.scene), compileFullscreen(this.gl, [this.comp], null)]);
  }

  /** Draws each pass once, one a step: drivers finish a shader only then. The canvas gets one black pixel. */
  *warm(): Generator<void, void> {
    const { gl, levels, ups } = this;
    const last = levels.length - 1;
    gl.setRenderTarget(this.scene);
    gl.clear();
    this.down.uniforms.uTex!.value = this.scene.texture;
    blit(gl, this.down, levels[last]!);
    yield;
    if (ups.length) {
      this.up.uniforms.uTex!.value = this.up.uniforms.uBase!.value = levels[last]!.texture;
      blit(gl, this.up, ups[0]!);
      yield;
    }
    const c = this.comp.uniforms;
    c.uScene!.value = this.scene.texture;
    c.uBloom!.value = c.uGlare!.value = levels[last]!.texture;
    gl.setRenderTarget(null);
    gl.setScissor(0, 0, 1, 1);
    gl.setScissorTest(true);
    blit(gl, this.comp, null);
    gl.setScissorTest(false);
    yield;
  }

  /** Where the scene is drawn before the post passes. */
  get target(): THREE.WebGLRenderTarget {
    return this.scene;
  }

  /** Its targets in the order they are drawn, for the self-check. */
  stages(): Stage[] {
    const bloom = (t: THREE.WebGLRenderTarget, name: string): Stage => ({ name, texture: t.texture, target: t, mayBeDark: true });
    return [
      { name: 'scene', texture: this.scene.texture, target: this.scene },
      ...this.levels.map((t, i) => bloom(t, `bloom down ${i}`)),
      ...this.ups.map((t, i) => bloom(t, `bloom up ${i}`)).reverse(),
    ];
  }

  /** Size of the internal frame, in pixels. */
  setSize(width: number, height: number): void {
    const w = Math.max(16, Math.round(width));
    const h = Math.max(16, Math.round(height));
    if (this.scene && this.scene.width === w && this.scene.height === h) return;
    this.free();
    const depth = new THREE.DepthTexture(w, h, THREE.FloatType);
    this.scene = new THREE.WebGLRenderTarget(w, h, { ...HDR, samples: this.q.msaa, depthTexture: depth, resolveDepthBuffer: false });
    if (!tried) {
      tried = true;
      if (!this.health.works(this.scene, 'scene, packed colour')) {
        HDR = { type: THREE.HalfFloatType, format: THREE.RGBAFormat };
        this.setSize(0, 0);
        return this.setSize(width, height);
      }
    }
    let lw = w;
    let lh = h;
    for (let i = 0; i < this.q.bloomLevels; i++) {
      lw = Math.max(2, lw >> 1);
      lh = Math.max(2, lh >> 1);
      const opts = { ...HDR, depthBuffer: false } as const;
      this.levels.push(new THREE.WebGLRenderTarget(lw, lh, opts));
      if (i < this.q.bloomLevels - 1) this.ups.push(new THREE.WebGLRenderTarget(lw, lh, opts));
    }
    this.comp.uniforms.uAspect!.value = w / h;
  }

  render(scene: THREE.Scene, camera: THREE.PerspectiveCamera, look: FrameLook): void {
    const { gl, levels, ups } = this;
    gl.setRenderTarget(this.scene);
    gl.clear();
    gl.render(scene, camera);

    const d = this.down.uniforms;
    let src: THREE.WebGLRenderTarget = this.scene;
    for (let i = 0; i < levels.length; i++) {
      d.uTex!.value = src.texture;
      d.uTexel!.value.set(1 / src.width, 1 / src.height);
      d.uFirst!.value = i === 0;
      blit(gl, this.down, levels[i]!);
      src = levels[i]!;
    }
    const u = this.up.uniforms;
    for (let i = ups.length - 1; i >= 0; i--) {
      u.uTex!.value = src.texture;
      u.uBase!.value = levels[i]!.texture;
      u.uTexel!.value.set(1 / src.width, 1 / src.height);
      blit(gl, this.up, ups[i]!);
      src = ups[i]!;
    }
    const c = this.comp.uniforms;
    c.uScene!.value = this.scene.texture;
    c.uBloom!.value = src.texture;
    c.uGlare!.value = levels[Math.min(2, levels.length - 1)]!.texture;
    c.uTime!.value = look.time;
    c.uSpeed!.value = look.speed;
    c.uHurt!.value = look.hurt;
    c.uFade!.value = look.fade;
    c.uExposure!.value = look.exposure;
    blit(gl, this.comp, null);
  }

  private free(): void {
    this.scene?.depthTexture?.dispose();
    this.scene?.dispose();
    for (const t of this.levels) t.dispose();
    for (const t of this.ups) t.dispose();
    this.levels = [];
    this.ups = [];
  }

  dispose(): void {
    this.free();
    this.down.dispose();
    this.up.dispose();
    this.comp.dispose();
  }
}
