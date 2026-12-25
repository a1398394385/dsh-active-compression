import {
  BIOME_RES,
  SECTION_SIZE,
  SECTION_VOLUME,
  SEA_LEVEL,
  WORLD_MAX_Y,
  WORLD_MIN_Y,
  blockIdByName,
} from '@mc/core';
import { PerlinNoise, floorDiv, floorMod } from '@mc/math';
import { ChunkColumn } from '../chunk';
import { Section } from '../section';
import { BiomeSource } from './biomes';
import { terrainNoiseSeeds } from './density';
import { baseRockBlock, surfaceLayerBlock } from './surface';
import { CaveSampler } from './caves';
import {
  AQUIFER_CHEESE_THRESHOLD,
  AQUIFER_MAX_Y,
  AQUIFER_MIN_Y,
  CanyonCarver,
  LAVA_LEVEL,
  isSolidOrWaterState,
} from './carvers';
import { placeOres, type OrePlacementResult } from './ores';
import {
  createDefaultFeatureRegistry,
  type FeatureBlockAccess,
  type FeatureRegistry,
  type FeatureRunResult,
} from './features';
import {
  STRUCTURE_PROVIDERS,
  STRUCTURE_REGION_CHUNKS,
  boxIntersectsChunk,
  buildStructureOps,
  type StructureOp,
  type StructureProvider,
  type StructureStart,
  type StructureTerrain,
} from './structures';
import {
  CHUNK_STAGES,
  ChunkPipeline,
  type ChunkStage,
  type StageHandler,
} from './pipeline';

export interface GeneratedColumnInfo {
  height: number;
  biome: number;
}

export interface GeneratedChunkStats {
  ores: number;
  featurePlacements: number;
  structures: Record<string, number>;
}

interface GenerationOptions {
  carve: boolean;
  ores: boolean;
  features: boolean;
  structures: boolean;
}

interface StructurePlan {
  provider: StructureProvider;
  start: StructureStart;
  ops: StructureOp[];
}

interface GenerationContext {
  column: ChunkColumn;
  cx: number;
  cz: number;
  options: GenerationOptions;
  heights: Int16Array;
  biomes: Uint8Array;
  maxSurfaceY: number;
  maxSection: number;
  states: Uint16Array[];
  structureStarts: Array<{ provider: StructureProvider; start: StructureStart }>;
  structurePlans: StructurePlan[];
  stats: GeneratedChunkStats;
  spawn: { x: number; y: number; z: number } | null;
  finalized: boolean;
}

export interface PipelineChunkResult {
  column: ChunkColumn;
  stats: GeneratedChunkStats;
  stagesRun: ChunkStage[];
  timings: Record<string, number>;
}

export class WorldGenerator {
  readonly biomeSource: BiomeSource;
  readonly caveSampler: CaveSampler;
  readonly canyonCarver: CanyonCarver;
  readonly featureRegistry: FeatureRegistry;
  lastStageTimings: Record<string, number> = {};
  lastStageSequence: ChunkStage[] = [];
  lastSpawn: { x: number; y: number; z: number } | null = null;
  private readonly noises = new Map<number, PerlinNoise>();
  private readonly stateIds = new Map<string, number>();
  private readonly structureStartCache = new Map<string, StructureStart | null>();
  private readonly structureOpsCache = new Map<string, StructureOp[]>();
  private structureTerrainCache: StructureTerrain | null = null;

  constructor(readonly seed = 12345) {
    this.biomeSource = new BiomeSource(seed);
    this.caveSampler = new CaveSampler(seed);
    this.canyonCarver = new CanyonCarver(seed);
    this.featureRegistry = createDefaultFeatureRegistry();
  }

  private noise(seed: number): PerlinNoise {
    const key = seed >>> 0;
    let instance = this.noises.get(key);
    if (!instance) {
      instance = new PerlinNoise(key);
      this.noises.set(key, instance);
    }
    return instance;
  }

  stateId(name: string): number {
    let id = this.stateIds.get(name);
    if (id === undefined) {
      id = blockIdByName(name);
      this.stateIds.set(name, id);
    }
    return id;
  }

