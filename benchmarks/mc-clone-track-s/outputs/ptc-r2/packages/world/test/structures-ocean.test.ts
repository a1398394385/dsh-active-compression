import { describe, expect, it } from 'vitest';
import { STATE_COUNT, SEA_LEVEL, blocks } from '@mc/core';
import { OCEAN_STRUCTURE_PROVIDERS, WorldGenerator, placeLayout, providerByType, type StructureProvider, type StructureWorldAccess } from '@mc/world';

describe('world/structures ocean', () => {
  it('导出全部 6 个海洋/地下结构 provider 且新增方块已注册', () => {
    expect(OCEAN_STRUCTURE_PROVIDERS.map((p) => p.type)).toEqual(['monument', 'shipwreck', 'ocean_ruins', 'buried_treasure', 'fossil', 'amethyst_geode']);
    const names = ['prismarine', 'prismarine_bricks', 'dark_prismarine', 'sea_lantern', 'sponge', 'gold_block', 'amethyst_block', 'budding_amethyst', 'amethyst_cluster', 'smooth_basalt', 'calcite', 'bone_block', 'sand', 'chest'];
    for (const name of names) {
      expect(() => blocks.stateOf(name), name).not.toThrow();
    }
  });

  it('水下 place：每种结构写入 >50 方块，包围盒内无残留水；沉船 2 箱、埋藏宝藏地表下 4 格', () => {
    const generator = new WorldGenerator(20261225);
    const world: StructureWorldAccess = { columnHeight: (x, z) => generator.columnHeight(x, z), biomeAt: (x, z) => generator.biomeAt(x, z) };
    const oceanBiomeId = generator.biomeAt(0, 0) === 0 || generator.biomeAt(0, 0) === 1 ? generator.biomeAt(0, 0) : null;
    void oceanBiomeId;
    const underwater = ['monument', 'shipwreck', 'ocean_ruins'];
    for (const type of underwater) {
      const provider = providerByType(type);
      let sampled = 0;
      for (let rz = -3; rz <= 3 && sampled < 20; rz++) {
        for (let rx = -3; rx <= 3 && sampled < 20; rx++) {
          for (const seed of [777, 12345, 2024, 99, 20261225]) {
            if (sampled >= 20) break;
            const start = provider.locate(seed, rx, rz, world);
            if (!start) continue;
            const writes = placeLayout(start, world);
            const nonAir = writes.filter((w) => w.block !== 'air').length;
            expect(nonAir, type).toBeGreaterThan(50);
            const map = new Map<string, string>();
            for (const piece of start.pieces) {
              if (!piece.clearWater) continue;
              for (let y = piece.minY; y <= piece.maxY; y++) for (let z = piece.minZ; z <= piece.maxZ; z++) for (let x = piece.minX; x <= piece.maxX; x++) {
                map.set(`${x},${y},${z}`, 'water');
              }
            }
            for (const write of writes) map.set(`${write.x},${write.y},${write.z}`, write.block);
            let waterLeft = 0;
            for (const piece of start.pieces) {
              if (!piece.clearWater) continue;
              for (let y = piece.minY; y <= piece.maxY; y++) for (let z = piece.minZ; z <= piece.maxZ; z++) for (let x = piece.minX; x <= piece.maxX; x++) {
                if (map.get(`${x},${y},${z}`) === 'water') waterLeft++;
              }
            }
            expect(waterLeft, type).toBe(0);
            if (type === 'shipwreck') expect(writes.filter((w) => w.block === 'chest')).toHaveLength(2);
            sampled++;
          }
        }
      }
      expect(sampled, type).toBe(20);
    }
    const providers = ['buried_treasure', 'fossil', 'amethyst_geode'];
    for (const type of providers) {
      const provider = providerByType(type);
      let writesCount = 0;
      for (let rz = -3; rz <= 3 && writesCount === 0; rz++) {
        for (let rx = -3; rx <= 3 && writesCount === 0; rx++) {
          const start = provider.locate(20261225, rx, rz, world);
          if (!start) continue;
          const writes = placeLayout(start, world);
          expect(writes.filter((w) => w.block !== 'air').length).toBeGreaterThan(50);
          if (type === 'buried_treasure') {
            const chest = writes.find((w) => w.block === 'chest');
            expect(chest).not.toBeUndefined();
            const height = world.columnHeight(chest!.x, chest!.z);
            expect(height - chest!.y).toBe(4);
          }
          writesCount = writes.length;
        }
      }
      expect(writesCount).toBeGreaterThan(0);
    }
  }, 60000);

  it('4 个种子 rx/rz∈[-3,3] 每种结构 ≥1 起点且同参数两次 starts 全等', () => {
    const generator = new WorldGenerator(20261225);
    const world: StructureWorldAccess = { columnHeight: (x, z) => generator.columnHeight(x, z), biomeAt: (x, z) => generator.biomeAt(x, z) };
    for (const seed of [777, 12345, 2024, 99]) {
      for (const provider of OCEAN_STRUCTURE_PROVIDERS) {
        let found = false;
        let foundRx = 0; let foundRz = 0;
        for (let rz = -3; rz <= 3 && !found; rz++) {
          for (let rx = -3; rx <= 3 && !found; rx++) {
            const start = provider.locate(seed, rx, rz, world);
            if (start) { found = true; foundRx = rx; foundRz = rz; }
          }
        }
        expect(found, `${seed}:${provider.type}`).toBe(true);
        const a = provider.locate(seed, foundRx, foundRz, world);
        const b = provider.locate(seed, foundRx, foundRz, world);
        expect(JSON.stringify(b)).toBe(JSON.stringify(a));
      }
    }
  }, 30000);
});
