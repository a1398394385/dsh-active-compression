// 区块网格构建：面剔除、三通道分离、贪心合并、4 级 AO 与天光/方块光平滑混合。

import { WORLD_HEIGHT, WORLD_MIN_Y, blocks, textureFor, type BlockDefinition, type BlockFace } from '@mc/core';
import { getDefaultAtlas, type TextureAtlas } from './atlas';
import type { ChunkColumn, Section } from '@mc/world';

export const MESH_VERTEX_FLOATS = 12;

export interface MeshData {
  vertices: Float32Array;
  indices: Uint32Array;
  quads: number;
  vertexCount: number;
}

export interface SectionMesh {
  opaque: MeshData;
  alpha: MeshData;
  semi: MeshData;
  quads: number;
}

export interface MeshOptions {
  atlas?: TextureAtlas;
  greedy?: boolean;
  ao?: boolean;
  smoothLighting?: boolean;
  pool?: MeshPool;
}

export interface MeshPoolChannel {
  vertices: Float32Array;
  indices: Uint32Array;
}

export interface MeshPool {
  channels: [MeshPoolChannel, MeshPoolChannel, MeshPoolChannel];
}

export function createMeshPool(initialQuadsPerChannel = 2048): MeshPool {
  const make = (): MeshPoolChannel => ({
    vertices: new Float32Array(initialQuadsPerChannel * 4 * MESH_VERTEX_FLOATS),
    indices: new Uint32Array(initialQuadsPerChannel * 6),
  });
  return { channels: [make(), make(), make()] };
}

export interface MeshAccess {
  getBlock(worldX: number, worldY: number, worldZ: number): number;
  getSkyLight(worldX: number, worldY: number, worldZ: number): number;
  getBlockLight(worldX: number, worldY: number, worldZ: number): number;
}

interface StateMeta {
  opaque: boolean;
  channel: 0 | 1 | 2;
  cross: boolean;
  tile: number[];
}

const FACE_NAMES: BlockFace[] = ['east', 'west', 'up', 'down', 'south', 'north'];
const metaCaches = new WeakMap<TextureAtlas, Map<number, StateMeta>>();

function stateMeta(stateId: number, atlas: TextureAtlas): StateMeta {
  let cache = metaCaches.get(atlas);
  if (!cache) { cache = new Map(); metaCaches.set(atlas, cache); }
  const cached = cache.get(stateId);
  if (cached) return cached;
  const definition: BlockDefinition = blocks.state(stateId).block;
  const opaque = definition.solid && !definition.liquid && !definition.translucent && !definition.alphaTest && definition.render !== 'cross' && definition.render !== 'custom';
  const channel: 0 | 1 | 2 = definition.liquid || definition.translucent ? 2 : (definition.alphaTest || definition.render === 'cross' || definition.render === 'custom' || !definition.solid ? 1 : 0);
  const cross = definition.render === 'cross';
  const tile: number[] = [];
  for (let face = 0; face < 6; face++) {
    const name = textureFor(stateId, FACE_NAMES[face]!);
    const index = atlas.tileIndex[name];
    if (index === undefined) throw new Error(`图集缺少纹理: ${name}`);
    tile.push(index);
  }
  const meta: StateMeta = { opaque, channel, cross, tile };
  cache.set(stateId, meta);
  return meta;
}

interface FaceConfig {
  normalAxis: 0 | 1 | 2;
  sign: 1 | -1;
  gu: 0 | 1 | 2;
  gv: 0 | 1 | 2;
  tileFace: number;
  deltaX: number; deltaY: number; deltaZ: number;
  flipWinding: boolean;
  normalX: number; normalY: number; normalZ: number;
}

