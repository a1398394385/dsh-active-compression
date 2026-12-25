import { describe, expect, it } from 'vitest';
import { blockOf, defaultState, state } from '@mc/core';
import {
  BUILTIN_PLACERS,
  DEFAULT_FEATURE_CONFIGS,
  FeatureRegistry,
  TREE_SPECIES,
  TREE_SPECS,
  createDefaultFeatureRegistry,
  placeTreeSpecies,
  treeSpeciesForBiome,
  validateFeatureConfig,
  type FeatureBlockAccess,
  type FeatureConfig,
  type FeatureContext,
  type FeaturePlacer,
  type TreeSpecies,
} from '../src/gen/features';
import { Rng } from '@mc/math';
import { WorldGenerator } from '../src/gen/generator';
import { ChunkColumn } from '../src/chunk';
import { BIOME_NAMES } from '../src/gen/biomes';

const EXPECTED_ORDER = [
  'trees',
  'flower_patch',
  'fern_patch',
  'pumpkin_patch',
  'sugar_cane',
  'cactus',
  'dead_bush',
  'sea_vegetation',
  'coral_reef',
  'ice_spike',
  'lake',
  'spring',
];

function aggregatePlacements(seed: number, region: number): Record<string, number> {
  const generator = new WorldGenerator(seed);
  const registry = createDefaultFeatureRegistry();
  const totals: Record<string, number> = {};
  for (const id of EXPECTED_ORDER) totals[id] = 0;
  for (let cz = 0; cz < region; cz++) {
    for (let cx = 0; cx < region; cx++) {
      const column = new ChunkColumn(cx, cz);
      generator.generateIntoColumn(column, cx, cz, { ores: false, features: false });
      const result = generator.runFeaturesOnColumn(column, cx, cz, registry);
      for (const [id, count] of Object.entries(result.placements)) {
        totals[id] = (totals[id] ?? 0) + count;
      }
    }
  }
  return totals;
}

