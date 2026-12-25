import { WORLD_MIN_Y } from '@mc/core';
import { aabb, floorDiv, floorMod, frustumContainsAabb, dirFromYawPitch, type AABB } from '@mc/math';
import type { ChunkColumn, Section, World } from '@mc/world';
import { GL2Context, createGL2, type GLStats } from './gl';
import { Camera } from './camera';
import { generateAtlas, type TextureAtlas } from './atlas';
import { meshSection, type MeshChannel } from './mesher';
import { skyStateAt, type DimensionKind, type SkyState, type WeatherKind } from './sky';
import { buildBoxWireframe, normalizeDebugMode, type DebugViewMode } from './debug';

export interface RenderStats {
  fps: number;
  frameMs: number;
  p95Ms: number;
  frames: number;
  drawCalls: number;
  triangles: number;
  stateChanges: number;
  programs: number;
  textures: number;
  buffers: number;
  chunks: number;
  sections: number;
  quads: number;
  frustumCulled: number;
  distanceCulled: number;
  visibleSections: number;
  meshQueue: number;
  lastMeshMs: number;
  lastUploadMs: number;
  width: number;
  height: number;
}

export interface RendererOptions {
  greedy?: boolean;
  smoothLighting?: boolean;
  dayFraction?: number;
  weather?: WeatherKind;
  dimension?: DimensionKind;
  seed?: number;
  viewDistance?: number;
}

interface ChannelRange {
  offsetBytes: number;
  count: number;
  quads: number;
}

interface SectionRecord {
  key: string;
  cx: number;
  cz: number;
  sectionIndex: number;
  vao: WebGLVertexArrayObject;
  vbo: WebGLBuffer;
  ibo: WebGLBuffer;
  ranges: Record<MeshChannel, ChannelRange>;
  quads: number;
  triangles: number;
  bbox: AABB;
  center: [number, number, number];
}

interface ChunkSource {
  cx: number;
  cz: number;
  column: ChunkColumn;
  world: World;
}

interface QueueTask {
  key: string;
  cx: number;
  cz: number;
  sectionIndex: number;
  column: ChunkColumn;
  world: World;
}

export interface RendererMeshStats {
  chunks: number;
  sections: number;
  quads: number;
  triangles: number;
  greedy: boolean;
}

export interface SemiSortEntry {
  key: string;
  distanceSq: number;
}

export function sortSemiFarthestFirst<T extends { key: string; distanceSq: number }>(entries: T[]): T[] {
  return [...entries].sort((a, b) => {
    if (b.distanceSq !== a.distanceSq) return b.distanceSq - a.distanceSq;
    return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
  });
}

const VERTEX_SHADER = `#version 300 es
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec2 aTileUv;
layout(location = 3) in vec4 aTileRect;
layout(location = 4) in vec2 aLight;
layout(location = 5) in float aAo;
uniform mat4 uViewProjection;
out vec3 vNormal;
out vec2 vTileUv;
out vec4 vTileRect;
out vec2 vLight;
out float vAo;
out vec3 vWorldPos;
void main() {
  gl_Position = uViewProjection * vec4(aPos, 1.0);
  vNormal = aNormal;
  vTileUv = aTileUv;
  vTileRect = aTileRect;
  vLight = aLight;
  vAo = aAo;
  vWorldPos = aPos;
}
`;

const FRAGMENT_SHADER = `#version 300 es
precision highp float;
in vec3 vNormal;
in vec2 vTileUv;
in vec4 vTileRect;
in vec2 vLight;
in float vAo;
in vec3 vWorldPos;
uniform sampler2D uAtlas;
uniform float uAlpha;
uniform vec3 uFogColor;
uniform float uFogDensity;
uniform vec3 uCameraPos;
uniform int uDebugMode;
out vec4 outColor;
void main() {
  vec2 tiled = fract(vTileUv);
  vec2 uv = mix(vTileRect.xy, vTileRect.zw, tiled);
  vec4 tex = texture(uAtlas, uv);
  if (tex.a < 0.05) discard;
  float ao = mix(0.48, 1.0, clamp(vAo, 0.0, 1.0));
  float light = (clamp(max(vLight.x, vLight.y), 0.0, 1.0) * 0.78 + 0.22) * ao;
  float shade = vNormal.y > 0.5 ? 1.0 : (vNormal.y < -0.5 ? 0.55 : (abs(vNormal.x) > 0.5 ? 0.78 : 0.88));
  vec3 color = tex.rgb * light * shade;
  float dist = length(vWorldPos - uCameraPos);
  float fogStart = 20.0;
  float fogEnd = 120.0 / max(0.35, uFogDensity);
  float fog = clamp((dist - fogStart) / max(1.0, fogEnd - fogStart), 0.0, 1.0);
  fog = fog * fog * (3.0 - 2.0 * fog) * min(1.0, uFogDensity * 0.85);
  color = mix(color, uFogColor, fog);
  if (uDebugMode == 1) {
    outColor = vec4(clamp(vLight.x, 0.0, 1.0), clamp(vLight.y * 2.0, 0.0, 1.0), clamp(vAo, 0.0, 1.0), 1.0);
  } else if (uDebugMode == 2) {
    outColor = vec4(vNormal * 0.5 + 0.5, 1.0);
  } else {
    outColor = vec4(color, uAlpha);
  }
}
`;

