import * as THREE from 'three';

// What a driver refuses, it refuses in silence: a shader that fails draws nothing. These say
// so in the console, where the desktop log picks up lines that start with [vs].

const complain = (what: string, detail = ''): void => console.error(`[vs] ${what}`, detail);

/** Looks at one more finished shader per call, so no frame waits. True if that one had failed. */
export function shaderCheck(gl: THREE.WebGLRenderer): () => boolean {
  const seen = new WeakSet<object>();
  return () => {
    const c = gl.getContext();
    const p = gl.info.programs!.find((q) => !seen.has(q) && (q as unknown as { isReady(): boolean }).isReady());
    if (!p || c.isContextLost()) return false;
    seen.add(p);
    const program = p.program as WebGLProgram;
    if (c.getProgramParameter(program, c.LINK_STATUS)) return false;
    const logs = (c.getAttachedShaders(program) ?? []).map((s) => c.getShaderInfoLog(s));
    complain(`shader ${p.name} failed`, [c.getProgramInfoLog(program), ...logs].filter(Boolean).join('\n').slice(0, 2000));
    return true;
  };
}

/** False, and says why, if this driver cannot draw into the target. */
export function targetWorks(gl: THREE.WebGLRenderer, target: THREE.WebGLRenderTarget): boolean {
  const c = gl.getContext();
  gl.setRenderTarget(target);
  const status = c.checkFramebufferStatus(c.FRAMEBUFFER);
  gl.setRenderTarget(null);
  if (status === c.FRAMEBUFFER_COMPLETE || c.isContextLost()) return true;
  complain(`render target incomplete, status 0x${status.toString(16)}`);
  return false;
}

/** Whether the canvas, just drawn, came out all black. Read back in the background, small. */
export async function isBlack(canvas: HTMLCanvasElement): Promise<boolean> {
  const [w, h] = [32, 18];
  const small = await createImageBitmap(canvas, { resizeWidth: w, resizeHeight: h });
  const flat = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true })!;
  flat.drawImage(small, 0, 0);
  small.close();
  return flat.getImageData(0, 0, w, h).data.every((x, i) => i % 4 === 3 || x < 5);
}

/** Reports a lost context. onRestored: the browser gave a new, empty one. */
export function watchContext(canvas: HTMLCanvasElement, onRestored: () => void): () => void {
  const lost = (): void => complain('the graphics driver dropped the 3D context');
  canvas.addEventListener('webglcontextlost', lost);
  canvas.addEventListener('webglcontextrestored', onRestored);
  return () => {
    canvas.removeEventListener('webglcontextlost', lost);
    canvas.removeEventListener('webglcontextrestored', onRestored);
  };
}
