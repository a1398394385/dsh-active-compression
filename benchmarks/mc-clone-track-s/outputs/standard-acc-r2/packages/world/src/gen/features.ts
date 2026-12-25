import { AIR_STATE, WORLD_MIN_Y, blockByName, defaultState, state } from '@mc/core';
import { Rng } from '@mc/math';
import { BIOME_NAMES } from './biomes';

export interface FeatureBlockAccess {
  getBlock(x: number, y: number, z: number): number;
  setBlock(x: number, y: number, z: number, stateId: number): void;
  surfaceHeight(x: number, z: number): number;
  biomeNameAt(x: number, z: number): string;
}

export interface FeatureConfig {
  readonly id: string;
  readonly type: string;
  readonly priority: number;
  readonly count: number;
  readonly chance: number;
  readonly biomes: readonly string[] | null;
  readonly params: Readonly<Record<string, string | number | boolean | null>>;
}

export interface FeatureContext {
  readonly cx: number;
  readonly cz: number;
  readonly seed: number;
  readonly access: FeatureBlockAccess;
  rng: Rng;
}

export type FeaturePlacer = (
  ctx: FeatureContext,
  x: number,
  y: number,
  z: number,
  config: FeatureConfig,
) => number;

export interface FeatureRunResult {
  placements: Record<string, number>;
  blocksPlaced: number;
  order: string[];
}

const VALID_BIOME_NAMES = new Set<string>(BIOME_NAMES);

export function validateFeatureConfig(config: unknown): FeatureConfig {
  if (typeof config !== 'object' || config === null || Array.isArray(config)) {
    throw new Error('特征配置必须是 JSON 对象');
  }
  const record = config as Record<string, unknown>;
  const id = record.id;
  if (typeof id !== 'string' || !/^[a-z][a-z0-9_]*$/.test(id)) {
    throw new Error(`特征配置 id 非法: ${String(id)}`);
  }
  const type = record.type;
  if (typeof type !== 'string' || type.length === 0) {
    throw new Error(`特征配置 ${id} 缺少合法 type`);
  }
  const priority = record.priority;
  if (typeof priority !== 'number' || !Number.isFinite(priority)) {
    throw new Error(`特征配置 ${id} priority 必须是有限数值`);
  }
  const count = record.count;
  if (typeof count !== 'number' || !Number.isInteger(count) || count < 0 || count > 64) {
    throw new Error(`特征配置 ${id} count 必须是 0..64 的整数`);
  }
  const chance = record.chance;
  if (typeof chance !== 'number' || !Number.isFinite(chance) || chance < 0 || chance > 1) {
    throw new Error(`特征配置 ${id} chance 必须在 [0,1] 内`);
  }
  const biomes = record.biomes;
  if (biomes !== null && !Array.isArray(biomes)) {
    throw new Error(`特征配置 ${id} biomes 必须是数组或 null`);
  }
  if (Array.isArray(biomes)) {
    for (const biome of biomes) {
      if (typeof biome !== 'string' || !VALID_BIOME_NAMES.has(biome)) {
        throw new Error(`特征配置 ${id} 包含未知群系: ${String(biome)}`);
      }
    }
  }
  const params = record.params ?? {};
  if (typeof params !== 'object' || params === null || Array.isArray(params)) {
    throw new Error(`特征配置 ${id} params 必须是对象`);
  }
  for (const [key, value] of Object.entries(params as Record<string, unknown>)) {
    const ok = value === null || ['string', 'number', 'boolean'].includes(typeof value);
    if (!ok || (typeof value === 'number' && !Number.isFinite(value))) {
      throw new Error(`特征配置 ${id} params.${key} 必须是 JSON 标量`);
    }
  }
  const roundTrip = JSON.parse(JSON.stringify(record));
  if (JSON.stringify(roundTrip) !== JSON.stringify(record)) {
    throw new Error(`特征配置 ${id} 不是纯 JSON 形状`);
  }
  return {
    id,
    type,
    priority,
    count,
    chance,
    biomes: biomes === null ? null : Object.freeze([...(biomes as string[])]),
    params: Object.freeze({ ...(params as Record<string, string | number | boolean | null>) }),
  };
}

