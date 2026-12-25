import { describe, expect, it } from 'vitest';
import { SEA_LEVEL, STATE_COUNT, WORLD_MIN_Y, blocks } from '@mc/core';
import { floorDiv, floorMod } from '@mc/math';
import { BIOME, BIOMES, ChunkColumn, DensityCache, ORES, WorldGenerator, surfaceRuleBlock } from '@mc/world';

function blockName(chunk: ChunkColumn, lx: number, y: number, lz: number): string {
  return blocks.state(chunk.getBlockState(lx, y, lz)).block.name;
}

describe('world/gen', () => {
  it('同种子区块哈希稳定且异种子不同', () => {
    const a = new WorldGenerator(20261225).generateChunk(0, 0);
    const b = new WorldGenerator(20261225).generateChunk(0, 0);
    const c = new WorldGenerator(20261226).generateChunk(0, 0);
    expect(a.hash()).toBe(b.hash());
    expect(c.hash()).not.toBe(a.hash());
    expect(a.hash()).toHaveLength(32);
  });

  it('相邻区块共享边界高度（无断层）', () => {
    const generator = new WorldGenerator(20261225);
    let bad = 0;
    for (let z = 0; z < 16; z++) {
      const ha = generator.columnHeight(15, z);
      const hb = generator.columnHeight(16, z);
      if (Math.abs(ha - hb) > 24) bad++;
    }
    expect(bad).toBe(0);
  });

  it('每列都有地面（无空洞）', () => {
    const generator = new WorldGenerator(20261225);
    const chunks = [generator.generateChunk(0, 0), generator.generateChunk(1, 0), generator.generateChunk(0, 1)];
    let failures = 0;
    for (const chunk of chunks) {
      for (let lz = 0; lz < 16; lz++) {
        for (let lx = 0; lx < 16; lx++) {
          let hasGround = false;
          for (let y = WORLD_MIN_Y + 1; y <= SEA_LEVEL + 8; y++) {
            if (chunk.getBlockState(lx, y, lz) !== 0) { hasGround = true; break; }
          }
          if (!hasGround) failures++;
        }
      }
    }
    expect(chunks).toHaveLength(3);
    expect(failures).toBe(0);
  });

  it('stageNoise 3D 覆盖：y<0 深板岩、y<=h 石头', () => {
    const generator = new WorldGenerator(20261225);
    const chunk = new ChunkColumn(0, 0);
    const heights = generator.computeChunkHeights(0, 0, new DensityCache());
    generator.stageNoise(chunk, heights);
    const deepslate = blocks.stateOf('deepslate');
    const stone = blocks.stateOf('stone');
    let violations = 0;
    for (let lz = 0; lz < 16; lz++) {
      for (let lx = 0; lx < 16; lx++) {
        const h = heights[lx + lz * 16] ?? 0;
        for (let y = WORLD_MIN_Y; y <= -1; y++) if (chunk.getBlockState(lx, y, lz) !== deepslate) violations++;
        for (let y = 0; y <= h; y++) if (chunk.getBlockState(lx, y, lz) !== stone) violations++;
      }
    }
    expect(violations).toBe(0);
  });

  it('表面规则完整覆盖 8 类表面', () => {
    const grass = surfaceRuleBlock({ biomeId: BIOME.PLAINS, topY: 80, y: 80, depth: 0, belowSea: false, weirdness: 0 });
    const sand = surfaceRuleBlock({ biomeId: BIOME.DESERT, topY: 80, y: 80, depth: 0, belowSea: false, weirdness: 0 });
    const sandstone = surfaceRuleBlock({ biomeId: BIOME.DESERT, topY: 80, y: 76, depth: 4, belowSea: false, weirdness: 0 });
    const gravel = surfaceRuleBlock({ biomeId: BIOME.OCEAN, topY: 80, y: 80, depth: 0, belowSea: false, weirdness: 0 });
    const snow = surfaceRuleBlock({ biomeId: BIOME.SNOWY_TAIGA, topY: 80, y: 80, depth: 0, belowSea: false, weirdness: 0 });
    const mycelium = surfaceRuleBlock({ biomeId: BIOME.SWAMP, topY: 80, y: 80, depth: 0, belowSea: false, weirdness: 0.8 });
    const underSand = surfaceRuleBlock({ biomeId: BIOME.BEACH, topY: 50, y: 50, depth: 0, belowSea: true, weirdness: 0 });
    const underClay = surfaceRuleBlock({ biomeId: BIOME.JUNGLE, topY: 50, y: 50, depth: 0, belowSea: true, weirdness: 0 });
    const lava = surfaceRuleBlock({ biomeId: BIOME.PLAINS, topY: -50, y: -50, depth: 0, belowSea: false, weirdness: 0, exposedToAir: true });
    const deepslate = surfaceRuleBlock({ biomeId: BIOME.PLAINS, topY: 80, y: -10, depth: 0, belowSea: false, weirdness: 0 });
    expect(grass).toBe('grass_block');
    expect(sand).toBe('sand');
    expect(sandstone).toBe('sandstone');
    expect(gravel).toBe('gravel');
    expect(snow).toBe('snow_block');
    expect(mycelium).toBe('mycelium');
    expect(underSand).toBe('sand');
    expect(underClay).toBe('clay');
    expect(lava).toBe('lava');
    expect(deepslate).toBe('deepslate');
    const covered = new Set([grass, sand, sandstone, gravel, snow, mycelium, underClay, lava, deepslate]);
    expect(covered.size).toBe(9);
    expect(underSand).toBe('sand');
  });

  it('10 群系抽查 topSolidY 处方块等于 BIOMES[id].surface/underWater', () => {
    const generator = new WorldGenerator(20261225, { carvers: false, ores: false, features: false, structures: false });
    const found = new Map<number, { x: number; z: number; h: number }>();
    for (let z = -1200; z <= 1200 && found.size < 10; z += 24) {
      for (let x = -1200; x <= 1200 && found.size < 10; x += 24) {
        const id = generator.biomeAt(x, z);
        if (found.has(id)) continue;
        const h = generator.columnHeight(x, z);
        const belowSea = h < SEA_LEVEL;
        if (!belowSea && h > 120) continue;
        if (id === BIOME.SWAMP && generator.biomeSource.climateAt(x, z).weirdness > 0.72) continue;
        found.set(id, { x, z, h });
      }
    }
    expect(found.size).toBeGreaterThanOrEqual(10);
    let checked = 0;
    let diffs = 0;
    for (const [id, col] of found) {
      const cx = floorDiv(col.x, 16);
      const cz = floorDiv(col.z, 16);
      const chunk = generator.generateChunk(cx, cz);
      const lx = floorMod(col.x, 16);
      const lz = floorMod(col.z, 16);
      const belowSea = col.h < SEA_LEVEL;
      const encoded = belowSea ? chunk.oceanFloor[lx + lz * 16] ?? 0 : chunk.motionBlocking[lx + lz * 16] ?? 0;
      const topY = encoded - 1 + WORLD_MIN_Y;
      const actual = blockName(chunk, lx, topY, lz);
      const expected = belowSea ? BIOMES[id]!.underWater : BIOMES[id]!.surface;
      if (actual !== expected) diffs++;
      checked++;
    }
    expect(checked).toBeGreaterThanOrEqual(10);
    expect(diffs).toBe(0);
  });

  it('沙漠额外 5 层 sand→sandstone（d>3）', () => {
    const generator = new WorldGenerator(20261225, { carvers: false, ores: false, features: false, structures: false });
    let desert: { x: number; z: number; h: number } | null = null;
    for (let z = -1200; z <= 1200 && !desert; z += 24) {
      for (let x = -1200; x <= 1200; x += 24) {
        if (generator.biomeAt(x, z) !== BIOME.DESERT) continue;
        const h = generator.columnHeight(x, z);
        if (h >= SEA_LEVEL && h <= 120) { desert = { x, z, h }; break; }
      }
    }
    expect(desert).not.toBeNull();
    const col = desert as { x: number; z: number; h: number };
    const chunk = generator.generateChunk(floorDiv(col.x, 16), floorDiv(col.z, 16));
    const lx = floorMod(col.x, 16);
    const lz = floorMod(col.z, 16);
    for (let d = 0; d <= 3; d++) expect(blockName(chunk, lx, col.h - d, lz)).toBe('sand');
    for (let d = 4; d <= 8; d++) expect(blockName(chunk, lx, col.h - d, lz)).toBe('sandstone');
  });

  it('雪线 h>120 时 h 上方 3 格为 snow_block', () => {
    const generator = new WorldGenerator(20261225, { carvers: false, ores: false, features: false, structures: false });
    let peak: { x: number; z: number; h: number } | null = null;
    for (let z = -2000; z <= 2000 && !peak; z += 64) {
      for (let x = -2000; x <= 2000; x += 64) {
        const h = generator.columnHeight(x, z);
        if (h > 120) { peak = { x, z, h }; break; }
      }
    }
    expect(peak).not.toBeNull();
    const col = peak as { x: number; z: number; h: number };
    const chunk = generator.generateChunk(floorDiv(col.x, 16), floorDiv(col.z, 16));
    const lx = floorMod(col.x, 16);
    const lz = floorMod(col.z, 16);
    expect(blockName(chunk, lx, col.h + 1, lz)).toBe('snow_block');
    expect(blockName(chunk, lx, col.h + 2, lz)).toBe('snow_block');
    expect(blockName(chunk, lx, col.h + 3, lz)).toBe('snow_block');
    const topEncoded = chunk.motionBlocking[lx + lz * 16] ?? 0;
    expect(topEncoded - 1 + WORLD_MIN_Y).toBe(col.h + 3);
    expect(blockName(chunk, lx, col.h + 3, lz)).toBe('snow_block');
  });

  it('水下地表使用 underWater 且深板岩带正确', () => {
    const generator = new WorldGenerator(20261225, { carvers: false, ores: false, features: false, structures: false });
    let underwater: { x: number; z: number; h: number; biome: number } | null = null;
    for (let z = -800; z <= 800 && !underwater; z += 32) {
      for (let x = -800; x <= 800; x += 32) {
        const h = generator.columnHeight(x, z);
        if (h < SEA_LEVEL) { underwater = { x, z, h, biome: generator.biomeAt(x, z) }; break; }
      }
    }
    expect(underwater).not.toBeNull();
    const col = underwater as { x: number; z: number; h: number; biome: number };
    const chunk = generator.generateChunk(floorDiv(col.x, 16), floorDiv(col.z, 16));
    const lx = floorMod(col.x, 16);
    const lz = floorMod(col.z, 16);
    expect(blockName(chunk, lx, col.h, lz)).toBe(BIOMES[col.biome]!.underWater);
    expect(blockName(chunk, lx, -10, lz)).toBe('deepslate');
    expect(blockName(chunk, lx, -40, lz)).toBe('deepslate');
    expect(blockName(chunk, lx, SEA_LEVEL, lz)).toBe('water');
  });

  it('生成后三张高度图与全量重算一致', () => {
    const chunk = new WorldGenerator(20261225).generateChunk(0, 0);
    const surface = Array.from(chunk.surface);
    const motion = Array.from(chunk.motionBlocking);
    const ocean = Array.from(chunk.oceanFloor);
    chunk.recomputeAllHeightmaps();
    expect(Array.from(chunk.surface)).toEqual(surface);
    expect(Array.from(chunk.motionBlocking)).toEqual(motion);
    expect(Array.from(chunk.oceanFloor)).toEqual(ocean);
  });

  it('ORES 表 8 项参数齐全且深板岩变种已注册', () => {
    expect(ORES).toHaveLength(8);
    const expected: Record<string, [number, number, number, number]> = {
      coal: [18, 9, 0, 128], iron: [14, 7, -40, 70], copper: [8, 8, -16, 100], gold: [4, 6, -56, 32],
      redstone: [7, 7, -60, -8], lapis: [2, 5, -56, 40], diamond: [2, 5, -62, -12], emerald: [1, 3, -16, 120],
    };
    for (const ore of ORES) {
      const exp = expected[ore.ore]!;
      expect(ore.veinsPerChunk).toBe(exp[0]);
      expect(ore.veinSize).toBe(exp[1]);
      expect(ore.minY).toBe(exp[2]);
      expect(ore.maxY).toBe(exp[3]);
      expect(ore.deepslateBlock.startsWith('deepslate_')).toBe(true);
      expect(() => blocks.stateOf(ore.block)).not.toThrow();
      expect(() => blocks.stateOf(ore.deepslateBlock)).not.toThrow();
    }
  });

  it('4 区块抽样矿石数 >10 且树叶 >0、深板岩变种生效', () => {
    const generator = new WorldGenerator(20261225);
    const stateName = new Map<number, string>();
    for (let id = 0; id < STATE_COUNT; id++) stateName.set(id, blocks.state(id).block.name);
    let ores = 0; let leaves = 0; let deepslateOres = 0;
    for (let cz = 0; cz < 2; cz++) {
      for (let cx = 0; cx < 2; cx++) {
        const chunk = generator.generateChunk(cx, cz);
        for (const section of chunk.sections) {
          if (!section) continue;
          for (let y = 0; y < 16; y++) for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) {
            const name = stateName.get(section.getLocal(x, y, z)) ?? '';
            if (name.endsWith('_ore')) { ores++; if (name.startsWith('deepslate_')) deepslateOres++; }
            if (name.endsWith('_leaves')) leaves++;
          }
        }
      }
    }
    expect(ores).toBeGreaterThan(10);
    expect(leaves).toBeGreaterThan(0);
    expect(deepslateOres).toBeGreaterThan(0);
  }, 30000);

  it('100 区块抽样每种矿 y 全部落在 [minY,maxY] 且变种匹配越界 0', () => {
    const generator = new WorldGenerator(20261225);
    const stateName = new Map<number, string>();
    for (let id = 0; id < STATE_COUNT; id++) stateName.set(id, blocks.state(id).block.name);
    const byBlock = new Map<string, { minY: number; maxY: number; deepslate: boolean; ore: string }>();
    for (const ore of ORES) {
      byBlock.set(ore.block, { minY: ore.minY, maxY: ore.maxY, deepslate: false, ore: ore.ore });
      byBlock.set(ore.deepslateBlock, { minY: ore.minY, maxY: ore.maxY, deepslate: true, ore: ore.ore });
    }
    let violations = 0; let sampled = 0;
    const seenByOre = new Map<string, number>();
    for (let i = 0; i < 100; i++) {
      const chunk = generator.generateChunk(i % 10, Math.floor(i / 10));
      for (let sectionIndex = 0; sectionIndex < chunk.sections.length; sectionIndex++) {
        const section = chunk.sections[sectionIndex];
        if (!section) continue;
        for (let y = 0; y < 16; y++) {
          const worldY = WORLD_MIN_Y + sectionIndex * 16 + y;
          for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) {
            const name = stateName.get(section.getLocal(x, y, z)) ?? '';
            const ore = byBlock.get(name);
            if (!ore) continue;
            sampled++;
            seenByOre.set(ore.ore, (seenByOre.get(ore.ore) ?? 0) + 1);
            if (worldY < ore.minY || worldY > ore.maxY) violations++;
            if (worldY < 0 && !ore.deepslate) violations++;
            if (worldY >= 0 && ore.deepslate) violations++;
          }
        }
      }
    }
    expect(sampled).toBeGreaterThan(100);
    expect(violations).toBe(0);
    expect(seenByOre.size).toBeGreaterThanOrEqual(6);
  }, 60000);
});