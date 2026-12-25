// 特征框架：JSON 配置注册表、稳定优先级排序、确定性放置与默认 12 类特征。

import { SEA_LEVEL, WORLD_MAX_Y, WORLD_MIN_Y } from '@mc/core';
import { RandomSource } from '@mc/math';
import { BIOME, BIOMES, getBiomeDefinition } from './biomes';

export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

export interface FeatureConfig {
  id: string;
  type: string;
  priority: number;
  attempts: number;
  chance: number;
  biomes: string[];
  params?: Record<string, JsonValue>;
}

export interface FeatureWorldAccess {
  columnHeight(x: number, z: number): number;
  biomeAt(x: number, z: number): number;
  biomeNameAt(x: number, z: number): string;
  setBlock(x: number, y: number, z: number, block: string): boolean;
  getBlock(x: number, y: number, z: number): string | null;
}

export interface FeaturePlaceContext {
  worldSeed: number;
  sourceChunkX: number;
  sourceChunkZ: number;
  x: number;
  z: number;
  config: FeatureConfig;
  rng: RandomSource;
  world: FeatureWorldAccess;
}

export interface FeaturePlacer {
  place(ctx: FeaturePlaceContext): number;
}

export interface FeatureWrite { x: number; y: number; z: number; block: string; }

export interface FeaturePlacementStats {
  placements: Record<string, number>;
  blocks: Record<string, number>;
  totalPlacements: number;
  totalBlocks: number;
}

export function createEmptyFeatureStats(): FeaturePlacementStats {
  return { placements: {}, blocks: {}, totalPlacements: 0, totalBlocks: 0 };
}

export const DEFAULT_FEATURE_CONFIGS: readonly FeatureConfig[] = [
  { id: 'trees', type: 'trees', priority: 10, attempts: 6, chance: 0.75, biomes: ['*'], params: {} },
  { id: 'flower_patch', type: 'flower_patch', priority: 20, attempts: 5, chance: 0.65, biomes: ['plains', 'forest', 'birch_forest', 'taiga', 'savanna', 'jungle', 'swamp', 'cherry_grove'], params: {} },
  { id: 'fern_patch', type: 'fern_patch', priority: 30, attempts: 4, chance: 0.55, biomes: ['taiga', 'jungle', 'swamp', 'forest', 'birch_forest'], params: {} },
  { id: 'pumpkin_patch', type: 'pumpkin_patch', priority: 40, attempts: 3, chance: 0.45, biomes: ['plains', 'forest', 'taiga', 'savanna'], params: {} },
  { id: 'sugar_cane', type: 'sugar_cane', priority: 50, attempts: 3, chance: 0.5, biomes: ['*'], params: {} },
  { id: 'cactus', type: 'cactus', priority: 60, attempts: 6, chance: 0.8, biomes: ['desert'], params: {} },
  { id: 'dead_bush', type: 'dead_bush', priority: 70, attempts: 4, chance: 0.6, biomes: ['desert', 'beach'], params: {} },
  { id: 'sea_vegetation', type: 'sea_vegetation', priority: 80, attempts: 6, chance: 0.8, biomes: ['ocean', 'deep_ocean', 'river', 'swamp'], params: {} },
  { id: 'coral_reef', type: 'coral_reef', priority: 90, attempts: 6, chance: 0.8, biomes: ['ocean', 'deep_ocean'], params: {} },
  { id: 'ice_spike', type: 'ice_spike', priority: 100, attempts: 5, chance: 0.8, biomes: ['snowy_taiga', 'mountains'], params: {} },
  { id: 'lake', type: 'lake', priority: 110, attempts: 2, chance: 0.5, biomes: ['*'], params: {} },
  { id: 'spring', type: 'spring', priority: 120, attempts: 3, chance: 0.5, biomes: ['*'], params: {} },
];

const BIOME_NAMES = new Set(BIOMES.map((biome) => biome.name));