function cfg(
  id: string,
  type: string,
  priority: number,
  count: number,
  chance: number,
  biomes: readonly string[] | null,
  params: Record<string, string | number | boolean | null> = {},
): FeatureConfig {
  return {
    id,
    type,
    priority,
    count,
    chance,
    biomes,
    params,
  };
}

export const DEFAULT_FEATURE_CONFIGS: readonly FeatureConfig[] = Object.freeze([
  cfg('trees', 'trees', 0, 5, 0.9, ['plains', 'forest', 'birch_forest', 'taiga', 'jungle', 'savanna', 'swamp', 'cherry_grove', 'mountains', 'snowy_taiga'], { margin: 1, reach: 6 }),
  cfg('flower_patch', 'flower_patch', 10, 6, 0.8, ['plains', 'forest', 'birch_forest', 'taiga', 'cherry_grove', 'savanna', 'jungle', 'swamp'], { amount: 4 }),
  cfg('fern_patch', 'fern_patch', 10, 6, 0.8, ['taiga', 'jungle', 'swamp', 'birch_forest'], { amount: 3 }),
  cfg('pumpkin_patch', 'pumpkin_patch', 20, 4, 0.7, ['plains', 'forest', 'taiga', 'birch_forest'], { amount: 2 }),
  cfg('sugar_cane', 'sugar_cane', 20, 8, 0.9, ['swamp', 'river', 'beach', 'jungle'], { height: 3 }),
  cfg('cactus', 'cactus', 20, 5, 0.9, ['desert'], { height: 2 }),
  cfg('dead_bush', 'dead_bush', 20, 5, 0.85, ['desert', 'beach'], { amount: 1 }),
  cfg('sea_vegetation', 'sea_vegetation', 30, 8, 0.9, ['ocean', 'deep_ocean', 'river'], { height: 2 }),
  cfg('coral_reef', 'coral_reef', 30, 8, 0.9, ['ocean', 'deep_ocean'], { amount: 3 }),
  cfg('ice_spike', 'ice_spike', 40, 4, 0.9, ['snowy_taiga', 'mountains'], { height: 4 }),
  cfg('lake', 'lake', 50, 3, 0.6, ['plains', 'forest', 'taiga', 'savanna', 'cherry_grove', 'swamp'], { radius: 1 }),
  cfg('spring', 'spring', 60, 4, 0.75, ['mountains', 'taiga', 'plains', 'forest', 'snowy_taiga'], { amount: 1 }),
]);

export class FeatureRegistry {
  private readonly entries: Array<{ config: FeatureConfig; placer: FeaturePlacer; seq: number }> = [];
  private readonly ids = new Set<string>();
  private seq = 0;

  register(config: FeatureConfig, placer: FeaturePlacer): this {
    const normalized = validateFeatureConfig(config);
    if (this.ids.has(normalized.id)) {
      throw new Error(`特征配置 id 重复: ${normalized.id}`);
    }
    if (typeof placer !== 'function') {
      throw new Error(`特征 ${normalized.id} 缺少放置器函数`);
    }
    this.ids.add(normalized.id);
    this.entries.push({ config: normalized, placer, seq: this.seq++ });
    return this;
  }

  get idsList(): string[] {
    return this.ordered().map((entry) => entry.config.id);
  }

  ordered(): Array<{ config: FeatureConfig; placer: FeaturePlacer }> {
    return this.entries
      .slice()
      .sort((a, b) => a.config.priority - b.config.priority || a.seq - b.seq)
      .map((entry) => ({ config: entry.config, placer: entry.placer }));
  }

