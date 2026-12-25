import {
  blocks,
  blockOf,
  CANYON_DEPTH_SCALE,
  SEA_LEVEL,
  WORLD_MAX_Y,
  WORLD_MIN_Y,
} from "@mc/core";
import { PerlinNoise } from "@mc/math";
import type { ChunkColumn } from "../chunk";
import { NoiseCaves } from "./caves";

export const CANYON_THRESHOLD = 0.9;
export const LAVA_LAKE_LEVEL = -48;
export const UNDERGROUND_WATER_TABLE_Y = 20;
export const CARVER_SKIP_TOP = 10;

function mixSeed(seed: number, salt: number): number {
  return (Math.imul(seed >>> 0, 0x9e3779b1) ^ salt) >>> 0;
}

export class CanyonCarver {
  readonly seed: number;
  private readonly noise: PerlinNoise;

  constructor(seed: number) {
    this.seed = seed >>> 0;
    this.noise = new PerlinNoise(mixSeed(this.seed, 0x77));
  }

  canyonAt(x: number, z: number): number {
    const n = this.noise.noise2(x * 0.012, z * 0.012);
    const value = CANYON_THRESHOLD + (n - 0.51) * 1.62;
    return value < 0 ? 0 : value > 1 ? 1 : value;
  }

  canyonDepthFor(c: number): number {
    if (c <= CANYON_THRESHOLD) return 0;
    const depth = 8 + (c - CANYON_THRESHOLD) * CANYON_DEPTH_SCALE;
    return Math.min(40, depth);
  }

  carveColumn(
    chunk: ChunkColumn,
    localX: number,
    localZ: number,
    topY: number,
    skipTop = 0,
  ): number {
    const wx = chunk.x0 + localX;
    const wz = chunk.z0 + localZ;
    const c = this.canyonAt(wx, wz);
    if (c <= CANYON_THRESHOLD) return 0;
    const depth = Math.floor(this.canyonDepthFor(c));
    let cuts = 0;
    for (let d = skipTop; d < skipTop + depth; d++) {
      const y = topY - d;
      if (y < WORLD_MIN_Y) break;
      if (y >= WORLD_MAX_Y) continue;
      if (chunk.getBlockState(localX, y, localZ) !== 0) {
        chunk.setBlockStateRaw(localX, y, localZ, 0);
        cuts++;
      }
    }
    return cuts;
  }
}

export interface CarveStats {
  caveCells: number;
  canyonCells: number;
  waterCells: number;
  lavaCells: number;
}

export class UndergroundCarver {
  readonly seed: number;
  readonly caves: NoiseCaves;
  readonly canyon: CanyonCarver;
  private readonly waterState: number;
  private readonly lavaState: number;

  constructor(seed: number) {
    this.seed = seed >>> 0;
    this.caves = new NoiseCaves(this.seed);
    this.canyon = new CanyonCarver(this.seed);
    this.waterState = blocks.defaultState("water");
    this.lavaState = blocks.defaultState("lava");
  }

  carveChunk(
    chunk: ChunkColumn,
    topSolid: Int16Array,
    options: { caves?: boolean; canyons?: boolean; fluids?: boolean } = {},
  ): CarveStats {
    const useCaves = options.caves ?? true;
    const useCanyons = options.canyons ?? true;
    const useFluids = options.fluids ?? true;
    const stats: CarveStats = { caveCells: 0, canyonCells: 0, waterCells: 0, lavaCells: 0 };
    const cx = chunk.cx;
    const cz = chunk.cz;
    for (let lz = 0; lz < 16; lz++) {
      for (let lx = 0; lx < 16; lx++) {
        const idx = (lz << 4) | lx;
        const topY = topSolid[idx]!;
        const wx = cx * 16 + lx;
        const wz = cz * 16 + lz;
        if (useCaves) {
          const maxY = Math.min(topY - CARVER_SKIP_TOP, UNDERGROUND_WATER_TABLE_Y);
          const bands: Array<[number, number]> = [
            [WORLD_MIN_Y + 2, LAVA_LAKE_LEVEL - 2],
            [0, maxY],
          ];
          for (const [bandStart, bandEnd] of bands) {
            for (let y = bandStart; y <= bandEnd; y++) {
              if (this.caves.isCarved(wx, y, wz) && chunk.getBlockState(lx, y, lz) !== 0) {
                chunk.setBlockStateRaw(lx, y, lz, 0);
                stats.caveCells++;
              }
            }
          }
        }
        if (useCanyons) {
          const c = this.canyon.canyonAt(wx, wz);
          if (c > CANYON_THRESHOLD) {
            const cuts = this.canyon.carveColumn(
              chunk,
              lx,
              lz,
              topY - CARVER_SKIP_TOP,
              0,
            );
            stats.canyonCells += cuts;
          }
        }
      }
    }
    if (useFluids) {
      for (let lz = 0; lz < 16; lz++) {
        for (let lx = 0; lx < 16; lx++) {
          const topY = topSolid[(lz << 4) | lx]!;
          const fluidTop = Math.min(topY, UNDERGROUND_WATER_TABLE_Y);
          for (let y = WORLD_MIN_Y + 1; y <= fluidTop; y++) {
            if (chunk.getBlockState(lx, y, lz) !== 0) continue;
            if (y < LAVA_LAKE_LEVEL) {
              chunk.setBlockStateRaw(lx, y, lz, this.lavaState);
              stats.lavaCells++;
            } else if (y <= UNDERGROUND_WATER_TABLE_Y) {
              const below = chunk.getBlockState(lx, y - 1, lz);
              let supported = false;
              if (below !== 0) {
                const belowBlock = blockOf(below);
                supported = belowBlock.solid || belowBlock.name === "water";
              }
              if (supported) {
                chunk.setBlockStateRaw(lx, y, lz, this.waterState);
                stats.waterCells++;
              }
            }
          }
        }
      }
    }
    return stats;
  }
}

export { SEA_LEVEL };
