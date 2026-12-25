import { describe, expect, it } from 'vitest';
import { blockByName, defaultState } from '@mc/core';
import { ChunkColumn } from '../src/chunk';
import {
  OCEAN_STRUCTURE_PROVIDERS,
  STRUCTURE_PROVIDERS,
  buildStructureOps,
  placeStructureStart,
} from '../src/gen/structures';
import { MapWriter, collectStarts, findProviderStart, terrainFor } from './structureTestUtils';

const OCEAN_TYPES = [
  'monument', 'shipwreck', 'ocean_ruins', 'buried_treasure', 'fossil', 'amethyst_geode',
];
const SEEDS = [777, 12345, 2024, 99];

describe('P2-014 结构内容 3：海底神殿、沉船、海底废墟、埋藏宝藏、化石、紫晶洞', () => {
  it('导出全部 6 个 provider，且新增方块已注册', () => {
    expect(OCEAN_STRUCTURE_PROVIDERS).toHaveLength(6);
    const types = OCEAN_STRUCTURE_PROVIDERS.map((provider) => provider.type);
    expect(new Set(types).size).toBe(6);
    for (const type of OCEAN_TYPES) expect(types).toContain(type);
    expect(STRUCTURE_PROVIDERS).toHaveLength(11);
    expect(new Set(STRUCTURE_PROVIDERS.map((provider) => provider.type)).size).toBe(11);
    for (const blockName of [
      'prismarine', 'prismarine_bricks', 'sea_lantern', 'chest', 'bone_block',
      'amethyst_block', 'budding_amethyst', 'calcite', 'smooth_basalt',
    ]) {
      expect(blockByName(blockName), blockName).toBeDefined();
    }
  });

  it('水下 place 抽样 ≥20 处：每种结构写入方块 >50，包围盒内无残留水', () => {
    const seed = 12345;
    const { terrain } = terrainFor(seed);
    let samples = 0;
    for (const provider of OCEAN_STRUCTURE_PROVIDERS) {
      const starts = collectStarts(provider, seed, terrain, 3);
      expect(starts.length, provider.type).toBeGreaterThanOrEqual(3);
      for (const start of starts.slice(0, 4)) {
        const writer = new MapWriter();
        writer.fillBoxWater(start.boundingBox);
        const result = placeStructureStart(provider, start, terrain, writer);
        expect(result.written, provider.type).toBeGreaterThan(50);
        expect(result.nonAir, provider.type).toBeGreaterThan(50);
        expect(writer.countWaterInBox(start.boundingBox), provider.type).toBe(0);
        samples++;
      }
    }
    expect(samples).toBeGreaterThanOrEqual(20);
  });

  it('沉船内部保留 2 个箱子位置', () => {
    const seed = 12345;
    const { terrain } = terrainFor(seed);
    const provider = OCEAN_STRUCTURE_PROVIDERS.find((p) => p.type === 'shipwreck')!;
    const start = findProviderStart(provider, seed, terrain);
    expect(start).not.toBeNull();
    const writer = new MapWriter();
    writer.fillBoxWater(start!.boundingBox);
    placeStructureStart(provider, start!, terrain, writer);
    const chest = defaultState('chest');
    const box = start!.boundingBox;
    let chests = 0;
    for (let x = box.minX; x <= box.maxX; x++) {
      for (let y = box.minY; y <= box.maxY; y++) {
        for (let z = box.minZ; z <= box.maxZ; z++) {
          if (writer.getBlock(x, y, z) === chest) chests++;
        }
      }
    }
    expect(chests).toBe(2);
    const ops = buildStructureOps(provider, start!, terrain);
    expect(ops.filter((op) => op.stateId === chest).length).toBe(2);
  });

  it('埋藏宝藏位于地表下约 4 格', () => {
    const seed = 12345;
    const { terrain } = terrainFor(seed);
    const provider = OCEAN_STRUCTURE_PROVIDERS.find((p) => p.type === 'buried_treasure')!;
    const start = findProviderStart(provider, seed, terrain);
    expect(start).not.toBeNull();
    const writer = new MapWriter();
    placeStructureStart(provider, start!, terrain, writer);
    const chest = defaultState('chest');
    const box = start!.boundingBox;
    let chestX = 0;
    let chestY = 0;
    let chestZ = 0;
    let chests = 0;
    for (let x = box.minX; x <= box.maxX; x++) {
      for (let y = box.minY; y <= box.maxY; y++) {
        for (let z = box.minZ; z <= box.maxZ; z++) {
          if (writer.getBlock(x, y, z) === chest) {
            chests++;
            chestX = x;
            chestY = y;
            chestZ = z;
          }
        }
      }
    }
    expect(chests).toBeGreaterThan(0);
    expect(terrain.heightAt(chestX, chestZ) - chestY).toBe(4);
  });

  it('4 个种子 rx,rz∈[-3,3] 内每种结构 ≥1 次 starts 且两次 starts 全等', () => {
    for (const seed of SEEDS) {
      const { terrain } = terrainFor(seed);
      for (const provider of OCEAN_STRUCTURE_PROVIDERS) {
        const starts = collectStarts(provider, seed, terrain, 3);
        expect(starts.length, `${seed} ${provider.type}`).toBeGreaterThanOrEqual(1);
        for (const start of starts.slice(0, 3)) {
          const again = provider.getStart(seed, start.rx, start.rz, terrain);
          expect(JSON.stringify(again)).toBe(JSON.stringify(start));
        }
      }
    }
  });

  it('水下结构在生成器 ±256 内 6 类全部出现', () => {
    const seed = 12345;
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
    for (const type of OCEAN_TYPES) {
      expect(counts[type] ?? 0, `seed ${seed} ${type}`).toBeGreaterThan(0);
    }
  });
});
