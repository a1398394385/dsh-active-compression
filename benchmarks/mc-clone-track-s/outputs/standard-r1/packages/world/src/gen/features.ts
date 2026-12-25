import { blocks, blockOf, WORLD_MAX_Y, WORLD_MIN_Y, SEA_LEVEL } from "@mc/core";
import { Rng } from "@mc/math";
import type { ChunkColumn } from "../chunk";
import { BIOME, BIOMES, type BiomeId } from "./biomes";
import { treeBlocks, treeSpeciesForBiome } from "./trees";

export interface FeatureConfig {
  id: string;
  type: string;
  priority: number;
  count: number;
  [key: string]: unknown;
}

export interface FeatureContext {
  chunk: ChunkColumn;
  config: FeatureConfig;
  seed: number;
  rng: Rng;
}

export interface FeaturePlacement {
  placements: number;
  blocks?: Record<string, number>;
}

export type FeaturePlacer = (ctx: FeatureContext) => FeaturePlacement | number;

export interface FeatureRunStats {
  order: string[];
  placements: Record<string, number>;
  blocks: Record<string, Record<string, number>>;
}

export const DEFAULT_FEATURE_CONFIGS: readonly FeatureConfig[] = Object.freeze([
  { id: "trees", type: "trees", priority: 0, count: 4 },
  { id: "flower_patch", type: "flower_patch", priority: 10, count: 6 },
  { id: "fern_patch", type: "fern_patch", priority: 10, count: 5 },
  { id: "pumpkin_patch", type: "pumpkin_patch", priority: 20, count: 2 },
  { id: "sugar_cane", type: "sugar_cane", priority: 20, count: 8 },
  { id: "cactus", type: "cactus", priority: 30, count: 4 },
  { id: "dead_bush", type: "dead_bush", priority: 30, count: 3 },
  { id: "sea_vegetation", type: "sea_vegetation", priority: 40, count: 6 },
  { id: "coral_reef", type: "coral_reef", priority: 40, count: 4 },
  { id: "ice_spike", type: "ice_spike", priority: 50, count: 2 },
  { id: "lake", type: "lake", priority: 60, count: 1 },
  { id: "spring", type: "spring", priority: 70, count: 1 },
]);

function isPureJson(value: unknown): boolean {
  if (value === null) return true;
  if (typeof value === "string" || typeof value === "boolean") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (Array.isArray(value)) return value.every(isPureJson);
  if (typeof value === "object") {
    return Object.values(value as Record<string, unknown>).every(isPureJson);
  }
  return false;
}

function validateConfig(config: FeatureConfig): void {
  if (!config || typeof config !== "object" || Array.isArray(config)) {
    throw new Error("非法特征配置：必须为对象");
  }
  if (typeof config.id !== "string" || config.id.length === 0) {
    throw new Error("非法特征配置：id 必须为非空字符串");
  }
  if (typeof config.type !== "string" || config.type.length === 0) {
    throw new Error(`非法特征配置 ${config.id}：type 必须为非空字符串`);
  }
  if (!Number.isInteger(config.priority)) {
    throw new Error(`非法特征配置 ${config.id}：priority 必须为整数`);
  }
  if (!Number.isInteger(config.count) || config.count < 0) {
    throw new Error(`非法特征配置 ${config.id}：count 必须为非负整数`);
  }
  if (!isPureJson(config)) {
    throw new Error(`非法特征配置 ${config.id}：必须为纯 JSON 形状`);
  }
  const roundtrip = JSON.parse(JSON.stringify(config)) as FeatureConfig;
  if (JSON.stringify(roundtrip) !== JSON.stringify(config)) {
    throw new Error(`非法特征配置 ${config.id}：JSON 往返不一致`);
  }
}

export function columnSurfaceY(chunk: ChunkColumn, lx: number, lz: number): number {
  const value = chunk.oceanFloor[(lz << 4) | lx] ?? 0;
  return value === 0 ? WORLD_MIN_Y : value + WORLD_MIN_Y - 1;
}

function biomeOf(chunk: ChunkColumn, lx: number, lz: number): BiomeId {
  return chunk.getBiome(lx, 0, lz) as BiomeId;
}