export function validateFeatureConfig(config: FeatureConfig): void {
  if (typeof config !== 'object' || config === null) throw new Error('特征配置必须为对象');
  if (typeof config.id !== 'string' || config.id.length === 0) throw new Error('特征配置 id 必须为非空字符串');
  if (typeof config.type !== 'string' || config.type.length === 0) throw new Error(`特征配置 ${config.id} 缺少有效 type`);
  if (typeof config.priority !== 'number' || !Number.isFinite(config.priority)) throw new Error(`特征配置 ${config.id} priority 必须为有限数`);
  if (!Number.isInteger(config.attempts) || config.attempts <= 0) throw new Error(`特征配置 ${config.id} attempts 必须为正整数`);
  if (typeof config.chance !== 'number' || !Number.isFinite(config.chance) || config.chance < 0 || config.chance > 1) throw new Error(`特征配置 ${config.id} chance 必须在 [0,1] 内`);
  if (!Array.isArray(config.biomes) || config.biomes.length === 0) {
    throw new Error(`特征配置 ${config.id} biomes 必须为非空数组`);
  }
  for (const biome of config.biomes) {
    if (biome !== '*' && !BIOME_NAMES.has(biome)) throw new Error(`特征配置 ${config.id} 含未知群系: ${biome}`);
  }
  const roundTrip = JSON.parse(JSON.stringify(config)) as FeatureConfig;
  if (JSON.stringify(roundTrip) !== JSON.stringify(config)) throw new Error(`特征配置 ${config.id} 必须为纯 JSON 形状`);
}

function hashString(text: string): number {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619) >>> 0;
  return hash >>> 0;
}

export class FeatureRegistry {
  private readonly placers = new Map<string, FeaturePlacer>();
  private readonly configs: FeatureConfig[] = [];
  private readonly ids = new Set<string>();

  registerPlacer(type: string, placer: FeaturePlacer): this {
    if (typeof type !== 'string' || type.length === 0) throw new Error('放置器类型必须为非空字符串');
    this.placers.set(type, placer);
    return this;
  }

  hasPlacer(type: string): boolean { return this.placers.has(type); }

  register(config: FeatureConfig, placer?: FeaturePlacer): this {
    validateFeatureConfig(config);
    if (placer) this.registerPlacer(config.type, placer);
    if (!this.placers.has(config.type)) throw new Error(`未注册特征放置器: ${config.type}`);
    if (this.ids.has(config.id)) throw new Error(`特征配置 id 重复: ${config.id}`);
    this.ids.add(config.id);
    this.configs.push(config);
    return this;
  }

  ordered(): FeatureConfig[] {
    return this.configs
      .map((config, index) => ({ config, index }))
      .sort((a, b) => a.config.priority - b.config.priority || a.index - b.index)
      .map((entry) => entry.config);
  }

  configCount(): number { return this.configs.length; }

  placeSourceChunk(sourceChunkX: number, sourceChunkZ: number, worldSeed: number, world: FeatureWorldAccess, stats: FeaturePlacementStats): void {
    for (const config of this.ordered()) {
      const rng = RandomSource.fromSeed(hashString(`${worldSeed}:${sourceChunkX}:${sourceChunkZ}:${config.id}`));
      const placer = this.placers.get(config.type);
      if (!placer) throw new Error(`未注册特征放置器: ${config.type}`);
      for (let attempt = 0; attempt < config.attempts; attempt++) {
        const x = sourceChunkX * 16 + rng.nextInt(16);
        const z = sourceChunkZ * 16 + rng.nextInt(16);
        const biomeName = world.biomeNameAt(x, z);
        if (!config.biomes.includes('*') && !config.biomes.includes(biomeName)) continue;
        if (rng.nextFloat() >= config.chance) continue;
        const placed = placer.place({ worldSeed, sourceChunkX, sourceChunkZ, x, z, config, rng, world });
        if (placed > 0) {
          stats.placements[config.id] = (stats.placements[config.id] ?? 0) + 1;
          stats.totalPlacements++;
        }
      }
    }
  }
}

type TreeSpecies = 'oak' | 'birch' | 'spruce' | 'jungle' | 'acacia' | 'dark_oak' | 'mangrove' | 'cherry';

