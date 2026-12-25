import { describe, expect, it } from 'vitest';
import { SEA_LEVEL, WORLD_MAX_Y, WORLD_MIN_Y, blockByName, defaultState, state } from '@mc/core';
import { BIOME_IDS, BiomeSource } from '../src/gen/biomes';
import { WorldGenerator } from '../src/gen/generator';
import { ORES } from '../src/gen/ores';
import { baseRockBlock, surfaceBlockAt, surfaceLayerBlock } from '../src/gen/surface';
import { ChunkColumn } from '../src/chunk';
import { World } from '../src/world';

describe('P2-002/P2-004 世界生成与表面规则', () => {
  it('同种子同坐标 chunkHash 稳定、异种子不同', () => {
    const a1 = new World(12345).chunkHash(0, 0);
    const a2 = new World(12345).chunkHash(0, 0);
    const a3 = new World(12345).chunkHash(1, 0);
    const b = new World(12346).chunkHash(0, 0);
    expect(a1).toBe(a2);
    expect(a1).not.toBe(a3);
    expect(a1).not.toBe(b);
  });

  it('相邻区块共享边界高度（无断层）', () => {
    const generator = new WorldGenerator(12345);
    const left = generator.generateChunk(0, 0);
    const right = generator.generateChunk(1, 0);
    let jumps = 0;
    for (let z = 0; z < 16; z++) {
      const ha = left.getHeightmapHeight('motionBlocking', 15, z);
      const hb = right.getHeightmapHeight('motionBlocking', 0, z);
      if (Math.abs(ha - hb) > 24) jumps++;
    }
    expect(jumps).toBe(0);
  });

  it('每列都有地面（无空洞）', () => {
    const generator = new WorldGenerator(12345);
    let failed = 0;
    const chunks = [generator.generateChunk(0, 0), generator.generateChunk(1, 0), generator.generateChunk(0, 1)];
    for (const column of chunks) {
      for (let x = 0; x < 16; x++) {
        for (let z = 0; z < 16; z++) {
          let found = false;
          for (let y = WORLD_MIN_Y + 1; y <= SEA_LEVEL + 8; y++) {
            if (column.getBlockState(x, y, z) !== 0) {
              found = true;
              break;
            }
          }
          if (!found) failed++;
        }
      }
    }
    expect(failed).toBe(0);
  });

  it('stageNoise 在 y<0 填 deepslate、y<h 填 stone', () => {
    const generator = new WorldGenerator(12345);
    const column = new ChunkColumn(0, 0);
    generator.stageNoise(column, 0, 0);
    const deepslate = defaultState('deepslate');
    const stone = defaultState('stone');
    let checkedDeepslate = 0;
    let checkedStone = 0;
    for (let lx = 0; lx < 16; lx += 3) {
      for (let lz = 0; lz < 16; lz += 3) {
        const height = generator.heightAt(lx, lz);
        for (let y = WORLD_MIN_Y + 1; y < 0 && y < height - 8; y++) {
          expect(column.getBlockState(lx, y, lz)).toBe(deepslate);
          checkedDeepslate++;
        }
        for (let y = 0; y < height - 8; y++) {
          expect(column.getBlockState(lx, y, lz)).toBe(stone);
          checkedStone++;
        }
      }
    }
    expect(checkedDeepslate).toBeGreaterThan(0);
    expect(checkedStone).toBeGreaterThan(0);
  });

  it('10 个不同群系坐标生成区块地表方块与 BIOMES 表一致', () => {
    const generator = new WorldGenerator(12345);
    const source = new BiomeSource(12345);
    const found = new Map<number, [number, number]>();
    for (let r = 0; r < 600 && found.size < 10; r += 12) {
      for (let i = -r; i <= r && found.size < 10; i += 12) {
        for (const [x, z] of [[i, -r], [i, r], [-r, i], [r, i]] as Array<[number, number]>) {
          const biome = source.biomeAt(x, z);
          if (!found.has(biome)) found.set(biome, [x, z]);
        }
      }
    }
    expect(found.size).toBeGreaterThanOrEqual(10);
    let checked = 0;
    let diffs = 0;
    for (const [biomeId, [x, z]] of found) {
      const height = generator.heightAt(x, z);
      const column = new ChunkColumn(Math.floor(x / 16), Math.floor(z / 16));
      generator.stageNoise(column, Math.floor(x / 16), Math.floor(z / 16));
      const lx = ((x % 16) + 16) % 16;
      const lz = ((z % 16) + 16) % 16;
      const top = column.getHeightmapHeight('motionBlocking', lx, lz);
      if (top !== height) {
        diffs++;
        continue;
      }
      const actualBlock = column.getBlockState(lx, height, lz);
      const expectedName = surfaceLayerBlock(biomeId, height, 0) ?? '';
      if (actualBlock !== generator.stateId(`mc:${expectedName}`)) diffs++;
      checked++;
      if (checked >= 10) break;
    }
    expect(checked).toBeGreaterThanOrEqual(10);
    expect(diffs).toBe(0);
  });

  it('沙漠额外 5 层 sand→sandstone（d>3）', () => {
    const generator = new WorldGenerator(12345);
    const source = new BiomeSource(12345);
    let found: [number, number] | null = null;
    for (let x = -800; x <= 800 && !found; x += 16) {
      for (let z = -800; z <= 800 && !found; z += 16) {
        if (source.biomeAt(x, z) === BIOME_IDS.DESERT && generator.heightAt(x, z) >= SEA_LEVEL) {
          found = [x, z];
        }
      }
    }
    expect(found).not.toBeNull();
    const [x, z] = found!;
    const height = generator.heightAt(x, z);
    const column = new ChunkColumn(Math.floor(x / 16), Math.floor(z / 16));
    generator.stageNoise(column, Math.floor(x / 16), Math.floor(z / 16));
    const lx = ((x % 16) + 16) % 16;
    const lz = ((z % 16) + 16) % 16;
    expect(column.getBlockState(lx, height, lz)).toBe(defaultState('sand'));
    for (let depth = 1; depth <= 3; depth++) {
      expect(column.getBlockState(lx, height - depth, lz)).toBe(defaultState('sand'));
    }
    for (let depth = 4; depth <= 8; depth++) {
      expect(column.getBlockState(lx, height - depth, lz)).toBe(defaultState('sandstone'));
    }
  });

  it('雪线 h>120 时顶部 3 格为 snow_block', () => {
    const generator = new WorldGenerator(12345);
    let found: [number, number, number] | null = null;
    for (let x = -1600; x <= 1600 && !found; x += 16) {
      for (let z = -1600; z <= 1600 && !found; z += 16) {
        const h = generator.heightAt(x, z);
        if (h > 120) found = [x, z, h];
      }
    }
    expect(found).not.toBeNull();
    const [x, z, height] = found!;
    const column = new ChunkColumn(Math.floor(x / 16), Math.floor(z / 16));
    generator.stageNoise(column, Math.floor(x / 16), Math.floor(z / 16));
    const lx = ((x % 16) + 16) % 16;
    const lz = ((z % 16) + 16) % 16;
    const snow = defaultState('snow_block');
    for (let depth = 0; depth <= 2; depth++) {
      expect(column.getBlockState(lx, height - depth, lz)).toBe(snow);
    }
  });

  it('表面规则覆盖 8 类计划表面（草/沙/砂砾/雪/菌丝/水下沙/岩浆面/深板岩带）', () => {
    expect(surfaceBlockAt(BIOME_IDS.PLAINS, 70)).toBe('grass_block');
    expect(surfaceBlockAt(BIOME_IDS.DESERT, 70)).toBe('sand');
    expect(surfaceBlockAt(BIOME_IDS.OCEAN, 50)).toBe('sand');
    expect(surfaceBlockAt(BIOME_IDS.MOUNTAINS, 130)).toBe('snow_block');
    expect(surfaceBlockAt(BIOME_IDS.PLAINS, 70, { mycelium: true })).toBe('mycelium');
    expect(surfaceBlockAt(BIOME_IDS.PLAINS, 70, { lavaSurface: true })).toBe('magma_block');
    expect(baseRockBlock(-1)).toBe('deepslate');
    expect(baseRockBlock(0)).toBe('stone');
    expect(surfaceBlockAt(BIOME_IDS.SAVANNA, 50)).toBe('sand');
    expect(WORLD_MAX_Y).toBeGreaterThan(SEA_LEVEL);
  });
});