function airAbove(chunk: ChunkColumn, lx: number, lz: number, top: number): boolean {
  return top + 1 < WORLD_MAX_Y && chunk.getBlockState(lx, top + 1, lz) === 0;
}

function surfaceBlockName(chunk: ChunkColumn, lx: number, top: number, lz: number): string {
  const state = chunk.getBlockState(lx, top, lz);
  return state === 0 ? "air" : blockOf(state).name;
}

function placeBlock(
  chunk: ChunkColumn,
  lx: number,
  y: number,
  lz: number,
  name: string,
  stateCache: Map<string, number>,
  blocksCount: Record<string, number>,
): boolean {
  if (lx < 0 || lx >= 16 || lz < 0 || lz >= 16 || y < WORLD_MIN_Y || y >= WORLD_MAX_Y) {
    return false;
  }
  if (chunk.getBlockState(lx, y, lz) !== 0) return false;
  let stateId = stateCache.get(name);
  if (stateId === undefined) {
    stateId = blocks.defaultState(name);
    stateCache.set(name, stateId);
  }
  chunk.setBlockStateRaw(lx, y, lz, stateId);
  blocksCount[name] = (blocksCount[name] ?? 0) + 1;
  return true;
}

const GRASS_BIOMES = new Set<number>([
  BIOME.PLAINS,
  BIOME.FOREST,
  BIOME.BIRCH_FOREST,
  BIOME.TAIGA,
  BIOME.SAVANNA,
  BIOME.JUNGLE,
  BIOME.SWAMP,
  BIOME.CHERRY_GROVE,
]);

