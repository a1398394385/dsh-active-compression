// WebGL2 上下文创建、着色器编译与 getError 检查封装。

export interface GLStats {
  drawCalls: number;
  triangles: number;
  stateChanges: number;
  programs: number;
  textures: number;
  buffers: number;
}

export class GLStatsCounter implements GLStats {
  drawCalls = 0;
  triangles = 0;
  stateChanges = 0;
  programs = 0;
  textures = 0;
  buffers = 0;

  resetFrame(): void {
    this.drawCalls = 0;
    this.triangles = 0;
    this.stateChanges = 0;
  }

  recordDraw(triangleCount: number): void {
    this.drawCalls++;
    this.triangles += triangleCount;
  }

  recordStateChange(): void {
    this.stateChanges++;
  }
}

export class GLErrorTracker {
  errors = 0;

  check(gl: WebGL2RenderingContext, where: string): boolean {
    let error = gl.getError();
    let ok = true;
    while (error !== gl.NO_ERROR) {
      this.errors++;
      ok = false;
      console.error(`[render] gl.getError(${where}) = 0x${error.toString(16)}`);
      error = gl.getError();
    }
    return ok;
  }
}

export function check(gl: WebGL2RenderingContext, tracker: GLErrorTracker, where: string): boolean {
  return tracker.check(gl, where);
}

export function createContext(canvas: HTMLCanvasElement): WebGL2RenderingContext {
  const gl = canvas.getContext('webgl2', { antialias: true, alpha: false, depth: true, powerPreference: 'high-performance' });
  if (!gl) throw new Error('WebGL2 上下文创建失败');
  return gl;
}

export function compileShader(
  gl: WebGL2RenderingContext,
  tracker: GLErrorTracker,
  type: number,
  source: string,
  label: string
): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) throw new Error(`无法创建着色器: ${label}`);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  tracker.check(gl, `compile:${label}`);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader) ?? '未知着色器错误';
    gl.deleteShader(shader);
    throw new Error(`着色器编译失败(${label}): ${log}`);
  }
  return shader;
}

export function linkProgram(
  gl: WebGL2RenderingContext,
  tracker: GLErrorTracker,
  vertexSource: string,
  fragmentSource: string,
  label = 'program'
): WebGLProgram {
  const vs = compileShader(gl, tracker, gl.VERTEX_SHADER, vertexSource, `${label}.vs`);
  const fs = compileShader(gl, tracker, gl.FRAGMENT_SHADER, fragmentSource, `${label}.fs`);
  const program = gl.createProgram();
  if (!program) throw new Error(`无法创建着色器程序: ${label}`);
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  tracker.check(gl, `link:${label}`);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(program) ?? '未知链接错误';
    gl.deleteProgram(program);
    throw new Error(`着色器链接失败(${label}): ${log}`);
  }
  return program;
}