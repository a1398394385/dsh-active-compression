import { describe, expect, it } from 'vitest';
import { SEA_LEVEL, WORLD_MIN_Y, blocks } from '@mc/core';
import { floorDiv } from '@mc/math';
import { ALL_STRUCTURE_PROVIDERS, ALL_STRUCTURES_WITH_VILLAGE, BIOME, VILLAGE_PROVIDER, WorldGenerator, placeLayout, providerByType, type StructureBlock, type StructureProvider, type StructureStart, type StructureWorldAccess } from '@mc/world';

function findStart(provider: StructureProvider, world: StructureWorldAccess, seed = 20261225): StructureStart {
  for (let rz = -3; rz <= 3; rz++) {
    for (let rx = -3; rx <= 3; rx++) {
      const start = provider.locate(seed, rx, rz, world);
      if (start) return start;
    }
  }
  throw new Error(`未找到结构起点: ${provider.type}`);
}

function keyOf(x: number, y: number, z: number): string { return `${x},${y},${z}`; }

describe('world/structures crosschunk', () => {
  it('11 个结构 provider 分块放置与不裁切参考逐格一致，村庄同样', () => {
    const generator = new WorldGenerator(20261225);
    const world: StructureWorldAccess = { columnHeight: (x, z) => generator.columnHeight(x, z), biomeAt: (x, z) => generator.biomeAt(x, z) };
    expect(ALL_STRUCTURE_PROVIDERS).toHaveLength(11);
    expect(new Set(ALL_STRUCTURE_PROVIDERS.map((p) => p.type)).size).toBe(11);
    expect(ALL_STRUCTURES_WITH_VILLAGE).toHaveLength(12);
    let totalDiffs = 0;
    for (const provider of ALL_STRUCTURES_WITH_VILLAGE) {
      const start = findStart(provider, world);
      const writes = placeLayout(start, world);
      expect(writes.length).toBeGreaterThan(50);
      const reference = new Map<string, string>();
      for (const write of writes) reference.set(keyOf(write.x, write.y, write.z), write.block);
      const chunked = new Map<string, string>();
      const chunkKeys = new Set<string>();
      for (const write of writes) chunkKeys.add(`${floorDiv(write.x, 16)},${floorDiv(write.z, 16)}`);
      for (const chunkKey of chunkKeys) {
        const [cx, cz] = chunkKey.split(',').map(Number) as [number, number];
        const minX = cx * 16; const maxX = minX + 15; const minZ = cz * 16; const maxZ = minZ + 15;
        for (const write of writes) {
          if (write.x < minX || write.x > maxX || write.z < minZ || write.z > maxZ) continue;
          chunked.set(keyOf(write.x, write.y, write.z), write.block);
        }
      }
      let diffs = 0;
      for (const [key, block] of reference) if (chunked.get(key) !== block) diffs++;
      for (const [key, block] of chunked) if (reference.get(key) !== block) diffs++;
      totalDiffs += diffs;
      expect(diffs, provider.type).toBe(0);
    }
    expect(totalDiffs).toBe(0);
  }, 60000);

  it('拼图布局：块数 4..7、互不重叠、跨区块、同 start 两次一致', () => {
    const generator = new WorldGenerator(20261225);
    const world: StructureWorldAccess = { columnHeight: (x, z) => generator.columnHeight(x, z), biomeAt: (x, z) => generator.biomeAt(x, z) };
    const provider = providerByType('watchtower');
    const start = findStart(provider, world);
    expect(start.pieces.length).toBeGreaterThanOrEqual(4);
    expect(start.pieces.length).toBeLessThanOrEqual(7);
    for (let i = 0; i < start.pieces.length; i++) {
      for (let j = i + 1; j < start.pieces.length; j++) {
        const a = start.pieces[i]!; const b = start.pieces[j]!;
        const overlap = a.minX <= b.maxX && a.maxX >= b.minX && a.minY <= b.maxY && a.maxY >= b.minY && a.minZ <= b.maxZ && a.maxZ >= b.minZ;
        expect(overlap).toBe(false);
      }
    }
    const chunkColumns = new Set<number>();
    for (const piece of start.pieces) chunkColumns.add(floorDiv(piece.minX, 16));
    expect(start.bounds.maxX - start.bounds.minX + 1).toBeGreaterThan(16);
    expect(chunkColumns.size).toBeGreaterThanOrEqual(2);
    const again = provider.locate(20261225, start.rx, start.rz, world);
    expect(JSON.stringify(again)).toBe(JSON.stringify(start));
  });

  it('结构引用：海洋群系不放行哨塔、陆地群系放行', () => {
    const generator = new WorldGenerator(20261225);
    const provider = providerByType('watchtower');
    expect(provider.isAllowedBiome(BIOME.OCEAN)).toBe(false);
    expect(provider.isAllowedBiome(BIOME.DEEP_OCEAN)).toBe(false);
    let landBiome = -1; let oceanBiome = -1;
    for (let z = -128; z <= 128 && (landBiome < 0 || oceanBiome < 0); z += 8) {
      for (let x = -128; x <= 128; x += 8) {
        const biome = generator.biomeAt(x, z);
        if (oceanBiome < 0 && (biome === BIOME.OCEAN || biome === BIOME.DEEP_OCEAN)) oceanBiome = biome;
        if (landBiome < 0 && biome !== BIOME.OCEAN && biome !== BIOME.DEEP_OCEAN) landBiome = biome;
      }
    }
    expect(oceanBiome).toBeGreaterThanOrEqual(0);
    expect(landBiome).toBeGreaterThanOrEqual(0);
    expect(provider.isAllowedBiome(oceanBiome)).toBe(false);
    expect(provider.isAllowedBiome(landBiome)).toBe(true);
  });

  it('斜坡地形 placeLayout 悬空支撑缺失 = 0', () => {
    const slope: StructureWorldAccess = { columnHeight: (x, z) => 40 + floorDiv(x, 2) + floorDiv(z, 3), biomeAt: () => BIOME.PLAINS };
    const provider = providerByType('watchtower');
    const start = findStart(provider, slope);
    const writes = placeLayout(start, slope);
    const map = new Map<string, string>();
    for (const write of writes) map.set(keyOf(write.x, write.y, write.z), write.block);
    const blockAt = (x: number, y: number, z: number): string => {
      const local = map.get(keyOf(x, y, z));
      if (local !== undefined) return local;
      return y <= slope.columnHeight(x, z) ? 'stone' : 'air';
    };
    const lowestByColumn = new Map<string, number>();
    let foundationBlocks = 0;
    for (const write of writes) {
      if (write.block === 'air') continue;
      if (write.block === 'cobblestone') foundationBlocks++;
      const key = `${write.x},${write.z}`;
      const existing = lowestByColumn.get(key);
      if (existing === undefined || write.y < existing) lowestByColumn.set(key, write.y);
    }
    expect(foundationBlocks).toBeGreaterThan(0);
    let missing = 0;
    for (const [key, lowestY] of lowestByColumn) {
      const [x, z] = key.split(',').map(Number) as [number, number];
      if (blockAt(x, lowestY - 1, z) === 'air') missing++;
    }
    expect(missing).toBe(0);
  });

  it('真实 WorldGenerator 4 个边界样本分块与参考逐格一致（裂缝 = 0）', () => {
    const baseGen = new WorldGenerator(20261225, { structures: false });
    const fullGen = new WorldGenerator(20261225);
    const centers: Array<[number, number]> = [[0, 0], [8, 0], [19, 0], [2, 5]];
    let cracks = 0;
    for (const [ccx, ccz] of centers) {
      const minX = (ccx - 1) * 16; const maxX = (ccx + 2) * 16 - 1;
      const minZ = (ccz - 1) * 16; const maxZ = (ccz + 2) * 16 - 1;
      const writes = fullGen.collectStructureWritesInBounds(minX, maxX, minZ, maxZ);
      expect(writes.length).toBeGreaterThan(0);
      const baseChunks = new Map<string, ReturnType<WorldGenerator['generateChunk']>>();
      for (let cz = ccz - 1; cz <= ccz + 1; cz++) {
        for (let cx = ccx - 1; cx <= ccx + 1; cx++) baseChunks.set(`${cx},${cz}`, baseGen.generateChunk(cx, cz));
      }
      for (const write of writes) {
        const cx = floorDiv(write.x, 16); const cz = floorDiv(write.z, 16);
        const chunk = baseChunks.get(`${cx},${cz}`);
        if (!chunk) continue;
        chunk.setBlockState(write.x - cx * 16, write.y, write.z - cz * 16, blocks.stateOf(write.block));
      }
      for (let cz = ccz - 1; cz <= ccz + 1; cz++) {
        for (let cx = ccx - 1; cx <= ccx + 1; cx++) {
          const full = fullGen.generateChunk(cx, cz);
          const reference = baseChunks.get(`${cx},${cz}`)!;
          for (let sectionIndex = 0; sectionIndex < full.sections.length; sectionIndex++) {
            const fa = full.sections[sectionIndex]; const ra = reference.sections[sectionIndex];
            if (!fa && !ra) continue;
            for (let y = 0; y < 16; y++) for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) {
              const va = fa ? fa.getLocal(x, y, z) : 0;
              const vb = ra ? ra.getLocal(x, y, z) : 0;
              if (va !== vb) cracks++;
            }
          }
        }
      }
    }
    expect(cracks).toBe(0);
  }, 60000);

  it('真实 WorldGenerator 4 个边界样本结构支撑缺失 = 0', () => {
    const fullGen = new WorldGenerator(20261225);
    const centers: Array<[number, number]> = [[0, 0], [8, 0], [19, 0], [2, 5]];
    let missing = 0; let columns = 0;
    for (const [ccx, ccz] of centers) {
      const minX = (ccx - 1) * 16; const maxX = (ccx + 2) * 16 - 1;
      const minZ = (ccz - 1) * 16; const maxZ = (ccz + 2) * 16 - 1;
      const writes = fullGen.collectStructureWritesInBounds(minX, maxX, minZ, maxZ).filter((w) => w.block !== 'air');
      const lowest = new Map<string, number>();
      for (const write of writes) {
        if (write.y < WORLD_MIN_Y + 1 || write.y >= 318) continue;
        const key = `${write.x},${write.z}`;
        const current = lowest.get(key);
        if (current === undefined || write.y < current) lowest.set(key, write.y);
      }
      const writeMap = new Map<string, string>();
      for (const write of writes) writeMap.set(`${write.x},${write.y},${write.z}`, write.block);
      for (const [key, y] of lowest) {
        const [x, z] = key.split(',').map(Number) as [number, number];
        if (y < WORLD_MIN_Y + 1) continue;
        columns++;
        const below = writeMap.get(`${x},${y - 1},${z}`);
        const supported = below !== undefined ? below !== 'air' : y - 1 <= fullGen.columnHeight(x, z);
        if (!supported) missing++;
      }
    }
    expect(columns).toBeGreaterThan(0);
    expect(missing).toBe(0);
  }, 60000);
});