  run(cx: number, cz: number, seed: number, access: FeatureBlockAccess): FeatureRunResult {
    const placements: Record<string, number> = {};
    let blocksPlaced = 0;
    const order: string[] = [];
    for (const entry of this.ordered()) {
      const { config, placer } = entry;
      order.push(config.id);
      placements[config.id] = 0;
      const margin = typeof config.params.margin === 'number' ? Math.max(0, Math.trunc(config.params.margin)) : 0;
      const reach = typeof config.params.reach === 'number' ? config.params.reach : 16;
      const origins: Array<[number, number]> = [];
      for (let dz = -margin; dz <= margin; dz++) {
        for (let dx = -margin; dx <= margin; dx++) origins.push([cx + dx, cz + dz]);
      }
      origins.sort((a, b) => a[1] - b[1] || a[0] - b[0]);
      for (const [originCx, originCz] of origins) {
        let rngSeed = ((seed ^ Math.imul(originCx + 0x9e37, 73856093) ^ Math.imul(originCz + 0x85eb, 19349663)) >>> 0);
        for (let i = 0; i < config.id.length; i++) {
          rngSeed = Math.imul(rngSeed ^ config.id.charCodeAt(i), 16777619) >>> 0;
        }
        const coordRng = new Rng(rngSeed);
        const isOwnChunk = originCx === cx && originCz === cz;
        for (let attempt = 0; attempt < config.count; attempt++) {
          const x = originCx * 16 + coordRng.nextInt(16);
          const z = originCz * 16 + coordRng.nextInt(16);
          if (coordRng.nextFloat() > config.chance) continue;
          if (config.biomes !== null) {
            const biome = access.biomeNameAt(x, z);
            if (!config.biomes.includes(biome)) continue;
          }
          if (!isOwnChunk) {
            const minX = cx * 16 - reach;
            const maxX = cx * 16 + 15 + reach;
            const minZ = cz * 16 - reach;
            const maxZ = cz * 16 + 15 + reach;
            if (x < minX || x > maxX || z < minZ || z > maxZ) continue;
          }
          const y = access.surfaceHeight(x, z);
          if (y < WORLD_MIN_Y) continue;
          let placeSeed = (rngSeed ^ Math.imul(attempt + 1, 0x9e3779b1)) >>> 0;
          placeSeed = Math.imul(placeSeed ^ (placeSeed >>> 15), 0x85ebca6b) >>> 0;
          const ctx: FeatureContext = { cx: originCx, cz: originCz, seed, access, rng: new Rng(placeSeed) };
          const placed = placer(ctx, x, y, z, config);
          if (isOwnChunk && placed > 0) {
            placements[config.id] = (placements[config.id] ?? 0) + placed;
            blocksPlaced += placed;
          }
        }
      }
    }
    return { placements, blocksPlaced, order };
  }
}

function isAirState(stateId: number): boolean {
  return stateId === AIR_STATE;
}

function blockIdOf(stateId: number): string {
  return stateId === 0 ? 'mc:air' : state(stateId).block.id;
}

function canPlacePlantOn(access: FeatureBlockAccess, x: number, y: number, z: number, allowed: string[]): boolean {
  const below = blockIdOf(access.getBlock(x, y, z));
  return allowed.includes(below) && isAirState(access.getBlock(x, y + 1, z));
}

export const TREE_SPECIES = [
  'oak', 'birch', 'spruce', 'jungle', 'acacia', 'dark_oak', 'mangrove', 'cherry',
] as const;

export type TreeSpecies = (typeof TREE_SPECIES)[number];

export interface TreeShapeInfo {
  readonly species: TreeSpecies;
  readonly logBlock: string;
  readonly leavesBlock: string;
  readonly minHeight: number;
  readonly maxHeight: number;
  readonly trunkWidth: number;
  readonly canopyRadius: number;
  readonly shape: 'round' | 'slender' | 'conical' | 'tall' | 'flat_offset' | 'thick' | 'rooted' | 'umbrella';
}

export const TREE_SPECS: Readonly<Record<TreeSpecies, TreeShapeInfo>> = Object.freeze({
  oak: { species: 'oak', logBlock: 'mc:oak_log', leavesBlock: 'mc:oak_leaves', minHeight: 4, maxHeight: 6, trunkWidth: 1, canopyRadius: 2, shape: 'round' },
  birch: { species: 'birch', logBlock: 'mc:birch_log', leavesBlock: 'mc:birch_leaves', minHeight: 5, maxHeight: 7, trunkWidth: 1, canopyRadius: 1, shape: 'slender' },
  spruce: { species: 'spruce', logBlock: 'mc:spruce_log', leavesBlock: 'mc:spruce_leaves', minHeight: 7, maxHeight: 9, trunkWidth: 1, canopyRadius: 2, shape: 'conical' },
  jungle: { species: 'jungle', logBlock: 'mc:jungle_log', leavesBlock: 'mc:jungle_leaves', minHeight: 8, maxHeight: 11, trunkWidth: 1, canopyRadius: 3, shape: 'tall' },
  acacia: { species: 'acacia', logBlock: 'mc:acacia_log', leavesBlock: 'mc:acacia_leaves', minHeight: 5, maxHeight: 6, trunkWidth: 1, canopyRadius: 2, shape: 'flat_offset' },
  dark_oak: { species: 'dark_oak', logBlock: 'mc:dark_oak_log', leavesBlock: 'mc:dark_oak_leaves', minHeight: 6, maxHeight: 7, trunkWidth: 2, canopyRadius: 3, shape: 'thick' },
  mangrove: { species: 'mangrove', logBlock: 'mc:mangrove_log', leavesBlock: 'mc:mangrove_leaves', minHeight: 5, maxHeight: 6, trunkWidth: 1, canopyRadius: 2, shape: 'rooted' },
  cherry: { species: 'cherry', logBlock: 'mc:cherry_log', leavesBlock: 'mc:cherry_leaves', minHeight: 5, maxHeight: 6, trunkWidth: 1, canopyRadius: 3, shape: 'umbrella' },
});

