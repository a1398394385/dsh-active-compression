import { describe, expect, it } from 'vitest';
import { WORLD_MIN_Y, blocks } from '@mc/core';
import { ChunkColumn, WorldGenerator } from '@mc/world';
import { createWorldMeshAccess, getDefaultAtlas, meshChunkSection, type MeshAccess, type MeshData } from '@mc/render';

const atlas = getDefaultAtlas();
const stone = blocks.stateOf('stone');
const glass = blocks.stateOf('glass');
const water = blocks.stateOf('water');
const leavesDef = blocks.definitions.find((definition) => definition.alphaTest && definition.name.includes('leaves'))!;
const leaves = blocks.stateOf(leavesDef.name);

function emptyChunk(cx = 0, cz = 0): ChunkColumn { return new ChunkColumn(cx, cz); }
function setLocal(chunk: ChunkColumn, sectionIndex: number, x: number, y: number, z: number, stateId: number): void {
  const section = chunk.ensureSection(sectionIndex);
  section.setLocal(x, y, z, stateId);
}
function quadList(data: MeshData): Array<{ vertices: Array<{ x: number; y: number; z: number; nx: number; ny: number; nz: number; u: number; v: number; tile: number; sky: number; block: number; ao: number }> }> {
  const quads = [];
  const stride = 12;
  const v = data.vertices;
  for (let i = 0; i + stride * 4 <= v.length; i += stride * 4) {
    const vertices = [];
    for (let c = 0; c < 4; c++) {
      const o = i + c * stride;
      vertices.push({ x: v[o]!, y: v[o + 1]!, z: v[o + 2]!, nx: v[o + 3]!, ny: v[o + 4]!, nz: v[o + 5]!, u: v[o + 6]!, v: v[o + 7]!, tile: v[o + 8]!, sky: v[o + 9]!, block: v[o + 10]!, ao: v[o + 11]! });
    }
    quads.push({ vertices });
  }
  return quads;
}

