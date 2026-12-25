import { describe, expect, it } from 'vitest';
import { blockByName, defaultState } from '@mc/core';
import { ChunkColumn } from '../src/chunk';
import {
  LAND_STRUCTURE_PROVIDERS,
  STRUCTURE_PROVIDERS,
  placeStructureStart,
  startBoundingChunks,
  type StructureProvider,
  type StructureStart,
} from '../src/gen/structures';
import { MapWriter, collectStarts, findProviderStart, terrainFor } from './structureTestUtils';

const LAND_TYPES = ['watchtower', 'mineshaft', 'stronghold', 'desert_temple', 'jungle_temple'];
const SEEDS = [777, 12345, 2024, 99];

function generateStartChunks(
  seed: number,
  provider: StructureProvider,
  start: StructureStart,
): Map<string, ChunkColumn> {
  const { generator } = terrainFor(seed);
  const columns = new Map<string, ChunkColumn>();
  for (const [cx, cz] of startBoundingChunks(start)) {
    const column = new ChunkColumn(cx, cz);
    generator.generateIntoColumn(column, cx, cz, { carve: false, ores: false, features: false });
    columns.set(`${cx},${cz}`, column);
  }
  void provider;
  return columns;
}

function countBlockInBbox(
  start: StructureStart,
  columns: Map<string, ChunkColumn>,
  blockName: string,
): number {
  const target = defaultState(blockName);
  const box = start.boundingBox;
  let count = 0;
  for (let x = box.minX; x <= box.maxX; x++) {
    for (let y = box.minY; y <= box.maxY; y++) {
      for (let z = box.minZ; z <= box.maxZ; z++) {
        const column = columns.get(`${Math.floor(x / 16)},${Math.floor(z / 16)}`);
        if (!column) continue;
        if (column.getBlockState(((x % 16) + 16) % 16, y, ((z % 16) + 16) % 16) === target) count++;
      }
    }
  }
  return count;
}