describe('P2-008 特征框架', () => {
  it('默认 12 条配置是纯 JSON 形状、字段合法且 id 唯一', () => {
    expect(DEFAULT_FEATURE_CONFIGS).toHaveLength(12);
    const ids = new Set<string>();
    for (const config of DEFAULT_FEATURE_CONFIGS) {
      const text = JSON.stringify(config);
      expect(JSON.stringify(JSON.parse(text))).toBe(text);
      const validated = validateFeatureConfig(config);
      expect(validated.id).toBe(config.id);
      expect(ids.has(config.id)).toBe(false);
      ids.add(config.id);
      expect(typeof config.type).toBe('string');
      expect(Number.isFinite(config.priority)).toBe(true);
      expect(Number.isInteger(config.count)).toBe(true);
      expect(config.chance).toBeGreaterThanOrEqual(0);
      expect(config.chance).toBeLessThanOrEqual(1);
      expect(config.biomes === null || Array.isArray(config.biomes)).toBe(true);
      for (const value of Object.values(config.params)) {
        expect(['string', 'number', 'boolean'].includes(typeof value) || value === null).toBe(true);
      }
    }
    expect(ids.size).toBe(12);
    for (const config of DEFAULT_FEATURE_CONFIGS) {
      expect(typeof BUILTIN_PLACERS[config.type]).toBe('function');
    }
  });

  it('默认注册表按 priority 升序、同优先级按配置顺序执行 12 条', () => {
    const registry = createDefaultFeatureRegistry();
    expect(registry.idsList).toEqual(EXPECTED_ORDER);
    const priorities = DEFAULT_FEATURE_CONFIGS.map((config) => config.priority);
    for (let i = 1; i < priorities.length; i++) {
      expect(priorities[i]!).toBeGreaterThanOrEqual(priorities[i - 1]!);
    }
    expect(registry.idsList).toEqual(DEFAULT_FEATURE_CONFIGS.map((config) => config.id));
  });

  it('非法配置校验抛出明确中文错误且拒绝重复 id', () => {
    expect(() => validateFeatureConfig(null)).toThrow(/JSON 对象/);
    expect(() => validateFeatureConfig({ id: 'Bad-Id', type: 'x', priority: 0, count: 1, chance: 1, biomes: null, params: {} })).toThrow(/id 非法/);
    expect(() => validateFeatureConfig({ id: 'x', type: '', priority: 0, count: 1, chance: 1, biomes: null, params: {} })).toThrow(/type/);
    expect(() => validateFeatureConfig({ id: 'x', type: 'x', priority: Number.NaN, count: 1, chance: 1, biomes: null, params: {} })).toThrow(/priority/);
    expect(() => validateFeatureConfig({ id: 'x', type: 'x', priority: 0, count: 1.5, chance: 1, biomes: null, params: {} })).toThrow(/count/);
    expect(() => validateFeatureConfig({ id: 'x', type: 'x', priority: 0, count: 1, chance: 1.2, biomes: null, params: {} })).toThrow(/chance/);
    expect(() => validateFeatureConfig({ id: 'x', type: 'x', priority: 0, count: 1, chance: 1, biomes: ['not_a_biome'], params: {} })).toThrow(/未知群系/);
    expect(() => validateFeatureConfig({ id: 'x', type: 'x', priority: 0, count: 1, chance: 1, biomes: null, params: { fn: () => 1 } })).toThrow(/JSON 标量/);
    const registry = new FeatureRegistry();
    const config: FeatureConfig = { id: 'dup', type: 't', priority: 0, count: 1, chance: 1, biomes: null, params: {} };
    registry.register(config, () => 1);
    expect(() => registry.register(config, () => 1)).toThrow(/id 重复/);
    expect(() => (registry.register as unknown as (c: FeatureConfig, p: unknown) => void)({ ...config, id: 'nop' }, null)).toThrow(/放置器/);
  });

  it('扩展成本 = 1 条 JSON + 1 行 register：区块真实出现小石堆', () => {
    const stonePilePlacer: FeaturePlacer = (ctx: FeatureContext, x: number, y: number, z: number, config) => {
      const amount = typeof config.params.amount === 'number' ? config.params.amount : 3;
      const cobble = defaultState('cobblestone');
      let placed = 0;
      for (let i = 1; i <= amount; i++) {
        if (ctx.access.getBlock(x, y + i, z) !== 0) break;
        ctx.access.setBlock(x, y + i, z, cobble);
        placed++;
      }
      return placed;
    };
    const stonePileConfig: FeatureConfig = {
      id: 'stone_pile', type: 'stone_pile', priority: 15, count: 6, chance: 1, biomes: null, params: { amount: 3 },
    };
    const registry = createDefaultFeatureRegistry();
    registry.register(stonePileConfig, stonePilePlacer);
    const generator = new WorldGenerator(12345);
    const column = new ChunkColumn(0, 0);
    generator.generateIntoColumn(column, 0, 0, { ores: false, features: false });
    const result = generator.runFeaturesOnColumn(column, 0, 0, registry);
    expect(result.order).toContain('stone_pile');
    expect(result.placements.stone_pile).toBeGreaterThan(0);
    const cobble = defaultState('cobblestone');
    let piles = 0;
    for (let lx = 0; lx < 16; lx++) {
      for (let lz = 0; lz < 16; lz++) {
        const top = generator.heightAt(lx, lz);
        for (let y = top + 1; y < top + 5; y++) {
          if (column.getBlockState(lx, y, lz) === cobble) {
            piles++;
            break;
          }
        }
      }
    }
    expect(piles).toBeGreaterThan(0);
  });

  it('自定义同优先级按注册顺序、不同优先级升序', () => {
    const registry = new FeatureRegistry();
    const make = (id: string, priority: number): FeatureConfig => ({ id, type: 'noop', priority, count: 0, chance: 0, biomes: null, params: {} });
    registry.register(make('first', 5), () => 0);
    registry.register(make('high', 1), () => 0);
    registry.register(make('second', 5), () => 0);
    registry.register(make('third', 5), () => 0);
    registry.register(make('last', 9), () => 0);
    expect(registry.idsList).toEqual(['high', 'first', 'second', 'third', 'last']);
  });

  it('12 条配置同种子同区域两次 placements 完全一致', () => {
    const first = aggregatePlacements(12345, 4);
    const second = aggregatePlacements(12345, 4);
    expect(first).toEqual(second);
    expect(Object.keys(first)).toHaveLength(12);
    const total = Object.values(first).reduce((sum, value) => sum + value, 0);
    expect(total).toBeGreaterThan(0);
    console.log('P2-008 placements', JSON.stringify(first));
  });

  it('默认注册表运行返回 12 条 order 与 placements 键', () => {
    const generator = new WorldGenerator(12345);
    const column = new ChunkColumn(0, 0);
    generator.generateIntoColumn(column, 0, 0, { ores: false, features: false });
    const result = generator.runFeaturesOnColumn(column, 0, 0, createDefaultFeatureRegistry());
    expect(result.order).toEqual(EXPECTED_ORDER);
    expect(Object.keys(result.placements).sort()).toEqual([...EXPECTED_ORDER].sort());
    expect(result.blocksPlaced).toBeGreaterThanOrEqual(0);
  });

  it('默认注册表实例独立且重复构造配置顺序一致', () => {
    const a = createDefaultFeatureRegistry();
    const b = createDefaultFeatureRegistry();
    expect(a.idsList).toEqual(b.idsList);
    expect(JSON.stringify(a.ordered().map((entry) => entry.config))).toBe(
      JSON.stringify(b.ordered().map((entry) => entry.config)),
    );
    const extra = new FeatureRegistry();
    for (const config of DEFAULT_FEATURE_CONFIGS) extra.register(config, BUILTIN_PLACERS[config.type]!);
    expect(extra.idsList).toEqual(EXPECTED_ORDER);
  });
});