describe('render/mesher 面剔除与三通道', () => {
  it('仅邻居 opaque 才剔除面；玻璃/水不遮挡且不进入 opaque 通道', () => {
    const chunk = emptyChunk();
    const sec = 4;
    setLocal(chunk, sec, 8, 0, 8, stone);
    const access = createWorldMeshAccess(new Map([['0,0', chunk]]));
    const alone = meshChunkSection(chunk, sec, access, { atlas, greedy: false });
    expect(alone.opaque.quads).toBe(6);
    expect(alone.semi.quads).toBe(0);
    expect(alone.alpha.quads).toBe(0);
    setLocal(chunk, sec, 9, 0, 8, glass);
    const withGlass = meshChunkSection(chunk, sec, access, { atlas, greedy: false });
    // 玻璃非 opaque，石头 +X 面保留；玻璃朝石头的面被 opaque 石头剔除，剩 5 面。
    expect(withGlass.opaque.quads).toBe(6);
    expect(withGlass.semi.quads).toBe(5);
    setLocal(chunk, sec, 7, 0, 8, water);
    const withWater = meshChunkSection(chunk, sec, access, { atlas, greedy: false });
    expect(withWater.opaque.quads).toBe(6);
    expect(withWater.semi.quads).toBe(withGlass.semi.quads + 5);
    const leavesChunk = emptyChunk();
    setLocal(leavesChunk, sec, 4, 0, 4, leaves);
    const leavesAccess = createWorldMeshAccess(new Map([['0,0', leavesChunk]]));
    const leavesMesh = meshChunkSection(leavesChunk, sec, leavesAccess, { atlas, greedy: false });
    expect(leavesMesh.opaque.quads).toBe(0);
    expect(leavesMesh.alpha.quads).toBe(6);
    expect(leavesMesh.semi.quads).toBe(0);
    const plantChunk = emptyChunk();
    setLocal(plantChunk, sec, 5, 0, 5, blocks.stateOf('grass'));
    const plantMesh = meshChunkSection(plantChunk, sec, createWorldMeshAccess(new Map([['0,0', plantChunk]])), { atlas, greedy: false });
    expect(plantMesh.opaque.quads).toBe(0);
    expect(plantMesh.alpha.quads).toBeGreaterThan(0);
    expect(plantMesh.semi.quads).toBe(0);
  });

  it('地表网格有非零天光且顶点数合理，三通道语义正确', () => {
    const generator = new WorldGenerator(42);
    const chunks = new Map<string, ChunkColumn>();
    for (let cz = -1; cz <= 1; cz++) for (let cx = -1; cx <= 1; cx++) chunks.set(`${cx},${cz}`, generator.generateChunk(cx, cz));
    const chunk = chunks.get('0,0')!;
    const access = createWorldMeshAccess(chunks);
    let targetSection = -1;
    for (let s = chunk.sections.length - 1; s >= 0; s--) {
      const section = chunk.sections[s];
      if (section && section.nonAirCount > 0) { targetSection = s; break; }
    }
    expect(targetSection).toBeGreaterThanOrEqual(0);
    const mesh = meshChunkSection(chunk, targetSection, access, { atlas, greedy: true, ao: true, smoothLighting: true });
    expect(mesh.quads).toBeGreaterThan(0);
    let maxSky = 0; let skySum = 0; let vertexCount = 0;
    for (const data of [mesh.opaque, mesh.alpha, mesh.semi]) {
      expect(data.vertices.length % (12 * 4)).toBe(0);
      expect(data.indices.length).toBe(data.quads * 6);
      for (let i = 0; i < data.vertices.length; i += 12) {
        skySum += data.vertices[i + 9]!;
        if (data.vertices[i + 9]! > maxSky) maxSky = data.vertices[i + 9]!;
        vertexCount++;
      }
    }
    expect(vertexCount).toBeGreaterThan(100);
    expect(maxSky).toBeGreaterThan(0.5);
    expect(skySum).toBeGreaterThan(0);
  });

  it('全包围地下 section 六个邻接全不透明时 quads=0；seed42 (0,0) y=-40 完全封闭', () => {
    const chunks = new Map<string, ChunkColumn>();
    for (let cz = -1; cz <= 1; cz++) for (let cx = -1; cx <= 1; cx++) {
      const chunk = emptyChunk(cx, cz);
      for (let s = 0; s <= 2; s++) {
        const section = chunk.ensureSection(s);
        for (let z = 0; z < 16; z++) for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) section.setLocal(x, y, z, stone);
      }
      chunks.set(`${cx},${cz}`, chunk);
    }
    const access = createWorldMeshAccess(chunks);
    const enclosed = meshChunkSection(chunks.get('0,0')!, 1, access, { atlas, greedy: false });
    expect(enclosed.quads).toBe(0);
    const generator = new WorldGenerator(42);
    const generated = generator.generateChunk(0, 0);
    const sectionIndex = Math.floor((-40 - WORLD_MIN_Y) / 16);
    const section = generated.getSection(sectionIndex);
    expect(section).not.toBeNull();
    let airCells = 0;
    for (let z = 0; z < 16; z++) for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
      if (section!.getLocal(x, y, z) === 0) airCells++;
    }
    expect(airCells).toBe(0);
    const baseY = WORLD_MIN_Y + sectionIndex * 16;
    const enclosing: MeshAccess = {
      getBlock: (x, y, z) => (x >= 0 && x < 16 && z >= 0 && z < 16 && y >= baseY && y < baseY + 16 ? generated.getBlockState(x, y, z) : stone),
      getSkyLight: () => 0,
      getBlockLight: () => 0,
    };
    expect(meshChunkSection(generated, sectionIndex, enclosing, { atlas, greedy: true, ao: true, smoothLighting: true }).quads).toBe(0);
  });
});