const SKY_VERTEX_SHADER = `#version 300 es
precision highp float;
void main() {
  vec2 pos = vec2((gl_VertexID == 1) ? 3.0 : -1.0, (gl_VertexID == 2) ? 3.0 : -1.0);
  gl_Position = vec4(pos, 0.999, 1.0);
}
`;

const SKY_FRAGMENT_SHADER = `#version 300 es
precision highp float;
uniform vec2 uResolution;
uniform vec3 uForward;
uniform vec3 uRight;
uniform vec3 uUp;
uniform float uTanHalfFov;
uniform float uAspect;
uniform vec3 uZenith;
uniform vec3 uHorizon;
uniform vec3 uSunDir;
uniform vec3 uMoonDir;
uniform vec3 uSunColor;
uniform vec3 uMoonColor;
uniform float uSunVisible;
uniform float uMoonVisible;
uniform float uStarsVisible;
uniform uint uStarSeed;
out vec4 outColor;
float hash13(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}
void main() {
  vec2 ndc = (gl_FragCoord.xy / uResolution) * 2.0 - 1.0;
  vec3 ray = normalize(uForward + uRight * (ndc.x * uTanHalfFov * uAspect) + uUp * (ndc.y * uTanHalfFov));
  float upMix = smoothstep(-0.08, 0.42, ray.y);
  vec3 color = mix(uHorizon, uZenith, upMix);
  float sunDot = dot(ray, normalize(uSunDir));
  float sunDisc = smoothstep(0.9988, 0.9995, sunDot) * uSunVisible;
  float sunGlow = pow(max(sunDot, 0.0), 64.0) * 0.35 * uSunVisible;
  color = mix(color, uSunColor, clamp(sunDisc + sunGlow, 0.0, 1.0));
  float moonDot = dot(ray, normalize(uMoonDir));
  float moonDisc = smoothstep(0.9986, 0.9995, moonDot) * uMoonVisible;
  color = mix(color, uMoonColor, clamp(moonDisc, 0.0, 1.0));
  if (uStarsVisible > 0.5) {
    float seed = float(uStarSeed & 1023u) * 0.137;
    vec3 cell = floor(ray * 140.0 + seed);
    float h = hash13(cell);
    float star = step(0.9975, h) * smoothstep(0.0, 0.16, ray.y);
    color += vec3(star * (0.75 + 0.25 * h));
  }
  outColor = vec4(color, 1.0);
}
`;

const DEBUG_LINE_VERTEX_SHADER = `#version 300 es
layout(location = 0) in vec3 aPos;
uniform mat4 uViewProjection;
void main() {
  gl_Position = uViewProjection * vec4(aPos, 1.0);
}
`;

const DEBUG_LINE_FRAGMENT_SHADER = `#version 300 es
precision highp float;
uniform vec3 uColor;
out vec4 outColor;
void main() {
  outColor = vec4(uColor, 1.0);
}
`;

function compileShader(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) throw new Error('无法创建着色器');
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader) ?? '未知编译错误';
    gl.deleteShader(shader);
    throw new Error(`着色器编译失败: ${log}`);
  }
  return shader;
}

function linkProgram(gl: WebGL2RenderingContext, vsSource: string, fsSource: string): WebGLProgram {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSource);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSource);
  const program = gl.createProgram();
  if (!program) throw new Error('无法创建着色器程序');
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(program) ?? '未知链接错误';
    throw new Error(`着色器程序链接失败: ${log}`);
  }
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  return program;
}

function uniform(gl: WebGL2RenderingContext, program: WebGLProgram, name: string): WebGLUniformLocation {
  const location = gl.getUniformLocation(program, name);
  if (!location) throw new Error(`无法获取着色器 uniform 位置: ${name}`);
  return location;
}

const VERTEX_FLOATS = 15;
const VERTEX_STRIDE = VERTEX_FLOATS * 4;
const CHANNELS: readonly MeshChannel[] = ['opaque', 'cutout', 'semi'];
const SEMI_ALPHA = 0.62;