  heightAt(x: number, z: number): number {
    const seeds = terrainNoiseSeeds(this.seed);
    const continent = this.noise(seeds.continent).noise2(x * 0.002, z * 0.002);
    const erosion = this.noise(seeds.erosion).noise2(x * 0.004, z * 0.004);
    const mountain = this.noise(seeds.mountain).noise2(x * 0.008, z * 0.008);
    let height = 64 + continent * 32 + erosion * 16 + mountain * 8;
    if (mountain > 0.2) height += (mountain - 0.2) * 180;
    return Math.max(8, Math.min(WORLD_MAX_Y - 20, Math.floor(height)));
  }

  biomeAt(x: number, z: number): number {
    return this.biomeSource.biomeAt(x, z);
  }

  columnInfo(x: number, z: number): GeneratedColumnInfo {
    return { height: this.heightAt(x, z), biome: this.biomeAt(x, z) };
  }

  caveTypes(x: number, y: number, z: number): number {
    return this.caveSampler.caveTypes(x, y, z);
  }

  canyonAt(x: number, z: number): number {
    return this.canyonCarver.canyonAt(x, z);
  }

  private structureTerrain(): StructureTerrain {
    if (!this.structureTerrainCache) {
      this.structureTerrainCache = {
        biomeNameAt: (x, z) => this.biomeSource.biomeNameAt(x, z),
        heightAt: (x, z) => this.heightAt(x, z),
      };
    }
    return this.structureTerrainCache;
  }

  private cachedStructureStart(
    provider: StructureProvider,
    rx: number,
    rz: number,
  ): StructureStart | null {
    const key = `${provider.type}:${rx}:${rz}`;
    if (this.structureStartCache.has(key)) return this.structureStartCache.get(key)!;
    const start = provider.getStart(this.seed, rx, rz, this.structureTerrain());
    this.structureStartCache.set(key, start);
    return start;
  }

  private cachedStructureOps(provider: StructureProvider, start: StructureStart): StructureOp[] {
    const key = `${provider.type}:${start.rx}:${start.rz}`;
    let ops = this.structureOpsCache.get(key);
    if (!ops) {
      ops = buildStructureOps(provider, start, this.structureTerrain());
      this.structureOpsCache.set(key, ops);
    }
    return ops;
  }

  placeStructuresOnColumn(column: ChunkColumn, cx: number, cz: number): Record<string, number> {
    const placed: Record<string, number> = {};
    const regionCx = floorDiv(cx, STRUCTURE_REGION_CHUNKS);
    const regionCz = floorDiv(cz, STRUCTURE_REGION_CHUNKS);
    for (const provider of STRUCTURE_PROVIDERS) {
      for (let drz = -1; drz <= 1; drz++) {
        for (let drx = -1; drx <= 1; drx++) {
          const start = this.cachedStructureStart(provider, regionCx + drx, regionCz + drz);
          if (!start || !boxIntersectsChunk(start.boundingBox, cx, cz)) continue;
          const ops = this.cachedStructureOps(provider, start);
          let nonAirInChunk = 0;
          for (const op of ops) {
            if (floorDiv(op.x, 16) !== cx || floorDiv(op.z, 16) !== cz) continue;
            const lx = ((op.x % 16) + 16) % 16;
            const lz = ((op.z % 16) + 16) % 16;
            column.setBlockState(lx, op.y, lz, op.stateId);
            if (op.stateId !== 0) nonAirInChunk++;
          }
          if (nonAirInChunk > 0) placed[provider.type] = (placed[provider.type] ?? 0) + nonAirInChunk;
        }
      }
    }
    return placed;
  }

