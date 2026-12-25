import {
  AIR_STATE,
  blocks,
  CHUNK_SIZE,
  SEA_LEVEL,
  SECTION_COUNT,
  WORLD_MAX_Y,
  WORLD_MIN_Y,
} from "@mc/core";
import { StateHasher, floorDiv, floorMod } from "@mc/math";
import { ChunkColumn } from "../chunk";
import { BiomeSource } from "./biomes";
import {
  createEvalContext,
  type EvalContext,
  TerrainDensitySampler,
} from "./density";
import { SNOW_LINE_Y, surfaceBlockFor } from "./surface";
import {
  UndergroundCarver,
  type CarveStats,
} from "./carvers";
import { OreGenerator, type OreStats } from "./ores";
import {
  createDefaultFeatureRegistry,
  type FeatureRegistry,
  type FeatureRunStats,
} from "./features";
import {
  treeAnchorsForChunk,
  type TreeAnchor,
} from "./trees";
import {
  STRUCTURE_PROVIDERS,
  applyStructureBlocksToChunk,
  buildVillageAtStart,
  canPlaceStructure,
  villageAnchorForRegion,
  type StructureBlock,
  type StructureProvider,
  type StructureStart,
} from "./structures";
import {
  GenerationPipeline,
  type GenerationStage,
} from "./pipeline";

const HEIGHT_MIN = WORLD_MIN_Y + 2;
const HEIGHT_MAX = WORLD_MAX_Y - 4;
const DENSITY_BAND = 6;

export interface WorldGeneratorOptions {
  caves?: boolean;
  canyons?: boolean;
  ores?: boolean;
  features?: boolean;
  structures?: boolean;
}

export interface StructureEntry {
  type: string;
  start: StructureStart;
  provider: StructureProvider | null;
  blocks: StructureBlock[] | null;
}

interface GenerationState {
  chunk: ChunkColumn;
  cx: number;
  cz: number;
  ctx: EvalContext;
  topSolid: Int16Array | null;
}

export class WorldGenerator {
  readonly seed: number;
  readonly density: TerrainDensitySampler;
  readonly biomeSource: BiomeSource;
  readonly featureRegistry: FeatureRegistry;
  readonly options: Required<WorldGeneratorOptions>;
  private readonly carver: UndergroundCarver;
  private readonly oreGenerator: OreGenerator;
  private readonly states = new Map<string, number>();
  private readonly topSolidCache = new Map<string, number>();
  private readonly treeAnchorCache = new Map<string, TreeAnchor[]>();
  private readonly structureRegionCache = new Map<string, StructureEntry[]>();
  private lastContext: EvalContext | null = null;
  lastCarveStats: CarveStats | null = null;
  lastOreStats: OreStats | null = null;
  lastFeatureStats: FeatureRunStats | null = null;
  lastWaterCells = 0;
  lastStructureStats: { blocks: number; placements: Record<string, number> } = {
    blocks: 0,
    placements: {},
  };
  lastStageTimings: Record<string, number> = {};
  lastStageSequence: GenerationStage[] = [];
  lastSpawnPoint: { x: number; y: number; z: number } | null = null;

  constructor(seed: number, options: WorldGeneratorOptions = {}) {
    this.seed = seed >>> 0;
    this.density = new TerrainDensitySampler(this.seed);
    this.biomeSource = new BiomeSource(this.seed);
    this.options = {
      caves: options.caves ?? true,
      canyons: options.canyons ?? true,
      ores: options.ores ?? true,
      features: options.features ?? false,
      structures: options.structures ?? false,
    };
    this.carver = new UndergroundCarver(this.seed);
    this.oreGenerator = new OreGenerator(this.seed);
    this.featureRegistry = createDefaultFeatureRegistry({ includeTrees: false });
  }

  private stateOf(name: string): number {
    let stateId = this.states.get(name);
    if (stateId === undefined) {
      stateId = blocks.defaultState(name);
      this.states.set(name, stateId);
    }
    return stateId;
  }

  heightAt(worldX: number, worldZ: number, ctx?: EvalContext): number {
    const raw = this.density.sampleHeight(worldX, worldZ, ctx ?? createEvalContext());
    return Math.max(HEIGHT_MIN, Math.min(HEIGHT_MAX, Math.floor(raw)));
  }