function createDefaultPlacers(): Record<string, FeaturePlacer> {
  const treePlacer: FeaturePlacer = ({ chunk, config, rng }) => {
    const cache = new Map<string, number>();
    const counts: Record<string, number> = {};
    let placements = 0;
    for (let i = 0; i < config.count; i++) {
      const lx = rng.nextInt(16);
      const lz = rng.nextInt(16);
      const top = columnSurfaceY(chunk, lx, lz);
      if (top < SEA_LEVEL || top > 120 || !airAbove(chunk, lx, lz, top)) continue;
      const biome = biomeOf(chunk, lx, lz);
      const species = treeSpeciesForBiome(biome);
      if (!species) continue;
      if (surfaceBlockName(chunk, lx, top, lz) !== "grass_block") continue;
      let placed = 0;
      for (const block of treeBlocks(species, rng)) {
        if (placeBlock(chunk, lx + block.dx, top + block.dy, lz + block.dz, block.block, cache, counts)) {
          placed++;
        }
      }
      if (placed > 0) placements++;
    }
    return { placements, blocks: counts };
  };

  const flowerPlacer: FeaturePlacer = ({ chunk, config, rng }) => {
    const cache = new Map<string, number>();
    const counts: Record<string, number> = {};
    const flowers = ["poppy", "dandelion", "blue_orchid", "azure_bluet", "oxeye_daisy"];
    let placements = 0;
    for (let i = 0; i < config.count; i++) {
      const lx = rng.nextInt(16);
      const lz = rng.nextInt(16);
      const top = columnSurfaceY(chunk, lx, lz);
      if (top < SEA_LEVEL || !airAbove(chunk, lx, lz, top)) continue;
      if (surfaceBlockName(chunk, lx, top, lz) !== "grass_block") continue;
      const flower = flowers[rng.nextInt(flowers.length)]!;
      if (placeBlock(chunk, lx, top + 1, lz, flower, cache, counts)) placements++;
    }
    return { placements, blocks: counts };
  };

  const fernPlacer: FeaturePlacer = ({ chunk, config, rng }) => {
    const cache = new Map<string, number>();
    const counts: Record<string, number> = {};
    let placements = 0;
    for (let i = 0; i < config.count; i++) {
      const lx = rng.nextInt(16);
      const lz = rng.nextInt(16);
      const top = columnSurfaceY(chunk, lx, lz);
      if (top < SEA_LEVEL || !airAbove(chunk, lx, lz, top)) continue;
      if (surfaceBlockName(chunk, lx, top, lz) !== "grass_block") continue;
      if (
        new Set<number>([BIOME.FOREST, BIOME.TAIGA, BIOME.JUNGLE, BIOME.SWAMP]).has(
          biomeOf(chunk, lx, lz),
        )
      ) {
        if (placeBlock(chunk, lx, top + 1, lz, "fern", cache, counts)) placements++;
      }
    }
    return { placements, blocks: counts };
  };

  const simpleSurfacePlacer =
    (blockName: string, biomeFilter?: Set<number>): FeaturePlacer =>
    ({ chunk, config, rng }) => {
      const cache = new Map<string, number>();
      const counts: Record<string, number> = {};
      let placements = 0;
      for (let i = 0; i < config.count; i++) {
        const lx = rng.nextInt(16);
        const lz = rng.nextInt(16);
        const top = columnSurfaceY(chunk, lx, lz);
        if (top < SEA_LEVEL || !airAbove(chunk, lx, lz, top)) continue;
        if (surfaceBlockName(chunk, lx, top, lz) !== "grass_block") continue;
        if (biomeFilter && !biomeFilter.has(biomeOf(chunk, lx, lz))) continue;
        if (placeBlock(chunk, lx, top + 1, lz, blockName, cache, counts)) placements++;
      }
      return { placements, blocks: counts };
    };

  const sandPlacer =
    (
      blockName: string,
      biomes: Set<number>,
      minHeight = 1,
      maxHeight = 1,
      waterAdjacent = false,
    ): FeaturePlacer =>
    ({ chunk, config, rng }) => {
      const cache = new Map<string, number>();
      const counts: Record<string, number> = {};
      const waterState = blocks.defaultState("water");
      const hasNeighborWater = (lx: number, y: number, lz: number): boolean => {
        for (const [dx, dz] of [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ] as const) {
          const nx = lx + dx;
          const nz = lz + dz;
          if (nx < 0 || nx >= 16 || nz < 0 || nz >= 16) continue;
          if (
            chunk.getBlockState(nx, y, nz) === waterState ||
            chunk.getBlockState(nx, y - 1, nz) === waterState
          ) {
            return true;
          }
        }
        return false;
      };
      let placements = 0;
      for (let i = 0; i < config.count; i++) {
        const lx = rng.nextInt(16);
        const lz = rng.nextInt(16);
        const top = columnSurfaceY(chunk, lx, lz);
        if (top < SEA_LEVEL || !airAbove(chunk, lx, lz, top)) continue;
        if (surfaceBlockName(chunk, lx, top, lz) !== "sand") continue;
        if (!biomes.has(biomeOf(chunk, lx, lz))) continue;
        if (waterAdjacent && !hasNeighborWater(lx, top + 1, lz)) continue;
        const h = minHeight + rng.nextInt(maxHeight - minHeight + 1);
        let placed = 0;
        for (let k = 1; k <= h; k++) {
          if (placeBlock(chunk, lx, top + k, lz, blockName, cache, counts)) placed++;
          else break;
        }
        if (placed > 0) placements++;
      }
      return { placements, blocks: counts };
    };

  const seaVegetation: FeaturePlacer = ({ chunk, config, rng }) => {
    const cache = new Map<string, number>();
    const counts: Record<string, number> = {};
    const waterState = blocks.defaultState("water");
    let placements = 0;
    for (let i = 0; i < config.count; i++) {
      const lx = rng.nextInt(16);
      const lz = rng.nextInt(16);
      const top = columnSurfaceY(chunk, lx, lz);
      if (top >= SEA_LEVEL - 1) continue;
      const name = rng.nextInt(2) === 0 ? "seagrass" : "kelp";
      const existing = chunk.getBlockState(lx, top + 1, lz);
      if (existing !== 0 && existing !== waterState) continue;
      let nameId = cache.get(name);
      if (nameId === undefined) {
        nameId = blocks.defaultState(name);
        cache.set(name, nameId);
      }
      chunk.setBlockStateRaw(lx, top + 1, lz, nameId);
      counts[name] = (counts[name] ?? 0) + 1;
      placements++;
    }
    return { placements, blocks: counts };
  };

  const sugarCane: FeaturePlacer = ({ chunk, config, rng }) => {
    const cache = new Map<string, number>();
    const counts: Record<string, number> = {};
    const waterState = blocks.defaultState("water");
    let placements = 0;
    for (let i = 0; i < config.count; i++) {
      const lx = rng.nextInt(16);
      const lz = rng.nextInt(16);
      const top = columnSurfaceY(chunk, lx, lz);
      if (top < SEA_LEVEL || !airAbove(chunk, lx, lz, top)) continue;
      const surface = surfaceBlockName(chunk, lx, top, lz);
      if (surface !== "sand" && surface !== "grass_block" && surface !== "dirt") continue;
      let adjacentWater = false;
      for (const [dx, dz] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ] as const) {
        const nx = lx + dx;
        const nz = lz + dz;
        if (nx < 0 || nx >= 16 || nz < 0 || nz >= 16) continue;
        if (
          chunk.getBlockState(nx, top + 1, nz) === waterState ||
          chunk.getBlockState(nx, top, nz) === waterState
        ) {
          adjacentWater = true;
          break;
        }
      }
      if (!adjacentWater) continue;
      const height = 1 + rng.nextInt(2);
      let placed = 0;
      for (let k = 1; k <= height; k++) {
        if (placeBlock(chunk, lx, top + k, lz, "sugar_cane", cache, counts)) placed++;
        else break;
      }
      if (placed > 0) placements++;
    }
    return { placements, blocks: counts };
  };

  const coralReef: FeaturePlacer = ({ chunk, config, rng }) => {
    const cache = new Map<string, number>();
    const counts: Record<string, number> = {};
    const waterState = blocks.defaultState("water");
    let placements = 0;
    for (let i = 0; i < config.count; i++) {
      const lx = rng.nextInt(16);
      const lz = rng.nextInt(16);
      const top = columnSurfaceY(chunk, lx, lz);
      if (top >= SEA_LEVEL - 1) continue;
      const existing = chunk.getBlockState(lx, top + 1, lz);
      if (existing !== 0 && existing !== waterState) continue;
      let nameId = cache.get("coral_block");
      if (nameId === undefined) {
        nameId = blocks.defaultState("coral_block");
        cache.set("coral_block", nameId);
      }
      chunk.setBlockStateRaw(lx, top + 1, lz, nameId);
      counts.coral_block = (counts.coral_block ?? 0) + 1;
      placements++;
    }
    return { placements, blocks: counts };
  };

  const iceSpike: FeaturePlacer = ({ chunk, config, rng }) => {
    const cache = new Map<string, number>();
    const counts: Record<string, number> = {};
    let placements = 0;
    for (let i = 0; i < config.count; i++) {
      const lx = rng.nextInt(16);
      const lz = rng.nextInt(16);
      const top = columnSurfaceY(chunk, lx, lz);
      if (top < 80 || !airAbove(chunk, lx, lz, top)) continue;
      const biome = biomeOf(chunk, lx, lz);
      if (biome !== BIOME.SNOWY_TAIGA && biome !== BIOME.MOUNTAINS) continue;
      let placed = 0;
      for (let k = 1; k <= 3; k++) {
        if (placeBlock(chunk, lx, top + k, lz, k === 1 ? "packed_ice" : "snow_block", cache, counts)) placed++;
      }
      if (placed > 0) placements++;
    }
    return { placements, blocks: counts };
  };

  const lake: FeaturePlacer = ({ chunk, config, rng }) => {
    const cache = new Map<string, number>();
    const counts: Record<string, number> = {};
    let placements = 0;
    for (let i = 0; i < config.count; i++) {
      const lx = 2 + rng.nextInt(12);
      const lz = 2 + rng.nextInt(12);
      const top = columnSurfaceY(chunk, lx, lz);
      if (top < SEA_LEVEL || top > 120) continue;
      const surface = surfaceBlockName(chunk, lx, top, lz);
      if (surface !== "grass_block" && surface !== "sand") continue;
      let placed = 0;
      for (let dx = -1; dx <= 1; dx++) {
        for (let dz = -1; dz <= 1; dz++) {
          const cx = lx + dx;
          const cz = lz + dz;
          if (chunk.getBlockState(cx, top, cz) !== 0) {
            chunk.setBlockStateRaw(cx, top, cz, 0);
          }
          if (placeBlock(chunk, cx, top, cz, "water", cache, counts)) placed++;
        }
      }
      if (placed > 0) placements++;
    }
    return { placements, blocks: counts };
  };

  const spring: FeaturePlacer = ({ chunk, config, rng }) => {
    const cache = new Map<string, number>();
    const counts: Record<string, number> = {};
    let placements = 0;
    for (let i = 0; i < config.count; i++) {
      const lx = rng.nextInt(16);
      const lz = rng.nextInt(16);
      const top = columnSurfaceY(chunk, lx, lz);
      if (top <= 5) continue;
      const y = 1 + rng.nextInt(Math.max(1, Math.min(top - 2, 40)));
      const state = chunk.getBlockState(lx, y, lz);
      if (state === 0) continue;
      const name = blockOf(state).name;
      if (name !== "stone" && name !== "deepslate") continue;
      chunk.setBlockStateRaw(lx, y, lz, blocks.defaultState("water"));
      counts.water = (counts.water ?? 0) + 1;
      placements++;
    }
    return { placements, blocks: counts };
  };

  return {
    trees: treePlacer,
    flower_patch: flowerPlacer,
    fern_patch: fernPlacer,
    pumpkin_patch: simpleSurfacePlacer("pumpkin", GRASS_BIOMES),
    sugar_cane: sugarCane,
    cactus: sandPlacer("cactus", new Set([BIOME.DESERT]), 1, 3),
    dead_bush: sandPlacer("dead_bush", new Set([BIOME.DESERT, BIOME.BEACH]), 1, 1),
    sea_vegetation: seaVegetation,
    coral_reef: coralReef,
    ice_spike: iceSpike,
    lake,
    spring,
  };
}

