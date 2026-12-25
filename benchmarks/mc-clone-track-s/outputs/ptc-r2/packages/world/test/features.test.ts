import { describe, expect, it } from 'vitest';
import { SEA_LEVEL, STATE_COUNT, WORLD_MAX_Y, WORLD_MIN_Y, blocks } from '@mc/core';
import { BIOME, DEFAULT_FEATURE_CONFIGS, FeatureRegistry, WorldGenerator, createDefaultFeatureRegistry, placeTree, validateFeatureConfig, type FeaturePlaceContext } from '@mc/world';
import { RandomSource } from '@mc/math';

const DEFAULT_ORDER = [
  'trees', 'flower_patch', 'fern_patch', 'pumpkin_patch', 'sugar_cane', 'cactus', 'dead_bush',
  'sea_vegetation', 'coral_reef', 'ice_spike', 'lake', 'spring',
];

describe('world/features', () => {
  it('默认配置为纯 JSON 形状且字段合法 id 唯一', () => {
    expect(DEFAULT_FEATURE_CONFIGS).toHaveLength(12);
    const ids = new Set<string>();
    for (const config of DEFAULT_FEATURE_CONFIGS) {
      validateFeatureConfig(config);
      expect(JSON.parse(JSON.stringify(config))).toEqual(config);
      ids.add(config.id);
    }
    expect(ids.size).toBe(12);
  });

  it('默认注册表执行顺序覆盖 12 条配置且 priority 升序', () => {
    const registry = createDefaultFeatureRegistry();
    expect(registry.configCount()).toBe(12);
    const ordered = registry.ordered();
    expect(ordered.map((config) => config.id)).toEqual(DEFAULT_ORDER);
    for (let i = 1; i < ordered.length; i++) expect(ordered[i]!.priority).toBeGreaterThanOrEqual(ordered[i - 1]!.priority);
  });

  it('同优先级配置按注册顺序稳定排序', () => {
    const registry = new FeatureRegistry();
    registry.registerPlacer('noop', { place: () => 0 });
    const make = (id: string, priority: number) => ({ id, type: 'noop', priority, attempts: 1, chance: 1, biomes: ['*'] });
    registry.register(make('late', 5));
    registry.register(make('early', 1));
    registry.register(make('same_first', 5));
    registry.register(make('same_second', 5));
    expect(registry.ordered().map((config) => config.id)).toEqual(['early', 'late', 'same_first', 'same_second']);
  });

  it('非法配置字段与重复 id 抛出中文错误', () => {
    const registry = createDefaultFeatureRegistry();
    expect(() => validateFeatureConfig({ id: '', type: 'trees', priority: 1, attempts: 1, chance: 0.5, biomes: ['*'] })).toThrow(/[\u4e00-\u9fa5]/);
    expect(() => validateFeatureConfig({ id: 'x', type: 'trees', priority: 1, attempts: 0, chance: 0.5, biomes: ['*'] })).toThrow(/attempts/);
    expect(() => validateFeatureConfig({ id: 'x', type: 'trees', priority: 1, attempts: 1, chance: 1.5, biomes: ['*'] })).toThrow(/chance/);
    expect(() => validateFeatureConfig({ id: 'x', type: 'trees', priority: 1, attempts: 1, chance: 0.5, biomes: ['unknown_biome'] })).toThrow(/未知群系/);
    expect(() => registry.register({ id: 'trees', type: 'trees', priority: 999, attempts: 1, chance: 0.5, biomes: ['*'] })).toThrow(/id 重复/);
    expect(() => registry.register({ id: 'missing_placer', type: 'missing_placer', priority: 1, attempts: 1, chance: 0.5, biomes: ['*'] })).toThrow(/放置器/);
  });

  it('扩展成本：1 条 JSON + 1 行注册即可出现小石堆', () => {
    const registry = createDefaultFeatureRegistry();
    const stonePilePlacer = {
      place(ctx: { x: number; z: number; world: { columnHeight(x: number, z: number): number; setBlock(x: number, y: number, z: number, block: string): boolean } }): number {
        const height = ctx.world.columnHeight(ctx.x, ctx.z);
        let placed = 0;
        for (let dx = 0; dx < 2; dx++) {
          for (let dz = 0; dz < 2; dz++) {
            if (ctx.world.setBlock(ctx.x + dx, height + 1, ctx.z + dz, 'cobblestone')) placed++;
          }
        }
        return placed;
      },
    };
    const stonePileConfig = { id: 'stone_pile', type: 'stone_pile', priority: 5, attempts: 4, chance: 1, biomes: ['*'], params: { block: 'cobblestone' } };
    registry.register(stonePileConfig, stonePilePlacer);
    expect(registry.configCount()).toBe(13);
    const generator = new WorldGenerator(20261225, { featureRegistry: registry });
    const stateName = new Map<number, string>();
    for (let id = 0; id < STATE_COUNT; id++) stateName.set(id, blocks.state(id).block.name);
    let cobblestone = 0;
    for (let cz = -1; cz <= 1; cz++) {
      for (let cx = -1; cx <= 1; cx++) {
        const chunk = generator.generateChunk(cx, cz);
        for (const section of chunk.sections) {
          if (!section) continue;
          for (let y = 0; y < 16; y++) for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) {
            if (stateName.get(section.getLocal(x, y, z)) === 'cobblestone') cobblestone++;
          }
        }
      }
    }
    const stats = generator.collectFeatureStats(-1, -1, 3, 3);
    expect(stats.placements.stone_pile ?? 0).toBeGreaterThan(0);
    expect(cobblestone).toBeGreaterThan(0);
  }, 30000);

  it('默认 12 条配置确定性放置统计同种子两次完全一致', () => {
    const a = new WorldGenerator(20261225);
    const b = new WorldGenerator(20261225);
    const statsA = a.collectFeatureStats(-4, -4, 8, 8);
    const statsB = b.collectFeatureStats(-4, -4, 8, 8);
    expect(statsA).toEqual(statsB);
    expect(statsA.totalPlacements).toBeGreaterThan(0);
    expect(statsA.placements.trees ?? 0).toBeGreaterThan(0);
    const statsARepeat = a.collectFeatureStats(-4, -4, 8, 8);
    expect(statsARepeat).toEqual(statsA);
  }, 30000);

  it('统计中的 placements 与 blocks 汇总自洽', () => {
    const generator = new WorldGenerator(20261225);
    const stats = generator.collectFeatureStats(-4, -4, 8, 8);
    const placementSum = Object.values(stats.placements).reduce((sum, count) => sum + count, 0);
    const blockSum = Object.values(stats.blocks).reduce((sum, count) => sum + count, 0);
    expect(placementSum).toBe(stats.totalPlacements);
    expect(blockSum).toBe(stats.totalBlocks);
    const configIds = new Set(DEFAULT_FEATURE_CONFIGS.map((config) => config.id));
    for (const id of Object.keys(stats.placements)) expect(configIds.has(id)).toBe(true);
    expect(stats.placements.flower_patch ?? 0).toBeGreaterThan(0);
    expect(stats.placements.lake ?? 0).toBeGreaterThan(0);
  }, 30000);

  it('不同种子特征放置统计不同', () => {
    const a = new WorldGenerator(20261225).collectFeatureStats(-4, -4, 6, 6);
    const b = new WorldGenerator(20261226).collectFeatureStats(-4, -4, 6, 6);
    expect(JSON.stringify(a.placements)).not.toBe(JSON.stringify(b.placements));
  }, 30000);

  it('8 种树木形态结构特征可区分', () => {
    const species = ['oak', 'birch', 'spruce', 'jungle', 'acacia', 'dark_oak', 'mangrove', 'cherry'] as const;
    const logNames = new Set<string>();
    const leafNames = new Set<string>();
    for (let index = 0; index < species.length; index++) {
      const speciesName = species[index]!;
      const blocks: Array<{ x: number; y: number; z: number; block: string }> = [];
      const map = new Map<string, string>();
      const world = {
        columnHeight: () => 80,
        biomeAt: () => BIOME.PLAINS,
        biomeNameAt: () => 'plains',
        setBlock(x: number, y: number, z: number, block: string): boolean { map.set(`${x},${y},${z}`, block); blocks.push({ x, y, z, block }); return true; },
        getBlock(x: number, y: number, z: number): string | null { return map.get(`${x},${y},${z}`) ?? 'air'; },
      };
      const ctx: FeaturePlaceContext = {
        worldSeed: 20261225, sourceChunkX: 0, sourceChunkZ: 0, x: 0, z: 0,
        config: DEFAULT_FEATURE_CONFIGS[0]!, rng: RandomSource.fromSeed(1000 + index), world,
      };
      const placed = placeTree(ctx, speciesName, 0, 0, 80);
      expect(placed).toBeGreaterThan(0);
      const logs = blocks.filter((b) => b.block.endsWith('_log'));
      const leaves = blocks.filter((b) => b.block.endsWith('_leaves'));
      expect(logs.length).toBeGreaterThanOrEqual(4);
      expect(leaves.length).toBeGreaterThan(10);
      logNames.add(logs[0]!.block);
      leafNames.add(leaves[0]!.block);
      const trunkHeight = Math.max(...logs.map((b) => b.y)) - Math.min(...logs.map((b) => b.y)) + 1;
      const spreadX = Math.max(...leaves.map((b) => b.x)) - Math.min(...leaves.map((b) => b.x)) + 1;
      if (speciesName === 'jungle') expect(trunkHeight).toBeGreaterThanOrEqual(7);
      if (speciesName === 'dark_oak') expect(spreadX).toBeGreaterThanOrEqual(5);
      if (speciesName === 'acacia') expect(logs.some((b) => b.x !== 0 || b.z !== 0)).toBe(true);
      if (speciesName === 'mangrove') expect(blocks.some((b) => b.block === 'mangrove_roots')).toBe(true);
      if (speciesName === 'spruce') expect(new Set(leaves.map((b) => b.y)).size).toBeGreaterThanOrEqual(3);
    }
    expect(logNames.size).toBe(8);
    expect(leafNames.size).toBe(8);
  });

  it('≥8×8 多群系区域实际放置树木与树叶且两次统计一致', () => {
    const region = [-4, -4, 8, 8] as const;
    const a = new WorldGenerator(20261225);
    const b = new WorldGenerator(20261225);
    const statsA = a.collectFeatureStats(region[0], region[1], region[2], region[3]);
    const statsB = b.collectFeatureStats(region[0], region[1], region[2], region[3]);
    expect(statsA).toEqual(statsB);
    expect(statsA.placements.trees ?? 0).toBeGreaterThan(0);
    const leafWrites = Object.entries(statsA.blocks).filter(([name]) => name.endsWith('_leaves')).reduce((sum, [, count]) => sum + count, 0);
    expect(leafWrites).toBeGreaterThan(0);
    const stateName = new Map<number, string>();
    for (let id = 0; id < STATE_COUNT; id++) stateName.set(id, blocks.state(id).block.name);
    let leaves = 0;
    for (let cz = region[1]; cz < region[1] + region[3]; cz++) {
      for (let cx = region[0]; cx < region[0] + region[2]; cx++) {
        const chunk = a.generateChunk(cx, cz);
        for (const section of chunk.sections) {
          if (!section) continue;
          for (let y = 0; y < 16; y++) for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) {
            if ((stateName.get(section.getLocal(x, y, z)) ?? '').endsWith('_leaves')) leaves++;
          }
        }
      }
    }
    expect(leaves).toBeGreaterThan(0);
  }, 60000);

  it('5 处区块边界树木跨区块连续无缺口', () => {
    const generator = new WorldGenerator(20261225, { structures: false, carvers: false, ores: false });
    const stateName = new Map<number, string>();
    for (let id = 0; id < STATE_COUNT; id++) stateName.set(id, blocks.state(id).block.name);
    const boundaries: number[] = [];
    for (let k = -8; k <= 8 && boundaries.length < 5; k++) {
      const bx = 16 * k;
      let crossings = 0;
      for (let sz = -24; sz <= -17; sz++) {
        for (const sx of [k - 1, k]) {
          for (const write of generator.getSourceFeatureWrites(sx, sz)) {
            if (!write.block.endsWith('_leaves') && !write.block.endsWith('_log')) continue;
            const crossed = sx === k - 1 ? write.x >= bx : write.x < bx;
            if (crossed) crossings++;
          }
        }
      }
      if (crossings > 0) boundaries.push(k);
    }
    expect(boundaries).toHaveLength(5);
    let checked = 0; let gaps = 0;
    for (const k of boundaries) {
      const bx = 16 * k;
      const chunks = new Map<string, ReturnType<WorldGenerator['generateChunk']>>();
      for (let sz = -24; sz <= -17; sz++) {
        for (const cx of [k - 1, k]) chunks.set(`${cx},${sz}`, generator.generateChunk(cx, sz));
      }
      for (let sz = -24; sz <= -17; sz++) {
        for (const sx of [k - 1, k]) {
          for (const write of generator.getSourceFeatureWrites(sx, sz)) {
            if (!write.block.endsWith('_leaves') && !write.block.endsWith('_log')) continue;
            const crossed = sx === k - 1 ? write.x >= bx : write.x < bx;
            if (!crossed) continue;
            const cx = Math.floor(write.x / 16);
            const cz = Math.floor(write.z / 16);
            const chunk = chunks.get(`${cx},${cz}`);
            if (!chunk) continue;
            let expected = write.block;
            for (let nsz = cz - 1; nsz <= cz + 1; nsz++) {
              for (let nsx = cx - 1; nsx <= cx + 1; nsx++) {
                for (const candidate of generator.getSourceFeatureWrites(nsx, nsz)) {
                  if (candidate.x === write.x && candidate.y === write.y && candidate.z === write.z) expected = candidate.block;
                }
              }
            }
            const localX = ((write.x % 16) + 16) % 16;
            const localZ = ((write.z % 16) + 16) % 16;
            const actual = stateName.get(chunk.getBlockState(localX, write.y, localZ)) ?? '';
            checked++;
            if (actual !== expected) gaps++;
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(0);
    expect(gaps).toBe(0);
  }, 60000);

  it('P2-010 11 类特征在 24×24 多群系区域 placements 全 >0', () => {
    const generator = new WorldGenerator(20261225);
    const stats = generator.collectFeatureStats(8, -24, 24, 24);
    const needed = ['flower_patch', 'fern_patch', 'pumpkin_patch', 'sugar_cane', 'cactus', 'dead_bush', 'sea_vegetation', 'coral_reef', 'ice_spike', 'lake', 'spring'];
    for (const id of needed) expect(stats.placements[id] ?? 0).toBeGreaterThan(0);
    console.log(JSON.stringify({ placements: stats.placements, blocks: stats.blocks }));
  }, 60000);

  it('P2-010 分布约束违反数 = 0（仙人掌/冰刺/枯灌木/珊瑚/甘蔗临水）', () => {
    const generator = new WorldGenerator(20261225);
    const cx0 = 8; const cz0 = -24; const size = 24;
    const chunks = new Map<string, ReturnType<WorldGenerator['generateChunk']>>();
    for (let dz = 0; dz < size; dz++) for (let dx = 0; dx < size; dx++) chunks.set(`${cx0 + dx},${cz0 + dz}`, generator.generateChunk(cx0 + dx, cz0 + dz));
    const stateName = new Map<number, string>();
    for (let id = 0; id < STATE_COUNT; id++) stateName.set(id, blocks.state(id).block.name);
    const getState = (x: number, y: number, z: number): string | null => {
      const cx = Math.floor(x / 16); const cz = Math.floor(z / 16);
      const chunk = chunks.get(`${cx},${cz}`); if (!chunk) return null;
      return stateName.get(chunk.getBlockState(((x % 16) + 16) % 16, y, ((z % 16) + 16) % 16)) ?? null;
    };
    let violations = 0;
    let cactusCount = 0; let deadBushCount = 0; let iceCount = 0; let coralCount = 0; let sugarCount = 0; let seaCount = 0;
    for (let dz = 0; dz < size; dz++) {
      for (let dx = 0; dx < size; dx++) {
        const cx = cx0 + dx; const cz = cz0 + dz;
        const chunk = chunks.get(`${cx},${cz}`)!;
        for (let lz = 0; lz < 16; lz++) {
          for (let lx = 0; lx < 16; lx++) {
            const worldX = cx * 16 + lx; const worldZ = cz * 16 + lz;
            const height = generator.columnHeight(worldX, worldZ);
            const biomeId = generator.biomeAt(worldX, worldZ);
            const yStart = Math.max(WORLD_MIN_Y, height - 2);
            const yEnd = Math.min(WORLD_MAX_Y - 1, height + 5);
            for (let y = yStart; y <= yEnd; y++) {
              const name = stateName.get(chunk.getBlockState(lx, y, lz)) ?? '';
              if (name === 'cactus') { cactusCount++; if (biomeId !== BIOME.DESERT) violations++; }
              else if (name === 'dead_bush') { deadBushCount++; if (biomeId !== BIOME.DESERT && biomeId !== BIOME.BEACH) violations++; }
              else if (name === 'packed_ice' || name === 'ice') { iceCount++; if (biomeId !== BIOME.SNOWY_TAIGA && biomeId !== BIOME.MOUNTAINS) violations++; }
              else if (name === 'coral_block') { coralCount++; if (height >= SEA_LEVEL) violations++; }
              else if (name === 'kelp' || name === 'seagrass') { seaCount++; if (height >= SEA_LEVEL) violations++; }
              else if (name === 'sugar_cane') {
                sugarCount++;
                let hasWater = false; let missingChunk = false;
                for (const [ox, oz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as Array<[number, number]>) {
                  for (const dy of [0, -1]) {
                    const neighbor = getState(worldX + ox, y + dy, worldZ + oz);
                    if (neighbor === null) missingChunk = true;
                    if (neighbor === 'water') hasWater = true;
                  }
                }
                if (!missingChunk && !hasWater) violations++;
              }
            }
          }
        }
      }
    }
    expect(cactusCount).toBeGreaterThan(0);
    expect(deadBushCount).toBeGreaterThan(0);
    expect(iceCount).toBeGreaterThan(0);
    expect(coralCount).toBeGreaterThan(0);
    expect(sugarCount).toBeGreaterThan(0);
    expect(seaCount).toBeGreaterThan(0);
    expect(violations).toBe(0);
  }, 60000);

  it('P2-010 同种子两次统计各类 placements 与方块计数逐项完全一致', () => {
    const a = new WorldGenerator(20261225).collectFeatureStats(8, -24, 24, 24);
    const b = new WorldGenerator(20261225).collectFeatureStats(8, -24, 24, 24);
    expect(a.placements).toEqual(b.placements);
    expect(a.blocks).toEqual(b.blocks);
    expect(a.totalPlacements).toBe(b.totalPlacements);
    expect(a.totalBlocks).toBe(b.totalBlocks);
  }, 60000);

  it('P2-010 各类特征对应方块实际写入且计数 >0', () => {
    const stats = new WorldGenerator(20261225).collectFeatureStats(8, -24, 24, 24);
    const sum = (names: string[]): number => names.reduce((total, name) => total + (stats.blocks[name] ?? 0), 0);
    expect(sum(['dandelion', 'poppy'])).toBeGreaterThan(0);
    expect(sum(['fern'])).toBeGreaterThan(0);
    expect(sum(['pumpkin'])).toBeGreaterThan(0);
    expect(sum(['sugar_cane'])).toBeGreaterThan(0);
    expect(sum(['cactus'])).toBeGreaterThan(0);
    expect(sum(['dead_bush'])).toBeGreaterThan(0);
    expect(sum(['kelp', 'seagrass'])).toBeGreaterThan(0);
    expect(sum(['coral_block'])).toBeGreaterThan(0);
    expect(sum(['packed_ice', 'ice'])).toBeGreaterThan(0);
    expect(sum(['water'])).toBeGreaterThan(0);
  }, 60000);
});