describe('P2-013 结构内容 2：废弃矿井、要塞、沙漠神殿、丛林神庙', () => {
  it('导出 5 种陆地结构 type 唯一且齐全，最终 11 个 provider 齐全，新增方块已注册', () => {
    expect(LAND_STRUCTURE_PROVIDERS).toHaveLength(5);
    const landTypes = LAND_STRUCTURE_PROVIDERS.map((provider) => provider.type);
    for (const type of LAND_TYPES) expect(landTypes).toContain(type);
    expect(new Set(landTypes).size).toBe(5);
    expect(STRUCTURE_PROVIDERS).toHaveLength(11);
    expect(new Set(STRUCTURE_PROVIDERS.map((provider) => provider.type)).size).toBe(11);
    for (const blockName of ['rail', 'chest', 'torch', 'oak_door', 'bookshelf', 'iron_bars']) {
      expect(blockByName(blockName), blockName).toBeDefined();
    }
  });

  it('4 个种子在 rx,rz∈[-3,3] 内每种结构 ≥1 个起始点，同一参数两次 starts 全等', () => {
    for (const seed of SEEDS) {
      const { terrain } = terrainFor(seed);
      for (const provider of STRUCTURE_PROVIDERS) {
        const starts = collectStarts(provider, seed, terrain, 3);
        expect(starts.length, `${seed} ${provider.type}`).toBeGreaterThanOrEqual(1);
        const first = provider.getStart(seed, -3, -3, terrain);
        const firstAgain = provider.getStart(seed, -3, -3, terrain);
        expect(JSON.stringify(first)).toBe(JSON.stringify(firstAgain));
        for (const start of starts) {
          const again = provider.getStart(seed, start.rx, start.rz, terrain);
          expect(JSON.stringify(again)).toBe(JSON.stringify(start));
        }
      }
    }
  });

  it('每个真实起始点都能放置且中心区块写入方块；越界目标区块(200,200)写入 0 方块', () => {
    const seed = 12345;
    const { terrain } = terrainFor(seed);
    for (const provider of LAND_STRUCTURE_PROVIDERS) {
      const start = findProviderStart(provider, seed, terrain);
      expect(start, provider.type).not.toBeNull();
      const centerWriter = new MapWriter();
      const centerResult = placeStructureStart(
        provider,
        start!,
        terrain,
        centerWriter,
        { chunkX: start!.chunkX, chunkZ: start!.chunkZ },
      );
      expect(centerResult.written, provider.type).toBeGreaterThan(0);
      expect(centerResult.nonAir, provider.type).toBeGreaterThan(0);
      expect(centerWriter.blocks.size).toBeGreaterThan(0);
      const outsideWriter = new MapWriter();
      const outsideResult = placeStructureStart(
        provider,
        start!,
        terrain,
        outsideWriter,
        { chunkX: 200, chunkZ: 200 },
      );
      expect(outsideResult.written).toBe(0);
      expect(outsideWriter.blocks.size).toBe(0);
    }
  });

  it('接入生成器：4 个种子 ±256 格（17×17 区块）内 5 类陆地结构放置数均 > 0', () => {
    for (const seed of SEEDS) {
      const { generator } = terrainFor(seed);
      const counts: Record<string, number> = {};
      for (let cz = -16; cz <= 16; cz++) {
        for (let cx = -16; cx <= 16; cx++) {
          const column = new ChunkColumn(cx, cz);
          const placed = generator.placeStructuresOnColumn(column, cx, cz);
          for (const [type, count] of Object.entries(placed)) {
            counts[type] = (counts[type] ?? 0) + count;
          }
        }
      }
      for (const type of LAND_TYPES) {
        expect(counts[type] ?? 0, `seed ${seed} ${type}`).toBeGreaterThan(0);
      }
    }
  });

  it('标志性方块：矿井含铁轨，沙漠/丛林神殿含宝箱与火把', () => {
    const seed = 12345;
    const { terrain } = terrainFor(seed);
    const mineshaft = findProviderStart(
      LAND_STRUCTURE_PROVIDERS.find((p) => p.type === 'mineshaft')!,
      seed,
      terrain,
    );
    expect(mineshaft).not.toBeNull();
    const mineshaftCols = generateStartChunks(seed, LAND_STRUCTURE_PROVIDERS[1]!, mineshaft!);
    expect(countBlockInBbox(mineshaft!, mineshaftCols, 'rail')).toBeGreaterThan(0);
    for (const type of ['desert_temple', 'jungle_temple']) {
      const provider = LAND_STRUCTURE_PROVIDERS.find((p) => p.type === type)!;
      const start = findProviderStart(provider, seed, terrain);
      expect(start).not.toBeNull();
      const cols = generateStartChunks(seed, provider, start!);
      expect(countBlockInBbox(start!, cols, 'chest'), type).toBeGreaterThan(0);
      expect(countBlockInBbox(start!, cols, 'torch'), type).toBeGreaterThan(0);
    }
  });

  it('要塞位于 y=20..40 且起始点确定性', () => {
    const seed = 12345;
    const { terrain } = terrainFor(seed);
    const provider = LAND_STRUCTURE_PROVIDERS.find((p) => p.type === 'stronghold')!;
    const starts = collectStarts(provider, seed, terrain, 3);
    expect(starts.length).toBeGreaterThan(0);
    for (const start of starts) {
      expect(start.originY).toBeGreaterThanOrEqual(20);
      expect(start.originY).toBeLessThanOrEqual(40);
      expect(start.boundingBox.minY).toBeGreaterThanOrEqual(20);
      expect(start.boundingBox.maxY).toBeLessThanOrEqual(40);
    }
    const first = starts[0]!;
    const columns = generateStartChunks(seed, provider, first);
    expect(columns.size).toBeGreaterThan(0);
  });

  it('真实起始点列表与起始点坐标在两次查询中完全一致', () => {
    const seed = 12345;
    const { terrain } = terrainFor(seed);
    for (const provider of LAND_STRUCTURE_PROVIDERS) {
      const a = collectStarts(provider, seed, terrain, 3);
      const b = collectStarts(provider, seed, terrain, 3);
      expect(a.length).toBeGreaterThan(0);
      expect(JSON.stringify(a)).toBe(JSON.stringify(b));
      for (const start of a) {
        expect(start.originX).toBeGreaterThanOrEqual(-384);
        expect(start.originX).toBeLessThanOrEqual(512);
      }
    }
  });
});