function makeSyntheticAccess(biome = 'forest'): {
  access: FeatureBlockAccess;
  blocks: Map<string, number>;
} {
  const blocks = new Map<string, number>();
  const key = (x: number, y: number, z: number) => `${x},${y},${z}`;
  const grass = defaultState('grass_block');
  const dirt = defaultState('dirt');
  const access: FeatureBlockAccess = {
    getBlock: (x, y, z) => {
      const existing = blocks.get(key(x, y, z));
      if (existing !== undefined) return existing;
      if (y === 64) return grass;
      if (y < 64) return dirt;
      return 0;
    },
    setBlock: (x, y, z, stateId) => {
      blocks.set(key(x, y, z), stateId);
    },
    surfaceHeight: () => 64,
    biomeNameAt: () => biome,
  };
  return { access, blocks };
}

function placeSpeciesInSynthetic(species: TreeSpecies, seed = 7): {
  blocks: Map<string, number>;
  logId: number;
  leafId: number;
  logCoords: Array<[number, number, number]>;
  leafCoords: Array<[number, number, number]>;
} {
  const { access, blocks } = makeSyntheticAccess('forest');
  const ctx: FeatureContext = { cx: 0, cz: 0, seed, access, rng: new Rng(seed) };
  const result = placeTreeSpecies(ctx, 8, 64, 8, species);
  expect(result).toBeGreaterThan(0);
  const logId = defaultState(TREE_SPECS[species].logBlock);
  const leafId = defaultState(TREE_SPECS[species].leavesBlock);
  const logCoords: Array<[number, number, number]> = [];
  const leafCoords: Array<[number, number, number]> = [];
  for (const [key, value] of blocks.entries()) {
    const [x, y, z] = key.split(',').map(Number) as [number, number, number];
    if (value === logId) logCoords.push([x, y, z]);
    if (value === leafId) leafCoords.push([x, y, z]);
  }
  expect(logCoords.length).toBeGreaterThan(0);
  expect(leafCoords.length).toBeGreaterThan(0);
  return { blocks, logId, leafId, logCoords, leafCoords };
}