  columnTopY(worldX: number, worldZ: number): number {
    const key = `${worldX},${worldZ}`;
    const cached = this.topSolidCache.get(key);
    if (cached !== undefined) return cached;
    const ctx = this.density.createContext();
    const h = this.heightAt(worldX, worldZ, ctx);
    const solidEnd = h - DENSITY_BAND - 1;
    let topY = solidEnd >= WORLD_MIN_Y ? solidEnd : WORLD_MIN_Y;
    const fromY = Math.max(WORLD_MIN_Y, solidEnd + 1);
    const toY = Math.min(WORLD_MAX_Y - 1, h + DENSITY_BAND);
    for (let y = fromY; y <= toY; y++) {
      if (this.density.sampleDensity(worldX, y, worldZ, ctx) > 0 && y > topY) topY = y;
    }
    this.topSolidCache.set(key, topY);
    return topY;
  }

  getTreeAnchors(cx: number, cz: number): TreeAnchor[] {
    const key = `${cx},${cz}`;
    const cached = this.treeAnchorCache.get(key);
    if (cached) return cached;
    const anchors = treeAnchorsForChunk(
      {
        seed: this.seed,
        biomeAtCell: (x, z) =>
          this.biomeSource.biomeAt(Math.floor(x / 4) * 4 + 2, Math.floor(z / 4) * 4 + 2),
        topSolidAt: (x, z) => this.columnTopY(x, z),
      },
      cx,
      cz,
    );
    this.treeAnchorCache.set(key, anchors);
    return anchors;
  }

  getStructureEntriesForRegion(regionX: number, regionZ: number): StructureEntry[] {
    const key = `${regionX},${regionZ}`;
    const cached = this.structureRegionCache.get(key);
    if (cached) return cached;
    const terrainHeight = (x: number, z: number): number => this.columnTopY(x, z);
    const entries: StructureEntry[] = [];
    for (const provider of STRUCTURE_PROVIDERS) {
      for (const start of provider.starts(this.seed, regionX, regionZ, terrainHeight)) {
        entries.push({ type: provider.type, start, provider, blocks: null });
      }
    }
    const villageAnchor = villageAnchorForRegion(this.seed, regionX, regionZ);
    const biome = this.biomeSource.biomeAt(
      Math.floor(villageAnchor.anchorX / 4) * 4 + 2,
      Math.floor(villageAnchor.anchorZ / 4) * 4 + 2,
    );
    if (canPlaceStructure("village", biome)) {
      const result = buildVillageAtStart(this.seed, regionX, regionZ, biome, terrainHeight);
      entries.push({
        type: "village",
        start: {
          type: "village",
          seed: this.seed,
          regionX,
          regionZ,
          anchorX: result.anchorX,
          anchorY: result.anchorY,
          anchorZ: result.anchorZ,
          pieces: result.pieces,
          variant: result.variant,
        },
        provider: null,
        blocks: result.blocks,
      });
    }
    this.structureRegionCache.set(key, entries);
    return entries;
  }

  private ensureStructureBlocks(entry: StructureEntry): StructureBlock[] {
    if (entry.blocks) return entry.blocks;
    if (!entry.provider) return [];
    entry.blocks = entry.provider.buildBlocks(entry.start, (x, z) => this.columnTopY(x, z));
    return entry.blocks;
  }

  getStructuresForRegionWithBlocks(
    regionX: number,
    regionZ: number,
  ): Array<{ type: string; start: StructureStart; blocks: StructureBlock[] }> {
    return this.getStructureEntriesForRegion(regionX, regionZ).map((entry) => ({
      type: entry.type,
      start: entry.start,
      blocks: this.ensureStructureBlocks(entry),
    }));
  }

  stageBiomes(chunk: ChunkColumn, cx: number, cz: number): void {
    const pattern = new Uint8Array(16);
    for (let bz = 0; bz < 4; bz++) {
      for (let bx = 0; bx < 4; bx++) {
        pattern[bz * 4 + bx] = this.biomeSource.biomeAt(
          cx * CHUNK_SIZE + bx * 4 + 2,
          cz * CHUNK_SIZE + bz * 4 + 2,
        );
      }
    }
    for (let section = 0; section < SECTION_COUNT; section++) {
      const sectionOffset = section * 64;
      for (let by = 0; by < 4; by++) {
        chunk.biomes.set(pattern, sectionOffset + by * 16);
      }
    }
  }

