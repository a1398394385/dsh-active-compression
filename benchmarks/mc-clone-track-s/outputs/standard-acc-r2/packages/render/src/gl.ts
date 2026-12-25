export interface GLStats {
  drawCalls: number;
  triangles: number;
  stateChanges: number;
  programs: number;
  textures: number;
  buffers: number;
}

export class GL2Context {
  readonly gl: WebGL2RenderingContext;
  errors = 0;
  readonly errorLog: string[] = [];
  readonly stats: GLStats = {
    drawCalls: 0,
    triangles: 0,
    stateChanges: 0,
    programs: 0,
    textures: 0,
    buffers: 0,
  };

  constructor(gl: WebGL2RenderingContext) {
    this.gl = gl;
  }

  resetFrameStats(): void {
    this.stats.drawCalls = 0;
    this.stats.triangles = 0;
    this.stats.stateChanges = 0;
    this.stats.programs = 0;
    this.stats.textures = 0;
    this.stats.buffers = 0;
  }

  check(where: string): number {
    const gl = this.gl;
    let found = 0;
    let code = gl.getError();
    while (code !== gl.NO_ERROR && found < 32) {
      this.errors++;
      const message = `[gl] ${where}: error 0x${code.toString(16)}`;
      if (this.errorLog.length < 32) this.errorLog.push(message);
      found++;
      code = gl.getError();
    }
    return found;
  }
}

export function createGL2(canvas: HTMLCanvasElement): GL2Context {
  const gl = canvas.getContext('webgl2', {
    antialias: true,
    alpha: false,
    depth: true,
    preserveDrawingBuffer: true,
    powerPreference: 'high-performance',
  });
  if (!gl) throw new Error('WebGL2 上下文创建失败');
  return new GL2Context(gl);
}