  private createFeatureAccess(column: ChunkColumn, cx: number, cz: number): FeatureBlockAccess {
    const originX = cx * 16;
    const originZ = cz * 16;
    const heights = new Int16Array(256);
    for (let lx = 0; lx < 16; lx++) {
      for (let lz = 0; lz < 16; lz++) {
        heights[lz * 16 + lx] = this.heightAt(originX + lx, originZ + lz);
      }
    }
    return {
      getBlock: (x, y, z) => {
        const lx = x - originX;
        const lz = z - originZ;
        if (lx < 0 || lx >= 16 || lz < 0 || lz >= 16) {
          if (y < WORLD_MIN_Y || y >= WORLD_MAX_Y) return 0;
          const height = this.heightAt(x, z);
          if (y < height) return this.stateId('mc:stone');
          if (y === height) {
            const biome = this.biomeAt(x, z);
            const surfaceName = surfaceLayerBlock(biome, height, 0);
            return surfaceName === null
              ? this.stateId('mc:stone')
              : this.stateId(surfaceName.includes(':') ? surfaceName : `mc:${surfaceName}`);
          }
          if (y <= SEA_LEVEL && height < SEA_LEVEL) return this.stateId('mc:water');
          return 0;
        }
        return column.getBlockState(lx, y, lz);
      },
      setBlock: (x, y, z, stateId) => {
        const lx = x - originX;
        const lz = z - originZ;
        if (lx < 0 || lx >= 16 || lz < 0 || lz >= 16) return;
        if (y < WORLD_MIN_Y || y >= WORLD_MAX_Y) return;
        column.setBlockState(lx, y, lz, stateId);
      },
      surfaceHeight: (x, z) => {
        const lx = x - originX;
        const lz = z - originZ;
        if (lx < 0 || lx >= 16 || lz < 0 || lz >= 16) return this.heightAt(x, z);
        return heights[lz * 16 + lx]!;
      },
      biomeNameAt: (x, z) => this.biomeSource.biomeNameAt(x, z),
    };
  }

  runFeaturesOnColumn(
    column: ChunkColumn,
    cx: number,
    cz: number,
    registry: FeatureRegistry = this.featureRegistry,
  ): FeatureRunResult {
    return registry.run(cx, cz, this.seed, this.createFeatureAccess(column, cx, cz));
  }

  placeOresOnColumn(column: ChunkColumn, cx: number, cz: number): OrePlacementResult {
    return placeOres(column, cx, cz, this.seed, (name) => this.stateId(name));
  }