  stageNoise(chunk: ChunkColumn, cx: number, cz: number, ctx: EvalContext): Int16Array {
    const topSolid = new Int16Array(CHUNK_SIZE * CHUNK_SIZE);
    const stoneId = this.stateOf("stone");
    const deepslateId = this.stateOf("deepslate");
    for (let lz = 0; lz < CHUNK_SIZE; lz++) {
      for (let lx = 0; lx < CHUNK_SIZE; lx++) {
        const wx = cx * CHUNK_SIZE + lx;
        const wz = cz * CHUNK_SIZE + lz;
        const h = this.heightAt(wx, wz, ctx);
        const solidEnd = h - DENSITY_BAND - 1;
        if (solidEnd >= WORLD_MIN_Y) {
          if (solidEnd < 0) {
            chunk.fillColumnRaw(lx, lz, WORLD_MIN_Y, solidEnd, deepslateId);
          } else {
            chunk.fillColumnRaw(lx, lz, WORLD_MIN_Y, -1, deepslateId);
            chunk.fillColumnRaw(lx, lz, 0, solidEnd, stoneId);
          }
        }
        let topY = solidEnd >= WORLD_MIN_Y ? solidEnd : WORLD_MIN_Y;
        const fromY = Math.max(WORLD_MIN_Y, solidEnd + 1);
        const toY = Math.min(WORLD_MAX_Y - 1, h + DENSITY_BAND);
        for (let y = fromY; y <= toY; y++) {
          const solid = this.density.sampleDensity(wx, y, wz, ctx) > 0;
          if (solid) {
            chunk.setBlockStateRaw(lx, y, lz, y < 0 ? deepslateId : stoneId);
            if (y > topY) topY = y;
          }
        }
        topSolid[(lz << 4) | lx] = topY;
      }
    }
    return topSolid;
  }

  stageSurface(
    chunk: ChunkColumn,
    cx: number,
    cz: number,
    topSolid: Int16Array,
  ): void {
    const snowBlockId = this.stateOf("snow_block");
    for (let lz = 0; lz < CHUNK_SIZE; lz++) {
      for (let lx = 0; lx < CHUNK_SIZE; lx++) {
        const wx = cx * CHUNK_SIZE + lx;
        const wz = cz * CHUNK_SIZE + lz;
        const topY = topSolid[(lz << 4) | lx]!;
        const biome = chunk.getBiome(lx, 0, lz);
        for (let depth = 0; depth <= 8; depth++) {
          const y = topY - depth;
          if (y < WORLD_MIN_Y) break;
          if (y < 0) break;
          const name = surfaceBlockFor(biome, topY, depth, wx, wz);
          if (!name) break;
          chunk.setBlockStateRaw(lx, y, lz, this.stateOf(name));
        }
        if (topY > SNOW_LINE_Y) {
          for (let k = 1; k <= 3; k++) {
            const y = topY + k;
            if (y < WORLD_MAX_Y) chunk.setBlockStateRaw(lx, y, lz, snowBlockId);
          }
        }
      }
    }
  }

  stageCarvers(chunk: ChunkColumn, topSolid: Int16Array): CarveStats {
    return this.carver.carveChunk(chunk, topSolid, {
      caves: this.options.caves,
      canyons: this.options.canyons,
      fluids: true,
    });
  }

  stageOres(chunk: ChunkColumn): OreStats {
    return this.oreGenerator.placeOres(chunk);
  }

  stageWater(chunk: ChunkColumn, topSolid: Int16Array): number {
    const waterState = this.stateOf("water");
    let filled = 0;
    for (let lz = 0; lz < 16; lz++) {
      for (let lx = 0; lx < 16; lx++) {
        const topY = topSolid[(lz << 4) | lx]!;
        if (topY >= SEA_LEVEL) continue;
        for (let y = topY + 1; y <= SEA_LEVEL; y++) {
          if (chunk.getBlockState(lx, y, lz) !== 0) continue;
          chunk.setBlockStateRaw(lx, y, lz, waterState);
          filled++;
        }
      }
    }
    return filled;
  }

