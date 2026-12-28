// Non-stalling WebGL shader/program error inspector for desktop diagnostics.
// Skips shaders and programs that three.js has already deleted so querying them
// never triggers WebGL INVALID_VALUE ("attempt to use a deleted object") warnings.

export interface ShaderCheckGL {
  readonly COMPILE_STATUS: number;
  readonly LINK_STATUS: number;
  isContextLost(): boolean;
  getExtension(name: string): unknown;
  isShader(shader: WebGLShader | null): boolean;
  isProgram(program: WebGLProgram | null): boolean;
  getShaderParameter(shader: WebGLShader, pname: number): unknown;
  getShaderInfoLog(shader: WebGLShader): string | null;
  getProgramParameter(program: WebGLProgram, pname: number): unknown;
  getProgramInfoLog(program: WebGLProgram): string | null;
}

export function inspectShaderErrors(
  gl: ShaderCheckGL | null,
  pendingShaders: WebGLShader[],
  pendingPrograms: WebGLProgram[],
  shaderErrors: string[],
  force: boolean,
  onError?: (line: string) => void,
): void {
  if (!gl || gl.isContextLost()) return;
  const parallel = gl.getExtension('KHR_parallel_shader_compile') as { COMPLETION_STATUS_KHR: number } | null;

  let keepS = 0;
  for (let i = 0; i < pendingShaders.length; i++) {
    const sh = pendingShaders[i]!;
    if (!gl.isShader(sh)) continue;
    if (!force && parallel && !gl.getShaderParameter(sh, parallel.COMPLETION_STATUS_KHR)) {
      pendingShaders[keepS++] = sh;
      continue;
    }
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      const log = (gl.getShaderInfoLog(sh) || 'unknown compile error').trim();
      if (shaderErrors.length < 24) shaderErrors.push(`compile: ${log}`);
      onError?.(`[vs] shader compile error: ${log.replace(/\s+/g, ' ').slice(0, 300)}`);
    }
  }
  pendingShaders.length = keepS;

  let keepP = 0;
  for (let i = 0; i < pendingPrograms.length; i++) {
    const pr = pendingPrograms[i]!;
    if (!gl.isProgram(pr)) continue;
    if (!force && parallel && !gl.getProgramParameter(pr, parallel.COMPLETION_STATUS_KHR)) {
      pendingPrograms[keepP++] = pr;
      continue;
    }
    if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) {
      const log = (gl.getProgramInfoLog(pr) || 'unknown link error').trim();
      if (shaderErrors.length < 24) shaderErrors.push(`link: ${log}`);
      onError?.(`[vs] program link error: ${log.replace(/\s+/g, ' ').slice(0, 300)}`);
    }
  }
  pendingPrograms.length = keepP;
}
