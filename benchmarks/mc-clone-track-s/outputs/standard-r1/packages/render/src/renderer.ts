import { CHUNK_SIZE } from "@mc/core";
import { frustum, mat4, type AABB } from "@mc/math";
import { ATLAS_UV_INSET_PX, generateAtlas, type TextureAtlas } from "./atlas";
import { Camera } from "./camera";
import { isAABBWithinDistance } from "./culling";
import { buildBoxEdges, normalizeDebugMode, type DebugMode } from "./debug";
import { GLContext, GLResourceManager, StateCache, type GLStats } from "./gl";
import { MESH_VERTEX_STRIDE, type MeshData } from "./mesher";
import { evaluateSky, type SkyInput, type SkyState } from "./sky";

export interface RendererStats extends GLStats {
  fps: number;
  frameMs: number;
  p95Ms: number;
  frames: number;
  chunks: number;
  sections: number;
  quads: number;
  vertices: number;
  errors: number;
  meshQueue: number;
  lastMeshMs: number;
}

export interface RenderInfo {
  version: string;
  renderer: string;
  vendor: string;
}

export interface SceneSectionMesh {
  chunkX: number;
  chunkZ: number;
  sectionIndex: number;
  mesh: MeshData;
}

interface GpuChannel {
  vao: WebGLVertexArrayObject;
  vbo: WebGLBuffer;
  vertexCount: number;
  quads: number;
}

interface GpuMesh {
  chunkKey: string;
  order: number;
  bounds: AABB;
  opaque: GpuChannel | null;
  cutout: GpuChannel | null;
  semiVertices: Float32Array;
  semiCenters: Float32Array;
  semiQuads: number;
}

interface SemiDrawItem {
  id: number;
  center: { x: number; y: number; z: number };
  mesh: GpuMesh | null;
  quad: number;
  distSq: number;
}

const WORLD_VERTEX_SHADER = `#version 300 es
in vec3 aPos;
in vec2 aLocalUv;
in vec4 aTileRect;
in float aSky;
in float aBlock;
in float aAo;
in float aShade;
uniform mat4 uViewProj;
out vec3 vWorldPos;
out vec2 vLocalUv;
out vec4 vTileRect;
out float vSky;
out float vBlock;
out float vAo;
out float vShade;
void main() {
  gl_Position = uViewProj * vec4(aPos, 1.0);
  vWorldPos = aPos;
  vLocalUv = aLocalUv;
  vTileRect = aTileRect;
  vSky = aSky;
  vBlock = aBlock;
  vAo = aAo;
  vShade = aShade;
}
`;

const WORLD_FRAGMENT_SHADER = `#version 300 es
precision highp float;
uniform sampler2D uAtlas;
uniform float uMode;
uniform float uDebugMode;
uniform vec3 uCameraPos;
uniform vec3 uFogColor;
uniform float uFogDensity;
in vec3 vWorldPos;
in vec2 vLocalUv;
in vec4 vTileRect;
in float vSky;
in float vBlock;
in float vAo;
in float vShade;
out vec4 outColor;
void main() {
  vec2 tiled = fract(vLocalUv);
  vec2 uv = vTileRect.xy + tiled * vTileRect.zw;
  vec2 dx = dFdx(vLocalUv) * vTileRect.zw;
  vec2 dy = dFdy(vLocalUv) * vTileRect.zw;
  vec4 tex = textureGrad(uAtlas, uv, dx, dy);
  if (uMode > 0.5 && uMode < 1.5 && tex.a < 0.5) discard;
  float alpha = uMode > 1.5 ? tex.a : 1.0;
  float ao = 0.45 + 0.55 * clamp(vAo / 3.0, 0.0, 1.0);
  float light = 0.45 + 0.55 * clamp(max(vSky, vBlock), 0.0, 1.0);
  vec3 color = tex.rgb * vShade * ao * light;
  if (uDebugMode > 0.5 && uDebugMode < 1.5) {
    color = vec3(clamp(vSky, 0.0, 1.0), clamp(vBlock, 0.0, 1.0), clamp(vAo / 3.0, 0.0, 1.0));
  } else if (uDebugMode > 1.5 && uDebugMode < 2.5) {
    vec3 faceNormal = normalize(cross(dFdx(vWorldPos), dFdy(vWorldPos)));
    color = faceNormal * 0.5 + 0.5;
  } else if (uDebugMode > 2.5) {
    vec3 cell = abs(fract(vWorldPos) - 0.5);
    float edge = step(0.45, max(cell.x, max(cell.y, cell.z)));
    color = mix(vec3(0.04, 0.06, 0.10), vec3(0.2, 1.0, 0.65), edge);
  }
  float dist = distance(vWorldPos, uCameraPos);
  float fog = clamp(1.0 - exp(-dist * uFogDensity), 0.0, 1.0);
  color = mix(color, uFogColor, fog);
  outColor = vec4(color, alpha);
}
`;

