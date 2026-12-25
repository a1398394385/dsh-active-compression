import { describe, expect, it } from 'vitest';
import { BIOME_COUNT, BIOME_NAMES, BIOMES, BiomeSource, biomeById, biomeByName } from '../src/gen/biomes';

describe('生物群系源', () => {
  it('15 种群系常量齐全且 BIOMES 表项数 = 15', () => {
    const expected = [
      'ocean',
      'deep_ocean',
      'beach',
      'plains',
      'forest',
      'birch_forest',
      'taiga',
      'snowy_taiga',
      'desert',
      'savanna',
      'jungle',
      'swamp',
      'mountains',
      'cherry_grove',
      'river',
    ];
    expect([...BIOME_NAMES]).toEqual(expected);
    expect(BIOMES).toHaveLength(15);
    expect(BIOME_COUNT).toBe(15);
    for (let id = 0; id < 15; id++) {
      const biome = biomeById(id);
      expect(biome.id).toBe(id);
      expect(biome.name).toBe(expected[id]);
      expect(['grass_block', 'sand', 'gravel', 'stone', 'snow_block']).toContain(biome.surface);
      expect(typeof biome.subSurface).toBe('string');
      expect(biome.subSurface.length).toBeGreaterThan(0);
      expect(biomeByName(biome.name).id).toBe(id);
    }
  });

  it('固定种子 64×64 抽样海洋占比在 [10%,70%] 且陆地至少 3 种非海洋群系', () => {
    const source = new BiomeSource(12345);
    let oceanCount = 0;
    let total = 0;
    const landBiomes = new Set<number>();
    for (let i = 0; i < 64; i++) {
      for (let j = 0; j < 64; j++) {
        const x = i * 12 - 384;
        const z = j * 12 - 384;
        const id = source.biomeAt(x, z);
        expect(id).toBeGreaterThanOrEqual(0);
        expect(id).toBeLessThan(15);
        if (id === 0 || id === 1) oceanCount++;
        else if (id !== 2 && id !== 14) landBiomes.add(id);
        total++;
      }
    }
    expect(total).toBe(4096);
    const ratio = oceanCount / total;
    expect(ratio).toBeGreaterThanOrEqual(0.1);
    expect(ratio).toBeLessThanOrEqual(0.7);
    expect(landBiomes.size).toBeGreaterThanOrEqual(3);
  });

  it('BiomeSource 同种子确定且不同种子可区分', () => {
    const a = new BiomeSource(42);
    const b = new BiomeSource(42);
    const c = new BiomeSource(43);
    let differs = 0;
    for (let i = 0; i < 50; i++) {
      const x = i * 31;
      const z = i * 17;
      expect(a.biomeAt(x, z)).toBe(b.biomeAt(x, z));
      if (a.biomeAt(x, z) !== c.biomeAt(x, z)) differs++;
    }
    expect(differs).toBeGreaterThan(0);
  });

  it('飞越 2000 格路径出现至少 3 种非海洋群系', () => {
    const source = new BiomeSource(12345);
    const land = new Set<number>();
    for (let x = 0; x <= 2000; x += 8) {
      const id = source.biomeAt(x, 0);
      if (id !== 0 && id !== 1 && id !== 2 && id !== 14) land.add(id);
    }
    expect(land.size).toBeGreaterThanOrEqual(3);
  });
});
