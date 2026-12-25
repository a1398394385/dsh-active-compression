// WebGL2 渲染器：天空/雾/三通道裁剪与半透明排序、地形 section 资源、视锥/距离剔除与统计。

import { WORLD_HEIGHT, WORLD_MIN_Y } from '@mc/core';
import { createAABB } from '@mc/math';
import { getDefaultAtlas, type TextureAtlas } from './atlas';
import { Camera } from './camera';
import { buildWireframeLines, debugModeIndex, parseDebugMode, type DebugMode } from './debug';
import { inFrustum, withinViewDistance } from './culling';
import { LAVA_ANIMATION, WATER_ANIMATION, fluidUvOffset } from './fluid';
import { check, createContext, GLErrorTracker, GLStatsCounter, linkProgram } from './gl';
import { MESH_VERTEX_FLOATS, type MeshData, type SectionMesh } from './mesher';
import { DAY_TICKS, NOON_TICKS, fogState, skyState, skyBrightness, type RGB, type SkyDimension, type SkyState, type WeatherState } from './sky';

const VERTEX_SHADER = `#version 300 es
in vec3 aPosition;
in vec3 aNormal;
in vec2 aUv;
in float aTile;
in vec3 aLight;
uniform mat4 uViewProj;
uniform float uWaterTile;
uniform float uLavaTile;
uniform float uWaterOffset;
uniform float uLavaOffset;
out vec2 vTileUv;
flat out float vTile;
out vec3 vNormal;
out vec3 vLight;
out vec3 vWorldPos;
void main() {
  vec2 uv = aUv;
  if (aTile == uWaterTile) uv.x += uWaterOffset;
  else if (aTile == uLavaTile) uv.x += uLavaOffset;
  vTileUv = uv;
  vTile = aTile;
  vNormal = aNormal;
  vLight = aLight;
  vWorldPos = aPosition;
  gl_Position = uViewProj * vec4(aPosition, 1.0);
}
`;

// 图集采样在片元中做 fract() 平铺；uMode 0=不透明 1=alpha-test 裁剪 2=半透明混合。
const FRAGMENT_SHADER = `#version 300 es
precision highp float;
in vec2 vTileUv;
flat in float vTile;
in vec3 vNormal;
in vec3 vLight;
in vec3 vWorldPos;
uniform sampler2D uAtlas;
uniform float uAtlasSize;
uniform float uTileSize;
uniform float uPadding;
uniform float uCellSize;
uniform float uCols;
uniform int uMode;
uniform int uDebugMode;
uniform float uAlpha;
uniform float uGlassTile;
uniform vec3 uCameraPos;
uniform vec3 uFogColor;
uniform float uFogStart;
uniform float uFogEnd;
out vec4 outColor;
void main() {
  float col = mod(vTile, uCols);
  float row = floor(vTile / uCols);
  float originX = uPadding * 2.0 + col * uCellSize;
  float originY = uPadding * 2.0 + row * uCellSize;
  vec2 local = fract(vTileUv);
  vec2 pixel = vec2(0.5) + local * (uTileSize - 1.0);
  vec2 uv = (vec2(originX, originY) + pixel) / uAtlasSize;
  vec4 tex = texture(uAtlas, uv);
  if (uMode == 1 && tex.a < 0.1) discard;
  float brightness = 0.62 + 0.38 * clamp(vLight.x, 0.0, 1.0);
  float block = 0.88 + 0.12 * clamp(vLight.y, 0.0, 1.0);
  float ao = 0.5 + 0.5 * clamp(vLight.z, 0.0, 1.0);
  float faceShade = 0.78 + 0.22 * abs(vNormal.y) + 0.1 * vNormal.x;
  vec3 color = tex.rgb * brightness * block * ao * faceShade;
  if (uDebugMode == 1) {
    color = vec3(vLight.x, vLight.y, 0.25 + 0.75 * vLight.z);
  } else if (uDebugMode == 2) {
    color = vNormal * 0.5 + 0.5;
  } else if (uDebugMode == 3) {
    vec3 cell = abs(fract(vWorldPos) - 0.5);
    float edge = step(0.46, max(cell.x, max(cell.y, cell.z)));
    color = mix(vec3(0.04, 0.06, 0.08), vec3(0.15, 0.95, 0.95), edge);
  }
  float dist = length(vWorldPos - uCameraPos);
  float fog = clamp((dist - uFogStart) / max(uFogEnd - uFogStart, 0.001), 0.0, 1.0);
  fog = fog * fog * (3.0 - 2.0 * fog);
  color = mix(color, uFogColor, fog);
  float alpha = 1.0;
  if (uMode == 2) alpha = abs(vTile - uGlassTile) < 0.5 ? 0.35 : uAlpha;
  outColor = vec4(color, alpha);
}
`;

const SKY_VERTEX_SHADER = `#version 300 es
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.9999, 1.0);
}
`;