const P2_TREE_REGION = { cx: -64, cz: -64, size: 8 };
const P2_FEATURE_REGION = { cx: -64, cz: -64, size: 8 };

function collectFeatureRegion(seed: number, region: { cx: number; cz: number; size: number }): {
  placements: Record<string, number>;
  blocks: Record<string, number>;
  violations: Record<string, number>;
  leafCount: number;
  treePlacements: number;
} {
  const generator = new WorldGenerator(seed);
  const registry = createDefaultFeatureRegistry();
  const placements: Record<string, number> = {};
  for (const id of EXPECTED_ORDER) placements[id] = 0;
  const blocks: Record<string, number> = {};
  const violations: Record<string, number> = {
    cactus: 0, dead_bush: 0, ice_spike: 0, coral_reef: 0, sugar_cane: 0,
  };
  const leafBlocks = new Set(
    TREE_SPECIES.map((species) => defaultState(TREE_SPECS[species].leavesBlock)),
  );
  const trackedBlocks = new Map<number, string>();
  for (const name of ['cactus', 'dead_bush', 'packed_ice', 'coral_block', 'sugar_cane', 'poppy', 'dandelion', 'fern', 'pumpkin', 'seagrass', 'kelp']) {
    trackedBlocks.set(defaultState(name), name);
  }
  const columns = new Map<string, ChunkColumn>();
  let leafCount = 0;
  for (let dz = 0; dz < region.size; dz++) {
    for (let dx = 0; dx < region.size; dx++) {
      const cx = region.cx + dx;
      const cz = region.cz + dz;
      const column = new ChunkColumn(cx, cz);
      generator.generateIntoColumn(column, cx, cz, { ores: false, features: false });
      const result = generator.runFeaturesOnColumn(column, cx, cz, registry);
      for (const [id, count] of Object.entries(result.placements)) {
        placements[id] = (placements[id] ?? 0) + count;
      }
      columns.set(`${cx},${cz}`, column);
    }
  }
  const getState = (wx: number, y: number, wz: number): number => {
    const cx = Math.floor(wx / 16);
    const cz = Math.floor(wz / 16);
    const column = columns.get(`${cx},${cz}`);
    if (!column) return 0;
    return column.getBlockState(((wx % 16) + 16) % 16, y, ((wz % 16) + 16) % 16);
  };
  const waterId = defaultState('water');
  const sugarId = defaultState('sugar_cane');
  for (let dz = 0; dz < region.size; dz++) {
    for (let dx = 0; dx < region.size; dx++) {
      const cx = region.cx + dx;
      const cz = region.cz + dz;
      const column = columns.get(`${cx},${cz}`)!;
      for (let lx = 0; lx < 16; lx++) {
        for (let lz = 0; lz < 16; lz++) {
          const wx = cx * 16 + lx;
          const wz = cz * 16 + lz;
          for (let y = -40; y < 200; y++) {
            const stateId = column.getBlockState(lx, y, lz);
            if (stateId === 0) continue;
            if (leafBlocks.has(stateId)) leafCount++;
            const name = trackedBlocks.get(stateId);
            if (!name) continue;
            blocks[name] = (blocks[name] ?? 0) + 1;
            if (name === 'cactus') {
              if (generator.biomeSource.biomeNameAt(wx, wz) !== 'desert') violations.cactus!++;
            } else if (name === 'dead_bush') {
              const biome = generator.biomeSource.biomeNameAt(wx, wz);
              if (biome !== 'desert' && biome !== 'beach') violations.dead_bush!++;
            } else if (name === 'packed_ice') {
              const biome = generator.biomeSource.biomeNameAt(wx, wz);
              if (biome !== 'snowy_taiga' && biome !== 'mountains') violations.ice_spike!++;
            } else if (name === 'coral_block') {
              if (getState(wx, y + 1, wz) !== waterId) violations.coral_reef!++;
            } else if (name === 'sugar_cane') {
              if (column.getBlockState(lx, y - 1, lz) === sugarId) continue;
              let adjacent = false;
              for (const [ddx, ddz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
                const nx = wx + ddx;
                const nz = wz + ddz;
                if (getState(nx, y - 1, nz) === waterId || getState(nx, y, nz) === waterId) adjacent = true;
              }
              if (!adjacent) violations.sugar_cane!++;
            }
          }
        }
      }
    }
  }
  return {
    placements,
    blocks,
    violations,
    leafCount,
    treePlacements: placements.trees ?? 0,
  };
}

describe('P2-009 树木特征（8 种）', () => {
  it('8 种树形态全部可放置且结构特征可区分', () => {
    expect(TREE_SPECIES).toHaveLength(8);
    const signatures = new Map<string, { log: string; leaf: string; height: number; width: number }>();
    for (const species of TREE_SPECIES) {
      const info = TREE_SPECS[species];
      const placed = placeSpeciesInSynthetic(species, 11);
      const logBlock = state(placed.logId).block.id;
      const leafBlock = state(placed.leafId).block.id;
      expect(logBlock).toBe(info.logBlock);
      expect(leafBlock).toBe(info.leavesBlock);
      const logYs = placed.logCoords.map(([, y]) => y);
      const minY = Math.min(...logYs);
      const maxY = Math.max(...logYs);
      expect(minY).toBe(65);
      const height = maxY - 64;
      expect(height).toBeGreaterThanOrEqual(info.minHeight);
      expect(height).toBeLessThanOrEqual(info.maxHeight);
      const maxLeafDx = Math.max(...placed.leafCoords.map(([x]) => Math.abs(x - 8)));
      const maxLeafDz = Math.max(...placed.leafCoords.map(([, , z]) => Math.abs(z - 8)));
      expect(maxLeafDx).toBeLessThanOrEqual(info.canopyRadius + 2);
      if (species === 'dark_oak') {
        for (const [x, z] of [[8, 8], [9, 8], [8, 9], [9, 9]] as const) {
          expect(placed.blocks.get(`${x},65,${z}`)).toBe(placed.logId);
        }
      } else if (species === 'mangrove') {
        const adjacentLogs = placed.logCoords.filter(([x, y, z]) => y === 65 && Math.abs(x - 8) + Math.abs(z - 8) === 1);
        expect(adjacentLogs.length).toBeGreaterThanOrEqual(4);
      } else if (species === 'acacia') {
        const branchLogs = placed.logCoords.filter(([x, y, z]) => y === 64 + height && z === 8 && x !== 8);
        expect(branchLogs.length).toBeGreaterThanOrEqual(1);
      } else if (species === 'spruce') {
        const widths = new Map<number, number>();
        for (const [x, y] of placed.leafCoords) {
          widths.set(y, Math.max(widths.get(y) ?? 0, Math.abs(x - 8)));
        }
        const ordered = [...widths.entries()].sort((a, b) => a[0] - b[0]).map((entry) => entry[1]);
        for (let i = 1; i < ordered.length; i++) {
          expect(ordered[i]!).toBeLessThanOrEqual(ordered[i - 1]!);
        }
      } else if (species === 'jungle') {
        expect(height).toBeGreaterThanOrEqual(8);
        expect(Math.max(maxLeafDx, maxLeafDz)).toBeGreaterThanOrEqual(3);
      } else if (species === 'cherry') {
        expect(Math.max(maxLeafDx, maxLeafDz)).toBeGreaterThanOrEqual(3);
        expect(leafBlock).toBe('mc:cherry_leaves');
      } else {
        expect(maxLeafDx).toBeGreaterThanOrEqual(1);
      }
      signatures.set(species, { log: logBlock, leaf: leafBlock, height, width: Math.max(maxLeafDx, maxLeafDz) });
    }
    const logSet = new Set([...signatures.values()].map((sig) => sig.log));
    const leafSet = new Set([...signatures.values()].map((sig) => sig.leaf));
    expect(logSet.size).toBe(8);
    expect(leafSet.size).toBe(8);
    const rng = new Rng(5);
    const biomeExpect: Record<string, TreeSpecies> = {
      forest: 'oak', birch_forest: 'birch', taiga: 'spruce', snowy_taiga: 'spruce',
      jungle: 'jungle', savanna: 'acacia', swamp: 'dark_oak', cherry_grove: 'cherry',
      plains: 'oak', mountains: 'spruce',
    };
    for (const [biome, expectedSpecies] of Object.entries(biomeExpect)) {
      const species = treeSpeciesForBiome(biome, rng);
      expect(species).not.toBeNull();
      if (biome === 'forest' || biome === 'birch_forest' || biome === 'swamp') {
        expect(TREE_SPECIES).toContain(species);
      } else {
        expect(species).toBe(expectedSpecies);
      }
    }
    expect(BIOME_NAMES).toHaveLength(15);
    expect(placeSpeciesInSynthetic('oak', 11).logCoords.length).toBeGreaterThan(0);
  });

  it('≥8×8 区块多群系区域实际放置 trees>0、树叶>0 且同种子两次完全一致', () => {
    const first = collectFeatureRegion(12345, P2_TREE_REGION);
    const second = collectFeatureRegion(12345, P2_TREE_REGION);
    expect(first.treePlacements).toBeGreaterThan(0);
    expect(first.leafCount).toBeGreaterThan(0);
    expect(first.placements).toEqual(second.placements);
    expect(first.leafCount).toBe(second.leafCount);
    expect(first.blocks).toEqual(second.blocks);
    console.log('P2-009 tree region', JSON.stringify({ trees: first.treePlacements, leaves: first.leafCount }));
  });

  it('跨区块不裁剪：生成区块树木方块与全局放置参考逐格一致（裂缝=0）', () => {
    const size = 6;
    const originCx = P2_TREE_REGION.cx;
    const originCz = P2_TREE_REGION.cz;
    const generator = new WorldGenerator(12345);
    const baseColumns = new Map<string, ChunkColumn>();
    for (let dz = -1; dz <= size; dz++) {
      for (let dx = -1; dx <= size; dx++) {
        const cx = originCx + dx;
        const cz = originCz + dz;
        const column = new ChunkColumn(cx, cz);
        generator.generateIntoColumn(column, cx, cz, { ores: false, features: false });
        baseColumns.set(`${cx},${cz}`, column);
      }
    }
    const overrides = new Map<string, number>();
    const key = (x: number, y: number, z: number) => `${x},${y},${z}`;
    const globalAccess: FeatureBlockAccess = {
      getBlock: (x, y, z) => {
        const override = overrides.get(key(x, y, z));
        if (override !== undefined) return override;
        const cx = Math.floor(x / 16);
        const cz = Math.floor(z / 16);
        const col = baseColumns.get(`${cx},${cz}`);
        if (!col) return 0;
        return col.getBlockState(((x % 16) + 16) % 16, y, ((z % 16) + 16) % 16);
      },
      setBlock: (x, y, z, stateId) => {
        overrides.set(key(x, y, z), stateId);
      },
      surfaceHeight: (x, z) => {
        const cx = Math.floor(x / 16);
        const cz = Math.floor(z / 16);
        const col = baseColumns.get(`${cx},${cz}`);
        if (!col) return generator.heightAt(x, z);
        return col.getHeightmapHeight('motionBlocking', ((x % 16) + 16) % 16, ((z % 16) + 16) % 16);
      },
      biomeNameAt: (x, z) => generator.biomeSource.biomeNameAt(x, z),
    };
    const treeConfig = DEFAULT_FEATURE_CONFIGS.find((config) => config.id === 'trees')!;
    const referenceRegistry = new FeatureRegistry();
    referenceRegistry.register({ ...treeConfig, params: { margin: 0, reach: 6 } }, BUILTIN_PLACERS.trees!);
    const originChunks: Array<[number, number]> = [];
    for (let dz = -1; dz <= size; dz++) {
      for (let dx = -1; dx <= size; dx++) originChunks.push([originCx + dx, originCz + dz]);
    }
    originChunks.sort((a, b) => a[1] - b[1] || a[0] - b[0]);
    for (const [cx, cz] of originChunks) {
      referenceRegistry.run(cx, cz, 12345, globalAccess);
    }
    const treeBlockIds = new Set<number>();
    for (const species of TREE_SPECIES) {
      treeBlockIds.add(defaultState(TREE_SPECS[species].logBlock));
      treeBlockIds.add(defaultState(TREE_SPECS[species].leavesBlock));
    }
    let diffs = 0;
    let treeBlocks = 0;
    for (let dz = 0; dz < size; dz++) {
      for (let dx = 0; dx < size; dx++) {
        const cx = originCx + dx;
        const cz = originCz + dz;
        const column = baseColumns.get(`${cx},${cz}`)!;
        const generated = new ChunkColumn(cx, cz);
        generator.generateIntoColumn(generated, cx, cz, { ores: false, features: true });
        void column;
        for (let lx = 0; lx < 16; lx++) {
          for (let lz = 0; lz < 16; lz++) {
            const wx = cx * 16 + lx;
            const wz = cz * 16 + lz;
            for (let y = -40; y < 200; y++) {
              const actual = generated.getBlockState(lx, y, lz);
              if (!treeBlockIds.has(actual)) continue;
              treeBlocks++;
              const expected = overrides.get(key(wx, y, wz)) ?? 0;
              if (actual !== expected) diffs++;
            }
          }
        }
      }
    }
    expect(treeBlocks).toBeGreaterThan(0);
    expect(diffs).toBe(0);
  });
});

describe('P2-010 植被与地貌特征（11 类）', () => {
  it('11 类特征在代表性多群系区域 placements 全部 >0 且两次统计/方块计数逐项一致', () => {
    const first = collectFeatureRegion(12345, P2_FEATURE_REGION);
    const second = collectFeatureRegion(12345, P2_FEATURE_REGION);
    const required = [
      'flower_patch', 'fern_patch', 'pumpkin_patch', 'sugar_cane', 'cactus',
      'dead_bush', 'sea_vegetation', 'coral_reef', 'ice_spike', 'lake', 'spring',
    ];
    for (const id of required) {
      expect(first.placements[id], `placements ${id}`).toBeGreaterThan(0);
    }
    expect(first.placements).toEqual(second.placements);
    expect(first.blocks).toEqual(second.blocks);
    console.log('P2-010 placements', JSON.stringify(first.placements));
    console.log('P2-010 blocks', JSON.stringify(first.blocks));
  });

  it('分布约束违反数 = 0：仙人掌仅沙漠、冰刺仅雪原/山地、枯灌木仅沙漠/海滩、珊瑚水下、甘蔗临水', () => {
    const result = collectFeatureRegion(12345, P2_FEATURE_REGION);
    expect(result.blocks.cactus).toBeGreaterThan(0);
    expect(result.blocks.dead_bush).toBeGreaterThan(0);
    expect(result.blocks.packed_ice).toBeGreaterThan(0);
    expect(result.blocks.coral_block).toBeGreaterThan(0);
    expect(result.blocks.sugar_cane).toBeGreaterThan(0);
    expect(result.violations).toEqual({ cactus: 0, dead_bush: 0, ice_spike: 0, coral_reef: 0, sugar_cane: 0 });
  });
});