// 顺序: +X, -X, +Y, -Y, +Z, -Z；gu 为水平贴图方向，gv 为竖直贴图方向。
const FACES: readonly FaceConfig[] = [
  { normalAxis: 0, sign: 1, gu: 2, gv: 1, tileFace: 0, deltaX: 1, deltaY: 0, deltaZ: 0, flipWinding: true, normalX: 1, normalY: 0, normalZ: 0 },
  { normalAxis: 0, sign: -1, gu: 2, gv: 1, tileFace: 1, deltaX: -1, deltaY: 0, deltaZ: 0, flipWinding: false, normalX: -1, normalY: 0, normalZ: 0 },
  { normalAxis: 1, sign: 1, gu: 0, gv: 2, tileFace: 2, deltaX: 0, deltaY: 1, deltaZ: 0, flipWinding: true, normalX: 0, normalY: 1, normalZ: 0 },
  { normalAxis: 1, sign: -1, gu: 0, gv: 2, tileFace: 3, deltaX: 0, deltaY: -1, deltaZ: 0, flipWinding: false, normalX: 0, normalY: -1, normalZ: 0 },
  { normalAxis: 2, sign: 1, gu: 0, gv: 1, tileFace: 4, deltaX: 0, deltaY: 0, deltaZ: 1, flipWinding: false, normalX: 0, normalY: 0, normalZ: 1 },
  { normalAxis: 2, sign: -1, gu: 0, gv: 1, tileFace: 5, deltaX: 0, deltaY: 0, deltaZ: -1, flipWinding: true, normalX: 0, normalY: 0, normalZ: -1 },
];

const AXIS_STRIDE = [1, 18, 324] as const;
const U_SIGNS = [-1, 1, 1, -1] as const;
const V_SIGNS = [-1, -1, 1, 1] as const;
const RECT_U = [0, 1, 1, 0] as const;
const RECT_V = [0, 0, 1, 1] as const;
const UNIT_UVS = new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]);

class MeshBuilder {
  private vertices: Float32Array;
  private indices: Uint32Array;
  private readonly poolChannel?: MeshPoolChannel;
  private vertexLength = 0;
  private indexLength = 0;
  quads = 0;
  private vcount = 0;

  constructor(poolChannel?: MeshPoolChannel) {
    this.poolChannel = poolChannel;
    if (poolChannel) { this.vertices = poolChannel.vertices; this.indices = poolChannel.indices; }
    else { this.vertices = new Float32Array(MESH_VERTEX_FLOATS * 4 * 32); this.indices = new Uint32Array(6 * 32); }
  }

  private ensureVertices(additional: number): void {
    if (this.vertexLength + additional <= this.vertices.length) return;
    let capacity = this.vertices.length * 2;
    while (capacity < this.vertexLength + additional) capacity *= 2;
    const next = new Float32Array(capacity);
    next.set(this.vertices.subarray(0, this.vertexLength));
    this.vertices = next;
    if (this.poolChannel) this.poolChannel.vertices = next;
  }

  private ensureIndices(additional: number): void {
    if (this.indexLength + additional <= this.indices.length) return;
    let capacity = this.indices.length * 2;
    while (capacity < this.indexLength + additional) capacity *= 2;
    const next = new Uint32Array(capacity);
    next.set(this.indices.subarray(0, this.indexLength));
    this.indices = next;
    if (this.poolChannel) this.poolChannel.indices = next;
  }

  quad(positions: ArrayLike<number>, uvs: ArrayLike<number>, tile: number, lights: ArrayLike<number>, flipWinding: boolean): void {
    const base = this.vcount;
    const nx = positions[12]!; const ny = positions[13]!; const nz = positions[14]!;
    this.ensureVertices(4 * MESH_VERTEX_FLOATS);
    const v = this.vertices;
    let o = this.vertexLength;
    for (let i = 0; i < 4; i++) {
      v[o] = positions[i * 3]!; v[o + 1] = positions[i * 3 + 1]!; v[o + 2] = positions[i * 3 + 2]!;
      v[o + 3] = nx; v[o + 4] = ny; v[o + 5] = nz;
      v[o + 6] = uvs[i * 2]!; v[o + 7] = uvs[i * 2 + 1]!;
      v[o + 8] = tile;
      v[o + 9] = lights[i * 3]!; v[o + 10] = lights[i * 3 + 1]!; v[o + 11] = lights[i * 3 + 2]!;
      o += MESH_VERTEX_FLOATS;
    }
    this.vertexLength = o;
    this.ensureIndices(6);
    const idx = this.indices;
    let p = this.indexLength;
    if (flipWinding) {
      idx[p] = base; idx[p + 1] = base + 1; idx[p + 2] = base + 2;
      idx[p + 3] = base; idx[p + 4] = base + 2; idx[p + 5] = base + 3;
    } else {
      idx[p] = base; idx[p + 1] = base + 2; idx[p + 2] = base + 1;
      idx[p + 3] = base; idx[p + 4] = base + 3; idx[p + 5] = base + 2;
    }
    this.indexLength += 6;
    this.vcount += 4;
    this.quads++;
  }

