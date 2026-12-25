import { describe, expect, it } from 'vitest';
import { defaultState } from '@mc/core';
import { ChunkColumn } from '../src/chunk';
import {
  STRUCTURE_PROVIDERS,
  startBoundingChunks,
  type StructureStart,
} from '../src/gen/structures';
import { collectStarts, terrainFor } from './structureTestUtils';

const SEEDS = [777, 12345, 2024, 99];
const LAND_TYPES = ['watchtower', 'mineshaft', 'stronghold', 'desert_temple', 'jungle_temple'];
const OCEAN_TYPES = [
  'monument', 'shipwreck', 'ocean_ruins', 'buried_treasure', 'fossil', 'amethyst_geode',
];

function regionStructureCounts(seed: number): Record<string, number> {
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
  return counts;
}

describe('P2-013/P2-014 结构接入真实生成器', () => {
  it('4 个种子在 ±256 格（17×17 区块）内全部陆地结构类型放置数 > 0', () => {
    for (const seed of SEEDS) {
      const counts = regionStructureCounts(seed);
      for (const type of LAND_TYPES) {
        expect(counts[type] ?? 0, `seed ${seed} land ${type}`).toBeGreaterThan(0);
      }
    }
  });

  it('4 个种子在 ±256 格内 6 类水下结构全部出现', () => {
    for (const seed of SEEDS) {
      const counts = regionStructureCounts(seed);
      for (const type of OCEAN_TYPES) {
        expect(counts[type] ?? 0, `seed ${seed} ocean ${type}`).toBeGreaterThan(0);
      }
    }
  });

  it('真实生成区块中的结构标志方块：矿井铁轨、神殿宝箱/火把与要塞 y=20..40', () => {
    const seed = 12345;
    const { terrain, generator } = terrainFor(seed);
    const scan = (start: StructureStart, blockName: string): number => {
      const target = defaultState(blockName);
      let count = 0;
      for (const [cx, cz] of startBoundingChunks(start)) {
        const column = new ChunkColumn(cx, cz);
        generator.generateIntoColumn(column, cx, cz, { carve: false, ores: false, features: false });
        const box = start.boundingBox;
        const x0 = Math.max(box.minX, cx * 16);
        const x1 = Math.min(box.maxX, cx * 16 + 15);
        const z0 = Math.max(box.minZ, cz * 16);
        const z1 = Math.min(box.maxZ, cz * 16 + 15);
        for (let x = x0; x <= x1; x++) {
          for (let z = z0; z <= z1; z++) {
            for (let y = box.minY; y <= box.maxY; y++) {
              if (column.getBlockState(((x % 16) + 16) % 16, y, ((z % 16) + 16) % 16) === target) count++;
            }
          }
        }
      }
      return count;
    };
    const providers = new Map(STRUCTURE_PROVIDERS.map((provider) => [provider.type, provider]));
    for (const [type, blockName] of [
      ['mineshaft', 'rail'],
      ['desert_temple', 'chest'],
      ['desert_temple', 'torch'],
      ['jungle_temple', 'chest'],
      ['jungle_temple', 'torch'],
    ] as const) {
      const provider = providers.get(type)!;
      const starts = collectStarts(provider, seed, terrain, 3);
      expect(starts.length).toBeGreaterThan(0);
      expect(scan(starts[0]!, blockName), `${type} ${blockName}`).toBeGreaterThan(0);
    }
    const stronghold = providers.get('stronghold')!;
    const starts = collectStarts(stronghold, seed, terrain, 3);
    expect(starts.length).toBeGreaterThan(0);
    for (const start of starts) {
      expect(start.originY).toBeGreaterThanOrEqual(20);
      expect(start.originY).toBeLessThanOrEqual(40);
    }
  });
});
