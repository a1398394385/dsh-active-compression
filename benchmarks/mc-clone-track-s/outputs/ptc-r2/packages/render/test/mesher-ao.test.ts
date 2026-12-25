import { describe, expect, it } from 'vitest';
import { blocks } from '@mc/core';
import { ChunkColumn, WorldGenerator } from '@mc/world';
import { createWorldMeshAccess, getDefaultAtlas, meshChunkSection, type MeshAccess, type MeshData } from '@mc/render';

const atlas = getDefaultAtlas();
const stone = blocks.stateOf('stone');
const STRIDE = 12;

interface Quad { vertices: Array<{ x: number; y: number; z: number; nx: number; ny: number; nz: number; sky: number; block: number; ao: number }>; }
function quadsOf(data: MeshData): Quad[] {
  const result: Quad[] = [];
  const v = data.vertices;
  for (let i = 0; i + STRIDE * 4 <= v.length; i += STRIDE * 4) {
    const vertices = [];
    for (let c = 0; c < 4; c++) {
      const o = i + c * STRIDE;
      vertices.push({ x: v[o]!, y: v[o + 1]!, z: v[o + 2]!, nx: v[o + 3]!, ny: v[o + 4]!, nz: v[o + 5]!, sky: v[o + 9]!, block: v[o + 10]!, ao: v[o + 11]! });
    }
    result.push({ vertices });
  }
  return result;
}
function makeChunkWithBlocks(blocksToPlace: Array<[number, number, number]>): ChunkColumn {
  const chunk = new ChunkColumn(0, 0);
  const section = chunk.ensureSection(4);
  for (const [x, y, z] of blocksToPlace) section.setLocal(x, y, z, stone);
  return chunk;
}