const SKY_FRAGMENT_SHADER = `#version 300 es
precision highp float;
uniform vec2 uResolution;
uniform vec3 uRight;
uniform vec3 uUp;
uniform vec3 uForward;
uniform float uTanHalfFov;
uniform float uAspect;
uniform vec3 uZenith;
uniform vec3 uHorizon;
uniform vec3 uFogColor;
uniform vec3 uSunDir;
uniform vec3 uMoonDir;
uniform float uSunVisible;
uniform float uMoonVisible;
uniform float uStarVisibility;
uniform float uSunriseStrength;
uniform float uRain;
out vec4 outColor;
float hash31(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}
void main() {
  vec2 ndc = (gl_FragCoord.xy / uResolution) * 2.0 - 1.0;
  vec3 dir = normalize(uForward + uRight * (ndc.x * uAspect * uTanHalfFov) + uUp * (ndc.y * uTanHalfFov));
  float y = clamp(dir.y, -1.0, 1.0);
  float grad = smoothstep(-0.03, 0.62, y);
  vec3 color = mix(uHorizon, uZenith, grad);
  if (y < 0.0) color = mix(uHorizon, uFogColor * 0.72, clamp(-y * 2.5, 0.0, 1.0));
  float sunDot = max(dot(dir, uSunDir), 0.0);
  float warm = uSunriseStrength * (1.0 - smoothstep(0.0, 0.45, abs(y)));
  color += vec3(1.0, 0.42, 0.18) * warm * 0.28 * pow(sunDot, 4.0);
  color += vec3(1.0, 0.82, 0.45) * pow(sunDot, 48.0) * (0.18 + 0.25 * uSunVisible);
  float sunDisc = smoothstep(0.9990, 0.9996, dot(dir, uSunDir));
  color = mix(color, vec3(1.0, 0.92, 0.65), sunDisc * uSunVisible);
  float moonDot = dot(dir, uMoonDir);
  float moonDisc = smoothstep(0.9989, 0.9995, moonDot);
  color = mix(color, vec3(0.86, 0.91, 1.0), moonDisc * uMoonVisible);
  color += vec3(0.45, 0.55, 0.8) * pow(max(moonDot, 0.0), 120.0) * 0.2 * uMoonVisible;
  vec3 cell = floor(dir * 260.0);
  float star = step(0.9965, hash31(cell));
  float starFade = uStarVisibility * smoothstep(-0.02, 0.12, y);
  color += vec3(0.85, 0.9, 1.0) * star * starFade * (0.55 + 0.45 * hash31(cell + 7.0));
  color = mix(color, vec3(0.3, 0.33, 0.37), uRain * 0.25);
  outColor = vec4(clamp(color, 0.0, 1.0), 1.0);
}
`;

const LINE_VERTEX_SHADER = `#version 300 es
in vec3 aPosition;
uniform mat4 uViewProj;
uniform vec3 uBoxMin;
uniform vec3 uBoxSize;
void main() {
  vec3 world = uBoxMin + aPosition * uBoxSize;
  gl_Position = uViewProj * vec4(world, 1.0);
}
`;

const LINE_FRAGMENT_SHADER = `#version 300 es
precision mediump float;
uniform vec4 uColor;
out vec4 outColor;
void main() { outColor = uColor; }
`;

export interface RendererStats {
  fps: number; frameMs: number; p95Ms: number;
  drawCalls: number; triangles: number; stateChanges: number;
  programs: number; textures: number; buffers: number;
  quads: number; chunks: number; sections: number; gpuSections: number;
  culledByFrustum: number; culledByDistance: number;
  meshQueue: number; lastMeshMs: number;
  errors: number; frames: number; width: number; height: number;
}

export interface RendererCamera {
  x: number; y: number; z: number;
  targetX: number; targetY: number; targetZ: number;
  fov: number;
}

export interface TerrainBounds { minX: number; minY: number; minZ: number; maxX: number; maxY: number; maxZ: number; }

export interface TerrainSectionUpload {
  key: string; cx: number; cz: number; sectionIndex: number; mesh: SectionMesh; bounds: TerrainBounds;
}

type Vec3 = [number, number, number];