  private buildPipeline(): ChunkPipeline<GenerationContext> {
    const pipeline = new ChunkPipeline<GenerationContext>();
    const add = (stage: ChunkStage, handler: StageHandler<GenerationContext>) => pipeline.register(stage, handler);
    add('STRUCTURE_STARTS', (ctx) => {
      ctx.structureStarts = [];
      if (!ctx.options.structures) return;
      const regionCx = floorDiv(ctx.cx, STRUCTURE_REGION_CHUNKS);
      const regionCz = floorDiv(ctx.cz, STRUCTURE_REGION_CHUNKS);
      for (const provider of STRUCTURE_PROVIDERS) {
        for (let drz = -1; drz <= 1; drz++) {
          for (let drx = -1; drx <= 1; drx++) {
            const start = this.cachedStructureStart(provider, regionCx + drx, regionCz + drz);
            if (start && boxIntersectsChunk(start.boundingBox, ctx.cx, ctx.cz)) {
              ctx.structureStarts.push({ provider, start });
            }
          }
        }
      }
    });
    add('STRUCTURE_REFERENCES', (ctx) => {
      ctx.structurePlans = ctx.structureStarts.map(({ provider, start }) => ({
        provider,
        start,
        ops: this.cachedStructureOps(provider, start),
      }));
    });
    add('BIOMES', (ctx) => {
      const heights = new Int16Array(256);
      const biomes = new Uint8Array(256);
      let maxSurfaceY = SEA_LEVEL;
      for (let lx = 0; lx < 16; lx++) {
        for (let lz = 0; lz < 16; lz++) {
          const wx = ctx.cx * 16 + lx;
          const wz = ctx.cz * 16 + lz;
          const height = this.heightAt(wx, wz);
          const biome = this.biomeAt(wx, wz);
          const index = lz * 16 + lx;
          heights[index] = height;
          biomes[index] = biome;
          const top = height < SEA_LEVEL ? SEA_LEVEL : height;
          if (top > maxSurfaceY) maxSurfaceY = top;
        }
      }
      ctx.heights = heights;
      ctx.biomes = biomes;
      ctx.maxSurfaceY = maxSurfaceY;
      ctx.maxSection = Math.min(23, floorDiv(maxSurfaceY - WORLD_MIN_Y, SECTION_SIZE));
      for (let by = 0; by < 96; by++) {
        for (let bx = 0; bx < 4; bx++) {
          for (let bz = 0; bz < 4; bz++) {
            const lx = bx * BIOME_RES;
            const lz = bz * BIOME_RES;
            ctx.column.biomes[(by * 4 + bx) * 4 + bz] = biomes[lz * 16 + lx]!;
          }
        }
      }
    });
    add('NOISE', (ctx) => {
      const bedrockId = this.stateId('mc:bedrock');
      const stoneId = this.stateId('mc:stone');
      const deepslateId = this.stateId('mc:deepslate');
      const waterId = this.stateId('mc:water');
      ctx.states = new Array(ctx.maxSection + 1);
      for (let sectionIndex = 0; sectionIndex <= ctx.maxSection; sectionIndex++) {
        const states = new Uint16Array(SECTION_VOLUME);
        for (let ly = 0; ly < 16; ly++) {
          const wy = WORLD_MIN_Y + sectionIndex * 16 + ly;
          if (wy > ctx.maxSurfaceY) break;
          if (wy === WORLD_MIN_Y) {
            for (let lx = 0; lx < 16; lx++) {
              for (let lz = 0; lz < 16; lz++) states[(ly * 16 + lx) * 16 + lz] = bedrockId;
            }
            continue;
          }
          const rock = wy < 0 ? deepslateId : stoneId;
          for (let lx = 0; lx < 16; lx++) {
            for (let lz = 0; lz < 16; lz++) {
              const colIndex = lz * 16 + lx;
              const height = ctx.heights[colIndex]!;
              let stateId = 0;
              if (wy <= height) stateId = rock;
              else if (wy <= SEA_LEVEL && height < SEA_LEVEL) stateId = waterId;
              if (stateId !== 0) states[(ly * 16 + lx) * 16 + lz] = stateId;
            }
          }
        }
        ctx.states[sectionIndex] = states;
      }
      const surfaceMap = new Uint16Array(256);
      const motionMap = new Uint16Array(256);
      const floorMap = new Uint16Array(256);
      for (let lx = 0; lx < 16; lx++) {
        for (let lz = 0; lz < 16; lz++) {
          const colIndex = lz * 16 + lx;
          const height = ctx.heights[colIndex]!;
          const surfaceTop = height < SEA_LEVEL ? SEA_LEVEL : height;
          surfaceMap[colIndex] = surfaceTop + 1 - WORLD_MIN_Y;
          motionMap[colIndex] = height + 1 - WORLD_MIN_Y;
          floorMap[colIndex] = height + 1 - WORLD_MIN_Y;
        }
      }
      ctx.column.heightmaps = { surface: surfaceMap, motionBlocking: motionMap, oceanFloor: floorMap };
    });
    add('SURFACE', (ctx) => {
      const bedrockId = this.stateId('mc:bedrock');
      for (let lx = 0; lx < 16; lx++) {
        for (let lz = 0; lz < 16; lz++) {
          const colIndex = lz * 16 + lx;
          const height = ctx.heights[colIndex]!;
          const biome = ctx.biomes[colIndex]!;
          for (let depth = 0; depth <= 8; depth++) {
            const wy = height - depth;
            if (wy < WORLD_MIN_Y) continue;
            if (wy === WORLD_MIN_Y) {
              const sectionIndex = 0;
              const ly = 0;
              ctx.states[sectionIndex]![(ly * 16 + lx) * 16 + lz] = bedrockId;
              continue;
            }
            const name = surfaceLayerBlock(biome, height, depth);
            if (name === null) continue;
            const sectionIndex = floorDiv(wy - WORLD_MIN_Y, SECTION_SIZE);
            if (sectionIndex > ctx.maxSection) continue;
            const ly = floorMod(wy - WORLD_MIN_Y, SECTION_SIZE);
            const stateId =
              name === 'stone'
                ? this.stateId('mc:stone')
                : name === 'deepslate'
                  ? this.stateId('mc:deepslate')
                  : name === 'bedrock'
                    ? bedrockId
                    : this.stateId(name.includes(':') ? name : `mc:${name}`);
            ctx.states[sectionIndex]![(ly * 16 + lx) * 16 + lz] = stateId;
          }
        }
      }
    });
    add('CARVERS', (ctx) => {
      if (ctx.options.carve) {
        const waterId = this.stateId('mc:water');
        const lavaId = this.stateId('mc:lava');
        const bedrockId = this.stateId('mc:bedrock');
        const canyonDepths = new Uint8Array(256);
        for (let lx = 0; lx < 16; lx++) {
          for (let lz = 0; lz < 16; lz++) {
            const wx = ctx.cx * 16 + lx;
            const wz = ctx.cz * 16 + lz;
            canyonDepths[lz * 16 + lx] = this.canyonCarver.carveDepthFor(
              this.canyonCarver.canyonAt(wx, wz),
            );
          }
        }
        const caveGrid = this.caveSampler.chunkGrid(ctx.cx, ctx.cz, WORLD_MIN_Y, ctx.maxSurfaceY + 8);
        const belowState = new Uint16Array(256);
        belowState.fill(bedrockId);
        for (let sectionIndex = 0; sectionIndex <= ctx.maxSection; sectionIndex++) {
          const states = ctx.states[sectionIndex]!;
          for (let ly = 0; ly < 16; ly++) {
            const wy = WORLD_MIN_Y + sectionIndex * 16 + ly;
            if (wy > ctx.maxSurfaceY) break;
            if (wy === WORLD_MIN_Y) {
              for (let col = 0; col < 256; col++) belowState[col] = bedrockId;
              continue;
            }
            for (let lx = 0; lx < 16; lx++) {
              for (let lz = 0; lz < 16; lz++) {
                const colIndex = lz * 16 + lx;
                const height = ctx.heights[colIndex]!;
                const index = (ly * 16 + lx) * 16 + lz;
                let stateId = states[index]!;
                const inSolidBand = wy >= -49 && wy <= -31;
                if (wy < height && !inSolidBand) {
                  let carved = false;
                  const cutDepth = canyonDepths[colIndex]!;
                  if (cutDepth > 0 && wy >= height - cutDepth) carved = true;
                  if (!carved) {
                    const wx = ctx.cx * 16 + lx;
                    const wz = ctx.cz * 16 + lz;
                    if (caveGrid.maskAt(wx, wy, wz) !== 0) carved = true;
                  }
                  if (carved) {
                    if (wy < LAVA_LEVEL) {
                      stateId = lavaId;
                    } else if (wy >= AQUIFER_MIN_Y && wy <= AQUIFER_MAX_Y) {
                      const wx = ctx.cx * 16 + lx;
                      const wz = ctx.cz * 16 + lz;
                      const below = belowState[colIndex]!;
                      if (
                        caveGrid.cheeseAt(wx, wy, wz) > AQUIFER_CHEESE_THRESHOLD &&
                        isSolidOrWaterState(below)
                      ) {
                        stateId = waterId;
                      } else {
                        stateId = 0;
                      }
                    } else {
                      stateId = 0;
                    }
                    states[index] = stateId;
                  }
                }
                belowState[colIndex] = stateId;
              }
            }
          }
        }
      }
      for (let sectionIndex = 0; sectionIndex <= ctx.maxSection; sectionIndex++) {
        const section = Section.fromStates(sectionIndex, ctx.states[sectionIndex]!);
        if (section.nonAirCount > 0) ctx.column.sections[sectionIndex] = section;
      }
    });
    add('FEATURES', (ctx) => {
      for (const plan of ctx.structurePlans) {
        let nonAirInChunk = 0;
        for (const op of plan.ops) {
          if (floorDiv(op.x, 16) !== ctx.cx || floorDiv(op.z, 16) !== ctx.cz) continue;
          const lx = ((op.x % 16) + 16) % 16;
          const lz = ((op.z % 16) + 16) % 16;
          ctx.column.setBlockState(lx, op.y, lz, op.stateId);
          if (op.stateId !== 0) nonAirInChunk++;
        }
        if (nonAirInChunk > 0) {
          ctx.stats.structures[plan.provider.type] =
            (ctx.stats.structures[plan.provider.type] ?? 0) + nonAirInChunk;
        }
      }
      if (ctx.options.ores) ctx.stats.ores = this.placeOresOnColumn(ctx.column, ctx.cx, ctx.cz).ores;
      if (ctx.options.features) {
        ctx.stats.featurePlacements = this.runFeaturesOnColumn(ctx.column, ctx.cx, ctx.cz).blocksPlaced;
      }
    });
    add('INITIALIZE_LIGHT', (ctx) => {
      for (const section of ctx.column.sections) {
        if (!section) continue;
        section.fillSkyLight(0);
        section.fillBlockLight(0);
      }
    });
    add('LIGHT', (ctx) => {
      for (let sectionIndex = 0; sectionIndex <= ctx.maxSection; sectionIndex++) {
        const section = ctx.column.sections[sectionIndex];
        if (!section) continue;
        for (let ly = 0; ly < 16; ly++) {
          const wy = WORLD_MIN_Y + sectionIndex * 16 + ly;
          for (let lx = 0; lx < 16; lx++) {
            for (let lz = 0; lz < 16; lz++) {
              const height = ctx.heights[lz * 16 + lx]!;
              if (wy > height) {
                section.setSkyLightAt((ly * 16 + lx) * 16 + lz, 15);
              }
            }
          }
        }
      }
    });
    add('SPAWN', (ctx) => {
      ctx.spawn = { x: 0, y: this.heightAt(0, 0) + 1, z: 0 };
      this.lastSpawn = ctx.spawn;
    });
    add('FULL', (ctx) => {
      ctx.column.dirty = true;
      ctx.finalized = true;
    });
    return pipeline;
  }

