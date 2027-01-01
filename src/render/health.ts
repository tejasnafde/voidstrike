import * as THREE from 'three';
import { blit, compileFullscreen, fullscreenMaterial } from './fullscreen';

// A picture can fail to appear without a word: a shader the driver never finishes, a target
// it cannot draw into, one NaN in a light. This keeps track of what the menu is waiting for,
// looks at each stage of the finished picture, and says what it finds in the console. The
// desktop log keeps every line that starts with [vs].

const SAMPLES = [32, 18] as const;
/** Below this, of 1, a stage counts as black. */
const DARK = 0.004;

/** r: not a number or endless; g: brightness; b: a sixteenth of it, for what is brighter than white. */
const look = (cube: boolean): THREE.ShaderMaterial => fullscreenMaterial(/* glsl */ `
uniform ${cube ? 'samplerCube' : 'sampler2D'} uTex;
void main(){
  ${cube ? 'float a = vUv.x * 6.2832, b = (vUv.y - .5) * 3.1416; vec3 at = vec3(cos(a) * cos(b), sin(b), sin(a) * cos(b));' : 'vec2 at = vUv;'}
  vec3 c = texture(uTex, at).rgb;
  bool bad = any(isnan(c)) || any(isinf(c));
  float m = bad ? 0. : max(c.r, max(c.g, c.b));
  outColor = vec4(bad ? 1. : 0., min(m * 4., 1.), min(m / 16., 1.), 1.);
}`, { uTex: { value: null } }, `look at a ${cube ? 'cube' : 'picture'}`);

export interface Stage {
  name: string;
  texture: THREE.Texture;
  /** Where it is drawn, if that can be asked whether it works. */
  target?: THREE.WebGLRenderTarget;
  /** Black is normal here: a bloom level with nothing bright in it. */
  mayBeDark?: boolean;
}

interface Compile { name: string; asked: number; ms: number | null; failed: boolean }

export type Health = ReturnType<typeof createHealth>;