export class Renderer {
  readonly canvas: HTMLCanvasElement;
  readonly context: GL2Context;
  readonly gl: WebGL2RenderingContext;
  readonly glVersion: string;
  readonly rendererInfo: string;
  readonly camera = new Camera();
  readonly atlas: TextureAtlas;
  greedy: boolean;
  smoothLighting: boolean;
  viewDistance: number;
  sky: SkyState;
  debugMode: DebugViewMode = 'off';
  chunkBorders = false;
  readonly stats: RenderStats = {
    fps: 0,
    frameMs: 0,
    p95Ms: 0,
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
    frustumCulled: 0,
    distanceCulled: 0,
    visibleSections: 0,
    meshQueue: 0,
    lastMeshMs: 0,
    lastUploadMs: 0,
    width: 0,
    height: 0,
  };
  lastSemiOrder: SemiSortEntry[] = [];
  lastVisibleSections: Array<{ key: string; center: [number, number, number]; minDistanceSq: number }> = [];
  private readonly program: WebGLProgram;
  private readonly viewProjectionLocation: WebGLUniformLocation;
  private readonly atlasLocation: WebGLUniformLocation;
  private readonly alphaLocation: WebGLUniformLocation;
  private readonly fogColorLocation: WebGLUniformLocation;
  private readonly fogDensityLocation: WebGLUniformLocation;
  private readonly cameraPosLocation: WebGLUniformLocation;
  private readonly skyProgram: WebGLProgram;
  private readonly skyVao: WebGLVertexArrayObject;
  private readonly skyLocations: Record<string, WebGLUniformLocation>;
  private readonly debugProgram: WebGLProgram;
  private readonly debugVao: WebGLVertexArrayObject;
  private readonly debugVbo: WebGLBuffer;
  private readonly debugColorLocation: WebGLUniformLocation;
  private readonly debugVpLocation: WebGLUniformLocation;
  private readonly debugModeLocation: WebGLUniformLocation;
  private readonly atlasTexture: WebGLTexture;
  private readonly sections = new Map<string, SectionRecord>();
  private readonly chunkSources = new Map<string, ChunkSource>();
  private readonly queue: QueueTask[] = [];
  private readonly queued = new Set<string>();
  private readonly frameSamples: number[] = [];
  private readonly deltaSamples: number[] = [];
  private currentProgram: WebGLProgram | null = null;
  private currentVao: WebGLVertexArrayObject | null = null;
  private currentTexture: WebGLTexture | null = null;
  private skySeed: number;
  private lastBuildMeshMs = 0;

