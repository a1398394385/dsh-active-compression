// 世界生成器：密度图高度求值、生物群系/噪声/表面阶段，确定性生成 ChunkColumn。

import { SEA_LEVEL, SECTION_COUNT, SECTION_SIZE, WORLD_MAX_Y, WORLD_MIN_Y, blocks } from '@mc/core';
import { floorDiv } from '@mc/math';
import { HORIZONTAL_CHUNK_AREA } from '@mc/core';
import { BIOME, BiomeSource, getBiomeDefinition } from './biomes';
import { CarverSystem } from './carvers';
import { DensityCache, createTerrainDensityGraph, type DensityGraph } from './density';
import { createDefaultFeatureRegistry, createEmptyFeatureStats, type FeaturePlacementStats, type FeatureRegistry, type FeatureWrite } from './features';
import { generateOres, type OreStats } from './ores';
import { PipelineDefinition, PIPELINE_STAGES, type PipelineStage } from './pipeline';
import { ALL_STRUCTURES_WITH_VILLAGE, STRUCTURE_REGION_SIZE, placeLayout, type StructureBlock, type StructureProvider } from './structures';
import { surfaceRuleBlock } from './surface';
import { ChunkColumn } from '../chunk';

interface ChunkPipelineContext {
  chunk: ChunkColumn;
  cache: DensityCache;
  heights: Int16Array | null;
  structureWrites: StructureBlock[];
  pendingStructureWrites: StructureBlock[];
  maxHeight: number;
  spawn: { x: number; y: number; z: number } | null;
}

interface FeatureSourceResult {
  writes: FeatureWrite[];
  stats: FeaturePlacementStats;
}

export interface WorldGeneratorOptions {
  featureRegistry?: FeatureRegistry;
  carvers?: boolean;
  ores?: boolean;
  features?: boolean;
  structures?: boolean;
}

export interface DensityStats {
  hits: number;
  misses: number;
  hitRate: number;
}

export class WorldGenerator {
  readonly seed: number;
  readonly density: DensityGraph;
  readonly biomeSource: BiomeSource;
  private readonly stoneState: number;
  private readonly deepslateState: number;
  private readonly waterState: number;
  private readonly stateCache = new Map<string, number>();
  private totalHits = 0;
  private totalMisses = 0;
  readonly featureRegistry: FeatureRegistry;
  private readonly carvers: CarverSystem;
  private readonly enableCarvers: boolean;
  private readonly enableOres: boolean;
  private readonly enableFeatures: boolean;
  private readonly enableStructures: boolean;
  private readonly structureCache = new Map<string, StructureBlock[]>();
  private readonly structureWorldAccess = { columnHeight: (x: number, z: number): number => this.columnHeight(x, z), biomeAt: (x: number, z: number): number => this.biomeAt(x, z) };
  private lastTimings: Record<PipelineStage, number> = createZeroStageTimings();
  private lastSequence: PipelineStage[] = [];
  private lastSpawn: { x: number; y: number; z: number } | null = null;
  private readonly heightCache = new Map<string, number>();
  private readonly biomeCache = new Map<string, number>();
  private readonly featureCache = new Map<string, FeatureSourceResult>();
  private readonly oreStatsCache = new Map<string, OreStats>();

  constructor(seed = 0, options: WorldGeneratorOptions = {}) {
    this.seed = seed;
    this.density = createTerrainDensityGraph(seed);
    this.biomeSource = new BiomeSource(seed);
    this.featureRegistry = options.featureRegistry ?? createDefaultFeatureRegistry();
    this.enableCarvers = options.carvers ?? true;
    this.enableOres = options.ores ?? true;
    this.enableFeatures = options.features ?? true;
    this.enableStructures = options.structures ?? true;
    this.carvers = new CarverSystem(seed);
    this.stoneState = blocks.stateOf('stone');
    this.deepslateState = blocks.stateOf('deepslate');
    this.waterState = blocks.stateOf('water');
  }

  private stateOf(name: string): number {
    const cached = this.stateCache.get(name);
    if (cached !== undefined) return cached;
    const id = blocks.stateOf(name);
    this.stateCache.set(name, id);
    return id;
  }

  resetDensityStats(): void {
    this.totalHits = 0;
    this.totalMisses = 0;
  }

  densityStats(): DensityStats {
    const total = this.totalHits + this.totalMisses;
    return { hits: this.totalHits, misses: this.totalMisses, hitRate: total === 0 ? 0 : this.totalHits / total };
  }