function hashFeatureName(id: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) {
    h = Math.imul(h ^ id.charCodeAt(i), 0x01000193) >>> 0;
  }
  return h;
}

export class FeatureRegistry {
  private readonly configs: FeatureConfig[] = [];
  private readonly placers = new Map<string, FeaturePlacer>();
  private readonly ids = new Set<string>();

  register(config: FeatureConfig, placer: FeaturePlacer): this {
    validateConfig(config);
    if (this.ids.has(config.id)) throw new Error(`重复特征 id: ${config.id}`);
    if (typeof placer !== "function") throw new Error(`特征 ${config.id} 缺少放置器函数`);
    this.ids.add(config.id);
    this.configs.push(config);
    this.placers.set(config.type, placer);
    return this;
  }

  getConfigs(): readonly FeatureConfig[] {
    return this.configs.slice();
  }

  executionOrder(): FeatureConfig[] {
    return this.configs
      .map((config, index) => ({ config, index }))
      .sort((a, b) => a.config.priority - b.config.priority || a.index - b.index)
      .map((entry) => entry.config);
  }

  run(chunk: ChunkColumn, seed: number): FeatureRunStats {
    const order = this.executionOrder();
    const placements: Record<string, number> = {};
    const blocksByFeature: Record<string, Record<string, number>> = {};
    for (const config of order) {
      const placer = this.placers.get(config.type);
      if (!placer) throw new Error(`特征 ${config.id} 缺少类型 ${config.type} 的放置器`);
      const chunkSeed =
        ((seed >>> 0) ^
          Math.imul(chunk.cx, 0x9e3779b1) ^
          Math.imul(chunk.cz, 0x85ebca6b)) >>>
        0;
      const rng = new Rng(chunkSeed).fork(hashFeatureName(config.id));
      const result = placer({ chunk, config, seed: seed >>> 0, rng });
      if (typeof result === "number") {
        placements[config.id] = result;
        blocksByFeature[config.id] = {};
      } else {
        placements[config.id] = result.placements;
        blocksByFeature[config.id] = { ...(result.blocks ?? {}) };
      }
    }
    chunk.dirty = true;
    return { order: order.map((c) => c.id), placements, blocks: blocksByFeature };
  }
}

export function createDefaultFeatureRegistry(
  options: { includeTrees?: boolean } = {},
): FeatureRegistry {
  const registry = new FeatureRegistry();
  const placers = createDefaultPlacers();
  for (const config of DEFAULT_FEATURE_CONFIGS) {
    if (options.includeTrees === false && config.type === "trees") continue;
    const placer = placers[config.type];
    if (!placer) throw new Error(`缺少默认特征放置器: ${config.type}`);
    registry.register(config, placer);
  }
  return registry;
}

export { BIOMES };
export { placeVillageStart, isVillageBiome, canPlaceStructure } from "./structures";