  constructor(canvas: HTMLCanvasElement, options: RendererOptions = {}) {
    this.canvas = canvas;
    this.greedy = options.greedy ?? true;
    this.smoothLighting = options.smoothLighting ?? true;
    this.viewDistance = options.viewDistance ?? 8;
    this.skySeed = options.seed ?? 12345;
    this.sky = skyStateAt({
      dayFraction: options.dayFraction ?? 0.25,
      seed: this.skySeed,
      weather: options.weather ?? 'clear',
      dimension: options.dimension ?? 'overworld',
    });
    this.context = createGL2(canvas);
    this.gl = this.context.gl;
    const gl = this.gl;
    this.program = linkProgram(gl, VERTEX_SHADER, FRAGMENT_SHADER);
    this.viewProjectionLocation = uniform(gl, this.program, 'uViewProjection');
    this.atlasLocation = uniform(gl, this.program, 'uAtlas');
    this.alphaLocation = uniform(gl, this.program, 'uAlpha');
    this.fogColorLocation = uniform(gl, this.program, 'uFogColor');
    this.fogDensityLocation = uniform(gl, this.program, 'uFogDensity');
    this.cameraPosLocation = uniform(gl, this.program, 'uCameraPos');
    this.skyProgram = linkProgram(gl, SKY_VERTEX_SHADER, SKY_FRAGMENT_SHADER);
    const skyVao = gl.createVertexArray();
    if (!skyVao) throw new Error('无法创建天空 VAO');
    this.skyVao = skyVao;
    this.skyLocations = Object.fromEntries(
      [
        'uResolution', 'uForward', 'uRight', 'uUp', 'uTanHalfFov', 'uAspect',
        'uZenith', 'uHorizon', 'uSunDir', 'uMoonDir', 'uSunColor', 'uMoonColor',
        'uSunVisible', 'uMoonVisible', 'uStarsVisible', 'uStarSeed',
      ].map((name) => [name, uniform(gl, this.skyProgram, name)]),
    );
    this.debugProgram = linkProgram(gl, DEBUG_LINE_VERTEX_SHADER, DEBUG_LINE_FRAGMENT_SHADER);
    const debugVao = gl.createVertexArray();
    const debugVbo = gl.createBuffer();
    if (!debugVao || !debugVbo) throw new Error('无法创建调试线框 GPU 资源');
    this.debugVao = debugVao;
    this.debugVbo = debugVbo;
    this.debugColorLocation = uniform(gl, this.debugProgram, 'uColor');
    this.debugVpLocation = uniform(gl, this.debugProgram, 'uViewProjection');
    this.debugModeLocation = uniform(gl, this.program, 'uDebugMode');
    this.atlas = generateAtlas();
    const texture = gl.createTexture();
    if (!texture) throw new Error('无法创建图集纹理');
    this.atlasTexture = texture;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(
      gl.TEXTURE_2D, 0, gl.RGBA, this.atlas.width, this.atlas.height, 0,
      gl.RGBA, gl.UNSIGNED_BYTE, this.atlas.pixelData,
    );
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.BLEND);
    const debugInfo = gl.getExtension('WEBGL_debug_renderer_info');
    const rendererName = debugInfo
      ? gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL)
      : gl.getParameter(gl.RENDERER);
    this.rendererInfo = String(rendererName ?? 'unknown');
    this.glVersion = String(gl.getParameter(gl.VERSION) ?? 'unknown');
    this.context.check('init');
  }

  get errors(): number {
    return this.context.errors;
  }

  get glStats(): GLStats {
    return this.context.stats;
  }

  setSkyOptions(options: { dayFraction?: number; weather?: WeatherKind; dimension?: DimensionKind; seed?: number }): void {
    if (options.seed !== undefined) this.skySeed = options.seed;
    this.sky = skyStateAt({
      dayFraction: options.dayFraction ?? this.sky.dayFraction,
      seed: options.seed ?? this.skySeed,
      weather: options.weather ?? this.sky.weather,
      dimension: options.dimension ?? (this.sky.sunVisible || this.sky.moonVisible ? 'overworld' : 'overworld'),
    });
  }

  setWeather(weather: WeatherKind): void {
    this.sky = skyStateAt({
      dayFraction: this.sky.dayFraction,
      seed: this.skySeed,
      weather,
      dimension: this.sky.zenith.r < 0.05 ? 'end' : 'overworld',
    });
  }

  setViewDistance(distance: number): void {
    this.viewDistance = Math.max(1, Math.min(32, Math.floor(distance)));
  }

  setDebugMode(mode: unknown): DebugViewMode {
    const normalized = normalizeDebugMode(mode);
    this.debugMode = normalized;
    this.chunkBorders = normalized === 'chunk_borders';
    return normalized;
  }

  setChunkBorders(enabled: boolean): void {
    this.chunkBorders = enabled;
  }

  getDebugMode(): { mode: DebugViewMode; chunkBorders: boolean } {
    return { mode: this.debugMode, chunkBorders: this.chunkBorders };
  }

  setDayFraction(dayFraction: number): void {
    this.sky = skyStateAt({
      dayFraction,
      seed: this.skySeed,
      weather: this.sky.weather,
      dimension: this.sky.zenith.r < 0.05 ? 'end' : 'overworld',
    });
  }

  resize(cssWidth: number, cssHeight: number, dpr: number): void {
    const width = Math.max(1, Math.floor(cssWidth * dpr));
    const height = Math.max(1, Math.floor(cssHeight * dpr));
    this.canvas.width = width;
    this.canvas.height = height;
    this.gl.viewport(0, 0, width, height);
    this.camera.setViewport(width, height);
    this.stats.width = width;
    this.stats.height = height;
  }

  setGreedy(greedy: boolean): void {
    if (this.greedy === greedy) return;
    this.greedy = greedy;
    for (const source of this.chunkSources.values()) {
      this.markChunkDirty(source.cx, source.cz);
    }
  }

  addChunk(cx: number, cz: number, column: ChunkColumn, world: World): void {
    const key = `${cx},${cz}`;
    if (this.chunkSources.has(key)) this.removeChunk(cx, cz);
    this.chunkSources.set(key, { cx, cz, column, world });
    for (let si = 0; si < 24; si++) {
      const section: Section | null = column.sections[si];
      if (!section || section.nonAirCount === 0) continue;
      const taskKey = `${cx},${cz},${si}`;
      if (this.queued.has(taskKey)) continue;
      this.queued.add(taskKey);
      this.queue.push({ key: taskKey, cx, cz, sectionIndex: si, column, world });
    }
    this.stats.meshQueue = this.queue.length;
  }

  markChunkDirty(cx: number, cz: number, column?: ChunkColumn, world?: World): boolean {
    const key = `${cx},${cz}`;
    const source = this.chunkSources.get(key);
    const resolvedColumn = column ?? source?.column;
    const resolvedWorld = world ?? source?.world;
    if (!resolvedColumn || !resolvedWorld) return false;
    this.chunkSources.set(key, { cx, cz, column: resolvedColumn, world: resolvedWorld });
    for (let i = this.queue.length - 1; i >= 0; i--) {
      const task = this.queue[i]!;
      if (task.cx === cx && task.cz === cz) {
        this.queued.delete(task.key);
        this.queue.splice(i, 1);
      }
    }
    for (const record of [...this.sections.values()]) {
      if (record.cx === cx && record.cz === cz) this.deleteSectionRecord(record);
    }
    for (let si = 0; si < 24; si++) {
      const section: Section | null = resolvedColumn.sections[si];
      if (!section || section.nonAirCount === 0) continue;
      const taskKey = `${cx},${cz},${si}`;
      this.queued.add(taskKey);
      this.queue.push({ key: taskKey, cx, cz, sectionIndex: si, column: resolvedColumn, world: resolvedWorld });
    }
    this.queue.sort((a, b) => b.cx - a.cx || b.cz - a.cz || b.sectionIndex - a.sectionIndex);
    this.stats.meshQueue = this.queue.length;
    return true;
  }

  private deleteSectionRecord(record: SectionRecord): void {
    const gl = this.gl;
    gl.deleteVertexArray(record.vao);
    gl.deleteBuffer(record.vbo);
    gl.deleteBuffer(record.ibo);
    if (this.currentVao === record.vao) this.currentVao = null;
    this.sections.delete(record.key);
  }

  rebuildDirty(options: { maxSections?: number; budgetMs?: number } = {}): { built: number; remaining: number; lastMeshMs: number } {
    const maxSections = options.maxSections ?? 1;
    const budgetMs = options.budgetMs ?? 4;
    const start = performance.now();
    let built = 0;
    let meshMs = 0;
    while (this.queue.length > 0 && built < maxSections) {
      if (built > 0 && performance.now() - start >= budgetMs) break;
      const task = this.queue.shift()!;
      this.queued.delete(task.key);
      this.lastBuildMeshMs = 0;
      this.buildSectionTask(task);
      meshMs += this.lastBuildMeshMs;
      built++;
      if (limitsReached(built, maxSections, start, budgetMs)) break;
    }
    const totalMs = performance.now() - start;
    this.stats.meshQueue = this.queue.length;
    this.stats.lastMeshMs = meshMs;
    this.stats.lastUploadMs = Math.max(0, totalMs - meshMs);
    return { built, remaining: this.queue.length, lastMeshMs: meshMs };
  }

  private buildSectionTask(task: QueueTask): void {
    const { cx, cz, sectionIndex, column, world, key } = task;
    const previous = this.sections.get(key);
    if (previous) this.deleteSectionRecord(previous);
    const section: Section | null = column.sections[sectionIndex];
    if (!section || section.nonAirCount === 0) return;
    const originX = cx * 16;
    const originY = WORLD_MIN_Y + sectionIndex * 16;
    const originZ = cz * 16;
    const meshStart = performance.now();
    const mesh = meshSection(section, {
      atlas: this.atlas,
      greedy: this.greedy,
      smoothLighting: this.smoothLighting,
      getNeighborState: (lx, ly, lz) => {
        const wx = originX + lx;
        const wy = originY + ly;
        const wz = originZ + lz;
        return world.getBlockState(wx, wy, wz);
      },
      getNeighborSkyLight: (lx, ly, lz) => {
        const wx = originX + lx;
        const wy = originY + ly;
        const wz = originZ + lz;
        const neighbor = world.getChunk(floorDiv(wx, 16), floorDiv(wz, 16));
        if (!neighbor) return 0;
        return neighbor.getSkyLight(floorMod(wx, 16), wy, floorMod(wz, 16));
      },
      getNeighborBlockLight: (lx, ly, lz) => {
        const wx = originX + lx;
        const wy = originY + ly;
        const wz = originZ + lz;
        const neighbor = world.getChunk(floorDiv(wx, 16), floorDiv(wz, 16));
        if (!neighbor) return 0;
        return neighbor.getBlockLight(floorMod(wx, 16), wy, floorMod(wz, 16));
      },
    });
    this.lastBuildMeshMs = performance.now() - meshStart;
    const ranges = {
      opaque: { offsetBytes: 0, count: 0, quads: 0 },
      cutout: { offsetBytes: 0, count: 0, quads: 0 },
      semi: { offsetBytes: 0, count: 0, quads: 0 },
    } as Record<MeshChannel, ChannelRange>;
    let totalQuads = 0;
    let totalVertices = 0;
    let totalIndices = 0;
    for (const channel of CHANNELS) {
      const data = mesh.channels[channel];
      totalVertices += data.vertices;
      totalIndices += data.indices.length;
      totalQuads += data.quads;
    }
    if (totalVertices === 0) return;
    const vertexData = new Float32Array(totalVertices * VERTEX_FLOATS);
    const indexData = new Uint32Array(totalIndices);
    let vertexCursor = 0;
    let indexCursor = 0;
    for (const channel of CHANNELS) {
      const data = mesh.channels[channel];
      const baseVertex = vertexCursor;
      for (let vert = 0; vert < data.vertices; vert++) {
        const dst = (vertexCursor + vert) * VERTEX_FLOATS;
        const i = vert * 3;
        vertexData[dst] = data.positions[i]! + originX;
        vertexData[dst + 1] = data.positions[i + 1]! + originY;
        vertexData[dst + 2] = data.positions[i + 2]! + originZ;
        vertexData[dst + 3] = data.normals[i]!;
        vertexData[dst + 4] = data.normals[i + 1]!;
        vertexData[dst + 5] = data.normals[i + 2]!;
        vertexData[dst + 6] = data.tileUvs[vert * 2]!;
        vertexData[dst + 7] = data.tileUvs[vert * 2 + 1]!;
        vertexData[dst + 8] = data.tileRects[vert * 4]!;
        vertexData[dst + 9] = data.tileRects[vert * 4 + 1]!;
        vertexData[dst + 10] = data.tileRects[vert * 4 + 2]!;
        vertexData[dst + 11] = data.tileRects[vert * 4 + 3]!;
        vertexData[dst + 12] = data.lights[vert * 2]!;
        vertexData[dst + 13] = data.lights[vert * 2 + 1]!;
        vertexData[dst + 14] = data.ao[vert]! / 3;
      }
      const indexStart = indexCursor;
      for (let k = 0; k < data.indices.length; k++) indexData[indexCursor++] = data.indices[k]! + baseVertex;
      ranges[channel] = {
        offsetBytes: indexStart * 4,
        count: indexCursor - indexStart,
        quads: data.quads,
      };
      vertexCursor += data.vertices;
    }
    const vertices = vertexData;
    const indices = indexData;
    if (totalVertices === 0) return;
    const gl = this.gl;
    const vao = gl.createVertexArray();
    const vbo = gl.createBuffer();
    const ibo = gl.createBuffer();
    if (!vao || !vbo || !ibo) throw new Error('无法创建区块网格 GPU 资源');
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, VERTEX_STRIDE, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, VERTEX_STRIDE, 12);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 2, gl.FLOAT, false, VERTEX_STRIDE, 24);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 4, gl.FLOAT, false, VERTEX_STRIDE, 32);
    gl.enableVertexAttribArray(4);
    gl.vertexAttribPointer(4, 2, gl.FLOAT, false, VERTEX_STRIDE, 48);
    gl.enableVertexAttribArray(5);
    gl.vertexAttribPointer(5, 1, gl.FLOAT, false, VERTEX_STRIDE, 56);
    gl.bindVertexArray(null);
    this.sections.set(key, {
      key,
      cx,
      cz,
      sectionIndex,
      vao,
      vbo,
      ibo,
      ranges,
      quads: totalQuads,
      triangles: indices.length / 3,
      bbox: aabb(originX, originY, originZ, originX + 16, originY + 16, originZ + 16),
      center: [originX + 8, originY + 8, originZ + 8],
    });
  }

  removeChunk(cx: number, cz: number): void {
    const key = `${cx},${cz}`;
    for (let i = this.queue.length - 1; i >= 0; i--) {
      const task = this.queue[i]!;
      if (task.cx === cx && task.cz === cz) {
        this.queued.delete(task.key);
        this.queue.splice(i, 1);
      }
    }
    for (const record of [...this.sections.values()]) {
      if (record.cx === cx && record.cz === cz) this.deleteSectionRecord(record);
    }
    this.chunkSources.delete(key);
    this.stats.meshQueue = this.queue.length;
  }

  clearChunks(): void {
    for (const key of [...this.chunkSources.keys()]) {
      const comma = key.indexOf(',');
      this.removeChunk(Number(key.slice(0, comma)), Number(key.slice(comma + 1)));
    }
    this.queue.length = 0;
    this.queued.clear();
    for (const record of [...this.sections.values()]) this.deleteSectionRecord(record);
    this.stats.meshQueue = 0;
  }

  getMeshStats(): RendererMeshStats {
    const chunkKeys = new Set<string>();
    let quads = 0;
    let triangles = 0;
    for (const record of this.sections.values()) {
      chunkKeys.add(`${record.cx},${record.cz}`);
      quads += record.quads;
      triangles += record.triangles;
    }
    return {
      chunks: chunkKeys.size,
      sections: this.sections.size,
      quads,
      triangles,
      greedy: this.greedy,
    };
  }

  getPendingQueue(): string[] {
    return this.queue.map((task) => task.key);
  }

  getLoadedSectionKeys(): string[] {
    return [...this.sections.keys()];
  }

  private renderSky(): void {
    const gl = this.gl;
    const sky = this.sky;
    const forward = dirFromYawPitch(this.camera.yawDeg, this.camera.pitchDeg);
    const fLen = Math.hypot(forward.x, forward.y, forward.z) || 1;
    const fx = forward.x / fLen;
    const fy = forward.y / fLen;
    const fz = forward.z / fLen;
    let rx = -fz;
    let ry = 0;
    let rz = fx;
    const rLen = Math.hypot(rx, ry, rz) || 1;
    rx /= rLen;
    rz /= rLen;
    const ux = ry * fz - rz * fy;
    const uy = rz * fx - rx * fz;
    const uz = rx * fy - ry * fx;
    const tanHalfFov = Math.tan((this.camera.fovDeg * Math.PI) / 360);
    gl.useProgram(this.skyProgram);
    this.currentProgram = this.skyProgram;
    gl.bindVertexArray(this.skyVao);
    this.currentVao = this.skyVao;
    gl.uniform2f(this.skyLocations.uResolution!, this.canvas.width, this.canvas.height);
    gl.uniform3f(this.skyLocations.uForward!, fx, fy, fz);
    gl.uniform3f(this.skyLocations.uRight!, rx, 0, rz);
    gl.uniform3f(this.skyLocations.uUp!, ux, uy, uz);
    gl.uniform1f(this.skyLocations.uTanHalfFov!, tanHalfFov);
    gl.uniform1f(this.skyLocations.uAspect!, this.canvas.width / Math.max(1, this.canvas.height));
    gl.uniform3f(this.skyLocations.uZenith!, sky.zenith.r, sky.zenith.g, sky.zenith.b);
    gl.uniform3f(this.skyLocations.uHorizon!, sky.horizon.r, sky.horizon.g, sky.horizon.b);
    gl.uniform3f(this.skyLocations.uSunDir!, sky.sunDir[0], sky.sunDir[1], sky.sunDir[2]);
    gl.uniform3f(this.skyLocations.uMoonDir!, sky.moonDir[0], sky.moonDir[1], sky.moonDir[2]);
    gl.uniform3f(this.skyLocations.uSunColor!, sky.sunColor.r, sky.sunColor.g, sky.sunColor.b);
    gl.uniform3f(this.skyLocations.uMoonColor!, sky.moonColor.r, sky.moonColor.g, sky.moonColor.b);
    gl.uniform1f(this.skyLocations.uSunVisible!, sky.sunVisible ? 1 : 0);
    gl.uniform1f(this.skyLocations.uMoonVisible!, sky.moonVisible ? 1 : 0);
    gl.uniform1f(this.skyLocations.uStarsVisible!, sky.starsVisible ? 1 : 0);
    gl.uniform1ui(this.skyLocations.uStarSeed!, sky.starSeed >>> 0);
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.depthMask(true);
    gl.enable(gl.DEPTH_TEST);
    gl.bindVertexArray(null);
    this.currentVao = null;
    this.context.stats.drawCalls++;
    this.context.stats.triangles++;
  }

  render(): void {
    const gl = this.gl;
    this.camera.update();
    this.context.resetFrameStats();
    const stats = this.stats;
    stats.drawCalls = 0;
    stats.triangles = 0;
    stats.stateChanges = 0;
    stats.programs = 0;
    stats.textures = 0;
    stats.buffers = 0;
    stats.chunks = 0;
    stats.sections = 0;
    stats.quads = 0;
    stats.frustumCulled = 0;
    stats.distanceCulled = 0;
    stats.visibleSections = 0;
    stats.meshQueue = this.queue.length;
    const programsSeen = new Set<WebGLProgram>();
    const texturesSeen = new Set<WebGLTexture>();
    const buffersSeen = new Set<WebGLBuffer>();
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    const sky = this.sky;
    gl.clearColor(sky.horizon.r, sky.horizon.g, sky.horizon.b, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.BLEND);
    programsSeen.add(this.skyProgram);
    this.renderSky();
    this.currentProgram = this.program;
    gl.useProgram(this.program);
    programsSeen.add(this.program);
    gl.uniformMatrix4fv(this.viewProjectionLocation, false, new Float32Array(this.camera.viewProjection));
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.atlasTexture);
    this.currentTexture = this.atlasTexture;
    texturesSeen.add(this.atlasTexture);
    gl.uniform1i(this.atlasLocation, 0);
    gl.uniform1f(this.alphaLocation, 1);
    gl.uniform1i(this.debugModeLocation, this.debugMode === 'light' ? 1 : this.debugMode === 'normals' ? 2 : 0);
    gl.uniform3f(this.fogColorLocation, sky.fogColor.r, sky.fogColor.g, sky.fogColor.b);
    gl.uniform1f(this.fogDensityLocation, sky.fogDensity);
    gl.uniform3f(this.cameraPosLocation, this.camera.position.x, this.camera.position.y, this.camera.position.z);
    this.context.stats.stateChanges += 2;
    const visibleSections: SectionRecord[] = [];
    const visibleInfo: Array<{ key: string; center: [number, number, number]; minDistanceSq: number }> = [];
    const maxDistance = this.viewDistance * 16;
    const maxDistanceSq = maxDistance * maxDistance;
    const cam = this.camera.position;
    for (const record of this.sections.values()) {
      if (!frustumContainsAabb(this.camera.frustum, record.bbox)) {
        stats.frustumCulled++;
        continue;
      }
      const box = record.bbox;
      const dx = cam.x < box.min.x ? box.min.x - cam.x : cam.x > box.max.x ? cam.x - box.max.x : 0;
      const dy = cam.y < box.min.y ? box.min.y - cam.y : cam.y > box.max.y ? cam.y - box.max.y : 0;
      const dz = cam.z < box.min.z ? box.min.z - cam.z : cam.z > box.max.z ? cam.z - box.max.z : 0;
      const minDistanceSq = dx * dx + dy * dy + dz * dz;
      if (minDistanceSq > maxDistanceSq) {
        stats.distanceCulled++;
        continue;
      }
      visibleSections.push(record);
      visibleInfo.push({ key: record.key, center: record.center, minDistanceSq });
    }
    this.lastVisibleSections = visibleInfo;
    stats.visibleSections = visibleSections.length;
    const drawRecord = (record: SectionRecord, channel: MeshChannel): void => {
      const range = record.ranges[channel];
      if (range.count === 0) return;
      if (this.currentVao !== record.vao) {
        gl.bindVertexArray(record.vao);
        this.currentVao = record.vao;
        this.context.stats.stateChanges++;
      }
      buffersSeen.add(record.vbo);
      buffersSeen.add(record.ibo);
      gl.drawElements(gl.TRIANGLES, range.count, gl.UNSIGNED_INT, range.offsetBytes);
      this.context.stats.drawCalls++;
      this.context.stats.triangles += range.count / 3;
      stats.quads += range.quads;
    };
    for (const record of visibleSections) {
      drawRecord(record, 'opaque');
      drawRecord(record, 'cutout');
      stats.chunks++;
      stats.sections++;
    }
    const camera = this.camera.position;
    const semiEntries = visibleSections
      .filter((record) => record.ranges.semi.count > 0)
      .map((record) => {
        const dx = record.center[0] - camera.x;
        const dy = record.center[1] - camera.y;
        const dz = record.center[2] - camera.z;
        return { key: record.key, distanceSq: dx * dx + dy * dy + dz * dz };
      });
    const sortedSemi = sortSemiFarthestFirst(semiEntries);
    this.lastSemiOrder = sortedSemi;
    const semiRecordMap = new Map(visibleSections.map((record) => [record.key, record]));
    gl.uniform1f(this.alphaLocation, SEMI_ALPHA);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    for (const entry of sortedSemi) {
      const record = semiRecordMap.get(entry.key);
      if (record) drawRecord(record, 'semi');
    }
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    if (this.debugMode === 'wireframe' || this.chunkBorders) {
      const linePositions: number[] = [];
      if (this.debugMode === 'wireframe') {
        for (const record of visibleSections) {
          const box = buildBoxWireframe(record.bbox);
          for (let i = 0; i < box.length; i++) linePositions.push(box[i]!);
        }
      }
      if (this.chunkBorders) {
        const chunkBoxes = new Map<string, { minX: number; maxX: number; minZ: number; maxZ: number; minY: number; maxY: number }>();
        for (const record of visibleSections) {
          const key = `${record.cx},${record.cz}`;
          const existing = chunkBoxes.get(key);
          const minX = record.cx * 16;
          const maxX = minX + 16;
          const minZ = record.cz * 16;
          const maxZ = minZ + 16;
          if (existing) {
            existing.minY = Math.min(existing.minY, record.bbox.min.y);
            existing.maxY = Math.max(existing.maxY, record.bbox.max.y);
          } else {
            chunkBoxes.set(key, { minX, maxX, minZ, maxZ, minY: record.bbox.min.y, maxY: record.bbox.max.y });
          }
        }
        for (const box of chunkBoxes.values()) {
          const wire = buildBoxWireframe(aabb(box.minX, box.minY, box.minZ, box.maxX, box.maxY, box.maxZ));
          for (let i = 0; i < wire.length; i++) linePositions.push(wire[i]!);
        }
      }
      if (linePositions.length > 0) {
        gl.useProgram(this.debugProgram);
        this.currentProgram = this.debugProgram;
        programsSeen.add(this.debugProgram);
        gl.uniformMatrix4fv(this.debugVpLocation, false, new Float32Array(this.camera.viewProjection));
        gl.uniform3f(this.debugColorLocation, this.debugMode === 'wireframe' ? 0.15 : 1.0, this.debugMode === 'wireframe' ? 1.0 : 0.55, this.debugMode === 'wireframe' ? 1.0 : 0.1);
        gl.bindVertexArray(this.debugVao);
        this.currentVao = this.debugVao;
        gl.bindBuffer(gl.ARRAY_BUFFER, this.debugVbo);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(linePositions), gl.DYNAMIC_DRAW);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 12, 0);
        buffersSeen.add(this.debugVbo);
        gl.disable(gl.DEPTH_TEST);
        gl.drawArrays(gl.LINES, 0, linePositions.length / 3);
        gl.enable(gl.DEPTH_TEST);
        this.context.stats.drawCalls++;
      }
    }
    gl.bindVertexArray(null);
    this.currentVao = null;
    this.context.stats.programs = programsSeen.size;
    this.context.stats.textures = texturesSeen.size;
    this.context.stats.buffers = buffersSeen.size;
    stats.drawCalls = this.context.stats.drawCalls;
    stats.triangles = this.context.stats.triangles;
    stats.stateChanges = this.context.stats.stateChanges;
    stats.programs = this.context.stats.programs;
    stats.textures = this.context.stats.textures;
    stats.buffers = this.context.stats.buffers;
    this.context.check('render');
  }

  recordFrame(frameMs: number, dtMs: number): void {
    this.stats.frames++;
    this.stats.frameMs = frameMs;
    if (Number.isFinite(dtMs) && dtMs > 0) {
      this.deltaSamples.push(dtMs);
      if (this.deltaSamples.length > 60) this.deltaSamples.shift();
      const total = this.deltaSamples.reduce((sum, value) => sum + value, 0);
      this.stats.fps = (1000 * this.deltaSamples.length) / total;
    }
    this.frameSamples.push(frameMs);
    if (this.frameSamples.length > 240) this.frameSamples.shift();
    const sorted = [...this.frameSamples].sort((a, b) => a - b);
    const index = Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95));
    this.stats.p95Ms = sorted[index] ?? 0;
  }

  readCenterPixel(): [number, number, number, number] {
    const gl = this.gl;
    const pixel = new Uint8Array(4);
    const x = Math.floor(this.canvas.width / 2);
    const y = Math.floor(this.canvas.height / 2);
    gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
    return [pixel[0] ?? 0, pixel[1] ?? 0, pixel[2] ?? 0, pixel[3] ?? 0];
  }

  centerHex(): string {
    const [r, g, b] = this.readCenterPixel();
    return `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
  }
}

function limitsReached(built: number, maxSections: number, start: number, budgetMs: number): boolean {
  return built >= maxSections || performance.now() - start >= budgetMs;
}
