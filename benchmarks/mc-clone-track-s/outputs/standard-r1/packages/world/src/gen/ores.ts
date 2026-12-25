import { blocks, blockOf } from "@mc/core";
import { Rng } from "@mc/math";
import type { ChunkColumn } from "../chunk";

export interface OreSpec {
  id: string;
  veinsPerChunk: number;
  size: number;
  minY: number;
  maxY: number;
}

export const ORES: readonly OreSpec[] = [
  { id: "coal", veinsPerChunk: 18, size: 9, minY: 0, maxY: 128 },
  { id: "iron", veinsPerChunk: 14, size: 7, minY: -40, maxY: 70 },
  { id: "copper", veinsPerChunk: 8, size: 8, minY: -16, maxY: 100 },
  { id: "gold", veinsPerChunk: 4, size: 6, minY: -56, maxY: 32 },
  { id: "redstone", veinsPerChunk: 7, size: 7, minY: -60, maxY: -8 },
  { id: "lapis", veinsPerChunk: 2, size: 5, minY: -56, maxY: 40 },
  { id: "diamond", veinsPerChunk: 2, size: 5, minY: -62, maxY: -12 },
  { id: "emerald", veinsPerChunk: 1, size: 3, minY: -16, maxY: 120 },
];

export function oreBlockFor(oreId: string, y: number): string {
  return y < 0 ? `deepslate_${oreId}_ore` : `${oreId}_ore`;
}

export interface OreStats {
  placed: number;
  byOre: Record<string, number>;
  minY: Record<string, number>;
  maxY: Record<string, number>;
}

export class OreGenerator {
  readonly seed: number;
  private readonly stateCache = new Map<string, number>();

  constructor(seed: number) {
    this.seed = seed >>> 0;
  }

  private stateOf(name: string): number {
    let id = this.stateCache.get(name);
    if (id === undefined) {
      id = blocks.defaultState(name);
      this.stateCache.set(name, id);
    }
    return id;
  }

  placeOres(chunk: ChunkColumn): OreStats {
    const stats: OreStats = { placed: 0, byOre: {}, minY: {}, maxY: {} };
    for (const ore of ORES) {
      stats.byOre[ore.id] = 0;
      stats.minY[ore.id] = Number.POSITIVE_INFINITY;
      stats.maxY[ore.id] = Number.NEGATIVE_INFINITY;
    }
    const chunkSeed =
      (Math.imul(this.seed, 0x9e3779b1) ^
        Math.imul(chunk.cx, 0x45d9f3b) ^
        Math.imul(chunk.cz, 0x119de1f3)) >>>
      0;
    for (let oi = 0; oi < ORES.length; oi++) {
      const ore = ORES[oi]!;
      const rng = new Rng(chunkSeed + oi * 7919 + 17);
      for (let vein = 0; vein < ore.veinsPerChunk; vein++) {
        let x = rng.nextInt(16);
        let z = rng.nextInt(16);
        let y = ore.minY + rng.nextInt(ore.maxY - ore.minY + 1);
        for (let b = 0; b < ore.size; b++) {
          if (b > 0) {
            x = Math.max(0, Math.min(15, x + rng.nextInt(3) - 1));
            z = Math.max(0, Math.min(15, z + rng.nextInt(3) - 1));
            y = Math.max(ore.minY, Math.min(ore.maxY, y + rng.nextInt(3) - 1));
          }
          const state = chunk.getBlockState(x, y, z);
          if (state === 0) continue;
          const name = blockOf(state).name;
          if (name !== "stone" && name !== "deepslate") continue;
          chunk.setBlockStateRaw(x, y, z, this.stateOf(oreBlockFor(ore.id, y)));
          stats.placed++;
          stats.byOre[ore.id]!++;
          if (y < stats.minY[ore.id]!) stats.minY[ore.id] = y;
          if (y > stats.maxY[ore.id]!) stats.maxY[ore.id] = y;
        }
      }
    }
    return stats;
  }
}

