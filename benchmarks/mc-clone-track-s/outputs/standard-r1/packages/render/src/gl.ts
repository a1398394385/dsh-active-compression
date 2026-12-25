export interface GLErrorRecord {
  where: string;
  code: number;
}

export interface GLStats {
  drawCalls: number;
  triangles: number;
  stateChanges: number;
  programs: number;
  textures: number;
  buffers: number;
}

export class GLContext {
  readonly gl: WebGL2RenderingContext;
  errors = 0;
  readonly errorLog: GLErrorRecord[] = [];

  constructor(canvas: HTMLCanvasElement) {
    const gl = canvas.getContext("webgl2", {
      antialias: true,
      alpha: false,
      depth: true,
      powerPreference: "high-performance",
    });
    if (!gl) throw new Error("WebGL2 上下文创建失败");
    this.gl = gl;
  }

  check(where: string): number {
    let first = 0;
    for (;;) {
      const err = this.gl.getError();
      if (err === this.gl.NO_ERROR) break;
      if (first === 0) first = err;
      this.errors++;
      if (this.errorLog.length < 64) this.errorLog.push({ where, code: err });
      if (this.errors <= 16) console.error(`[GL] ${where}: error 0x${err.toString(16)}`);
    }
    return first;
  }
}

function compileShader(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) throw new Error("createShader 失败");
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader) ?? "未知 shader 错误";
    gl.deleteShader(shader);
    throw new Error(`shader 编译失败: ${log}`);
  }
  return shader;
}

export class GLResourceManager {
  readonly gl: WebGL2RenderingContext;
  programs = 0;
  textures = 0;
  buffers = 0;

  constructor(gl: WebGL2RenderingContext) {
    this.gl = gl;
  }

  createProgram(vertexSource: string, fragmentSource: string): WebGLProgram {
    const gl = this.gl;
    const vs = compileShader(gl, gl.VERTEX_SHADER, vertexSource);
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, fragmentSource);
    const program = gl.createProgram();
    if (!program) throw new Error("createProgram 失败");
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      const log = gl.getProgramInfoLog(program) ?? "未知 link 错误";
      gl.deleteProgram(program);
      throw new Error(`program 链接失败: ${log}`);
    }
    this.programs++;
    return program;
  }

  deleteProgram(program: WebGLProgram): void {
    this.gl.deleteProgram(program);
    this.programs = Math.max(0, this.programs - 1);
  }

  createTexture(): WebGLTexture {
    const texture = this.gl.createTexture();
    if (!texture) throw new Error("createTexture 失败");
    this.textures++;
    return texture;
  }

  deleteTexture(texture: WebGLTexture): void {
    this.gl.deleteTexture(texture);
    this.textures = Math.max(0, this.textures - 1);
  }

  createBuffer(): WebGLBuffer {
    const buffer = this.gl.createBuffer();
    if (!buffer) throw new Error("createBuffer 失败");
    this.buffers++;
    return buffer;
  }

  deleteBuffer(buffer: WebGLBuffer): void {
    this.gl.deleteBuffer(buffer);
    this.buffers = Math.max(0, this.buffers - 1);
  }
}

export class StateCache {
  stateChanges = 0;
  private program: WebGLProgram | null = null;
  private vao: WebGLVertexArrayObject | null = null;
  private textureUnit = -1;
  private texture: WebGLTexture | null = null;

  beginFrame(): void {
    this.stateChanges = 0;
    this.program = null;
    this.vao = null;
    this.textureUnit = -1;
    this.texture = null;
  }

  useProgram(gl: WebGL2RenderingContext, program: WebGLProgram): void {
    if (this.program === program) return;
    this.program = program;
    gl.useProgram(program);
    this.stateChanges++;
  }

  bindVertexArray(gl: WebGL2RenderingContext, vao: WebGLVertexArrayObject | null): void {
    if (this.vao === vao) return;
    this.vao = vao;
    gl.bindVertexArray(vao);
    this.stateChanges++;
  }

  bindTexture(gl: WebGL2RenderingContext, unit: number, texture: WebGLTexture): void {
    if (this.textureUnit === unit && this.texture === texture) return;
    this.textureUnit = unit;
    this.texture = texture;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    this.stateChanges++;
  }
}