function normalizeVec(v: Vec3): Vec3 {
  const length = Math.hypot(v[0], v[1], v[2]);
  return length > 1e-6 ? [v[0] / length, v[1] / length, v[2] / length] : [0, 0, 1];
}
function crossVec(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
function rgbTuple(color: RGB): Vec3 { return [color[0], color[1], color[2]]; }

interface DemoTile { data: Float32Array; quads: number; bounds: TerrainBounds; }

function pushQuad(out: number[], a: Vec3, b: Vec3, c: Vec3, d: Vec3, normal: Vec3, tile: number, light: Vec3): number {
  const corners: Array<[Vec3, [number, number]]> = [[a, [0, 1]], [b, [1, 1]], [c, [1, 0]], [d, [0, 0]]];
  const order = [0, 1, 2, 0, 2, 3];
  for (const index of order) {
    const [position, uv] = corners[index]!;
    out.push(position[0], position[1], position[2], normal[0], normal[1], normal[2], uv[0], uv[1], tile, light[0], light[1], light[2]);
  }
  return 1;
}

function buildDemoTiles(atlas: TextureAtlas): DemoTile[] {
  const tiles: DemoTile[] = [];
  const grassTile = atlas.tileIndex.grass_block_top ?? atlas.tileIndex.stone ?? 0;
  const dirtTile = atlas.tileIndex.dirt ?? grassTile;
  const stoneTile = atlas.tileIndex.stone ?? grassTile;
  const goldTile = atlas.tileIndex.gold_block ?? stoneTile;
  const light: Vec3 = [1, 0, 1];
  for (let x = -2; x <= 2; x++) {
    for (let z = -2; z <= 2; z++) {
      const out: number[] = [];
      let quads = 0; let maxY = 1;
      const x0 = x - 0.5; const x1 = x + 0.5; const y0 = 0; const y1 = 1; const z0 = z - 0.5; const z1 = z + 0.5;
      quads += pushQuad(out, [x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [0, 1, 0], grassTile, light);
      quads += pushQuad(out, [x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], [0, -1, 0], dirtTile, light);
      quads += pushQuad(out, [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1], grassTile, light);
      quads += pushQuad(out, [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [x1, y0, z0], [0, 0, -1], grassTile, light);
      quads += pushQuad(out, [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1], [1, 0, 0], dirtTile, light);
      quads += pushQuad(out, [x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [-1, 0, 0], dirtTile, light);
      if (x >= 0 && x <= 1 && z >= 0 && z <= 1 && (x + z) % 2 === 0) {
        const ty1 = 2; maxY = 2;
        quads += pushQuad(out, [x0, ty1, z0], [x0, ty1, z1], [x1, ty1, z1], [x1, ty1, z0], [0, 1, 0], stoneTile, light);
        quads += pushQuad(out, [x0, 1, z1], [x1, 1, z1], [x1, ty1, z1], [x0, ty1, z1], [0, 0, 1], stoneTile, light);
        quads += pushQuad(out, [x0, 1, z0], [x0, ty1, z0], [x1, ty1, z0], [x1, 1, z0], [0, 0, -1], stoneTile, light);
        quads += pushQuad(out, [x1, 1, z0], [x1, ty1, z0], [x1, ty1, z1], [x1, 1, z1], [1, 0, 0], stoneTile, light);
        quads += pushQuad(out, [x0, 1, z0], [x0, 1, z1], [x0, ty1, z1], [x0, ty1, z0], [-1, 0, 0], stoneTile, light);
      }
      if (x === 1 && z === 1) {
        maxY = 3;
        quads += pushQuad(out, [x0, 3, z0], [x0, 3, z1], [x1, 3, z1], [x1, 3, z0], [0, 1, 0], goldTile, light);
        quads += pushQuad(out, [x0, 2, z1], [x1, 2, z1], [x1, 3, z1], [x0, 3, z1], [0, 0, 1], goldTile, light);
        quads += pushQuad(out, [x0, 2, z0], [x0, 3, z0], [x1, 3, z0], [x1, 2, z0], [0, 0, -1], goldTile, light);
        quads += pushQuad(out, [x1, 2, z0], [x1, 3, z0], [x1, 3, z1], [x1, 2, z1], [1, 0, 0], goldTile, light);
        quads += pushQuad(out, [x0, 2, z0], [x0, 2, z1], [x0, 3, z1], [x0, 3, z0], [-1, 0, 0], goldTile, light);
      }
      tiles.push({ data: new Float32Array(out), quads, bounds: { minX: x0, minY: 0, minZ: z0, maxX: x1, maxY, maxZ: z1 } });
    }
  }
  return tiles;
}

interface TileResource { vao: WebGLVertexArrayObject; buffer: WebGLBuffer; bounds: TerrainBounds; quads: number; vertexCount: number; }
interface ChannelResource { vao: WebGLVertexArrayObject; vbo: WebGLBuffer; ebo: WebGLBuffer; indexCount: number; quads: number; }
interface TerrainResource {
  key: string; cx: number; cz: number; sectionIndex: number;
  bounds: TerrainBounds; centerX: number; centerY: number; centerZ: number;
  channels: [ChannelResource | null, ChannelResource | null, ChannelResource | null];
  quads: number;
}

export class Renderer {
  readonly gl: WebGL2RenderingContext;
  readonly glErrors = new GLErrorTracker();
  readonly glStats = new GLStatsCounter();
  readonly stats: RendererStats = {
    fps: 0, frameMs: 0, p95Ms: 0, drawCalls: 0, triangles: 0, stateChanges: 0, programs: 0, textures: 0, buffers: 0,
    quads: 0, chunks: 0, sections: 0, gpuSections: 0, culledByFrustum: 0, culledByDistance: 0, meshQueue: 0, lastMeshMs: 0,
    errors: 0, frames: 0, width: 0, height: 0,
  };
  readonly camera: RendererCamera = { x: 6, y: 7, z: 10, targetX: 0, targetY: 1, targetZ: 0, fov: 70 };
  readonly glVersion: string;
  readonly atlas: TextureAtlas;
  readonly cameraController = new Camera();
  readonly terrainMode: boolean;
  private readonly program: WebGLProgram;
  private readonly skyProgram: WebGLProgram;
  private readonly lineProgram: WebGLProgram;
  private readonly texture: WebGLTexture;
  private readonly skyVao: WebGLVertexArrayObject;
  private readonly lineVao: WebGLVertexArrayObject;
  private readonly lineVbo: WebGLBuffer;
  private readonly lineUniforms: Record<string, WebGLUniformLocation | null>;
  private readonly tiles: TileResource[] = [];
  private readonly terrain = new Map<string, TerrainResource>();
  private terrainBufferCount = 0;
  private readonly uViewProj: WebGLUniformLocation | null;
  private readonly uniforms: Record<string, WebGLUniformLocation | null>;
  private readonly skyUniforms: Record<string, WebGLUniformLocation | null>;
  private debugMode: DebugMode = 'off';
  private chunkBordersEnabled = false;
  private visibleChunkCoords: Array<[number, number]> = [];
  private readonly frameSamples: number[] = [];
  private lastFrameTime = 0;
  private boundProgram: WebGLProgram | null = null;
  private boundTexture: WebGLTexture | null = null;
  private boundVao: WebGLVertexArrayObject | null = null;
  private orientationMode = false;
  private yaw = 0;
  private pitch = 0;
  private timeOverride: number | null = null;
  private viewDistanceChunks = 8;
  private timeOfDay = NOON_TICKS;
  private weather: Required<WeatherState> = { rain: 0, thunder: 0 };
  private skyDimension: SkyDimension = 'overworld';
  private skySeed = 20261225;

  constructor(canvas: HTMLCanvasElement, options: { demo?: boolean } = {}) {
    this.gl = createContext(canvas);
    const gl = this.gl;
    this.glVersion = String(gl.getParameter(gl.VERSION));
    this.atlas = getDefaultAtlas();
    this.program = linkProgram(gl, this.glErrors, VERTEX_SHADER, FRAGMENT_SHADER, 'voxel-atlas');
    this.skyProgram = linkProgram(gl, this.glErrors, SKY_VERTEX_SHADER, SKY_FRAGMENT_SHADER, 'sky');
    this.lineProgram = linkProgram(gl, this.glErrors, LINE_VERTEX_SHADER, LINE_FRAGMENT_SHADER, 'debug-lines');
    this.terrainMode = options.demo === false;
    this.stats.chunks = this.terrainMode ? 0 : 25;
    this.stats.sections = this.terrainMode ? 0 : 25;
    this.uViewProj = gl.getUniformLocation(this.program, 'uViewProj');
    this.uniforms = {
      uAtlasSize: gl.getUniformLocation(this.program, 'uAtlasSize'),
      uTileSize: gl.getUniformLocation(this.program, 'uTileSize'),
      uPadding: gl.getUniformLocation(this.program, 'uPadding'),
      uCellSize: gl.getUniformLocation(this.program, 'uCellSize'),
      uCols: gl.getUniformLocation(this.program, 'uCols'),
      uAtlas: gl.getUniformLocation(this.program, 'uAtlas'),
      uMode: gl.getUniformLocation(this.program, 'uMode'),
      uAlpha: gl.getUniformLocation(this.program, 'uAlpha'),
      uGlassTile: gl.getUniformLocation(this.program, 'uGlassTile'),
      uWaterTile: gl.getUniformLocation(this.program, 'uWaterTile'),
      uLavaTile: gl.getUniformLocation(this.program, 'uLavaTile'),
      uWaterOffset: gl.getUniformLocation(this.program, 'uWaterOffset'),
      uLavaOffset: gl.getUniformLocation(this.program, 'uLavaOffset'),
      uCameraPos: gl.getUniformLocation(this.program, 'uCameraPos'),
      uFogColor: gl.getUniformLocation(this.program, 'uFogColor'),
      uFogStart: gl.getUniformLocation(this.program, 'uFogStart'),
      uFogEnd: gl.getUniformLocation(this.program, 'uFogEnd'),
      uDebugMode: gl.getUniformLocation(this.program, 'uDebugMode'),
    };
    this.skyUniforms = {
      uResolution: gl.getUniformLocation(this.skyProgram, 'uResolution'),
      uRight: gl.getUniformLocation(this.skyProgram, 'uRight'),
      uUp: gl.getUniformLocation(this.skyProgram, 'uUp'),
      uForward: gl.getUniformLocation(this.skyProgram, 'uForward'),
      uTanHalfFov: gl.getUniformLocation(this.skyProgram, 'uTanHalfFov'),
      uAspect: gl.getUniformLocation(this.skyProgram, 'uAspect'),
      uZenith: gl.getUniformLocation(this.skyProgram, 'uZenith'),
      uHorizon: gl.getUniformLocation(this.skyProgram, 'uHorizon'),
      uFogColor: gl.getUniformLocation(this.skyProgram, 'uFogColor'),
      uSunDir: gl.getUniformLocation(this.skyProgram, 'uSunDir'),
      uMoonDir: gl.getUniformLocation(this.skyProgram, 'uMoonDir'),
      uSunVisible: gl.getUniformLocation(this.skyProgram, 'uSunVisible'),
      uMoonVisible: gl.getUniformLocation(this.skyProgram, 'uMoonVisible'),
      uStarVisibility: gl.getUniformLocation(this.skyProgram, 'uStarVisibility'),
      uSunriseStrength: gl.getUniformLocation(this.skyProgram, 'uSunriseStrength'),
      uRain: gl.getUniformLocation(this.skyProgram, 'uRain'),
    };
    const skyVao = gl.createVertexArray();
    if (!skyVao) throw new Error('天空 VAO 创建失败');
    this.skyVao = skyVao;
    const lineVao = gl.createVertexArray();
    const lineVbo = gl.createBuffer();
    if (!lineVao || !lineVbo) throw new Error('线框 VAO/VBO 创建失败');
    this.lineVao = lineVao; this.lineVbo = lineVbo;
    const unitBox = buildWireframeLines({ minX: 0, minY: 0, minZ: 0, maxX: 1, maxY: 1, maxZ: 1 });
    gl.bindVertexArray(lineVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, lineVbo);
    gl.bufferData(gl.ARRAY_BUFFER, unitBox, gl.STATIC_DRAW);
    const linePosLoc = gl.getAttribLocation(this.lineProgram, 'aPosition');
    gl.enableVertexAttribArray(linePosLoc);
    gl.vertexAttribPointer(linePosLoc, 3, gl.FLOAT, false, 12, 0);
    gl.bindVertexArray(null);
    this.lineUniforms = {
      uViewProj: gl.getUniformLocation(this.lineProgram, 'uViewProj'),
      uBoxMin: gl.getUniformLocation(this.lineProgram, 'uBoxMin'),
      uBoxSize: gl.getUniformLocation(this.lineProgram, 'uBoxSize'),
      uColor: gl.getUniformLocation(this.lineProgram, 'uColor'),
    };
    if (!this.terrainMode) {
      const demoTiles = buildDemoTiles(this.atlas);
      for (const tile of demoTiles) {
        const vao = gl.createVertexArray();
        const buffer = gl.createBuffer();
        if (!vao || !buffer) throw new Error('VAO/VBO 创建失败');
        gl.bindVertexArray(vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        gl.bufferData(gl.ARRAY_BUFFER, tile.data, gl.STATIC_DRAW);
        this.configureVertexAttributes(vao);
        gl.bindVertexArray(null);
        this.tiles.push({ vao, buffer, bounds: tile.bounds, quads: tile.quads, vertexCount: tile.data.length / MESH_VERTEX_FLOATS });
      }
    }
    const texture = gl.createTexture();
    if (!texture) throw new Error('图集纹理创建失败');
    this.texture = texture;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, this.atlas.size, this.atlas.size, 0, gl.RGBA, gl.UNSIGNED_BYTE, this.atlas.data);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    check(gl, this.glErrors, 'init');
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.BACK);
    gl.clearColor(0.53, 0.72, 0.92, 1);
  }

  private configureVertexAttributes(vao: WebGLVertexArrayObject): void {
    const gl = this.gl;
    gl.bindVertexArray(vao);
    const stride = MESH_VERTEX_FLOATS * 4;
    const attributes: Array<[string, number, number]> = [
      ['aPosition', 3, 0], ['aNormal', 3, 3], ['aUv', 2, 6], ['aTile', 1, 8], ['aLight', 3, 9],
    ];
    for (const [name, size, offset] of attributes) {
      const location = gl.getAttribLocation(this.program, name);
      gl.enableVertexAttribArray(location);
      gl.vertexAttribPointer(location, size, gl.FLOAT, false, stride, offset * 4);
    }
  }

  private createChannelResource(data: MeshData): ChannelResource | null {
    if (data.vertexCount === 0 || data.indices.length === 0) return null;
    const gl = this.gl;
    const vao = gl.createVertexArray();
    const vbo = gl.createBuffer();
    const ebo = gl.createBuffer();
    if (!vao || !vbo || !ebo) throw new Error('地形网格 GPU 资源创建失败');
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, data.vertices, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ebo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, data.indices, gl.STATIC_DRAW);
    this.configureVertexAttributes(vao);
    gl.bindVertexArray(null);
    this.terrainBufferCount += 2;
    return { vao, vbo, ebo, indexCount: data.indices.length, quads: data.quads };
  }

  private deleteChannelResource(resource: ChannelResource | null): void {
    if (!resource) return;
    const gl = this.gl;
    gl.deleteVertexArray(resource.vao);
    gl.deleteBuffer(resource.vbo);
    gl.deleteBuffer(resource.ebo);
    this.terrainBufferCount -= 2;
  }

  setTerrainSection(upload: TerrainSectionUpload): void {
    this.removeTerrainSection(upload.key);
    const { mesh } = upload;
    const channels: [ChannelResource | null, ChannelResource | null, ChannelResource | null] = [
      this.createChannelResource(mesh.opaque),
      this.createChannelResource(mesh.alpha),
      this.createChannelResource(mesh.semi),
    ];
    const bounds = upload.bounds;
    this.terrain.set(upload.key, {
      key: upload.key, cx: upload.cx, cz: upload.cz, sectionIndex: upload.sectionIndex, bounds,
      centerX: (bounds.minX + bounds.maxX) / 2, centerY: (bounds.minY + bounds.maxY) / 2, centerZ: (bounds.minZ + bounds.maxZ) / 2,
      channels, quads: mesh.quads,
    });
    this.stats.gpuSections = this.terrain.size;
  }

  removeTerrainSection(key: string): void {
    const existing = this.terrain.get(key);
    if (!existing) return;
    for (const channel of existing.channels) this.deleteChannelResource(channel);
    this.terrain.delete(key);
    this.stats.gpuSections = this.terrain.size;
  }

  removeChunk(cx: number, cz: number): number {
    const prefix = `${cx},${cz}#`;
    let removed = 0;
    for (const key of [...this.terrain.keys()]) {
      if (!key.startsWith(prefix)) continue;
      this.removeTerrainSection(key);
      removed++;
    }
    this.stats.gpuSections = this.terrain.size;
    return removed;
  }

  clearTerrain(): void { for (const key of [...this.terrain.keys()]) this.removeTerrainSection(key); }
  terrainSectionCount(): number { return this.terrain.size; }
  terrainQuadTotals(): { opaque: number; alpha: number; semi: number; total: number } {
    let opaque = 0; let alpha = 0; let semi = 0;
    for (const section of this.terrain.values()) {
      opaque += section.channels[0]?.quads ?? 0; alpha += section.channels[1]?.quads ?? 0; semi += section.channels[2]?.quads ?? 0;
    }
    return { opaque, alpha, semi, total: opaque + alpha + semi };
  }

  setAnimationTime(ms: number | null): void { this.timeOverride = ms; }
  setDebugMode(mode: unknown): void { this.debugMode = parseDebugMode(mode); }
  debugModeValue(): DebugMode { return this.debugMode; }
  setChunkBorders(enabled: boolean): void { this.chunkBordersEnabled = !!enabled; }
  chunkBorders(): boolean { return this.chunkBordersEnabled; }
  setViewDistance(chunks: number): void { this.viewDistanceChunks = Math.max(1, Math.floor(chunks)); }
  viewDistance(): number { return this.viewDistanceChunks; }
  setTimeOfDay(ticks: number): void { this.timeOfDay = ((ticks % DAY_TICKS) + DAY_TICKS) % DAY_TICKS; }
  setWeather(rain: number, thunder = 0): void { this.weather = { rain: Math.max(0, Math.min(1, rain)), thunder: Math.max(0, Math.min(1, thunder)) }; }
  setSkySeed(seed: number): void { this.skySeed = seed; }
  skySeedValue(): number { return this.skySeed; }
  setSkyDimension(dimension: SkyDimension): void { this.skyDimension = dimension; }
  skyInfo(): { sky: SkyState; fog: ReturnType<typeof fogState>; brightness: number } {
    const sky = skyState(this.timeOfDay, this.weather, this.skyDimension);
    return { sky, fog: fogState(this.timeOfDay, this.viewDistanceChunks, this.weather), brightness: skyBrightness(sky.colors) };
  }

  resize(width: number, height: number): void {
    const canvas = this.gl.canvas as HTMLCanvasElement;
    const w = Math.max(1, Math.floor(width)); const h = Math.max(1, Math.floor(height));
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    this.gl.viewport(0, 0, w, h);
    this.stats.width = w; this.stats.height = h;
  }

  setCameraPosition(x: number, y: number, z: number): void { this.camera.x = x; this.camera.y = y; this.camera.z = z; }
  setCameraTarget(x: number, y: number, z: number): void {
    this.camera.targetX = x; this.camera.targetY = y; this.camera.targetZ = z; this.orientationMode = false;
  }
  setCameraAngles(yaw: number, pitch: number): void {
    this.yaw = yaw; this.pitch = Math.max(-89, Math.min(89, pitch)); this.orientationMode = true;
  }
  cameraAngles(): { yaw: number; pitch: number } { return { yaw: this.yaw, pitch: this.pitch }; }
  center(): Vec3 { return [Math.floor(this.camera.targetX), Math.floor(this.camera.targetY), Math.floor(this.camera.targetZ)]; }

  private bindProgram(program: WebGLProgram): void {
    if (this.boundProgram === program) return;
    this.gl.useProgram(program); this.boundProgram = program; this.glStats.recordStateChange();
  }
  private bindTexture(texture: WebGLTexture): void {
    if (this.boundTexture === texture) return;
    this.gl.bindTexture(this.gl.TEXTURE_2D, texture); this.boundTexture = texture; this.glStats.recordStateChange();
  }
  private bindVao(vao: WebGLVertexArrayObject | null): void {
    if (this.boundVao === vao) return;
    this.gl.bindVertexArray(vao); this.boundVao = vao; this.glStats.recordStateChange();
  }

  private cameraBasis(): { forward: Vec3; right: Vec3; up: Vec3 } {
    let forward: Vec3;
    if (this.orientationMode) {
      const dir = this.cameraController.forward();
      forward = [dir[0], dir[1], dir[2]];
    } else {
      forward = normalizeVec([this.camera.targetX - this.camera.x, this.camera.targetY - this.camera.y, this.camera.targetZ - this.camera.z]);
    }
    const right = normalizeVec(crossVec(forward, [0, 1, 0]));
    const up = normalizeVec(crossVec(right, forward));
    return { forward, right, up };
  }

  private renderSky(): void {
    const gl = this.gl;
    const sky = skyState(this.timeOfDay, this.weather, this.skyDimension);
    const fog = fogState(this.timeOfDay, this.viewDistanceChunks, this.weather);
    const basis = this.cameraBasis();
    const tanHalfFov = Math.tan((this.cameraController.fov * Math.PI) / 360);
    this.bindProgram(this.skyProgram);
    gl.uniform2f(this.skyUniforms.uResolution!, this.stats.width || 1280, this.stats.height || 720);
    gl.uniform3f(this.skyUniforms.uRight!, basis.right[0], basis.right[1], basis.right[2]);
    gl.uniform3f(this.skyUniforms.uUp!, basis.up[0], basis.up[1], basis.up[2]);
    gl.uniform3f(this.skyUniforms.uForward!, basis.forward[0], basis.forward[1], basis.forward[2]);
    gl.uniform1f(this.skyUniforms.uTanHalfFov!, tanHalfFov);
    gl.uniform1f(this.skyUniforms.uAspect!, this.cameraController.aspect);
    gl.uniform3f(this.skyUniforms.uZenith!, sky.colors.zenith[0], sky.colors.zenith[1], sky.colors.zenith[2]);
    gl.uniform3f(this.skyUniforms.uHorizon!, sky.colors.horizon[0], sky.colors.horizon[1], sky.colors.horizon[2]);
    gl.uniform3f(this.skyUniforms.uFogColor!, sky.colors.fog[0], sky.colors.fog[1], sky.colors.fog[2]);
    gl.uniform3f(this.skyUniforms.uSunDir!, sky.sunDirection[0], sky.sunDirection[1], sky.sunDirection[2]);
    gl.uniform3f(this.skyUniforms.uMoonDir!, sky.moonDirection[0], sky.moonDirection[1], sky.moonDirection[2]);
    gl.uniform1f(this.skyUniforms.uSunVisible!, sky.sunVisible ? 1 : 0);
    gl.uniform1f(this.skyUniforms.uMoonVisible!, sky.moonVisible ? 1 : 0);
    gl.uniform1f(this.skyUniforms.uStarVisibility!, sky.starVisibility);
    gl.uniform1f(this.skyUniforms.uSunriseStrength!, sky.sunriseStrength);
    gl.uniform1f(this.skyUniforms.uRain!, sky.weather.rain);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.depthMask(false);
    this.bindVao(this.skyVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    this.glStats.recordDraw(1);
    gl.depthMask(true);
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.CULL_FACE);
    void fog;
  }

  private setupCommonUniforms(nowMs: number): void {
    const gl = this.gl;
    const animationMs = this.timeOverride ?? nowMs;
    const fog = fogState(this.timeOfDay, this.viewDistanceChunks, this.weather);
    this.bindProgram(this.program);
    gl.uniformMatrix4fv(this.uViewProj, false, this.cameraController.viewProjection);
    gl.uniform1f(this.uniforms.uAtlasSize!, this.atlas.size);
    gl.uniform1f(this.uniforms.uTileSize!, this.atlas.tileSize);
    gl.uniform1f(this.uniforms.uPadding!, this.atlas.padding);
    gl.uniform1f(this.uniforms.uCellSize!, this.atlas.tileSize + this.atlas.padding * 2);
    gl.uniform1f(this.uniforms.uCols!, this.atlas.cols);
    gl.uniform1f(this.uniforms.uWaterTile!, this.atlas.tileIndex.water ?? -1);
    gl.uniform1f(this.uniforms.uLavaTile!, this.atlas.tileIndex.lava ?? -1);
    gl.uniform1f(this.uniforms.uGlassTile!, this.atlas.tileIndex.glass ?? -1);
    gl.uniform1f(this.uniforms.uWaterOffset!, fluidUvOffset(WATER_ANIMATION, animationMs));
    gl.uniform1f(this.uniforms.uLavaOffset!, fluidUvOffset(LAVA_ANIMATION, animationMs));
    gl.uniform3f(this.uniforms.uCameraPos!, this.camera.x, this.camera.y, this.camera.z);
    gl.uniform3f(this.uniforms.uFogColor!, fog.color[0], fog.color[1], fog.color[2]);
    gl.uniform1f(this.uniforms.uFogStart!, fog.start);
    gl.uniform1f(this.uniforms.uFogEnd!, fog.end);
    gl.activeTexture(gl.TEXTURE0);
    this.bindTexture(this.texture);
    gl.uniform1i(this.uniforms.uAtlas!, 0);
    gl.uniform1i(this.uniforms.uDebugMode!, debugModeIndex(this.debugMode));
  }

  render(nowMs: number): void {
    const gl = this.gl;
    this.glStats.resetFrame();
    this.stats.culledByFrustum = 0;
    this.stats.culledByDistance = 0;
    if (this.lastFrameTime > 0) {
      const dt = nowMs - this.lastFrameTime;
      if (dt > 0 && dt < 1000) {
        this.frameSamples.push(dt);
        if (this.frameSamples.length > 60) this.frameSamples.shift();
        const recent = this.frameSamples.slice(-30);
        const avg = recent.reduce((a, b) => a + b, 0) / recent.length;
        this.stats.frameMs = avg;
        this.stats.fps = avg > 0 ? 1000 / avg : 0;
        const sorted = [...this.frameSamples].sort((a, b) => a - b);
        this.stats.p95Ms = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] ?? 0;
      }
    }
    this.lastFrameTime = nowMs;
    this.cameraController.setViewport(this.stats.width || 1280, this.stats.height || 720);
    this.cameraController.setPosition(this.camera.x, this.camera.y, this.camera.z);
    if (this.orientationMode) this.cameraController.setYawPitch(this.yaw, this.pitch);
    else this.cameraController.setLookTarget(this.camera.targetX, this.camera.targetY, this.camera.targetZ);
    this.cameraController.fov = this.camera.fov;
    this.cameraController.update();
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    this.renderSky();
    this.setupCommonUniforms(nowMs);
    if (this.terrainMode || this.terrain.size > 0) this.renderTerrain();
    else this.renderDemo();
    this.renderDebugOverlay();
    this.stats.programs = this.glStats.programs = 3;
    this.stats.textures = this.glStats.textures = 1;
    this.stats.drawCalls = this.glStats.drawCalls;
    this.stats.triangles = this.glStats.triangles;
    this.stats.stateChanges = this.glStats.stateChanges;
    this.stats.frames++;
    check(gl, this.glErrors, 'render');
    this.stats.errors = this.glErrors.errors;
  }

  private renderDemo(): void {
    const gl = this.gl;
    gl.disable(gl.BLEND);
    gl.depthMask(true);
    gl.uniform1i(this.uniforms.uMode!, 0);
    gl.uniform1f(this.uniforms.uAlpha!, 1);
    let visibleQuads = 0; let visibleTiles = 0;
    for (const tile of this.tiles) {
      const box = createAABB(tile.bounds.minX, tile.bounds.minY, tile.bounds.minZ, tile.bounds.maxX, tile.bounds.maxY, tile.bounds.maxZ);
      if (!this.cameraController.frustum.intersectsAABB(box)) { this.stats.culledByFrustum++; continue; }
      this.bindVao(tile.vao);
      gl.drawArrays(gl.TRIANGLES, 0, tile.vertexCount);
      this.glStats.recordDraw(tile.vertexCount / 3);
      visibleQuads += tile.quads; visibleTiles++;
    }
    this.bindVao(null);
    this.stats.buffers = this.glStats.buffers = this.tiles.length + 1;
    this.stats.gpuSections = this.tiles.length;
    this.stats.quads = visibleQuads;
    this.stats.chunks = visibleTiles;
    this.stats.sections = visibleTiles;
  }

  private renderTerrain(): void {
    const gl = this.gl;
    const visible: Array<{ resource: TerrainResource; distance: number }> = [];
    for (const resource of this.terrain.values()) {
      if (!withinViewDistance(resource.cx, resource.cz, this.camera.x, this.camera.z, this.viewDistanceChunks)) {
        this.stats.culledByDistance++; continue;
      }
      if (!inFrustum(this.cameraController.frustum.planes, resource.bounds)) { this.stats.culledByFrustum++; continue; }
      const dx = resource.centerX - this.camera.x; const dy = resource.centerY - this.camera.y; const dz = resource.centerZ - this.camera.z;
      visible.push({ resource, distance: dx * dx + dy * dy + dz * dz });
    }
    let visibleQuads = 0;
    const visibleChunks = new Set<string>();
    const visibleChunkCoords = new Map<string, [number, number]>();
    for (const mode of [0, 1] as const) {
      gl.disable(gl.BLEND);
      gl.depthMask(true);
      gl.uniform1i(this.uniforms.uMode!, mode);
      gl.uniform1f(this.uniforms.uAlpha!, 1);
      for (const entry of visible) {
        const channel = entry.resource.channels[mode];
        if (!channel) continue;
        this.bindVao(channel.vao);
        gl.drawElements(gl.TRIANGLES, channel.indexCount, gl.UNSIGNED_INT, 0);
        this.glStats.recordDraw(channel.indexCount / 3);
        visibleQuads += channel.quads;
        visibleChunks.add(`${entry.resource.cx},${entry.resource.cz}`);
        visibleChunkCoords.set(`${entry.resource.cx},${entry.resource.cz}`, [entry.resource.cx, entry.resource.cz]);
      }
    }
    visible.sort((a, b) => b.distance - a.distance);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    gl.disable(gl.CULL_FACE);
    gl.uniform1i(this.uniforms.uMode!, 2);
    gl.uniform1f(this.uniforms.uAlpha!, 0.72);
    for (const entry of visible) {
      const channel = entry.resource.channels[2];
      if (!channel) continue;
      this.bindVao(channel.vao);
      gl.drawElements(gl.TRIANGLES, channel.indexCount, gl.UNSIGNED_INT, 0);
      this.glStats.recordDraw(channel.indexCount / 3);
      visibleQuads += channel.quads;
      visibleChunks.add(`${entry.resource.cx},${entry.resource.cz}`);
    }
    gl.enable(gl.CULL_FACE);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    this.bindVao(null);
    this.visibleChunkCoords = [...visibleChunkCoords.values()];
    this.stats.buffers = this.glStats.buffers = this.terrainBufferCount + 1;
    this.stats.gpuSections = this.terrain.size;
    this.stats.quads = visibleQuads;
    this.stats.chunks = visibleChunks.size;
    this.stats.sections = visible.length;
  }

  private renderDebugOverlay(): void {
    if (!this.chunkBordersEnabled || !this.terrainMode) return;
    const gl = this.gl;
    if (this.visibleChunkCoords.length === 0) return;
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.depthMask(false);
    this.bindProgram(this.lineProgram);
    gl.uniformMatrix4fv(this.lineUniforms.uViewProj!, false, this.cameraController.viewProjection);
    gl.uniform4f(this.lineUniforms.uColor!, 1.0, 0.86, 0.18, 1.0);
    gl.uniform3f(this.lineUniforms.uBoxSize!, 16, WORLD_HEIGHT, 16);
    this.bindVao(this.lineVao);
    for (const [cx, cz] of this.visibleChunkCoords) {
      gl.uniform3f(this.lineUniforms.uBoxMin!, cx * 16, WORLD_MIN_Y, cz * 16);
      gl.drawArrays(gl.LINES, 0, 24);
      this.glStats.recordDraw(0);
    }
    gl.depthMask(true);
    gl.enable(gl.CULL_FACE);
    gl.enable(gl.DEPTH_TEST);
    this.bindVao(null);
  }
}