  stageTrees(chunk: ChunkColumn): { placements: number; blocks: Record<string, number> } {
    const counts: Record<string, number> = {};
    let placements = 0;
    const cx = chunk.cx;
    const cz = chunk.cz;
    for (let az = cz - 1; az <= cz + 1; az++) {
      for (let ax = cx - 1; ax <= cx + 1; ax++) {
        const anchors = this.getTreeAnchors(ax, az);
        for (const anchor of anchors) {
          if (ax === cx && az === cz) placements++;
          for (const block of anchor.blocks) {
            const wx = anchor.x + block.dx;
            const wy = anchor.y + block.dy;
            const wz = anchor.z + block.dz;
            if (wy < WORLD_MIN_Y || wy >= WORLD_MAX_Y) continue;
            if (floorDiv(wx, 16) !== cx || floorDiv(wz, 16) !== cz) continue;
            const lx = floorMod(wx, 16);
            const lz = floorMod(wz, 16);
            if (chunk.getBlockState(lx, wy, lz) !== 0) continue;
            chunk.setBlockStateRaw(lx, wy, lz, this.stateOf(block.block));
            counts[block.block] = (counts[block.block] ?? 0) + 1;
          }
        }
      }
    }
    return { placements, blocks: counts };
  }

  stageStructures(chunk: ChunkColumn): { blocks: number; placements: Record<string, number> } {
    const placements: Record<string, number> = {};
    let applied = 0;
    const stateCache = new Map<string, number>();
    const cx = chunk.cx;
    const cz = chunk.cz;
    const rx0 = floorDiv(cx - 1, 32);
    const rx1 = floorDiv(cx + 1, 32);
    const rz0 = floorDiv(cz - 1, 32);
    const rz1 = floorDiv(cz + 1, 32);
    for (let rz = rz0; rz <= rz1; rz++) {
      for (let rx = rx0; rx <= rx1; rx++) {
        for (const entry of this.getStructureEntriesForRegion(rx, rz)) {
          const blocks = this.ensureStructureBlocks(entry);
          const count = applyStructureBlocksToChunk(chunk, blocks, stateCache);
          if (count > 0) applied += count;
          if (
            floorDiv(entry.start.anchorX, 16) === cx &&
            floorDiv(entry.start.anchorZ, 16) === cz
          ) {
            placements[entry.type] = (placements[entry.type] ?? 0) + 1;
          }
        }
      }
    }
    return { blocks: applied, placements };
  }

  stageFeatures(chunk: ChunkColumn): FeatureRunStats {
    chunk.recomputeAllHeightmaps();
    const treeStats = this.stageTrees(chunk);
    const rest = this.featureRegistry.run(chunk, this.seed);
    return {
      order: ["trees", ...rest.order],
      placements: { trees: treeStats.placements, ...rest.placements },
      blocks: { trees: treeStats.blocks, ...rest.blocks },
    };
  }