function placeLeafDisc(
  access: FeatureBlockAccess,
  leaves: number,
  centerX: number,
  layerY: number,
  centerZ: number,
  radius: number,
  trimCorners: boolean,
  rng?: Rng,
): number {
  let placed = 0;
  for (let dx = -radius; dx <= radius; dx++) {
    for (let dz = -radius; dz <= radius; dz++) {
      if (Math.abs(dx) + Math.abs(dz) > radius * 2) continue;
      if (trimCorners && Math.abs(dx) === radius && Math.abs(dz) === radius) continue;
      if (trimCorners && rng && Math.abs(dx) === radius && Math.abs(dz) === radius - 1 && rng.nextInt(2) === 0) continue;
      const wx = centerX + dx;
      const wz = centerZ + dz;
      if (!isAirState(access.getBlock(wx, layerY, wz))) continue;
      access.setBlock(wx, layerY, wz, leaves);
      placed++;
    }
  }
  return placed;
}

function placeTreeTrunk(
  access: FeatureBlockAccess,
  log: number,
  x: number,
  y: number,
  z: number,
  height: number,
  width: number,
): number {
  let placed = 0;
  for (let i = 1; i <= height; i++) {
    for (let tx = 0; tx < width; tx++) {
      for (let tz = 0; tz < width; tz++) {
        if (!isAirState(access.getBlock(x + tx, y + i, z + tz))) continue;
        access.setBlock(x + tx, y + i, z + tz, log);
        placed++;
      }
    }
  }
  return placed;
}

