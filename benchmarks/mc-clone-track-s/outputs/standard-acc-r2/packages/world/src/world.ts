import {
  AIR_BLOCK_NAME,
  CHUNK_SIZE,
  DEFAULT_SEED,
  WORLD_MAX_Y,
  WORLD_MIN_Y,
  defaultState,
  state,
} from '@mc/core';
import { StateHasher, floorDiv, floorMod, packXZ } from '@mc/math';
import { hashChunkColumn } from './chunkHash';
import { ChunkColumn } from './chunk';
import { WorldGenerator } from './gen/generator';

export interface WorldStats {
  chunks: number;
  blocks: number;
  time: number;
}

export class World {
  readonly seed: number;
  readonly generator: WorldGenerator;
  time = 0;
  private readonly chunks = new Map<number, ChunkColumn>();
  private readonly generated = new Set<number>();

  constructor(seed: number = DEFAULT_SEED) {
    this.seed = seed >>> 0;
    this.generator = new WorldGenerator(this.seed);
  }

  private chunkKey(cx: number, cz: number): number {
    return packXZ(cx, cz);
  }

  chunk(cx: number, cz: number): ChunkColumn {
    const key = this.chunkKey(cx, cz);
    let column = this.chunks.get(key);
    if (!column) {
      column = new ChunkColumn(cx, cz);
      this.chunks.set(key, column);
    }
    return column;
  }

  getChunk(cx: number, cz: number): ChunkColumn | null {
    return this.chunks.get(this.chunkKey(cx, cz)) ?? null;
  }

  removeChunk(cx: number, cz: number): boolean {
    const key = this.chunkKey(cx, cz);
    this.generated.delete(key);
    return this.chunks.delete(key);
  }

  isLoadedAt(worldX: number, worldZ: number): boolean {
    return this.chunks.has(this.chunkKey(floorDiv(worldX, CHUNK_SIZE), floorDiv(worldZ, CHUNK_SIZE)));
  }

  getBlockState(x: number, y: number, z: number): number {
    if (y < WORLD_MIN_Y || y >= WORLD_MAX_Y) return 0;
    const cx = floorDiv(x, CHUNK_SIZE);
    const cz = floorDiv(z, CHUNK_SIZE);
    const column = this.chunks.get(this.chunkKey(cx, cz));
    if (!column) return 0;
    return column.getBlockState(floorMod(x, CHUNK_SIZE), y, floorMod(z, CHUNK_SIZE));
  }

  setBlockState(x: number, y: number, z: number, stateId: number): void {
    if (y < WORLD_MIN_Y || y >= WORLD_MAX_Y) return;
    const cx = floorDiv(x, CHUNK_SIZE);
    const cz = floorDiv(z, CHUNK_SIZE);
    const column = this.chunk(cx, cz);
    column.setBlockState(floorMod(x, CHUNK_SIZE), y, floorMod(z, CHUNK_SIZE), stateId);
  }

  gen(cx: number, cz: number): number {
    const key = this.chunkKey(cx, cz);
    if (this.generated.has(key)) {
      return this.chunks.get(key)?.nonAirCount ?? 0;
    }
    const column = this.chunk(cx, cz);
    this.generator.generateIntoColumn(column, cx, cz);
    this.generated.add(key);
    return column.nonAirCount;
  }

  getBlock(x: number, y: number, z: number): string {
    if (y < WORLD_MIN_Y || y >= WORLD_MAX_Y) return AIR_BLOCK_NAME;
    const cx = floorDiv(x, CHUNK_SIZE);
    const cz = floorDiv(z, CHUNK_SIZE);
    if (!this.chunks.has(this.chunkKey(cx, cz))) this.gen(cx, cz);
    const stateId = this.getBlockState(x, y, z);
    return state(stateId).block.id;
  }

  setBlock(x: number, y: number, z: number, name: string): void {
    if (y < WORLD_MIN_Y || y >= WORLD_MAX_Y) {
      throw new RangeError(`方块 y=${y} 超出世界范围 [${WORLD_MIN_Y}, ${WORLD_MAX_Y})`);
    }
    const cx = floorDiv(x, CHUNK_SIZE);
    const cz = floorDiv(z, CHUNK_SIZE);
    if (!this.chunks.has(this.chunkKey(cx, cz))) this.gen(cx, cz);
    const stateId = defaultState(name);
    const column = this.chunk(cx, cz);
    column.setBlockState(floorMod(x, CHUNK_SIZE), y, floorMod(z, CHUNK_SIZE), stateId);
  }

  chunkHash(cx: number, cz: number): string {
    const key = this.chunkKey(cx, cz);
    if (!this.generated.has(key)) this.gen(cx, cz);
    const column = this.chunk(cx, cz);
    return hashChunkColumn(column, cx, cz);
  }

  hash(radius = 2): string {
    const hasher = new StateHasher();
    hasher.updateUint32(this.seed).updateInt32(radius);
    for (let cz = -radius; cz <= radius; cz++) {
      for (let cx = -radius; cx <= radius; cx++) {
        hasher.updateString(this.chunkHash(cx, cz));
      }
    }
    return hasher.digest();
  }

  tick(): void {
    this.time++;
  }

  stats(): WorldStats {
    let blocks = 0;
    for (const column of this.chunks.values()) blocks += column.nonAirCount;
    return { chunks: this.chunks.size, blocks, time: this.time };
  }

  snapshot(): Record<string, unknown> {
    return {
      seed: this.seed,
      time: this.time,
      chunks: this.chunks.size,
      blocks: this.stats().blocks,
      hash: this.hash(1),
    };
  }
}