export function createHealth(gl: THREE.WebGLRenderer, canvas: HTMLCanvasElement) {
  const c = gl.getContext() as WebGL2RenderingContext;
  const compiles = new Map<object, Compile>();
  const steps: { name: string; ms: number }[] = [];
  const said: string[] = [];
  let step = '';
  let since = performance.now();
  let selfCheck: Record<string, unknown> | null = null;

  const warn = (text: string): void => {
    said.push(text);
    console.warn(`[vs] ${text}`);
  };
  const note = (text: string): void => console.info(`[vs] ${text}`);

  const status = (target: THREE.WebGLRenderTarget): string => {
    gl.setRenderTarget(target);
    const s = c.checkFramebufferStatus(c.FRAMEBUFFER);
    gl.setRenderTarget(null);
    return s === c.FRAMEBUFFER_COMPLETE || c.isContextLost() ? 'complete' : `incomplete 0x${s.toString(16)}`;
  };

  const onLost = (): void => warn('the graphics driver dropped the 3D context');
  canvas.addEventListener('webglcontextlost', onLost);

  return {
    warn,
    note,

    /** Names what the menu does next; null when it is done. */
    begin(name: string | null): void {
      const now = performance.now();
      if (step) steps.push({ name: step, ms: Math.round(now - since) });
      step = name ?? '';
      since = now;
    },

    /** Steps finished so far. */
    get finished(): number {
      return steps.length;
    },

    /** Where the time went so far, for the log: each step, then the slowest shaders. */
    spent(): string {
      const slowest = [...compiles.values()].filter((p) => p.ms !== null).sort((a, b) => b.ms! - a.ms!).slice(0, 4);
      return `${steps.map((s) => `${s.name} ${s.ms}`).join(', ')} ms; slowest shaders ${slowest.map((p) => `${p.name || 'unnamed'} ${p.ms}`).join(', ')} ms`;
    },

    /** What it is busy with, and for how long. */
    waiting(): string {
      const open = [...compiles.values()].filter((p) => p.ms === null);
      return `busy with "${step}" for ${((performance.now() - since) / 1000).toFixed(1)} s, ${open.length} of ${compiles.size} shaders unfinished${open.length ? ` (${open.slice(0, 6).map((p) => p.name).join(', ')})` : ''}`;
    },

    /** Once a frame: times each shader, and asks one finished one if it works. True if that one does not. */
    shaders(): boolean {
      if (c.isContextLost()) return false;
      const now = performance.now();
      let asked = false;
      let failed = false;
      for (const p of gl.info.programs!) {
        let mine = compiles.get(p);
        if (!mine) compiles.set(p, (mine = { name: p.name, asked: now, ms: null, failed: false }));
        // A finished one is asked about its result, which can wait for the driver: one a frame.
        if (mine.ms !== null || asked || !(p as unknown as { isReady(): boolean }).isReady()) continue;
        asked = true;
        mine.ms = Math.round(now - mine.asked);
        const program = p.program as WebGLProgram;
        if (c.getProgramParameter(program, c.LINK_STATUS)) continue;
        mine.failed = failed = true;
        const logs = (c.getAttachedShaders(program) ?? []).map((s) => c.getShaderInfoLog(s));
        warn(`shader ${p.name} failed: ${[c.getProgramInfoLog(program), ...logs].filter(Boolean).join(' ').slice(0, 1500)}`);
      }
      return failed;
    },

    /** False, and says why, if this driver cannot draw into the target. */
    works(target: THREE.WebGLRenderTarget, name: string): boolean {
      const s = status(target);
      if (s !== 'complete') warn(`render target "${name}" is ${s}`);
      return s === 'complete';
    },

    /**
     * Looks at the canvas just drawn, then at one stage of it per step, and reports the first
     * that is black, broken or incomplete. bad: called if the canvas is black, or a stage holds
     * what is not a number: lamps can still shine in a picture that is black all around them.
     */
    *inspect(when: string, stages: () => Stage[], bad: () => void): Generator<void, void> {
      const [w, h] = SAMPLES;
      const names = stages().map((s) => s.name);
      // One picture for all, the canvas in the lowest row: each reading back holds up the driver.
      const all = new THREE.WebGLRenderTarget(w, h * (names.length + 1), { depthBuffer: false });
      gl.setRenderTarget(all);
      c.bindFramebuffer(c.READ_FRAMEBUFFER, null);
      c.blitFramebuffer(0, 0, canvas.width, canvas.height, 0, 0, w, h, c.COLOR_BUFFER_BIT, c.LINEAR);
      gl.setRenderTarget(null);
      yield;
      // three filters a scene into a cube, and binding one as a flat picture is a WebGL error.
      const flat = look(false);
      const cube = look(true);
      let compiled = false;
      void compileFullscreen(gl, [flat, cube], all).finally(() => { compiled = true; });
      while (!compiled) yield;
      for (const [i, name] of names.entries()) {
        // Asked for anew each time: a resize in between replaces them.
        const s = stages().find((x) => x.name === name);
        if (!s) continue;
        const eye = (s.texture as THREE.CubeTexture).isCubeTexture ? cube : flat;
        eye.uniforms.uTex!.value = s.texture;
        all.viewport.set(0, h * (i + 1), w, h);
        blit(gl, eye, all);
        gl.setRenderTarget(null);
        yield;
      }
      const box = canvas.getBoundingClientRect();
      const view = c.getParameter(c.VIEWPORT) as Int32Array;
      const size = `canvas ${canvas.width}x${canvas.height}, drawn at ${c.drawingBufferWidth}x${c.drawingBufferHeight}, viewport ${[...view].join(' ')}, scissor ${c.isEnabled(c.SCISSOR_TEST) ? 'on' : 'off'}, shown at ${Math.round(box.width)}x${Math.round(box.height)}, pixel ratio ${devicePixelRatio}`;
      const error = c.getError();
      const data = new Uint8Array(w * h * (names.length + 1) * 4);
      void gl.readRenderTargetPixelsAsync(all, 0, 0, w, h * (names.length + 1), data).then(() => {
        const found: Record<string, string> = {};
        const now = stages();
        names.forEach((name, i) => {
          let broken = 0;
          let top = 0;
          for (let k = w * h * (i + 1) * 4, end = k + w * h * 4; k < end; k += 4) {
            if (data[k]! > 127) broken++;
            top = Math.max(top, data[k + 1]! / 1020, (data[k + 2]! / 255) * 16);
          }
          const s = now.find((x) => x.name === name);
          const fine = !broken && top >= DARK;
          const state = !fine && s?.target ? status(s.target) : 'complete';
          found[name] = state !== 'complete' ? state : broken ? `${broken} of ${w * h} samples are not numbers` : fine ? `ok, brightest ${top.toFixed(2)}` : s?.mayBeDark ? 'ok, dark' : 'black';
        });
        const top = data.subarray(0, w * h * 4).reduce((m, x, i) => (i % 4 === 3 ? m : Math.max(m, x)), 0);
        found.canvas = top < 5 ? 'black' : `ok, brightest ${top} of 255`;
        all.dispose();
        flat.dispose();
        cube.dispose();
        const first = [...names, 'canvas'].find((n) => found[n] && !found[n].startsWith('ok'));
        const tiny = Math.min(canvas.width, canvas.height, box.width, box.height) < 2;
        selfCheck = { when, passed: !first && !tiny && error === 0, firstBad: first ?? (tiny ? 'size' : null), stages: found, size, glError: error };
        if (first) warn(`${when}: first bad stage is "${first}": ${found[first]}; canvas ${found.canvas}; ${size}`);
        else if (tiny) warn(`${when}: nothing to draw on: ${size}`);
        else if (error) warn(`${when}: WebGL error 0x${error.toString(16)}`);
        else note(`${when}: every stage is fine; ${size}`);
        if (found.canvas === 'black' || names.some((n) => found[n]?.endsWith('not numbers'))) bad();
      }, (e: unknown) => warn(`${when}: could not be read: ${String(e)}`));
    },

    report(): Record<string, unknown> {
      const info = c.getExtension('WEBGL_debug_renderer_info');
      const get = (n: number): unknown => { const v: unknown = c.getParameter(n); return ArrayBuffer.isView(v) ? [...(v as Int32Array)] : v; };
      const all = [...compiles.values()];
      return {
        renderer: get(info ? info.UNMASKED_RENDERER_WEBGL : c.RENDERER),
        vendor: get(info ? info.UNMASKED_VENDOR_WEBGL : c.VENDOR),
        version: get(c.VERSION),
        contextLost: c.isContextLost(),
        extensions: c.getSupportedExtensions() ?? [],
        limits: Object.fromEntries((['MAX_TEXTURE_SIZE', 'MAX_CUBE_MAP_TEXTURE_SIZE', 'MAX_RENDERBUFFER_SIZE', 'MAX_SAMPLES', 'MAX_TEXTURE_IMAGE_UNITS', 'MAX_VERTEX_UNIFORM_VECTORS', 'MAX_FRAGMENT_UNIFORM_VECTORS', 'MAX_VARYING_VECTORS', 'MAX_VIEWPORT_DIMS'] as const).map((n) => [n, get(c[n])])),
        programs: gl.info.programs!.length,
        compiles: {
          unfinished: all.filter((p) => p.ms === null).map((p) => p.name),
          failed: all.filter((p) => p.failed).map((p) => p.name),
          slowestMs: all.filter((p) => p.ms !== null).sort((a, b) => b.ms! - a.ms!).slice(0, 5).map(({ name, ms }) => ({ name, ms })),
        },
        steps,
        busyWith: step ? { name: step, ms: Math.round(performance.now() - since) } : null,
        lastGlError: c.getError(),
        selfCheck,
        warnings: said,
      };
    },

    dispose(): void {
      canvas.removeEventListener('webglcontextlost', onLost);
    },
  };
}