export function placeTreeSpecies(
  ctx: FeatureContext,
  x: number,
  y: number,
  z: number,
  species: TreeSpecies,
  rng: Rng = ctx.rng,
): number {
  const access = ctx.access;
  const info = TREE_SPECS[species];
  const below = blockIdOf(access.getBlock(x, y, z));
  if (!['mc:grass_block', 'mc:dirt', 'mc:mycelium', 'mc:sand'].includes(below)) return 0;
  if (!isAirState(access.getBlock(x, y + 1, z))) return 0;
  const log = defaultState(info.logBlock);
  const leaves = defaultState(info.leavesBlock);
  const span = info.maxHeight - info.minHeight + 1;
  const height = info.minHeight + rng.nextInt(span);
  let placed = 0;
  if (species === 'oak') {
    placed += placeTreeTrunk(access, log, x, y, z, height, 1);
    const top = y + height;
    for (let dy = -2; dy <= 1; dy++) {
      const radius = dy <= -1 ? 2 : 1;
      placed += placeLeafDisc(access, leaves, x, top + dy, z, radius, dy === 1, rng);
    }
  } else if (species === 'birch') {
    placed += placeTreeTrunk(access, log, x, y, z, height, 1);
    const top = y + height;
    for (let dy = -1; dy <= 1; dy++) {
      placed += placeLeafDisc(access, leaves, x, top + dy, z, dy === 0 ? 1 : 1, dy !== 0, rng);
    }
    placed += placeLeafDisc(access, leaves, x, top + 2, z, 1, true, rng);
  } else if (species === 'spruce') {
    placed += placeTreeTrunk(access, log, x, y, z, height, 1);
    const top = y + height;
    for (let level = 0; level <= 4; level++) {
      const layerY = top + 1 - level;
      const radius = level === 0 ? 0 : level <= 2 ? 1 : 2;
      placed += placeLeafDisc(access, leaves, x, layerY, z, radius, true, rng);
    }
  } else if (species === 'jungle') {
    placed += placeTreeTrunk(access, log, x, y, z, height, 1);
    const top = y + height;
    for (let dy = -2; dy <= 0; dy++) {
      placed += placeLeafDisc(access, leaves, x, top + dy, z, dy === -2 ? 2 : 3, true, rng);
    }
    placed += placeLeafDisc(access, leaves, x, top + 1, z, 1, true, rng);
  } else if (species === 'acacia') {
    placed += placeTreeTrunk(access, log, x, y, z, height, 1);
    const dirX = rng.nextInt(2) === 0 ? 1 : -1;
    const branchY = y + height;
    for (let step = 1; step <= 2; step++) {
      const bx = x + dirX * step;
      if (isAirState(access.getBlock(bx, branchY, z))) {
        access.setBlock(bx, branchY, z, log);
        placed++;
      }
    }
    const top = branchY + 1;
    placed += placeLeafDisc(access, leaves, x + dirX * 2, top, z, 2, true, rng);
    placed += placeLeafDisc(access, leaves, x + dirX * 2, top + 1, z, 1, true, rng);
  } else if (species === 'dark_oak') {
    placed += placeTreeTrunk(access, log, x, y, z, height, 2);
    const top = y + height;
    for (let dy = -1; dy <= 1; dy++) {
      placed += placeLeafDisc(access, leaves, x, top + dy, z, dy === 1 ? 2 : 3, true, rng);
    }
  } else if (species === 'mangrove') {
    placed += placeTreeTrunk(access, log, x, y, z, height, 1);
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const rx = x + dx;
      const rz = z + dz;
      if (isAirState(access.getBlock(rx, y + 1, rz))) {
        access.setBlock(rx, y + 1, rz, log);
        placed++;
      }
    }
    const top = y + height;
    for (let dy = -1; dy <= 1; dy++) {
      placed += placeLeafDisc(access, leaves, x, top + dy, z, 2, true, rng);
    }
  } else {
    placed += placeTreeTrunk(access, log, x, y, z, height, 1);
    const top = y + height;
    for (let dy = -1; dy <= 2; dy++) {
      const radius = dy <= 0 ? 3 : dy === 1 ? 2 : 1;
      placed += placeLeafDisc(access, leaves, x, top + dy, z, radius, true, rng);
    }
  }
  return placed > 0 ? 1 : 0;
}

export function treeSpeciesForBiome(biome: string, rng: Rng): TreeSpecies | null {
  switch (biome) {
    case 'forest':
      return rng.nextInt(4) === 0 ? 'birch' : 'oak';
    case 'birch_forest':
      return rng.nextInt(4) === 0 ? 'oak' : 'birch';
    case 'taiga':
    case 'snowy_taiga':
    case 'mountains':
      return 'spruce';
    case 'jungle':
      return 'jungle';
    case 'savanna':
      return 'acacia';
    case 'swamp':
      return rng.nextInt(2) === 0 ? 'dark_oak' : 'mangrove';
    case 'cherry_grove':
      return 'cherry';
    case 'plains':
      return 'oak';
    default:
      return null;
  }
}

function placeTrees(ctx: FeatureContext, x: number, y: number, z: number, config: FeatureConfig): number {
  void config;
  const biome = ctx.access.biomeNameAt(x, z);
  const species = treeSpeciesForBiome(biome, ctx.rng);
  if (!species) return 0;
  return placeTreeSpecies(ctx, x, y, z, species, ctx.rng);
}

function placeFlowerPatch(ctx: FeatureContext, x: number, y: number, z: number, config: FeatureConfig): number {
  const access = ctx.access;
  const amount = typeof config.params.amount === 'number' ? config.params.amount : 4;
  let placed = 0;
  for (let i = 0; i < amount; i++) {
    const dx = x + ctx.rng.nextInt(3) - 1;
    const dz = z + ctx.rng.nextInt(3) - 1;
    if (!canPlacePlantOn(access, dx, y, dz, ['mc:grass_block', 'mc:dirt'])) continue;
    const block = ctx.rng.nextInt(2) === 0 ? defaultState('poppy') : defaultState('dandelion');
    access.setBlock(dx, y + 1, dz, block);
    placed++;
  }
  return placed;
}