const ORE_BLOCK_NAMES = new Set<string>();
for (const spec of ORES) {
  ORE_BLOCK_NAMES.add(spec.block.slice(3));
  ORE_BLOCK_NAMES.add(spec.deepslateBlock.slice(3));
}

function scanOreBlocks(column: ChunkColumn): {
  total: number;
  byName: Record<string, number>;
  positions: Array<{ name: string; y: number }>;
} {
  const byName: Record<string, number> = {};
  const positions: Array<{ name: string; y: number }> = [];
  for (let sectionIndex = 0; sectionIndex < column.sections.length; sectionIndex++) {
    const section = column.sections[sectionIndex];
    if (!section || !section.palette) continue;
    let hasOre = false;
    for (let i = 0; i < section.palette.size; i++) {
      const value = section.palette.valueFor(i);
      if (value === 0) continue;
      const shortName = state(value).block.id.slice(3);
      if (ORE_BLOCK_NAMES.has(shortName)) {
        hasOre = true;
        break;
      }
    }
    if (!hasOre) continue;
    for (let i = 0; i < 4096; i++) {
      const value = section.getLocalByIndex(i);
      if (value === 0) continue;
      const shortName = state(value).block.id.slice(3);
      if (!ORE_BLOCK_NAMES.has(shortName)) continue;
      const ly = Math.floor(i / 256);
      const y = WORLD_MIN_Y + sectionIndex * 16 + ly;
      byName[shortName] = (byName[shortName] ?? 0) + 1;
      positions.push({ name: shortName, y });
    }
  }
  return { total: positions.length, byName, positions };
}