const TREE_LOG: Record<TreeSpecies, string> = {
  oak: 'oak_log', birch: 'birch_log', spruce: 'spruce_log', jungle: 'jungle_log',
  acacia: 'acacia_log', dark_oak: 'dark_oak_log', mangrove: 'mangrove_log', cherry: 'cherry_log',
};
const TREE_LEAVES: Record<TreeSpecies, string> = {
  oak: 'oak_leaves', birch: 'birch_leaves', spruce: 'spruce_leaves', jungle: 'jungle_leaves',
  acacia: 'acacia_leaves', dark_oak: 'dark_oak_leaves', mangrove: 'mangrove_leaves', cherry: 'cherry_leaves',
};

function treeSpeciesForBiome(biomeId: number, rng: RandomSource): TreeSpecies | null {
  switch (biomeId) {
    case BIOME.PLAINS: return rng.nextInt(3) === 0 ? 'birch' : 'oak';
    case BIOME.FOREST: return rng.nextInt(2) === 0 ? 'oak' : 'birch';
    case BIOME.BIRCH_FOREST: return 'birch';
    case BIOME.TAIGA: case BIOME.SNOWY_TAIGA: return 'spruce';
    case BIOME.JUNGLE: return 'jungle';
    case BIOME.SAVANNA: return 'acacia';
    case BIOME.SWAMP: return 'mangrove';
    case BIOME.CHERRY_GROVE: return 'cherry';
    default: return null;
  }
}

function setBlock(ctx: FeaturePlaceContext, x: number, y: number, z: number, block: string): number {
  if (y < WORLD_MIN_Y || y >= WORLD_MAX_Y) return 0;
  return ctx.world.setBlock(x, y, z, block) ? 1 : 0;
}

function diamondLeaves(ctx: FeaturePlaceContext, cx: number, cy: number, cz: number, radius: number, leaves: string): number {
  let placed = 0;
  for (let dz = -radius; dz <= radius; dz++) {
    for (let dx = -radius; dx <= radius; dx++) {
      if (Math.abs(dx) + Math.abs(dz) > radius + 1) continue;
      placed += setBlock(ctx, cx + dx, cy, cz + dz, leaves);
    }
  }
  return placed;
}

export function placeTree(ctx: FeaturePlaceContext, species: TreeSpecies, x: number, z: number, baseY: number): number {
  const log = TREE_LOG[species];
  const leaves = TREE_LEAVES[species];
  let placed = 0;
  const trunkBase = baseY + 1;
  let trunkHeight = 5;
  let canopyCenterY = trunkBase + 4;
  let canopyRadius = 2;
  if (species === 'oak') trunkHeight = 4 + ctx.rng.nextInt(3);
  else if (species === 'birch') trunkHeight = 5 + ctx.rng.nextInt(3);
  else if (species === 'spruce') trunkHeight = 6 + ctx.rng.nextInt(3);
  else if (species === 'jungle') trunkHeight = 7 + ctx.rng.nextInt(4);
  else if (species === 'acacia') trunkHeight = 4 + ctx.rng.nextInt(2);
  else if (species === 'dark_oak') trunkHeight = 5 + ctx.rng.nextInt(3);
  else if (species === 'mangrove') trunkHeight = 4 + ctx.rng.nextInt(3);
  else if (species === 'cherry') trunkHeight = 4 + ctx.rng.nextInt(3);
  canopyCenterY = trunkBase + trunkHeight - 1;
  if (species === 'oak' || species === 'birch' || species === 'jungle' || species === 'dark_oak' || species === 'cherry') canopyRadius = species === 'dark_oak' ? 3 : 2;
  if (species === 'mangrove') {
    const roots: Array<[number, number]> = [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, 1]];
    for (const [dx, dz] of roots) {
      if (ctx.rng.nextFloat() < 0.7) placed += setBlock(ctx, x + dx, trunkBase, z + dz, 'mangrove_roots');
    }
  }
  let branchX = 0;
  let branchZ = 0;
  if (species === 'acacia') {
    branchX = ctx.rng.nextFloat() < 0.5 ? 1 : -1;
    branchZ = ctx.rng.nextFloat() < 0.5 ? 1 : -1;
  }
  for (let i = 0; i < trunkHeight; i++) {
    placed += setBlock(ctx, x, trunkBase + i, z, log);
    if (species === 'acacia' && i >= trunkHeight - 2) {
      const step = i - (trunkHeight - 2);
      placed += setBlock(ctx, x + branchX * (step + 1), trunkBase + i + 1, z + branchZ * (step + 1), log);
    }
  }
  if (species === 'spruce') {
    for (let i = 0; i < trunkHeight - 1; i++) {
      const y = trunkBase + 1 + i;
      const radius = i < 2 ? 1 : 2;
      placed += diamondLeaves(ctx, x, y, z, radius, leaves);
    }
    placed += setBlock(ctx, x, trunkBase + trunkHeight, z, leaves);
  } else if (species === 'acacia') {
    const topX = x + branchX * 2;
    const topZ = z + branchZ * 2;
    const topY = trunkBase + trunkHeight + 1;
    placed += diamondLeaves(ctx, topX, topY, topZ, 2, leaves);
    placed += diamondLeaves(ctx, topX, topY - 1, topZ, 2, leaves);
  } else if (species === 'jungle' || species === 'cherry' || species === 'dark_oak') {
    placed += diamondLeaves(ctx, x, canopyCenterY, z, canopyRadius, leaves);
    placed += diamondLeaves(ctx, x, canopyCenterY + 1, z, canopyRadius - 1, leaves);
    placed += setBlock(ctx, x, canopyCenterY + 2, z, leaves);
  } else if (species === 'mangrove') {
    placed += diamondLeaves(ctx, x, canopyCenterY, z, 2, leaves);
    placed += diamondLeaves(ctx, x, canopyCenterY + 1, z, 1, leaves);
  } else {
    placed += diamondLeaves(ctx, x, canopyCenterY, z, 2, leaves);
    placed += diamondLeaves(ctx, x, canopyCenterY + 1, z, 1, leaves);
  }
  return placed;
}