function placeFernPatch(ctx: FeatureContext, x: number, y: number, z: number, config: FeatureConfig): number {
  const access = ctx.access;
  const amount = typeof config.params.amount === 'number' ? config.params.amount : 3;
  let placed = 0;
  for (let i = 0; i < amount; i++) {
    const dx = x + ctx.rng.nextInt(3) - 1;
    const dz = z + ctx.rng.nextInt(3) - 1;
    if (!canPlacePlantOn(access, dx, y, dz, ['mc:grass_block', 'mc:dirt'])) continue;
    access.setBlock(dx, y + 1, dz, defaultState('fern'));
    placed++;
  }
  return placed;
}

function placePumpkinPatch(ctx: FeatureContext, x: number, y: number, z: number, config: FeatureConfig): number {
  const access = ctx.access;
  const amount = typeof config.params.amount === 'number' ? config.params.amount : 2;
  let placed = 0;
  for (let i = 0; i < amount; i++) {
    const dx = x + ctx.rng.nextInt(3) - 1;
    const dz = z + ctx.rng.nextInt(3) - 1;
    if (!canPlacePlantOn(access, dx, y, dz, ['mc:grass_block', 'mc:dirt'])) continue;
    access.setBlock(dx, y + 1, dz, defaultState('pumpkin'));
    placed++;
  }
  return placed;
}

function hasAdjacentWater(ctx: FeatureContext, x: number, groundY: number, z: number): boolean {
  const access = ctx.access;
  for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
    if (blockIdOf(access.getBlock(x + dx, groundY, z + dz)) === 'mc:water') return true;
    if (blockIdOf(access.getBlock(x + dx, groundY + 1, z + dz)) === 'mc:water') return true;
  }
  return false;
}

function placeSugarCane(ctx: FeatureContext, x: number, y: number, z: number, config: FeatureConfig): number {
  const access = ctx.access;
  if (!canPlacePlantOn(access, x, y, z, ['mc:sand', 'mc:grass_block', 'mc:dirt'])) return 0;
  if (!hasAdjacentWater(ctx, x, y, z)) return 0;
  const height = typeof config.params.height === 'number' ? config.params.height : 3;
  let placed = 0;
  for (let i = 1; i <= height; i++) {
    if (!isAirState(access.getBlock(x, y + i, z))) break;
    access.setBlock(x, y + i, z, defaultState('sugar_cane'));
    placed++;
  }
  return placed;
}

function placeCactus(ctx: FeatureContext, x: number, y: number, z: number, config: FeatureConfig): number {
  const access = ctx.access;
  if (access.biomeNameAt(x, z) !== 'desert') return 0;
  if (!canPlacePlantOn(access, x, y, z, ['mc:sand'])) return 0;
  const height = typeof config.params.height === 'number' ? config.params.height : 2;
  let placed = 0;
  for (let i = 1; i <= height; i++) {
    if (!isAirState(access.getBlock(x, y + i, z))) break;
    access.setBlock(x, y + i, z, defaultState('cactus'));
    placed++;
  }
  return placed;
}

function placeDeadBush(ctx: FeatureContext, x: number, y: number, z: number): number {
  const access = ctx.access;
  const biome = access.biomeNameAt(x, z);
  if (biome !== 'desert' && biome !== 'beach') return 0;
  if (!canPlacePlantOn(access, x, y, z, ['mc:sand'])) return 0;
  access.setBlock(x, y + 1, z, defaultState('dead_bush'));
  return 1;
}

function isUnderwater(ctx: FeatureContext, x: number, y: number, z: number): boolean {
  const access = ctx.access;
  return blockIdOf(access.getBlock(x, y, z)) === 'mc:water' && blockIdOf(access.getBlock(x, y + 1, z)) === 'mc:water';
}

function placeSeaVegetation(ctx: FeatureContext, x: number, y: number, z: number, config: FeatureConfig): number {
  const access = ctx.access;
  if (!isUnderwater(ctx, x, y + 1, z)) return 0;
  const height = typeof config.params.height === 'number' ? config.params.height : 2;
  let placed = 0;
  for (let i = 1; i <= height; i++) {
    const wy = y + i;
    if (!isAirState(access.getBlock(x, wy, z)) && blockIdOf(access.getBlock(x, wy, z)) !== 'mc:water') break;
    if (blockIdOf(access.getBlock(x, wy, z)) !== 'mc:water') break;
    access.setBlock(x, wy, z, i === 1 ? defaultState('seagrass') : defaultState('kelp'));
    placed++;
  }
  return placed;
}