  generateChunk(cx: number, cz: number): ChunkColumn {
    if (!Number.isInteger(cx) || !Number.isInteger(cz)) {
      throw new RangeError(`区块坐标必须为整数: (${cx},${cz})`);
    }
    const chunk = new ChunkColumn(cx, cz);
    const ctx = this.density.createContext();
    const state: GenerationState = { chunk, cx, cz, ctx, topSolid: null };
    const pipeline = new GenerationPipeline<GenerationState>();
    pipeline.register("STRUCTURE_STARTS", (s) => {
      if (!this.options.structures) return;
      const rx0 = floorDiv(cx - 1, 32);
      const rx1 = floorDiv(cx + 1, 32);
      const rz0 = floorDiv(cz - 1, 32);
      const rz1 = floorDiv(cz + 1, 32);
      for (let rz = rz0; rz <= rz1; rz++) {
        for (let rx = rx0; rx <= rx1; rx++) this.getStructureEntriesForRegion(rx, rz);
      }
    });
    pipeline.register("STRUCTURE_REFERENCES", (s) => {
      if (!this.options.structures) return;
      const rx0 = floorDiv(cx - 1, 32);
      const rx1 = floorDiv(cx + 1, 32);
      const rz0 = floorDiv(cz - 1, 32);
      const rz1 = floorDiv(cz + 1, 32);
      for (let rz = rz0; rz <= rz1; rz++) {
        for (let rx = rx0; rx <= rx1; rx++) this.getStructuresForRegionWithBlocks(rx, rz);
      }
    });
    pipeline.register("BIOMES", (s) => {
      this.stageBiomes(s.chunk, cx, cz);
    });
    pipeline.register("NOISE", (s) => {
      s.topSolid = this.stageNoise(s.chunk, cx, cz, s.ctx);
    });
    pipeline.register("SURFACE", (s) => {
      this.stageSurface(s.chunk, cx, cz, s.topSolid!);
    });
    pipeline.register("CARVERS", (s) => {
      if (this.options.caves || this.options.canyons) {
        this.lastCarveStats = this.stageCarvers(s.chunk, s.topSolid!);
      }
      if (this.options.ores) {
        this.lastOreStats = this.stageOres(s.chunk);
      }
      this.lastWaterCells = this.stageWater(s.chunk, s.topSolid!);
    });
    pipeline.register("FEATURES", (s) => {
      if (this.options.structures) {
        this.lastStructureStats = this.stageStructures(s.chunk);
      } else {
        this.lastStructureStats = { blocks: 0, placements: {} };
      }
      if (this.options.features) {
        this.lastFeatureStats = this.stageFeatures(s.chunk);
      }
    });
    pipeline.register("INITIALIZE_LIGHT", (s) => {
      s.chunk.recomputeAllHeightmaps();
    });
    pipeline.register("LIGHT", (s) => {
      const chunkNow = s.chunk;
      for (let lz = 0; lz < 16; lz++) {
        for (let lx = 0; lx < 16; lx++) {
          const raw = chunkNow.surface[(lz << 4) | lx] ?? 0;
          const topY = raw === 0 ? WORLD_MIN_Y : WORLD_MIN_Y + raw - 1;
          const skyY = Math.min(WORLD_MAX_Y - 1, topY + 1);
          const sectionIndex = floorDiv(skyY - WORLD_MIN_Y, 16);
          if (!chunkNow.sections[sectionIndex]) continue;
          chunkNow.setSkyLight(lx, skyY, lz, 15);
        }
      }
    });
    pipeline.register("SPAWN", () => {
      if (cx === 0 && cz === 0) {
        const spawnX = 8;
        const spawnZ = 8;
        this.lastSpawnPoint = {
          x: spawnX,
          y: this.columnTopY(spawnX, spawnZ) + 1,
          z: spawnZ,
        };
      }
    });
    pipeline.register("FULL", (s) => {
      s.chunk.dirty = true;
      this.density.markContext(s.ctx);
      this.lastContext = s.ctx;
    });
    pipeline.run(state);
    const trace = pipeline.trace();
    this.lastStageSequence = trace.sequence;
    this.lastStageTimings = trace.timings;
    return chunk;
  }

  lastCacheStats(): { hits: number; misses: number; hitRate: number } {
    return this.density.lastCacheStats();
  }

  lastCacheHitRate(): number {
    return this.density.lastCacheHitRate();
  }

  getLastContext(): EvalContext | null {
    return this.lastContext;
  }

  chunkHash(cx: number, cz: number): string {
    const chunk = this.generateChunk(cx, cz);
    const hasher = new StateHasher();
    hasher.updateUint32(this.seed);
    hasher.updateUint32(cx);
    hasher.updateUint32(cz);
    for (let i = 0; i < chunk.surface.length; i++) {
      hasher.updateUint32(chunk.surface[i]!);
      hasher.updateUint32(chunk.motionBlocking[i]!);
      hasher.updateUint32(chunk.oceanFloor[i]!);
    }
    hasher.updateBytes(chunk.biomes);
    for (let sectionIndex = 0; sectionIndex < SECTION_COUNT; sectionIndex++) {
      const section = chunk.sections[sectionIndex];
      hasher.updateUint32(section ? 1 : 0);
      if (!section) continue;
      hasher.updateUint32(section.nonAirCount);
      hasher.updateUint32(section.bits);
      hasher.updateUint32(section.palette.size);
      hasher.updateUint32(section.palette.isGlobal ? 1 : 0);
      for (let id = 0; id < section.palette.size; id++) {
        hasher.updateUint32(section.palette.valueFor(id));
      }
      for (let w = 0; w < section.storage.data.length; w++) {
        hasher.updateUint32(section.storage.data[w]!);
      }
    }
    return hasher.digest();
  }
}

export { AIR_STATE, SEA_LEVEL };