function scanBlockCount(column: ChunkColumn, blockShortName: string): number {
  const target = defaultState(blockShortName);
  let count = 0;
  for (const section of column.sections) {
    if (!section) continue;
    for (let i = 0; i < 4096; i++) if (section.getLocalByIndex(i) === target) count++;
  }
  return count;
}

describe('P2-007 矿脉与矿石分布', () => {
  it('ORES 表 8 项规格齐全且深板岩变种已注册', () => {
    const expected: Record<string, { veins: number; size: number; minY: number; maxY: number }> = {
      coal: { veins: 18, size: 9, minY: 0, maxY: 128 },
      iron: { veins: 14, size: 7, minY: -40, maxY: 70 },
      copper: { veins: 8, size: 8, minY: -16, maxY: 100 },
      gold: { veins: 4, size: 6, minY: -56, maxY: 32 },
      redstone: { veins: 7, size: 7, minY: -60, maxY: -8 },
      lapis: { veins: 2, size: 5, minY: -56, maxY: 40 },
      diamond: { veins: 2, size: 5, minY: -62, maxY: -12 },
      emerald: { veins: 1, size: 3, minY: -16, maxY: 120 },
    };
    expect(ORES).toHaveLength(8);
    expect(new Set(ORES.map((ore) => ore.name)).size).toBe(8);
    for (const ore of ORES) {
      const spec = expected[ore.name];
      expect(spec).toBeDefined();
      expect(ore.veins).toBe(spec!.veins);
      expect(ore.veinsPerChunk).toBe(spec!.veins);
      expect(ore.size).toBe(spec!.size);
      expect(ore.veinSize).toBe(spec!.size);
      expect(ore.minY).toBe(spec!.minY);
      expect(ore.maxY).toBe(spec!.maxY);
      expect(ore.block).toBe(`mc:${ore.name}_ore`);
      expect(ore.deepslateBlock).toBe(`mc:deepslate_${ore.name}_ore`);
      expect(blockByName(ore.block)).toBeDefined();
      expect(blockByName(ore.deepslateBlock)).toBeDefined();
    }
  });

  it('4 区块抽样矿石方块数 >10 且树叶 >0', () => {
    const generator = new WorldGenerator(12345);
    let ores = 0;
    let leaves = 0;
    for (const [cx, cz] of [[-63, -63], [-64, -62], [-63, -62], [-64, -61]] as Array<[number, number]>) {
      const column = generator.generateChunk(cx, cz);
      ores += scanOreBlocks(column).total;
      leaves += scanBlockCount(column, 'oak_leaves');
    }
    expect(ores).toBeGreaterThan(10);
    expect(leaves).toBeGreaterThan(0);
  });

  it('100 区块抽样每种矿 y 全落 [minY,maxY] 且深板岩变种按 y<0 使用', () => {
    const generator = new WorldGenerator(12345);
    const bounds = new Map<string, { minY: number; maxY: number }>();
    for (const ore of ORES) bounds.set(`${ore.name}_ore`, { minY: ore.minY, maxY: ore.maxY });
    const counts: Record<string, number> = {};
    let outOfBounds = 0;
    let variantMismatches = 0;
    for (let cz = 0; cz < 10; cz++) {
      for (let cx = 0; cx < 10; cx++) {
        const column = new ChunkColumn(cx, cz);
        generator.generateIntoColumn(column, cx, cz, { features: false });
        const scanned = scanOreBlocks(column);
        for (const item of scanned.positions) {
          const isDeepslate = item.name.startsWith('deepslate_');
          const baseName = isDeepslate ? item.name.slice('deepslate_'.length) : item.name;
          const spec = bounds.get(baseName);
          if (!spec) continue;
          if (item.y < spec.minY || item.y > spec.maxY) outOfBounds++;
          if (item.y < 0 && !isDeepslate) variantMismatches++;
          if (item.y >= 0 && isDeepslate) variantMismatches++;
          counts[baseName] = (counts[baseName] ?? 0) + 1;
        }
      }
    }
    expect(outOfBounds).toBe(0);
    expect(variantMismatches).toBe(0);
    for (const ore of ORES) {
      expect(counts[`${ore.name}_ore`] ?? 0).toBeGreaterThan(0);
    }
  });

  it('矿石生成确定：同种子两次扫描计数与位置一致', () => {
    const a = new WorldGenerator(12345);
    const b = new WorldGenerator(12345);
    const ca = new ChunkColumn(2, -1);
    const cb = new ChunkColumn(2, -1);
    a.generateIntoColumn(ca, 2, -1, { features: false });
    b.generateIntoColumn(cb, 2, -1, { features: false });
    const sa = scanOreBlocks(ca);
    const sb = scanOreBlocks(cb);
    expect(sa.total).toBe(sb.total);
    expect(sa.byName).toEqual(sb.byName);
    expect(sa.positions).toEqual(sb.positions);
  });
});