function landSurface(ctx: FeaturePlaceContext, x: number, z: number): { height: number; biomeId: number; biome: ReturnType<typeof getBiomeDefinition> } | null {
  const height = ctx.world.columnHeight(x, z);
  if (height < SEA_LEVEL || height > 120) return null;
  const biomeId = ctx.world.biomeAt(x, z);
  const biome = getBiomeDefinition(biomeId);
  return { height, biomeId, biome };
}

function grassSurface(ctx: FeaturePlaceContext, x: number, z: number): { height: number; biomeId: number } | null {
  const land = landSurface(ctx, x, z);
  if (!land) return null;
  if (land.biome.surface === 'grass_block') return { height: land.height, biomeId: land.biomeId };
  if (land.biomeId === BIOME.SWAMP && ctx.world.biomeAt(x, z) === BIOME.SWAMP) return { height: land.height, biomeId: land.biomeId };
  return null;
}

function treePlacer(): FeaturePlacer {
  return {
    place(context: FeaturePlaceContext): number {
      const surface = landSurface(context, context.x, context.z);
      if (!surface) return 0;
      const species = treeSpeciesForBiome(surface.biomeId, context.rng);
      if (!species) return 0;
      if (surface.biome.surface !== 'grass_block' && surface.biome.surface !== 'snow_block') return 0;
      return placeTree(context, species, context.x, context.z, surface.height);
    },
  };
}

function simpleGrassPlacer(blockName: string, options: { only?: number[] } = {}): FeaturePlacer {
  return {
    place(context: FeaturePlaceContext): number {
      const surface = grassSurface(context, context.x, context.z);
      if (!surface) return 0;
      if (options.only && !options.only.includes(surface.biomeId)) return 0;
      return setBlock(context, context.x, surface.height + 1, context.z, blockName);
    },
  };
}