  finish(): MeshData {
    const vertices = this.poolChannel ? this.vertices.subarray(0, this.vertexLength) : this.vertices.slice(0, this.vertexLength);
    const indices = this.poolChannel ? this.indices.subarray(0, this.indexLength) : this.indices.slice(0, this.indexLength);
    return { vertices, indices, quads: this.quads, vertexCount: this.vcount };
  }
}

const PAD = 18;
const PAD3 = PAD * PAD * PAD;
// 单 section 顺序构建，复用临时网格缓冲避免高频分配触发 GC 抖动。
const blockGrid = new Uint16Array(PAD3);
const skyGrid = new Uint8Array(PAD3);
const blockLightGrid = new Uint8Array(PAD3);
const opaqueGrid = new Uint8Array(PAD3);
const sigCode = new Int32Array(256);
const sigState = new Int32Array(256);
const present = new Uint8Array(256);
const visited = new Uint8Array(256);
const scratchPositions = new Float32Array(18);
const scratchLights = new Float32Array(12);
const scratchUvs = new Float32Array(8);

function padIndex(px: number, py: number, pz: number): number { return (px + 1) + PAD * ((py + 1) + PAD * (pz + 1)); }

function chunkAt(chunks: ReadonlyMap<string, ChunkColumn>, cx: number, cz: number): ChunkColumn | undefined {
  return chunks.get(`${cx},${cz}`);
}

export function createWorldMeshAccess(chunks: ReadonlyMap<string, ChunkColumn>): MeshAccess {
  return {
    getBlock(worldX: number, worldY: number, worldZ: number): number {
      const chunk = chunkAt(chunks, Math.floor(worldX / 16), Math.floor(worldZ / 16));
      if (!chunk) return 0;
      const lx = ((worldX % 16) + 16) % 16;
      const lz = ((worldZ % 16) + 16) % 16;
      if (worldY < WORLD_MIN_Y || worldY >= WORLD_MIN_Y + WORLD_HEIGHT) return 0;
      return chunk.getBlockState(lx, worldY, lz);
    },
    getSkyLight(worldX: number, worldY: number, worldZ: number): number {
      const chunk = chunkAt(chunks, Math.floor(worldX / 16), Math.floor(worldZ / 16));
      if (!chunk) return 15;
      const lx = ((worldX % 16) + 16) % 16;
      const lz = ((worldZ % 16) + 16) % 16;
      if (worldY >= WORLD_MIN_Y + WORLD_HEIGHT) return 15;
      if (worldY < WORLD_MIN_Y) return 0;
      const sectionIndex = Math.floor((worldY - WORLD_MIN_Y) / 16);
      const section = chunk.getSection(sectionIndex);
      if (section && section.hasSkyLight) return chunk.getSkyLight(lx, worldY, lz);
      const encoded = chunk.surface[lx + lz * 16] ?? 0;
      const top = encoded === 0 ? -Infinity : encoded + WORLD_MIN_Y - 1;
      return worldY > top ? 15 : 0;
    },
    getBlockLight(worldX: number, worldY: number, worldZ: number): number {
      const chunk = chunkAt(chunks, Math.floor(worldX / 16), Math.floor(worldZ / 16));
      if (!chunk || worldY < WORLD_MIN_Y || worldY >= WORLD_MIN_Y + WORLD_HEIGHT) return 0;
      const lx = ((worldX % 16) + 16) % 16;
      const lz = ((worldZ % 16) + 16) % 16;
      return chunk.getBlockLight(lx, worldY, lz);
    },
  };
}