describe('render/mesher 贪心合并', () => {
  it('16×16 均匀平面合并为极少 quad，贴图 UV 覆盖整面平铺', () => {
    const chunk = emptyChunk();
    const sec = 4;
    for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) setLocal(chunk, sec, x, 0, z, stone);
    const access = createWorldMeshAccess(new Map([['0,0', chunk]]));
    const plain = meshChunkSection(chunk, sec, access, { atlas, greedy: false, ao: true, smoothLighting: true });
    const greedy = meshChunkSection(chunk, sec, access, { atlas, greedy: true, ao: true, smoothLighting: true });
    expect(plain.quads).toBeGreaterThanOrEqual(500);
    expect(greedy.quads).toBeLessThanOrEqual(8);
    expect(1 - greedy.quads / plain.quads).toBeGreaterThanOrEqual(0.95);
    const topQuads = quadList(greedy.opaque).filter((q) => q.vertices.every((v) => v.ny === 1));
    expect(topQuads.length).toBe(1);
    const uvs = topQuads[0]!.vertices.map((v) => Math.max(v.u, v.v));
    expect(Math.max(...uvs)).toBeGreaterThanOrEqual(16);
  });

  it('代表性地形网格面数下降 ≥50% 且合并后 quad 顶点光照一致、不同 AO 不误合并', () => {
    const generator = new WorldGenerator(20261225, { carvers: false, ores: false, features: false, structures: false });
    const chunks = new Map<string, ChunkColumn>();
    for (let cz = 0; cz < 8; cz++) for (let cx = 0; cx < 8; cx++) chunks.set(`${cx},${cz}`, generator.generateChunk(cx, cz));
    const access = createWorldMeshAccess(chunks);
    let plainQuads = 0; let greedyQuads = 0; let mergedQuads = 0; let mergedLightMismatch = 0;
    for (const chunk of chunks.values()) {
      for (let s = 0; s < chunk.sections.length; s++) {
        const section = chunk.sections[s];
        if (!section || section.nonAirCount === 0) continue;
        const plain = meshChunkSection(chunk, s, access, { atlas, greedy: false, ao: true, smoothLighting: true });
        if (plain.quads === 0) continue;
        const greedy = meshChunkSection(chunk, s, access, { atlas, greedy: true, ao: true, smoothLighting: true });
        plainQuads += plain.quads; greedyQuads += greedy.quads;
        for (const data of [greedy.opaque, greedy.alpha, greedy.semi]) {
          for (const quad of quadList(data)) {
            const xs = quad.vertices.map((v) => v.x); const ys = quad.vertices.map((v) => v.y); const zs = quad.vertices.map((v) => v.z);
            const span = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys), Math.max(...zs) - Math.min(...zs));
            if (span <= 1.0001) continue;
            mergedQuads++;
            const first = quad.vertices[0]!;
            for (const vertex of quad.vertices) {
              if (vertex.sky !== first.sky || vertex.block !== first.block || vertex.ao !== first.ao) mergedLightMismatch++;
            }
          }
        }
      }
    }
    expect(plainQuads).toBeGreaterThan(1000);
    expect(1 - greedyQuads / plainQuads).toBeGreaterThanOrEqual(0.5);
    expect(greedyQuads).toBeLessThan(plainQuads);
    expect(mergedQuads).toBeGreaterThan(0);
    expect(mergedLightMismatch).toBe(0);

    // 不同 AO 的两块相邻顶面不得合并。
    const chunk = emptyChunk();
    const sec = 4;
    setLocal(chunk, sec, 2, 0, 2, stone);
    setLocal(chunk, sec, 3, 0, 2, stone);
    setLocal(chunk, sec, 1, 1, 3, stone);
    const access2 = createWorldMeshAccess(new Map([['0,0', chunk]]));
    const greedyAo = meshChunkSection(chunk, sec, access2, { atlas, greedy: true, ao: true, smoothLighting: true });
    const topWithAo = quadList(greedyAo.opaque).filter((q) => q.vertices.every((v) => v.ny === 1 && v.y === 1));
    expect(topWithAo.length).toBeGreaterThanOrEqual(2);
    for (const quad of topWithAo) {
      const xs = quad.vertices.map((v) => v.x);
      expect(Math.max(...xs) - Math.min(...xs)).toBeLessThanOrEqual(1.0001);
    }
    const greedyFlat = meshChunkSection(chunk, sec, access2, { atlas, greedy: true, ao: false, smoothLighting: false });
    const topFlat = quadList(greedyFlat.opaque).filter((q) => q.vertices.every((v) => v.ny === 1 && v.y === 1));
    expect(topFlat.some((q) => { const xs = q.vertices.map((v) => v.x); return Math.max(...xs) - Math.min(...xs) > 1.5; })).toBe(true);
  });
});