function createDefaultPlacers(): Array<[string, FeaturePlacer]> {
  return [
    ['trees', treePlacer()],
    ['flower_patch', {
      place(ctx) {
        const surface = grassSurface(ctx, ctx.x, ctx.z);
        if (!surface) return 0;
        const flower = ctx.rng.nextFloat() < 0.5 ? 'dandelion' : 'poppy';
        return setBlock(ctx, ctx.x, surface.height + 1, ctx.z, flower);
      },
    }],
    ['fern_patch', simpleGrassPlacer('fern')],
    ['pumpkin_patch', simpleGrassPlacer('pumpkin')],
    ['sugar_cane', {
      place(ctx) {
        const land = landSurface(ctx, ctx.x, ctx.z);
        if (!land) return 0;
        if (land.biome.surface !== 'grass_block' && land.biome.surface !== 'sand') return 0;
        const baseY = land.height + 1;
        let placed = setBlock(ctx, ctx.x, baseY, ctx.z, 'sugar_cane');
        if (placed === 0) return 0;
        const localX = ((ctx.x % 16) + 16) % 16;
        const dx = localX === 0 ? 1 : localX === 15 ? -1 : 1;
        placed += setBlock(ctx, ctx.x + dx, baseY, ctx.z, 'water');
        placed += setBlock(ctx, ctx.x + dx, baseY - 1, ctx.z, 'water');
        return placed;
      },
    }],
    ['cactus', {
      place(ctx) {
        if (ctx.world.biomeAt(ctx.x, ctx.z) !== BIOME.DESERT) return 0;
        const land = landSurface(ctx, ctx.x, ctx.z);
        if (!land) return 0;
        let placed = setBlock(ctx, ctx.x, land.height + 1, ctx.z, 'cactus');
        placed += setBlock(ctx, ctx.x, land.height + 2, ctx.z, 'cactus');
        return placed;
      },
    }],
    ['dead_bush', {
      place(ctx) {
        const biomeId = ctx.world.biomeAt(ctx.x, ctx.z);
        if (biomeId !== BIOME.DESERT && biomeId !== BIOME.BEACH) return 0;
        const land = landSurface(ctx, ctx.x, ctx.z);
        if (!land) return 0;
        return setBlock(ctx, ctx.x, land.height + 1, ctx.z, 'dead_bush');
      },
    }],
    ['sea_vegetation', {
      place(ctx) {
        const height = ctx.world.columnHeight(ctx.x, ctx.z);
        if (height > SEA_LEVEL - 2) return 0;
        const block = ctx.rng.nextFloat() < 0.5 ? 'kelp' : 'seagrass';
        let placed = setBlock(ctx, ctx.x, height + 1, ctx.z, block);
        if (block === 'kelp' && height + 2 < SEA_LEVEL) placed += setBlock(ctx, ctx.x, height + 2, ctx.z, 'kelp');
        return placed;
      },
    }],
    ['coral_reef', {
      place(ctx) {
        const height = ctx.world.columnHeight(ctx.x, ctx.z);
        if (height > SEA_LEVEL - 2) return 0;
        return setBlock(ctx, ctx.x, height + 1, ctx.z, 'coral_block');
      },
    }],
    ['ice_spike', {
      place(ctx) {
        const biomeId = ctx.world.biomeAt(ctx.x, ctx.z);
        if (biomeId !== BIOME.SNOWY_TAIGA && biomeId !== BIOME.MOUNTAINS) return 0;
        const land = landSurface(ctx, ctx.x, ctx.z);
        if (!land) return 0;
        let placed = setBlock(ctx, ctx.x, land.height + 1, ctx.z, 'packed_ice');
        placed += setBlock(ctx, ctx.x, land.height + 2, ctx.z, 'packed_ice');
        placed += setBlock(ctx, ctx.x, land.height + 3, ctx.z, 'ice');
        return placed;
      },
    }],
    ['lake', {
      place(ctx) {
        const land = landSurface(ctx, ctx.x, ctx.z);
        if (!land) return 0;
        let placed = 0;
        const offsets: Array<[number, number]> = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]];
        for (const [dx, dz] of offsets) placed += setBlock(ctx, ctx.x + dx, land.height, ctx.z + dz, 'water');
        return placed;
      },
    }],
    ['spring', {
      place(ctx) {
        const land = landSurface(ctx, ctx.x, ctx.z);
        if (!land) return 0;
        return setBlock(ctx, ctx.x, land.height, ctx.z, 'water') + setBlock(ctx, ctx.x, land.height - 1, ctx.z, 'water');
      },
    }],
  ];
}

export function createDefaultFeatureRegistry(): FeatureRegistry {
  const registry = new FeatureRegistry();
  for (const [type, placer] of createDefaultPlacers()) registry.registerPlacer(type, placer);
  for (const config of DEFAULT_FEATURE_CONFIGS) registry.register(config);
  return registry;
}
export { isVillageBiome, placeVillageStart } from './structures';