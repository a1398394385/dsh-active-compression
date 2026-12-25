import { describe, expect, it } from 'vitest';
import { BIOME, BIOMES, BiomeSource } from '@mc/world';

describe('world/biomes', () => {
  it('15 种群系常量齐全且表面定义合法', () => {
    expect(BIOMES).toHaveLength(15);
    const names = BIOMES.map((biome) => biome.name);
    expect(names).toEqual([
      'ocean', 'deep_ocean', 'beach', 'plains', 'forest', 'birch_forest', 'taiga', 'snowy_taiga',
      'desert', 'savanna', 'jungle', 'swamp', 'mountains', 'cherry_grove', 'river',
    ]);
    expect(BIOME.OCEAN).toBe(0);
    expect(BIOME.RIVER).toBe(14);
    const allowed = new Set(['grass_block', 'sand', 'gravel', 'stone', 'snow_block']);
    for (const biome of BIOMES) {
      expect(allowed.has(biome.surface)).toBe(true);
      expect(typeof biome.subSurface).toBe('string');
      expect(biome.subSurface.length).toBeGreaterThan(0);
      expect(typeof biome.underWater).toBe('string');
    }
  });

  it('海洋陆地比例合理且陆地至少 3 种群系', () => {
    const source = new BiomeSource(12345);
    let ocean = 0;
    const landBiomes = new Set<number>();
    for (let iz = 0; iz < 64; iz++) {
      for (let ix = 0; ix < 64; ix++) {
        const x = ix * 24 - 768;
        const z = iz * 24 - 768;
        const id = source.biomeAt(x, z);
        if (id === BIOME.OCEAN || id === BIOME.DEEP_OCEAN) ocean++;
        else landBiomes.add(id);
      }
    }
    const ratio = ocean / 4096;
    expect(ratio).toBeGreaterThanOrEqual(0.1);
    expect(ratio).toBeLessThanOrEqual(0.7);
    expect(landBiomes.size).toBeGreaterThanOrEqual(3);
  });
});