function placeCoralReef(ctx: FeatureContext, x: number, y: number, z: number, config: FeatureConfig): number {
  const access = ctx.access;
  const biome = access.biomeNameAt(x, z);
  if (biome !== 'ocean' && biome !== 'deep_ocean') return 0;
  const amount = typeof config.params.amount === 'number' ? config.params.amount : 3;
  let placed = 0;
  for (let i = 0; i < amount; i++) {
    const dx = x + ctx.rng.nextInt(3) - 1;
    const dz = z + ctx.rng.nextInt(3) - 1;
    if (!isUnderwater(ctx, dx, y + 1, dz)) continue;
    access.setBlock(dx, y + 1, dz, defaultState('coral_block'));
    placed++;
  }
  return placed;
}

function placeIceSpike(ctx: FeatureContext, x: number, y: number, z: number, config: FeatureConfig): number {
  const access = ctx.access;
  const biome = access.biomeNameAt(x, z);
  if (biome !== 'snowy_taiga' && biome !== 'mountains') return 0;
  if (blockIdOf(access.getBlock(x, y, z)) !== 'mc:snow_block') return 0;
  const height = typeof config.params.height === 'number' ? config.params.height : 4;
  let placed = 0;
  for (let i = 1; i <= height; i++) {
    if (!isAirState(access.getBlock(x, y + i, z))) break;
    access.setBlock(x, y + i, z, defaultState('packed_ice'));
    placed++;
  }
  return placed;
}

function placeLake(ctx: FeatureContext, x: number, y: number, z: number, config: FeatureConfig): number {
  const access = ctx.access;
  if (!['mc:grass_block', 'mc:dirt', 'mc:sand'].includes(blockIdOf(access.getBlock(x, y, z)))) return 0;
  const radius = typeof config.params.radius === 'number' ? config.params.radius : 1;
  let placed = 0;
  for (let dx = -radius; dx <= radius; dx++) {
    for (let dz = -radius; dz <= radius; dz++) {
      if (Math.abs(dx) === radius && Math.abs(dz) === radius) continue;
      const wx = x + dx;
      const wz = z + dz;
      if (!isAirState(access.getBlock(wx, y + 1, wz))) continue;
      access.setBlock(wx, y, wz, defaultState('water'));
      access.setBlock(wx, y + 1, wz, defaultState('water'));
      placed++;
    }
  }
  return placed > 0 ? 1 : 0;
}

function placeSpring(ctx: FeatureContext, x: number, y: number, z: number): number {
  const access = ctx.access;
  if (!isAirState(access.getBlock(x, y + 1, z))) return 0;
  const below = blockIdOf(access.getBlock(x, y, z));
  if (!['mc:stone', 'mc:grass_block', 'mc:dirt', 'mc:snow_block'].includes(below)) return 0;
  access.setBlock(x, y + 1, z, defaultState('water'));
  return 1;
}

export const BUILTIN_PLACERS: Readonly<Record<string, FeaturePlacer>> = Object.freeze({
  trees: placeTrees,
  flower_patch: placeFlowerPatch,
  fern_patch: placeFernPatch,
  pumpkin_patch: placePumpkinPatch,
  sugar_cane: placeSugarCane,
  cactus: placeCactus,
  dead_bush: (ctx, x, y, z) => placeDeadBush(ctx, x, y, z),
  sea_vegetation: placeSeaVegetation,
  coral_reef: placeCoralReef,
  ice_spike: placeIceSpike,
  lake: placeLake,
  spring: (ctx, x, y, z) => placeSpring(ctx, x, y, z),
});

export function createDefaultFeatureRegistry(): FeatureRegistry {
  const registry = new FeatureRegistry();
  for (const config of DEFAULT_FEATURE_CONFIGS) {
    const placer = BUILTIN_PLACERS[config.type];
    if (!placer) throw new Error(`内置特征放置器缺失: ${config.type}`);
    registry.register(config, placer);
  }
  return registry;
}

export function isFeatureBlockRegistered(name: string): boolean {
  return blockByName(name) !== undefined;
}

export { isVillageBiome, createVillageStart, placeVillageStart, buildVillageOps, VILLAGE_REGION_CHUNKS, type VillageStart, type VillageVariant } from './village';