  private runPipeline(
    column: ChunkColumn,
    cx: number,
    cz: number,
    options: Partial<GenerationOptions> = {},
  ): { stats: GeneratedChunkStats; stagesRun: ChunkStage[]; timings: Record<string, number> } {
    const ctx: GenerationContext = {
      column,
      cx,
      cz,
      options: {
        carve: options.carve ?? true,
        ores: options.ores ?? true,
        features: options.features ?? true,
        structures: options.structures ?? true,
      },
      heights: new Int16Array(256),
      biomes: new Uint8Array(256),
      maxSurfaceY: SEA_LEVEL,
      maxSection: 0,
      states: [],
      structureStarts: [],
      structurePlans: [],
      stats: { ores: 0, featurePlacements: 0, structures: {} },
      spawn: null,
      finalized: false,
    };
    const pipeline = this.buildPipeline();
    const result = pipeline.run(ctx);
    this.lastStageTimings = result.timings;
    this.lastStageSequence = result.stagesRun;
    return { stats: ctx.stats, stagesRun: result.stagesRun, timings: result.timings };
  }

  stageNoise(column: ChunkColumn, cx: number, cz: number): void {
    this.runPipeline(column, cx, cz, { carve: false, ores: false, features: false, structures: false });
  }

  generateIntoColumn(
    column: ChunkColumn,
    cx: number,
    cz: number,
    options: { carve?: boolean; ores?: boolean; features?: boolean; structures?: boolean } = {},
  ): GeneratedChunkStats {
    return this.runPipeline(column, cx, cz, options).stats;
  }

  generateChunkWithTimings(cx: number, cz: number): PipelineChunkResult {
    const column = new ChunkColumn(cx, cz);
    const result = this.runPipeline(column, cx, cz);
    return { column, stats: result.stats, stagesRun: result.stagesRun, timings: result.timings };
  }

  generateChunk(cx: number, cz: number): ChunkColumn {
    return this.generateChunkWithTimings(cx, cz).column;
  }
}

export { CHUNK_STAGES };