export function createSingleChunkAccess(chunk: ChunkColumn): MeshAccess {
  const map = new Map<string, ChunkColumn>();
  map.set(`${chunk.cx},${chunk.cz}`, chunk);
  return createWorldMeshAccess(map);
}

export function meshChunkSection(chunk: ChunkColumn, sectionIndex: number, access: MeshAccess, options: MeshOptions = {}): SectionMesh {
  const section: Section | null = chunk.getSection(sectionIndex);
  const pool = options.pool;
  const builders = pool ? [new MeshBuilder(pool.channels[0]), new MeshBuilder(pool.channels[1]), new MeshBuilder(pool.channels[2])] : [new MeshBuilder(), new MeshBuilder(), new MeshBuilder()];
  if (!section) {
    return { opaque: builders[0]!.finish(), alpha: builders[1]!.finish(), semi: builders[2]!.finish(), quads: 0 };
  }
  const atlas = options.atlas ?? getDefaultAtlas();
  const greedy = options.greedy === true;
  const aoEnabled = options.ao !== false;
  const smooth = options.smoothLighting !== false;
  const baseX = chunk.x0; const baseY = WORLD_MIN_Y + sectionIndex * 16; const baseZ = chunk.z0;
  const chunkMinX = chunk.x0; const chunkMaxX = chunk.x0 + 15; const chunkMinZ = chunk.z0; const chunkMaxZ = chunk.z0 + 15;
  const worldMaxY = WORLD_MIN_Y + WORLD_HEIGHT - 1;
  blockGrid.fill(0); skyGrid.fill(0); blockLightGrid.fill(0); opaqueGrid.fill(0);
  for (let pz = 0; pz < PAD; pz++) {
    for (let py = 0; py < PAD; py++) {
      for (let px = 0; px < PAD; px++) {
        const lx = px - 1; const ly = py - 1; const lz = pz - 1;
        const wx = baseX + lx; const wy = baseY + ly; const wz = baseZ + lz;
        const idx = px + PAD * (py + PAD * pz);
        if (wx >= chunkMinX && wx <= chunkMaxX && wz >= chunkMinZ && wz <= chunkMaxZ) {
          const clx = wx - chunkMinX; const clz = wz - chunkMinZ;
          if (wy < WORLD_MIN_Y || wy > worldMaxY) {
            skyGrid[idx] = wy > worldMaxY ? 15 : 0;
          } else {
            if (lx >= 0 && lx < 16 && ly >= 0 && ly < 16 && lz >= 0 && lz < 16) blockGrid[idx] = section.getLocal(lx, ly, lz);
            else blockGrid[idx] = chunk.getBlockState(clx, wy, clz);
            const shiftedY = wy - WORLD_MIN_Y;
            const localY = shiftedY & 15;
            const lightSection = chunk.sections[shiftedY >> 4] ?? null;
            if (lightSection && lightSection.hasSkyLight) skyGrid[idx] = lightSection.getSkyLight(clx, localY, clz);
            else {
              const encoded = chunk.surface[clx + clz * 16] ?? 0;
              const top = encoded === 0 ? -Infinity : encoded + WORLD_MIN_Y - 1;
              skyGrid[idx] = wy > top ? 15 : 0;
            }
            blockLightGrid[idx] = lightSection ? lightSection.getBlockLight(clx, localY, clz) : 0;
          }
        } else {
          blockGrid[idx] = access.getBlock(wx, wy, wz);
          skyGrid[idx] = access.getSkyLight(wx, wy, wz);
          blockLightGrid[idx] = access.getBlockLight(wx, wy, wz);
        }
      }
    }
  }
  const metas: StateMeta[] = [];
  const metaFor = (stateId: number): StateMeta => {
    let meta = metas[stateId];
    if (!meta) { meta = stateMeta(stateId, atlas); metas[stateId] = meta; }
    return meta;
  };
  for (let i = 0; i < PAD3; i++) {
    const id = blockGrid[i]!;
    opaqueGrid[i] = id !== 0 && metaFor(id).opaque ? 1 : 0;
  }

  // cross 植物：alpha 通道双面交叉面。
  for (let ly = 0; ly < 16; ly++) {
    for (let lz = 0; lz < 16; lz++) {
      for (let lx = 0; lx < 16; lx++) {
        const cellIdx = padIndex(lx, ly, lz);
        const stateId = blockGrid[cellIdx]!;
        if (stateId === 0) continue;
        const meta = metaFor(stateId);
        if (!meta.cross) continue;
        const wx = baseX + lx; const wy = baseY + ly; const wz = baseZ + lz;
        const sky = skyGrid[cellIdx]! / 15; const bl = blockLightGrid[cellIdx]! / 15;
        for (let c = 0; c < 4; c++) scratchLights[c * 3] = sky, scratchLights[c * 3 + 1] = bl, scratchLights[c * 3 + 2] = 1;
        const tile = meta.tile[0]!;
        const x0 = wx + 0.15; const x1 = wx + 0.85; const z0 = wz + 0.15; const z1 = wz + 0.85;
        const y0 = wy; const y1 = wy + 1;
        const emitCross = (ax: number, ay: number, az: number, bx: number, by: number, bz: number, cx: number, cy: number, cz: number, dx: number, dy: number, dz: number, ny: number): void => {
          scratchPositions[0] = ax; scratchPositions[1] = ay; scratchPositions[2] = az;
          scratchPositions[3] = bx; scratchPositions[4] = by; scratchPositions[5] = bz;
          scratchPositions[6] = cx; scratchPositions[7] = cy; scratchPositions[8] = cz;
          scratchPositions[9] = dx; scratchPositions[10] = dy; scratchPositions[11] = dz;
          scratchPositions[12] = 0; scratchPositions[13] = ny; scratchPositions[14] = 0;
          builders[1]!.quad(scratchPositions, UNIT_UVS, tile, scratchLights, false);
        };
        emitCross(x0, y0, z0, x1, y0, z1, x1, y1, z1, x0, y1, z0, 1);
        emitCross(x1, y0, z1, x0, y0, z0, x0, y1, z0, x1, y1, z1, -1);
        emitCross(x0, y0, z1, x1, y0, z0, x1, y1, z0, x0, y1, z1, 1);
        emitCross(x1, y0, z0, x0, y0, z1, x0, y1, z1, x1, y1, z0, -1);
      }
    }
  }

  for (let faceIndex = 0; faceIndex < 6; faceIndex++) {
    const face = FACES[faceIndex]!;
    const na = face.normalAxis; const guAxis = face.gu; const gvAxis = face.gv;
    const uStride = AXIS_STRIDE[guAxis]; const vStride = AXIS_STRIDE[gvAxis];
    const side1Offsets = new Int32Array(4); const side2Offsets = new Int32Array(4); const cornerOffsets = new Int32Array(4);
    for (let c = 0; c < 4; c++) {
      side1Offsets[c] = U_SIGNS[c]! * uStride;
      side2Offsets[c] = V_SIGNS[c]! * vStride;
      cornerOffsets[c] = side1Offsets[c]! + side2Offsets[c]!;
    }
    const planeOffset = face.sign > 0 ? 1 : 0;
    for (let slice = 0; slice < 16; slice++) {
      if (greedy) { present.fill(0); visited.fill(0); }
      let anyPresent = false;
      for (let gv = 0; gv < 16; gv++) {
        for (let gu = 0; gu < 16; gu++) {
          let lx: number; let ly: number; let lz: number;
          if (na === 0) { lx = slice; ly = guAxis === 1 ? gu : gv; lz = guAxis === 2 ? gu : gv; }
          else if (na === 1) { ly = slice; lx = guAxis === 0 ? gu : gv; lz = guAxis === 2 ? gu : gv; }
          else { lz = slice; lx = guAxis === 0 ? gu : gv; ly = guAxis === 1 ? gu : gv; }
          const cellIdx = padIndex(lx, ly, lz);
          const stateId = blockGrid[cellIdx]!;
          if (stateId === 0) continue;
          const meta = metaFor(stateId);
          if (meta.cross) continue;
          const nx = lx + face.deltaX; const ny = ly + face.deltaY; const nz = lz + face.deltaZ;
          const nIdx = padIndex(nx, ny, nz);
          if (opaqueGrid[nIdx] === 1) continue;
          const neighborId = blockGrid[nIdx]!;
          if (meta.channel === 2 && neighborId === stateId) continue;
          const maskIndex = gv * 16 + gu;
          let c0 = 0; let c1 = 0; let c2 = 0; let c3 = 0;
          for (let corner = 0; corner < 4; corner++) {
            const s1Idx = nIdx + side1Offsets[corner]!;
            const s2Idx = nIdx + side2Offsets[corner]!;
            const cIdx = nIdx + cornerOffsets[corner]!;
            const s1Opaque = opaqueGrid[s1Idx] === 1;
            const s2Opaque = opaqueGrid[s2Idx] === 1;
            const cOpaque = opaqueGrid[cIdx] === 1;
            const ao = !aoEnabled ? 3 : (s1Opaque && s2Opaque ? 0 : 3 - (s1Opaque ? 1 : 0) - (s2Opaque ? 1 : 0) - (cOpaque ? 1 : 0));
            let skyInt: number; let blInt: number;
            if (smooth) {
              let skySum = skyGrid[nIdx]!; let blSum = blockLightGrid[nIdx]!; let count = 1;
              if (!s1Opaque) { skySum += skyGrid[s1Idx]!; blSum += blockLightGrid[s1Idx]!; count++; }
              if (!s2Opaque) { skySum += skyGrid[s2Idx]!; blSum += blockLightGrid[s2Idx]!; count++; }
              if (!cOpaque) { skySum += skyGrid[cIdx]!; blSum += blockLightGrid[cIdx]!; count++; }
              skyInt = Math.round(skySum / count); blInt = Math.round(blSum / count);
            } else {
              skyInt = skyGrid[nIdx]!; blInt = blockLightGrid[nIdx]!;
            }
            if (skyInt > 15) skyInt = 15; if (blInt > 15) blInt = 15;
            const code = skyInt | (blInt << 4) | (ao << 8);
            if (corner === 0) c0 = code; else if (corner === 1) c1 = code; else if (corner === 2) c2 = code; else c3 = code;
            scratchLights[corner * 3] = skyInt / 15; scratchLights[corner * 3 + 1] = blInt / 15; scratchLights[corner * 3 + 2] = ao / 3;
          }
          const uniform = c0 === c1 && c1 === c2 && c2 === c3;
          const channel = meta.channel;
          const tile = meta.tile[face.tileFace]!;
          if (greedy && uniform) {
            present[maskIndex] = 1; sigCode[maskIndex] = c0; sigState[maskIndex] = stateId; anyPresent = true;
            continue;
          }
          const planeCoord = slice + planeOffset;
          for (let corner = 0; corner < 4; corner++) {
            const uSide = U_SIGNS[corner]!; const vSide = V_SIGNS[corner]!;
            let px = 0; let py = 0; let pz = 0;
            if (na === 0) px = baseX + planeCoord; else if (na === 1) py = baseY + planeCoord; else pz = baseZ + planeCoord;
            if (guAxis === 0) px = baseX + gu + (uSide > 0 ? 1 : 0); else if (guAxis === 1) py = baseY + gu + (uSide > 0 ? 1 : 0); else pz = baseZ + gu + (uSide > 0 ? 1 : 0);
            if (gvAxis === 0) px = baseX + gv + (vSide > 0 ? 1 : 0); else if (gvAxis === 1) py = baseY + gv + (vSide > 0 ? 1 : 0); else pz = baseZ + gv + (vSide > 0 ? 1 : 0);
            scratchPositions[corner * 3] = px; scratchPositions[corner * 3 + 1] = py; scratchPositions[corner * 3 + 2] = pz;
          }
          scratchPositions[12] = face.normalX; scratchPositions[13] = face.normalY; scratchPositions[14] = face.normalZ;
          builders[channel]!.quad(scratchPositions, UNIT_UVS, tile, scratchLights, face.flipWinding);
        }
      }
      if (!greedy || !anyPresent) continue;
      for (let gv = 0; gv < 16; gv++) {
        for (let gu = 0; gu < 16; gu++) {
          const start = gv * 16 + gu;
          if (!present[start] || visited[start]) continue;
          const code = sigCode[start]!; const stateId = sigState[start]!;
          let width = 1;
          while (gu + width < 16) {
            const idx = start + width;
            if (!present[idx] || visited[idx] || sigCode[idx] !== code || sigState[idx] !== stateId) break;
            width++;
          }
          let height = 1;
          while (gv + height < 16) {
            let ok = true;
            for (let dx = 0; dx < width; dx++) {
              const idx = (gv + height) * 16 + gu + dx;
              if (!present[idx] || visited[idx] || sigCode[idx] !== code || sigState[idx] !== stateId) { ok = false; break; }
            }
            if (!ok) break;
            height++;
          }
          for (let dy = 0; dy < height; dy++) for (let dx = 0; dx < width; dx++) visited[(gv + dy) * 16 + gu + dx] = 1;
          const meta = metaFor(stateId);
          const tile = meta.tile[face.tileFace]!;
          const skyInt = code & 15; const blInt = (code >> 4) & 15; const ao = (code >> 8) & 3;
          const sky = skyInt / 15; const bl = blInt / 15; const aoNorm = ao / 3;
          for (let c = 0; c < 4; c++) { scratchLights[c * 3] = sky; scratchLights[c * 3 + 1] = bl; scratchLights[c * 3 + 2] = aoNorm; }
          const planeCoord = slice + planeOffset;
          for (let corner = 0; corner < 4; corner++) {
            const uOff = corner === 0 || corner === 3 ? 0 : width; const vOff = corner === 0 || corner === 1 ? 0 : height;
            let px = 0; let py = 0; let pz = 0;
            if (na === 0) px = baseX + planeCoord; else if (na === 1) py = baseY + planeCoord; else pz = baseZ + planeCoord;
            if (guAxis === 0) px = baseX + gu + uOff; else if (guAxis === 1) py = baseY + gu + uOff; else pz = baseZ + gu + uOff;
            if (gvAxis === 0) px = baseX + gv + vOff; else if (gvAxis === 1) py = baseY + gv + vOff; else pz = baseZ + gv + vOff;
            scratchPositions[corner * 3] = px; scratchPositions[corner * 3 + 1] = py; scratchPositions[corner * 3 + 2] = pz;
          }
          scratchPositions[12] = face.normalX; scratchPositions[13] = face.normalY; scratchPositions[14] = face.normalZ;
          scratchUvs[0] = 0; scratchUvs[1] = 0; scratchUvs[2] = width; scratchUvs[3] = 0;
          scratchUvs[4] = width; scratchUvs[5] = height; scratchUvs[6] = 0; scratchUvs[7] = height;
          builders[meta.channel]!.quad(scratchPositions, scratchUvs, tile, scratchLights, face.flipWinding);
        }
      }
    }
  }

  const opaque = builders[0]!.finish();
  const alpha = builders[1]!.finish();
  const semi = builders[2]!.finish();
  return { opaque, alpha, semi, quads: opaque.quads + alpha.quads + semi.quads };
}

export interface ChunkMesh {
  sections: Array<{ sectionIndex: number; mesh: SectionMesh }>;
  quads: number;
  nonEmptySections: number;
}

export function meshChunk(chunk: ChunkColumn, access: MeshAccess, options: MeshOptions = {}): ChunkMesh {
  const sections: Array<{ sectionIndex: number; mesh: SectionMesh }> = [];
  let quads = 0; let nonEmptySections = 0;
  for (let sectionIndex = 0; sectionIndex < chunk.sections.length; sectionIndex++) {
    const section = chunk.sections[sectionIndex];
    if (!section || section.nonAirCount === 0) continue;
    const mesh = meshChunkSection(chunk, sectionIndex, access, options);
    if (mesh.quads > 0) {
      sections.push({ sectionIndex, mesh });
      quads += mesh.quads;
      nonEmptySections++;
    }
  }
  return { sections, quads, nonEmptySections };
}