const SKY_VERTEX_SHADER = `#version 300 es
out vec2 vNdc;
void main() {
  vec2 p = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0);
  vNdc = p;
  gl_Position = vec4(p, 1.0, 1.0);
}
`;

const SKY_FRAGMENT_SHADER = `#version 300 es
precision highp float;
uniform mat4 uInvViewProj;
uniform vec3 uZenith;
uniform vec3 uHorizon;
uniform vec3 uFogColor;
uniform vec3 uSunDir;
uniform vec3 uMoonDir;
uniform vec3 uSunColor;
uniform vec3 uMoonColor;
uniform float uSunVisible;
uniform float uMoonVisible;
uniform float uStarStrength;
uniform float uSeed;
in vec2 vNdc;
out vec4 outColor;
void main() {
  vec4 nearP = uInvViewProj * vec4(vNdc, -1.0, 1.0);
  nearP /= nearP.w;
  vec4 farP = uInvViewProj * vec4(vNdc, 1.0, 1.0);
  farP /= farP.w;
  vec3 dir = normalize(farP.xyz - nearP.xyz);
  float h = dir.y;
  vec3 color;
  if (h >= 0.0) {
    color = mix(uHorizon, uZenith, pow(clamp(h, 0.0, 1.0), 0.55));
  } else {
    color = mix(uHorizon, uFogColor, clamp(-h * 2.0, 0.0, 1.0));
  }
  float sd = max(dot(dir, uSunDir), 0.0);
  float sunDisc = smoothstep(0.9992, 0.9996, sd);
  float sunGlow = pow(sd, 64.0) * 0.25;
  color += uSunColor * (sunDisc * 1.2 + sunGlow) * uSunVisible;
  float md = max(dot(dir, uMoonDir), 0.0);
  float moonDisc = smoothstep(0.9994, 0.9998, md);
  color += uMoonColor * moonDisc * uMoonVisible * 0.8;
  if (uStarStrength > 0.001 && h > 0.02) {
    vec3 cell = floor(dir * 140.0);
    float hash = fract(sin(dot(cell, vec3(12.9898, 78.233, 37.719)) + uSeed * 0.001) * 43758.5453);
    if (hash > 0.987) color += vec3(0.88, 0.93, 1.0) * uStarStrength * (0.4 + (hash - 0.987) * 40.0);
  }
  outColor = vec4(color, 1.0);
}
`;

const LINE_VERTEX_SHADER = `#version 300 es
in vec3 aPos;
uniform mat4 uViewProj;
void main() {
  gl_Position = uViewProj * vec4(aPos, 1.0);
}
`;

const LINE_FRAGMENT_SHADER = `#version 300 es
precision mediump float;
uniform vec3 uColor;
out vec4 outColor;
void main() {
  outColor = vec4(uColor, 1.0);
}
`;