describe('render/mesher AO 与平滑光照', () => {
  it('AO 4 级编码 0..3：凹角/内拐角出现 0 级暗边', () => {
    const chunk = makeChunkWithBlocks([
      [1, 0, 1],
      [5, 0, 5], [4, 1, 5], [5, 1, 4],
      [9, 0, 9], [8, 1, 9], [8, 1, 8],
      [13, 0, 13], [12, 1, 13],
    ]);
    const access = createWorldMeshAccess(new Map([['0,0', chunk]]));
    const mesh = meshChunkSection(chunk, 4, access, { atlas, greedy: true, ao: true, smoothLighting: false });
    const topQuads = quadsOf(mesh.opaque).filter((q) => q.vertices.every((v) => v.ny === 1 && v.y === 1));
    expect(topQuads.length).toBeGreaterThanOrEqual(4);
    const levels = new Set<number>();
    for (const quad of topQuads) {
      for (const vertex of quad.vertices) levels.add(Math.round(vertex.ao * 3));
    }
    expect([...levels].sort()).toEqual([0, 1, 2, 3]);
    const concave = topQuads.filter((q) => q.vertices.every((v) => v.x >= 5 && v.x <= 6 && v.z >= 5 && v.z <= 6));
    expect(concave.length).toBe(1);
    expect(Math.min(...concave[0]!.vertices.map((v) => Math.round(v.ao * 3)))).toBe(0);
  });

  it('smoothLighting 开启时逐顶点平滑混合，关闭时按面统一天光/方块光', () => {
    const cells: Array<[number, number, number]> = [];
    for (let z = 0; z < 5; z++) for (let x = 0; x < 5; x++) cells.push([x, 0, z]);
    const chunk = makeChunkWithBlocks(cells);
    const base = createWorldMeshAccess(new Map([['0,0', chunk]]));
    const gradientAccess: MeshAccess = {
      getBlock: base.getBlock,
      getSkyLight: (wx) => (wx >= 2 ? 15 : 7),
      getBlockLight: (wx) => (wx >= 2 ? 9 : 2),
    };
    const smooth = meshChunkSection(chunk, 4, gradientAccess, { atlas, greedy: true, ao: true, smoothLighting: true });
    const smoothQuads = quadsOf(smooth.opaque).filter((q) => q.vertices.every((v) => v.ny === 1 && v.y === 1));
    expect(smoothQuads.length).toBeGreaterThan(0);
    const smoothSkyValues = new Set<number>();
    let gradientQuads = 0;
    for (const quad of smoothQuads) {
      for (const vertex of quad.vertices) smoothSkyValues.add(vertex.sky);
      const first = quad.vertices[0]!;
      if (quad.vertices.some((v) => v.sky !== first.sky || v.block !== first.block)) gradientQuads++;
    }
    expect(smoothSkyValues.size).toBeGreaterThanOrEqual(3);
    expect(gradientQuads).toBeGreaterThan(0);
    const flat = meshChunkSection(chunk, 4, gradientAccess, { atlas, greedy: true, ao: true, smoothLighting: false });
    for (const quad of quadsOf(flat.opaque)) {
      const first = quad.vertices[0]!;
      for (const vertex of quad.vertices) {
        expect(vertex.sky).toBe(first.sky);
        expect(vertex.block).toBe(first.block);
      }
    }
  });

  it('真实地形网格存在逐顶点光照/AO 梯度且同场景两次构建逐字节一致', () => {
    const generator = new WorldGenerator(42);
    const chunks = new Map<string, ChunkColumn>();
    for (let cz = -1; cz <= 1; cz++) for (let cx = -1; cx <= 1; cx++) chunks.set(`${cx},${cz}`, generator.generateChunk(cx, cz));
    const chunk = chunks.get('0,0')!;
    const access = createWorldMeshAccess(chunks);
    let gradientQuads = 0; let quadCount = 0; let minAo = 1; let maxAo = 0; let minSky = 1; let maxSky = 0;
    let targetSection = -1; let firstMesh: ReturnType<typeof meshChunkSection> | null = null;
    for (let s = chunk.sections.length - 1; s >= 0; s--) {
      const section = chunk.sections[s];
      if (!section || section.nonAirCount === 0) continue;
      const mesh = meshChunkSection(chunk, s, access, { atlas, greedy: true, ao: true, smoothLighting: true });
      if (mesh.quads === 0) continue;
      if (!firstMesh) { firstMesh = mesh; targetSection = s; }
      for (const data of [mesh.opaque, mesh.alpha, mesh.semi]) {
        for (const quad of quadsOf(data)) {
          quadCount++;
          const first = quad.vertices[0]!;
          if (quad.vertices.some((v) => v.sky !== first.sky || v.block !== first.block || v.ao !== first.ao)) gradientQuads++;
          for (const vertex of quad.vertices) {
            const skyInt = Math.round(vertex.sky * 15); const aoInt = Math.round(vertex.ao * 3);
            minSky = Math.min(minSky, skyInt); maxSky = Math.max(maxSky, skyInt);
            minAo = Math.min(minAo, aoInt); maxAo = Math.max(maxAo, aoInt);
          }
        }
      }
    }
    expect(quadCount).toBeGreaterThan(500);
    expect(gradientQuads).toBeGreaterThan(0);
    expect(maxSky - minSky).toBeGreaterThanOrEqual(4);
    expect(maxAo - minAo).toBeGreaterThanOrEqual(1);
    expect(targetSection).toBeGreaterThanOrEqual(0);
    const again = meshChunkSection(chunk, targetSection, access, { atlas, greedy: true, ao: true, smoothLighting: true });
    const a = firstMesh!;
    expect(Buffer.from(again.opaque.vertices.buffer, again.opaque.vertices.byteOffset, again.opaque.vertices.byteLength).equals(Buffer.from(a.opaque.vertices.buffer, a.opaque.vertices.byteOffset, a.opaque.vertices.byteLength))).toBe(true);
    expect(Array.from(again.opaque.indices)).toEqual(Array.from(a.opaque.indices));
    expect(Array.from(again.semi.vertices)).toEqual(Array.from(a.semi.vertices));
    expect(Array.from(again.alpha.vertices)).toEqual(Array.from(a.alpha.vertices));
  });
});