  private computeHeightWithCache(worldX: number, worldZ: number, cache: DensityCache): number {
    let lo = WORLD_MIN_Y;
    let hi = WORLD_MAX_Y - 1;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (this.density.sample(worldX, mid, worldZ, cache) > 0) lo = mid;
      else hi = mid;
    }
    return lo;
  }

  columnHeight(worldX: number, worldZ: number, cache?: DensityCache): number {
    if (cache) return this.computeHeightWithCache(worldX, worldZ, cache);
    const key = `${worldX},${worldZ}`;
    const cached = this.heightCache.get(key);
    if (cached !== undefined) return cached;
    const value = this.computeHeightWithCache(worldX, worldZ, new DensityCache());
    if (this.heightCache.size >= 200000) this.heightCache.clear();
    this.heightCache.set(key, value);
    return value;
  }

  biomeAt(worldX: number, worldZ: number): number {
    const key = `${worldX},${worldZ}`;
    const cached = this.biomeCache.get(key);
    if (cached !== undefined) return cached;
    const value = this.biomeSource.biomeAt(worldX, worldZ);
    if (this.biomeCache.size >= 200000) this.biomeCache.clear();
    this.biomeCache.set(key, value);
    return value;
  }

  computeChunkHeights(cx: number, cz: number, cache: DensityCache): Int16Array {
    const heights = new Int16Array(HORIZONTAL_CHUNK_AREA);
    const baseX = cx * 16;
    const baseZ = cz * 16;
    for (let lz = 0; lz < 16; lz++) {
      for (let lx = 0; lx < 16; lx++) {
        const worldX = baseX + lx;
        const worldZ = baseZ + lz;
        const height = this.computeHeightWithCache(worldX, worldZ, cache);
        heights[lx + lz * 16] = height;
        if (this.heightCache.size >= 200000) this.heightCache.clear();
        this.heightCache.set(`${worldX},${worldZ}`, height);
      }
    }
    return heights;
  }

  stageBiomes(chunk: ChunkColumn): void {
    for (let lz = 0; lz < 16; lz++) {
      for (let lx = 0; lx < 16; lx++) {
        const biomeId = this.biomeSource.biomeAt(chunk.x0 + lx, chunk.z0 + lz);
        chunk.fillBiomeColumn(lx, lz, biomeId);
      }
    }
  }

  stageNoise(chunk: ChunkColumn, heights: Int16Array): void {
    let minHeight = Infinity;
    let maxHeight = -Infinity;
    for (let i = 0; i < HORIZONTAL_CHUNK_AREA; i++) {
      const h = heights[i] ?? 0;
      if (h < minHeight) minHeight = h;
      if (h > maxHeight) maxHeight = h;
    }
    const sectionFor = (sectionIndex: number): ReturnType<ChunkColumn['ensureSection']> => {
      const existing = chunk.sections[sectionIndex];
      return existing ?? chunk.ensureSection(sectionIndex);
    };
    let startY = 0;
    if (minHeight >= 0) {
      for (let sectionIndex = 0; sectionIndex < 4; sectionIndex++) sectionFor(sectionIndex).fillAll(this.deepslateState);
      const fullStoneSections = Math.floor(minHeight / SECTION_SIZE);
      for (let i = 0; i < fullStoneSections && 4 + i < SECTION_COUNT; i++) sectionFor(4 + i).fillAll(this.stoneState);
      startY = fullStoneSections * SECTION_SIZE;
    }
    const waterTop = Math.max(SEA_LEVEL, maxHeight);
    const maxSection = Math.min(SECTION_COUNT - 1, 4 + Math.floor(waterTop / SECTION_SIZE));
    for (let sectionIndex = 4; sectionIndex <= maxSection; sectionIndex++) sectionFor(sectionIndex);
    for (let lz = 0; lz < 16; lz++) {
      for (let lx = 0; lx < 16; lx++) {
        const height = heights[lx + lz * 16] ?? 0;
        if (minHeight < 0) {
          for (let y = WORLD_MIN_Y; y <= Math.min(height, -1); y++) {
            const shifted = y - WORLD_MIN_Y;
            sectionFor(shifted >> 4).setLocal(lx, shifted & 15, lz, this.deepslateState);
          }
        }
        const fromY = Math.max(startY, minHeight < 0 ? 0 : startY);
        for (let y = fromY; y <= height; y++) {
          const shifted = y - WORLD_MIN_Y;
          sectionFor(shifted >> 4).setLocal(lx, shifted & 15, lz, this.stoneState);
        }
        if (height < SEA_LEVEL) {
          for (let y = height + 1; y <= SEA_LEVEL; y++) {
            const shifted = y - WORLD_MIN_Y;
            sectionFor(shifted >> 4).setLocal(lx, shifted & 15, lz, this.waterState);
          }
        }
      }
    }
  }

  private writeBlock(chunk: ChunkColumn, localX: number, worldY: number, localZ: number, stateId: number): void {
    if (worldY < WORLD_MIN_Y || worldY >= WORLD_MAX_Y) return;
    const shifted = worldY - WORLD_MIN_Y;
    const sectionIndex = shifted >> 4;
    const existing = chunk.sections[sectionIndex];
    const section = existing ?? chunk.ensureSection(sectionIndex);
    section.setLocal(localX, shifted & 15, localZ, stateId);
  }

  stageSurface(chunk: ChunkColumn, heights: Int16Array): void {
    const snowState = this.stateOf('snow_block');
    for (let lz = 0; lz < 16; lz++) {
      for (let lx = 0; lx < 16; lx++) {
        const worldX = chunk.x0 + lx;
        const worldZ = chunk.z0 + lz;
        const height = heights[lx + lz * 16] ?? 0;
        const biomeId = chunk.getBiome(lx, 0, lz);
        getBiomeDefinition(biomeId);
        const belowSea = height < SEA_LEVEL;
        const weirdness = biomeId === BIOME.SWAMP ? this.biomeSource.climateAt(worldX, worldZ).weirdness : 0;
        let topSolidY = height;
        if (!belowSea && height > 120) {
          for (let d = 0; d <= 3; d++) this.writeBlock(chunk, lx, height - d, lz, snowState);
          for (let dy = 1; dy <= 3; dy++) this.writeBlock(chunk, lx, height + dy, lz, snowState);
          topSolidY = height + 3;
        } else {
          const maxDepth = biomeId === BIOME.DESERT && !belowSea ? 8 : 3;
          for (let depth = 0; depth <= maxDepth; depth++) {
            const y = height - depth;
            if (y < 0) break;
            const name = surfaceRuleBlock({ biomeId, topY: height, y, depth, belowSea, weirdness });
            if (name) this.writeBlock(chunk, lx, y, lz, this.stateOf(name));
          }
        }
        const column = lx + lz * 16;
        const topEncoded = topSolidY + 1 - WORLD_MIN_Y;
        if (belowSea) {
          chunk.surface[column] = SEA_LEVEL + 1 - WORLD_MIN_Y;
          chunk.motionBlocking[column] = topEncoded;
          chunk.oceanFloor[column] = topEncoded;
        } else {
          chunk.surface[column] = topEncoded;
          chunk.motionBlocking[column] = topEncoded;
          chunk.oceanFloor[column] = topEncoded;
        }
      }
    }
    chunk.dirty = true;
  }

  canyonAt(worldX: number, worldZ: number): number {
    return this.carvers.canyonAt(worldX, worldZ);
  }

  caveTypes(worldX: number, worldY: number, worldZ: number): number {
    return this.carvers.caveTypes(worldX, worldY, worldZ);
  }

  stageCarvers(chunk: ChunkColumn, heights: Int16Array): void {
    this.carvers.carveChunk(chunk, heights);
  }

  stageOres(chunk: ChunkColumn): OreStats {
    const stats = generateOres(chunk, this.seed);
    this.oreStatsCache.set(`${chunk.cx},${chunk.cz}`, stats);
    return stats;
  }

  private createVirtualFeatureWorld(): { world: import('./features').FeatureWorldAccess; writes: FeatureWrite[]; stats: FeaturePlacementStats } {
    const writes: FeatureWrite[] = [];
    const stats = createEmptyFeatureStats();
    const blocks = new Map<string, string>();
    const self = this;
    const world = {
      columnHeight(x: number, z: number): number { return self.columnHeight(x, z); },
      biomeAt(x: number, z: number): number { return self.biomeAt(x, z); },
      biomeNameAt(x: number, z: number): string { return getBiomeDefinition(self.biomeAt(x, z)).name; },
      setBlock(x: number, y: number, z: number, block: string): boolean {
        if (!Number.isInteger(x) || !Number.isInteger(y) || !Number.isInteger(z)) return false;
        if (y < WORLD_MIN_Y || y >= WORLD_MAX_Y) return false;
        self.stateOf(block);
        blocks.set(`${x},${y},${z}`, block);
        writes.push({ x, y, z, block });
        stats.blocks[block] = (stats.blocks[block] ?? 0) + 1;
        stats.totalBlocks++;
        return true;
      },
      getBlock(x: number, y: number, z: number): string | null {
        return blocks.get(`${x},${y},${z}`) ?? 'air';
      },
    };
    return { world, writes, stats };
  }

  private getSourceFeatures(sourceChunkX: number, sourceChunkZ: number): FeatureSourceResult {
    const key = `${sourceChunkX},${sourceChunkZ}`;
    const cached = this.featureCache.get(key);
    if (cached) return cached;
    const { world, writes, stats } = this.createVirtualFeatureWorld();
    this.featureRegistry.placeSourceChunk(sourceChunkX, sourceChunkZ, this.seed, world, stats);
    const result: FeatureSourceResult = { writes, stats };
    if (this.featureCache.size >= 4096) {
      const firstKey = this.featureCache.keys().next().value;
      if (firstKey !== undefined) this.featureCache.delete(firstKey);
    }
    this.featureCache.set(key, result);
    return result;
  }

  clearFeatureCache(): void {
    this.featureCache.clear();
  }

  trimCaches(): void {
    this.heightCache.clear();
    this.biomeCache.clear();
    this.featureCache.clear();
    this.structureCache.clear();
    this.oreStatsCache.clear();
  }

  getSourceFeatureWrites(sourceChunkX: number, sourceChunkZ: number): readonly FeatureWrite[] {
    return this.getSourceFeatures(sourceChunkX, sourceChunkZ).writes;
  }

  stageFeatures(chunk: ChunkColumn): void {
    const x0 = chunk.x0;
    const z0 = chunk.z0;
    for (let sz = chunk.cz - 1; sz <= chunk.cz + 1; sz++) {
      for (let sx = chunk.cx - 1; sx <= chunk.cx + 1; sx++) {
        const source = this.getSourceFeatures(sx, sz);
        for (const write of source.writes) {
          if (write.x < x0 || write.x >= x0 + 16 || write.z < z0 || write.z >= z0 + 16) continue;
          chunk.setBlockState(write.x - x0, write.y, write.z - z0, this.stateOf(write.block));
        }
      }
    }
  }

  collectFeatureStats(cx0: number, cz0: number, width: number, height: number): FeaturePlacementStats {
    const total = createEmptyFeatureStats();
    for (let dz = 0; dz < height; dz++) {
      for (let dx = 0; dx < width; dx++) {
        const source = this.getSourceFeatures(cx0 + dx, cz0 + dz);
        for (const [id, count] of Object.entries(source.stats.placements)) total.placements[id] = (total.placements[id] ?? 0) + count;
        for (const [block, count] of Object.entries(source.stats.blocks)) total.blocks[block] = (total.blocks[block] ?? 0) + count;
        total.totalPlacements += source.stats.totalPlacements;
        total.totalBlocks += source.stats.totalBlocks;
      }
    }
    return total;
  }

  private getStructureWrites(provider: StructureProvider, rx: number, rz: number): StructureBlock[] {
    const key = `${provider.type}:${rx}:${rz}`;
    const cached = this.structureCache.get(key);
    if (cached) return cached;
    const start = provider.locate(this.seed, rx, rz, this.structureWorldAccess);
    const writes = start ? placeLayout(start, this.structureWorldAccess) : [];
    if (this.structureCache.size >= 4096) this.structureCache.clear();
    this.structureCache.set(key, writes);
    return writes;
  }

  collectStructureWritesInBounds(minX: number, maxX: number, minZ: number, maxZ: number): StructureBlock[] {
    const out: StructureBlock[] = [];
    const margin = 64;
    const minRx = floorDiv(minX - margin, STRUCTURE_REGION_SIZE);
    const maxRx = floorDiv(maxX + margin, STRUCTURE_REGION_SIZE);
    const minRz = floorDiv(minZ - margin, STRUCTURE_REGION_SIZE);
    const maxRz = floorDiv(maxZ + margin, STRUCTURE_REGION_SIZE);
    for (const provider of ALL_STRUCTURES_WITH_VILLAGE) {
      for (let rz = minRz; rz <= maxRz; rz++) {
        for (let rx = minRx; rx <= maxRx; rx++) {
          const writes = this.getStructureWrites(provider, rx, rz);
          for (const write of writes) {
            if (write.x < minX || write.x > maxX || write.z < minZ || write.z > maxZ) continue;
            out.push(write);
          }
        }
      }
    }
    return out;
  }

  stageStructures(chunk: ChunkColumn): void {
    const x0 = chunk.x0;
    const z0 = chunk.z0;
    for (const write of this.collectStructureWritesInBounds(x0, x0 + 15, z0, z0 + 15)) {
      const lx = write.x - x0;
      const lz = write.z - z0;
      if (write.y < WORLD_MIN_Y || write.y >= WORLD_MAX_Y) continue;
      chunk.setBlockState(lx, write.y, lz, this.stateOf(write.block));
    }
  }

  clearStructureCache(): void { this.structureCache.clear(); }

  private createChunkPipeline(): PipelineDefinition<ChunkPipelineContext> {
    const pipeline = new PipelineDefinition<ChunkPipelineContext>();
    pipeline.registerStage('STRUCTURE_STARTS', (ctx) => {
      ctx.structureWrites = this.collectStructureWritesInBounds(ctx.chunk.x0, ctx.chunk.x0 + 15, ctx.chunk.z0, ctx.chunk.z0 + 15);
    });
    pipeline.registerStage('STRUCTURE_REFERENCES', (ctx) => {
      ctx.pendingStructureWrites = ctx.structureWrites.filter((write) => write.y >= WORLD_MIN_Y && write.y < WORLD_MAX_Y);
    });
    pipeline.registerStage('BIOMES', (ctx) => {
      this.stageBiomes(ctx.chunk);
    });
    pipeline.registerStage('NOISE', (ctx) => {
      ctx.heights = this.computeChunkHeights(ctx.chunk.cx, ctx.chunk.cz, ctx.cache);
      this.stageNoise(ctx.chunk, ctx.heights);
    });
    pipeline.registerStage('SURFACE', (ctx) => {
      this.stageSurface(ctx.chunk, ctx.heights!);
    });
    pipeline.registerStage('CARVERS', (ctx) => {
      if (this.enableCarvers) this.stageCarvers(ctx.chunk, ctx.heights!);
    });
    pipeline.registerStage('FEATURES', (ctx) => {
      if (this.enableOres) this.stageOres(ctx.chunk);
      if (this.enableFeatures) this.stageFeatures(ctx.chunk);
      if (this.enableStructures) {
        for (const write of ctx.pendingStructureWrites) {
          const lx = write.x - ctx.chunk.x0;
          const lz = write.z - ctx.chunk.z0;
          ctx.chunk.setBlockState(lx, write.y, lz, this.stateOf(write.block));
        }
      }
    });
    pipeline.registerStage('INITIALIZE_LIGHT', (ctx) => {
      let maxHeight = -Infinity;
      const heights = ctx.heights!;
      for (let i = 0; i < 256; i++) { const h = heights[i] ?? 0; if (h > maxHeight) maxHeight = h; }
      ctx.maxHeight = maxHeight;
      ctx.maxHeight = maxHeight;
      const topSection = Math.floor((maxHeight - WORLD_MIN_Y) / 16) + 2;
      if (topSection < 24) ctx.chunk.ensureSection(topSection).fillSkyLight(15);
    });
    pipeline.registerStage('LIGHT', (ctx) => {
      const topSection = Math.floor((ctx.maxHeight - WORLD_MIN_Y) / 16) + 2;
      if (topSection < 24) ctx.chunk.ensureSection(topSection).fillSkyLight(15);
    });
    pipeline.registerStage('SPAWN', (ctx) => {
      const encoded = ctx.chunk.motionBlocking[8 + 8 * 16] ?? 0;
      const surfaceY = encoded === 0 ? SEA_LEVEL : encoded + WORLD_MIN_Y - 1;
      ctx.spawn = { x: ctx.chunk.x0 + 8, y: surfaceY + 1, z: ctx.chunk.z0 + 8 };
    });
    pipeline.registerStage('FULL', (ctx) => {
      ctx.chunk.dirty = true;
    });
    return pipeline;
  }

  lastStageTimings(): Record<PipelineStage, number> { return { ...this.lastTimings }; }

  lastStageSequence(): PipelineStage[] { return [...this.lastSequence]; }

  lastSpawnPoint(): { x: number; y: number; z: number } | null { return this.lastSpawn ? { ...this.lastSpawn } : null; }

  generateChunk(cx: number, cz: number): ChunkColumn {
    const cache = new DensityCache();
    const chunk = new ChunkColumn(cx, cz);
    const context: ChunkPipelineContext = { chunk, cache, heights: null, structureWrites: [], pendingStructureWrites: [], maxHeight: 0, spawn: null };
    const execution = this.createChunkPipeline().createExecution(context);
    execution.resume();
    this.totalHits += cache.hits;
    this.totalMisses += cache.misses;
    this.lastTimings = execution.stageTimings();
    this.lastSequence = [...execution.executedStages];
    if (context.spawn) this.lastSpawn = context.spawn;
    return chunk;
  }
}
function createZeroStageTimings(): Record<PipelineStage, number> {
  const timings = {} as Record<PipelineStage, number>;
  for (const stage of PIPELINE_STAGES) timings[stage] = 0;
  return timings;
}