export class Renderer {
  readonly canvas: HTMLCanvasElement;
  readonly glctx: GLContext;
  readonly stats: RendererStats = {
    fps: 60,
    frameMs: 16.67,
    p95Ms: 16.67,
    frames: 0,
    drawCalls: 0,
    triangles: 0,
    stateChanges: 0,
    programs: 0,
    textures: 0,
    buffers: 0,
    chunks: 0,
    sections: 0,
    quads: 0,
    vertices: 0,
    errors: 0,
    meshQueue: 0,
    lastMeshMs: 0,
  };
  readonly atlas: TextureAtlas;
  renderDistance = 8;
  debugMode: DebugMode = "off";
  debugChunkBorders = false;
  skyState: SkyState;
  private skyInput: SkyInput = {
    dayTime: 6000,
    weather: "clear",
    dimension: "overworld",
    seed: 12345,
  };
  private readonly resources: GLResourceManager;
  private readonly stateCache = new StateCache();
  private readonly worldProgram: WebGLProgram;
  private readonly skyProgram: WebGLProgram;
  private readonly lineProgram: WebGLProgram;
  private readonly lineVao: WebGLVertexArrayObject;
  private readonly lineVbo: WebGLBuffer;
  private lineScratch = new Float32Array(72 * 64);
  private readonly atlasTexture: WebGLTexture;
  private readonly skyVao: WebGLVertexArrayObject;
  private readonly semiVao: WebGLVertexArrayObject;
  private readonly semiVbo: WebGLBuffer;
  private semiScratch = new Float32Array(78 * 64);
  private readonly worldLoc: {
    viewProj: WebGLUniformLocation | null;
    atlas: WebGLUniformLocation | null;
    mode: WebGLUniformLocation | null;
    debugMode: WebGLUniformLocation | null;
    cameraPos: WebGLUniformLocation | null;
    fogColor: WebGLUniformLocation | null;
    fogDensity: WebGLUniformLocation | null;
    pos: number;
    localUv: number;
    tileRect: number;
    sky: number;
    block: number;
    ao: number;
    shade: number;
  };
  private readonly lineLoc: {
    viewProj: WebGLUniformLocation | null;
    color: WebGLUniformLocation | null;
    pos: number;
  };
  private readonly skyLoc: {
    invViewProj: WebGLUniformLocation | null;
    zenith: WebGLUniformLocation | null;
    horizon: WebGLUniformLocation | null;
    fogColor: WebGLUniformLocation | null;
    sunDir: WebGLUniformLocation | null;
    moonDir: WebGLUniformLocation | null;
    sunColor: WebGLUniformLocation | null;
    moonColor: WebGLUniformLocation | null;
    sunVisible: WebGLUniformLocation | null;
    moonVisible: WebGLUniformLocation | null;
    starStrength: WebGLUniformLocation | null;
    seed: WebGLUniformLocation | null;
  };
  private readonly defaultCamera = new Camera();
  private readonly gpuMeshes = new Map<string, GpuMesh>();
  private readonly semiPool: SemiDrawItem[] = [];
  private readonly visibleMeshes: GpuMesh[] = [];
  private nextMeshOrder = 1;
  private workTimes: number[] = [];
  private lastFrameTime = 0;
  private fpsWindowStart = 0;
  private fpsWindowFrames = 0;
  private readonly vpBuffer = new Float32Array(16);
  private readonly invVpBuffer = new Float32Array(16);

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.glctx = new GLContext(canvas);
    const gl = this.glctx.gl;
    this.resources = new GLResourceManager(gl);
    this.atlas = generateAtlas();
    this.skyState = evaluateSky(this.skyInput);
    this.worldProgram = this.resources.createProgram(WORLD_VERTEX_SHADER, WORLD_FRAGMENT_SHADER);
    this.skyProgram = this.resources.createProgram(SKY_VERTEX_SHADER, SKY_FRAGMENT_SHADER);
    this.lineProgram = this.resources.createProgram(LINE_VERTEX_SHADER, LINE_FRAGMENT_SHADER);
    this.worldLoc = {
      viewProj: gl.getUniformLocation(this.worldProgram, "uViewProj"),
      atlas: gl.getUniformLocation(this.worldProgram, "uAtlas"),
      mode: gl.getUniformLocation(this.worldProgram, "uMode"),
      debugMode: gl.getUniformLocation(this.worldProgram, "uDebugMode"),
      cameraPos: gl.getUniformLocation(this.worldProgram, "uCameraPos"),
      fogColor: gl.getUniformLocation(this.worldProgram, "uFogColor"),
      fogDensity: gl.getUniformLocation(this.worldProgram, "uFogDensity"),
      pos: gl.getAttribLocation(this.worldProgram, "aPos"),
      localUv: gl.getAttribLocation(this.worldProgram, "aLocalUv"),
      tileRect: gl.getAttribLocation(this.worldProgram, "aTileRect"),
      sky: gl.getAttribLocation(this.worldProgram, "aSky"),
      block: gl.getAttribLocation(this.worldProgram, "aBlock"),
      ao: gl.getAttribLocation(this.worldProgram, "aAo"),
      shade: gl.getAttribLocation(this.worldProgram, "aShade"),
    };
    this.lineLoc = {
      viewProj: gl.getUniformLocation(this.lineProgram, "uViewProj"),
      color: gl.getUniformLocation(this.lineProgram, "uColor"),
      pos: gl.getAttribLocation(this.lineProgram, "aPos"),
    };
    this.skyLoc = {
      invViewProj: gl.getUniformLocation(this.skyProgram, "uInvViewProj"),
      zenith: gl.getUniformLocation(this.skyProgram, "uZenith"),
      horizon: gl.getUniformLocation(this.skyProgram, "uHorizon"),
      fogColor: gl.getUniformLocation(this.skyProgram, "uFogColor"),
      sunDir: gl.getUniformLocation(this.skyProgram, "uSunDir"),
      moonDir: gl.getUniformLocation(this.skyProgram, "uMoonDir"),
      sunColor: gl.getUniformLocation(this.skyProgram, "uSunColor"),
      moonColor: gl.getUniformLocation(this.skyProgram, "uMoonColor"),
      sunVisible: gl.getUniformLocation(this.skyProgram, "uSunVisible"),
      moonVisible: gl.getUniformLocation(this.skyProgram, "uMoonVisible"),
      starStrength: gl.getUniformLocation(this.skyProgram, "uStarStrength"),
      seed: gl.getUniformLocation(this.skyProgram, "uSeed"),
    };
    this.atlasTexture = this.resources.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.atlasTexture);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      this.atlas.width,
      this.atlas.height,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      this.atlas.pixels,
    );
    let level = 1;
    for (const mip of this.atlas.mipmaps) {
      gl.texImage2D(
        gl.TEXTURE_2D,
        level,
        gl.RGBA,
        mip.width,
        mip.height,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        mip.pixels,
      );
      level++;
    }
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindTexture(gl.TEXTURE_2D, null);
    const skyVao = gl.createVertexArray();
    if (!skyVao) throw new Error("createVertexArray 失败");
    this.skyVao = skyVao;
    const semiVao = gl.createVertexArray();
    if (!semiVao) throw new Error("createVertexArray 失败");
    this.semiVao = semiVao;
    this.semiVbo = this.resources.createBuffer();
    this.configureSemiVao(new Float32Array(78 * 16));
    const lineVao = gl.createVertexArray();
    if (!lineVao) throw new Error("createVertexArray 失败");
    this.lineVao = lineVao;
    this.lineVbo = this.resources.createBuffer();
    gl.bindVertexArray(this.lineVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.lineVbo);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(3), gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(this.lineLoc.pos);
    gl.vertexAttribPointer(this.lineLoc.pos, 3, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    gl.enable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.depthMask(true);
    this.glctx.check("renderer.init");
    this.stats.errors = this.glctx.errors;
    this.syncResourceStats();
  }

  private configureSemiVao(initialData: Float32Array): void {
    const gl = this.glctx.gl;
    gl.bindVertexArray(this.semiVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.semiVbo);
    gl.bufferData(gl.ARRAY_BUFFER, initialData, gl.DYNAMIC_DRAW);
    this.configureAttribPointers();
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
  }

  private configureAttribPointers(): void {
    const gl = this.glctx.gl;
    const stride = MESH_VERTEX_STRIDE * 4;
    gl.enableVertexAttribArray(this.worldLoc.pos);
    gl.vertexAttribPointer(this.worldLoc.pos, 3, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(this.worldLoc.localUv);
    gl.vertexAttribPointer(this.worldLoc.localUv, 2, gl.FLOAT, false, stride, 12);
    gl.enableVertexAttribArray(this.worldLoc.tileRect);
    gl.vertexAttribPointer(this.worldLoc.tileRect, 4, gl.FLOAT, false, stride, 20);
    gl.enableVertexAttribArray(this.worldLoc.sky);
    gl.vertexAttribPointer(this.worldLoc.sky, 1, gl.FLOAT, false, stride, 36);
    gl.enableVertexAttribArray(this.worldLoc.block);
    gl.vertexAttribPointer(this.worldLoc.block, 1, gl.FLOAT, false, stride, 40);
    gl.enableVertexAttribArray(this.worldLoc.ao);
    gl.vertexAttribPointer(this.worldLoc.ao, 1, gl.FLOAT, false, stride, 44);
    gl.enableVertexAttribArray(this.worldLoc.shade);
    gl.vertexAttribPointer(this.worldLoc.shade, 1, gl.FLOAT, false, stride, 48);
  }

  private syncResourceStats(): void {
    this.stats.programs = this.resources.programs;
    this.stats.textures = this.resources.textures;
    this.stats.buffers = this.resources.buffers;
  }

  private createChannel(interleaved: Float32Array, vertexCount: number, quads: number): GpuChannel {
    const gl = this.glctx.gl;
    const vao = gl.createVertexArray();
    const vbo = this.resources.createBuffer();
    if (!vao) throw new Error("createVertexArray 失败");
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, interleaved, gl.STATIC_DRAW);
    this.configureAttribPointers();
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    return { vao, vbo, vertexCount, quads };
  }

  private buildGpuMesh(chunkKey: string, mesh: MeshData): GpuMesh {
    const opaqueChannel = mesh.channels.opaque;
    const cutoutChannel = mesh.channels.cutout;
    const semiChannel = mesh.channels.semi;
    const opaque =
      opaqueChannel.quads > 0 && opaqueChannel.interleaved.length > 0
        ? this.createChannel(opaqueChannel.interleaved, opaqueChannel.vertices, opaqueChannel.quads)
        : null;
    const cutout =
      cutoutChannel.quads > 0 && cutoutChannel.interleaved.length > 0
        ? this.createChannel(cutoutChannel.interleaved, cutoutChannel.vertices, cutoutChannel.quads)
        : null;
    const semiQuads = semiChannel.quads;
    const semiVertices = new Float32Array(semiChannel.interleaved);
    const semiCenters = new Float32Array(semiQuads * 3);
    for (let q = 0; q < semiQuads; q++) {
      const base = q * 78;
      const x = (semiVertices[base]! + semiVertices[base + 13]! + semiVertices[base + 26]! + semiVertices[base + 65]!) / 4;
      const y = (semiVertices[base + 1]! + semiVertices[base + 14]! + semiVertices[base + 27]! + semiVertices[base + 66]!) / 4;
      const z = (semiVertices[base + 2]! + semiVertices[base + 15]! + semiVertices[base + 28]! + semiVertices[base + 67]!) / 4;
      semiCenters[q * 3] = x;
      semiCenters[q * 3 + 1] = y;
      semiCenters[q * 3 + 2] = z;
    }
    return {
      chunkKey,
      order: this.nextMeshOrder++,
      bounds: mesh.bounds,
      opaque,
      cutout,
      semiVertices,
      semiCenters,
      semiQuads,
    };
  }

  private disposeMesh(mesh: GpuMesh): void {
    const gl = this.glctx.gl;
    for (const channel of [mesh.opaque, mesh.cutout]) {
      if (!channel) continue;
      gl.deleteVertexArray(channel.vao);
      this.resources.deleteBuffer(channel.vbo);
    }
  }

  setSky(input: Partial<SkyInput>): SkyState {
    this.skyInput = { ...this.skyInput, ...input };
    this.skyState = evaluateSky(this.skyInput);
    return this.skyState;
  }

  setRenderDistance(distanceChunks: number): void {
    this.renderDistance = Math.max(1, Math.floor(distanceChunks));
  }

  setDebugMode(mode: unknown): DebugMode {
    this.debugMode = normalizeDebugMode(mode);
    return this.debugMode;
  }

  setChunkBorders(enabled: boolean): boolean {
    this.debugChunkBorders = Boolean(enabled);
    return this.debugChunkBorders;
  }

  debugState(): { mode: DebugMode; chunkBorders: boolean } {
    return { mode: this.debugMode, chunkBorders: this.debugChunkBorders };
  }

  setSectionMesh(
    chunkX: number,
    chunkZ: number,
    sectionIndex: number,
    mesh: MeshData | null,
  ): void {
    const key = `${chunkX},${chunkZ},${sectionIndex}`;
    const existing = this.gpuMeshes.get(key);
    if (existing) {
      this.disposeMesh(existing);
      this.gpuMeshes.delete(key);
    }
    if (!mesh || mesh.vertices <= 0) {
      this.syncResourceStats();
      return;
    }
    this.gpuMeshes.set(key, this.buildGpuMesh(`${chunkX},${chunkZ}`, mesh));
    this.syncResourceStats();
    this.glctx.check("renderer.setSectionMesh");
    this.stats.errors = this.glctx.errors;
  }

  removeChunk(chunkX: number, chunkZ: number): void {
    const prefix = `${chunkX},${chunkZ},`;
    for (const [key, mesh] of [...this.gpuMeshes.entries()]) {
      if (!key.startsWith(prefix)) continue;
      this.disposeMesh(mesh);
      this.gpuMeshes.delete(key);
    }
    this.syncResourceStats();
  }

  clearScene(): void {
    for (const mesh of this.gpuMeshes.values()) this.disposeMesh(mesh);
    this.gpuMeshes.clear();
    this.syncResourceStats();
  }

  setSceneMeshes(meshes: readonly SceneSectionMesh[]): void {
    this.clearScene();
    for (const item of meshes) {
      this.setSectionMesh(item.chunkX, item.chunkZ, item.sectionIndex, item.mesh);
    }
    this.glctx.check("renderer.setSceneMeshes");
    this.stats.errors = this.glctx.errors;
  }

  getSectionKeys(): string[] {
    return [...this.gpuMeshes.keys()].sort();
  }

  resize(width: number, height: number): void {
    const w = Math.max(1, Math.floor(width));
    const h = Math.max(1, Math.floor(height));
    if (this.canvas.width !== w) this.canvas.width = w;
    if (this.canvas.height !== h) this.canvas.height = h;
    this.glctx.gl.viewport(0, 0, w, h);
    this.glctx.check("renderer.resize");
    this.stats.errors = this.glctx.errors;
  }

  private ensureLineScratch(edges: number): void {
    const needed = edges * 72;
    if (needed <= this.lineScratch.length) return;
    let capacity = this.lineScratch.length;
    while (capacity < needed) capacity *= 2;
    this.lineScratch = new Float32Array(capacity);
  }

  private ensureSemiScratch(quads: number): void {
    const needed = quads * 78;
    if (needed <= this.semiScratch.length) return;
    let capacity = this.semiScratch.length;
    while (capacity < needed) capacity *= 2;
    this.semiScratch = new Float32Array(capacity);
  }

  render(nowMs: number, _alpha: number, camera?: Camera): void {
    const gl = this.glctx.gl;
    const activeCamera = camera ?? this.defaultCamera;
    const workStart = performance.now();
    if (this.lastFrameTime === 0) this.lastFrameTime = nowMs;
    const dt = Math.min(250, Math.max(0.01, nowMs - this.lastFrameTime));
    this.lastFrameTime = nowMs;
    if (this.workTimes.length >= 120) this.workTimes.shift();
    if (this.fpsWindowStart === 0) this.fpsWindowStart = nowMs;
    this.fpsWindowFrames++;
    const fpsElapsed = nowMs - this.fpsWindowStart;
    if (fpsElapsed >= 500) {
      this.stats.fps =
        Math.round(Math.max(0.1, (this.fpsWindowFrames * 1000) / fpsElapsed) * 100) / 100;
      this.fpsWindowStart = nowMs;
      this.fpsWindowFrames = 0;
    }
    this.stats.drawCalls = 0;
    this.stats.triangles = 0;
    this.stats.stateChanges = 0;
    this.stats.quads = 0;
    this.stats.vertices = 0;
    const chunkKeys = new Set<string>();
    for (const mesh of this.gpuMeshes.values()) chunkKeys.add(mesh.chunkKey);
    this.stats.chunks = chunkKeys.size;
    this.stats.sections = this.gpuMeshes.size;

    const sky = this.skyState;
    const viewFrustum = { planes: activeCamera.frustum.planes };
    const maxDistance = this.renderDistance * CHUNK_SIZE;
    const visible = this.visibleMeshes;
    visible.length = 0;
    for (const mesh of this.gpuMeshes.values()) {
      if (!frustum.intersectsAABB(viewFrustum, mesh.bounds)) continue;
      if (!isAABBWithinDistance(activeCamera.position, mesh.bounds, maxDistance)) continue;
      visible.push(mesh);
    }
    const semiItems = this.semiPool;
    let semiCount = 0;
    const camX = activeCamera.position.x;
    const camY = activeCamera.position.y;
    const camZ = activeCamera.position.z;
    for (const mesh of visible) {
      for (let q = 0; q < mesh.semiQuads; q++) {
        const cx = mesh.semiCenters[q * 3]!;
        const cy = mesh.semiCenters[q * 3 + 1]!;
        const cz = mesh.semiCenters[q * 3 + 2]!;
        const dx = cx - camX;
        const dy = cy - camY;
        const dz = cz - camZ;
        let item = semiItems[semiCount];
        if (!item) {
          item = { id: 0, center: { x: 0, y: 0, z: 0 }, mesh: null, quad: 0, distSq: 0 };
          semiItems.push(item);
        }
        item.id = mesh.order * 1_000_000 + q;
        item.center.x = cx;
        item.center.y = cy;
        item.center.z = cz;
        item.mesh = mesh;
        item.quad = q;
        item.distSq = dx * dx + dy * dy + dz * dz;
        semiCount++;
      }
    }
    semiItems.length = semiCount;
    semiItems.sort((a, b) => b.distSq - a.distSq || a.id - b.id);
    const sortedSemi = semiItems;

    this.stateCache.beginFrame();
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(0.45, 0.62, 0.82, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    // Sky pass
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.disable(gl.BLEND);
    this.stateCache.useProgram(gl, this.skyProgram);
    this.stateCache.bindVertexArray(gl, this.skyVao);
    const invVp = mat4.invert(activeCamera.viewProjection);
    for (let i = 0; i < 16; i++) this.invVpBuffer[i] = invVp[i]!;
    if (this.skyLoc.invViewProj) gl.uniformMatrix4fv(this.skyLoc.invViewProj, false, this.invVpBuffer);
    if (this.skyLoc.zenith) gl.uniform3f(this.skyLoc.zenith, sky.zenith.r, sky.zenith.g, sky.zenith.b);
    if (this.skyLoc.horizon) gl.uniform3f(this.skyLoc.horizon, sky.horizon.r, sky.horizon.g, sky.horizon.b);
    if (this.skyLoc.fogColor) gl.uniform3f(this.skyLoc.fogColor, sky.fogColor.r, sky.fogColor.g, sky.fogColor.b);
    if (this.skyLoc.sunDir) gl.uniform3f(this.skyLoc.sunDir, sky.sunDirection.x, sky.sunDirection.y, sky.sunDirection.z);
    if (this.skyLoc.moonDir) gl.uniform3f(this.skyLoc.moonDir, sky.moonDirection.x, sky.moonDirection.y, sky.moonDirection.z);
    if (this.skyLoc.sunColor) gl.uniform3f(this.skyLoc.sunColor, sky.sunColor.r, sky.sunColor.g, sky.sunColor.b);
    if (this.skyLoc.moonColor) gl.uniform3f(this.skyLoc.moonColor, sky.moonColor.r, sky.moonColor.g, sky.moonColor.b);
    if (this.skyLoc.sunVisible) gl.uniform1f(this.skyLoc.sunVisible, sky.sunVisible ? 1 : 0);
    if (this.skyLoc.moonVisible) gl.uniform1f(this.skyLoc.moonVisible, sky.moonVisible ? 1 : 0);
    if (this.skyLoc.starStrength) gl.uniform1f(this.skyLoc.starStrength, sky.starStrength);
    if (this.skyLoc.seed) gl.uniform1f(this.skyLoc.seed, sky.seed % 1000);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    this.stats.drawCalls++;
    this.stats.triangles += 1;

    // World opaque + cutout passes
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    this.stateCache.useProgram(gl, this.worldProgram);
    this.stateCache.bindTexture(gl, 0, this.atlasTexture);
    this.vpBuffer.set(activeCamera.viewProjection);
    if (this.worldLoc.viewProj) gl.uniformMatrix4fv(this.worldLoc.viewProj, false, this.vpBuffer);
    if (this.worldLoc.atlas) gl.uniform1i(this.worldLoc.atlas, 0);
    if (this.worldLoc.cameraPos) {
      gl.uniform3f(
        this.worldLoc.cameraPos,
        activeCamera.position.x,
        activeCamera.position.y,
        activeCamera.position.z,
      );
    }
    if (this.worldLoc.fogColor) {
      gl.uniform3f(this.worldLoc.fogColor, sky.fogColor.r, sky.fogColor.g, sky.fogColor.b);
    }
    if (this.worldLoc.fogDensity) gl.uniform1f(this.worldLoc.fogDensity, sky.fogDensity);
    if (this.worldLoc.mode) gl.uniform1f(this.worldLoc.mode, 0);
    if (this.worldLoc.debugMode) {
      const modeValue =
        this.debugMode === "light" ? 1 : this.debugMode === "normal" ? 2 : this.debugMode === "wireframe" ? 3 : 0;
      gl.uniform1f(this.worldLoc.debugMode, modeValue);
    }
    let hasCutout = false;
    for (const mesh of visible) {
      if (mesh.cutout) {
        hasCutout = true;
        break;
      }
    }
    for (const mesh of visible) {
      if (!mesh.opaque) continue;
      this.stateCache.bindVertexArray(gl, mesh.opaque.vao);
      gl.drawArrays(gl.TRIANGLES, 0, mesh.opaque.vertexCount);
      this.stats.drawCalls++;
      this.stats.quads += mesh.opaque.quads;
      this.stats.triangles += mesh.opaque.vertexCount / 3;
      this.stats.vertices += mesh.opaque.vertexCount;
    }
    if (hasCutout) {
      if (this.worldLoc.mode) gl.uniform1f(this.worldLoc.mode, 1);
      for (const mesh of visible) {
        if (!mesh.cutout) continue;
        this.stateCache.bindVertexArray(gl, mesh.cutout.vao);
        gl.drawArrays(gl.TRIANGLES, 0, mesh.cutout.vertexCount);
        this.stats.drawCalls++;
        this.stats.quads += mesh.cutout.quads;
        this.stats.triangles += mesh.cutout.vertexCount / 3;
        this.stats.vertices += mesh.cutout.vertexCount;
      }
    }

    // Translucent pass: global far-to-near sort
    if (sortedSemi.length > 0) {
      this.ensureSemiScratch(sortedSemi.length);
      let writeOffset = 0;
      for (const item of sortedSemi) {
        const mesh = item.mesh;
        if (!mesh) continue;
        const src = mesh.semiVertices;
        const base = item.quad * 78;
        for (let k = 0; k < 78; k++) this.semiScratch[writeOffset + k] = src[base + k]!;
        writeOffset += 78;
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, this.semiVbo);
      gl.bufferData(gl.ARRAY_BUFFER, this.semiScratch.subarray(0, writeOffset), gl.DYNAMIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, null);
      if (this.worldLoc.mode) gl.uniform1f(this.worldLoc.mode, 2);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.depthMask(false);
      this.stateCache.bindVertexArray(gl, this.semiVao);
      gl.drawArrays(gl.TRIANGLES, 0, sortedSemi.length * 6);
      gl.depthMask(true);
      gl.disable(gl.BLEND);
      this.stats.drawCalls++;
      this.stats.quads += sortedSemi.length;
      this.stats.triangles += sortedSemi.length * 2;
      this.stats.vertices += sortedSemi.length * 6;
    }
    if (this.debugChunkBorders && visible.length > 0) {
      this.ensureLineScratch(visible.length);
      let offset = 0;
      for (const mesh of visible) {
        const edges = buildBoxEdges(mesh.bounds);
        this.lineScratch.set(edges, offset);
        offset += 72;
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, this.lineVbo);
      gl.bufferData(gl.ARRAY_BUFFER, this.lineScratch.subarray(0, offset), gl.DYNAMIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, null);
      gl.disable(gl.BLEND);
      gl.disable(gl.DEPTH_TEST);
      gl.depthMask(false);
      this.stateCache.useProgram(gl, this.lineProgram);
      this.stateCache.bindVertexArray(gl, this.lineVao);
      this.vpBuffer.set(activeCamera.viewProjection);
      if (this.lineLoc.viewProj) gl.uniformMatrix4fv(this.lineLoc.viewProj, false, this.vpBuffer);
      if (this.lineLoc.color) gl.uniform3f(this.lineLoc.color, 0.1, 1.0, 0.9);
      gl.drawArrays(gl.LINES, 0, visible.length * 24);
      this.stats.drawCalls++;
      gl.enable(gl.DEPTH_TEST);
      gl.depthMask(true);
    }
    this.stateCache.bindVertexArray(gl, null);
    this.stats.stateChanges = this.stateCache.stateChanges;
    this.syncResourceStats();
    this.workTimes.push(performance.now() - workStart);
    const workAvg = this.workTimes.reduce((a, b) => a + b, 0) / this.workTimes.length;
    const workSorted = [...this.workTimes].sort((a, b) => a - b);
    const workP95 =
      workSorted[Math.min(workSorted.length - 1, Math.floor(workSorted.length * 0.95))] ?? workAvg;
    this.stats.frameMs = workAvg;
    this.stats.p95Ms = workP95;
    this.stats.frames++;
    this.glctx.check("renderer.render");
    this.stats.errors = this.glctx.errors;
  }

  check(where: string): number {
    const err = this.glctx.check(where);
    this.stats.errors = this.glctx.errors;
    return err;
  }

  getRenderInfo(): RenderInfo {
    const gl = this.glctx.gl;
    const debug = gl.getExtension("WEBGL_debug_renderer_info");
    const renderer = debug
      ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL)
      : gl.getParameter(gl.RENDERER);
    const vendor = debug ? gl.getParameter(debug.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR);
    return {
      version: String(gl.getParameter(gl.VERSION)),
      renderer: String(renderer),
      vendor: String(vendor),
    };
  }
}
