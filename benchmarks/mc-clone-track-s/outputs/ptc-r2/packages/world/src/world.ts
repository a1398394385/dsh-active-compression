// 世界容器：ChunkColumn 注册表与状态/字符串方块 API，保持 P0 调试控制台兼容。

import { CHUNK_SIZE, WORLD_MAX_Y, WORLD_MIN_Y, blocks } from '@mc/core';
import { StateHasher, floorDiv, floorMod } from '@mc/math';
import { ChunkColumn } from './chunk';

export class World {
  readonly seed: number;
  readonly chunks = new Map<string, ChunkColumn>();
  readonly loadedChunks = new Set<string>();
  tickCount = 0;

  constructor(seed = 0) {
    this.seed = seed;
  }

  private key(cx: number, cz: number): string {
    return `${cx},${cz}`;
  }

  chunk(cx: number, cz: number): ChunkColumn {
    const key = this.key(cx, cz);
    let chunk = this.chunks.get(key);
    if (!chunk) {
      chunk = new ChunkColumn(cx, cz);
      this.chunks.set(key, chunk);
      this.loadedChunks.add(key);
    }
    return chunk;
  }

  getChunk(cx: number, cz: number): ChunkColumn | undefined {
    return this.chunks.get(this.key(cx, cz));
  }

  isLoadedAt(cx: number, cz: number): boolean {
    return this.chunks.has(this.key(cx, cz));
  }

  removeChunk(cx: number, cz: number): boolean {
    const key = this.key(cx, cz);
    const existed = this.chunks.delete(key);
    this.loadedChunks.delete(key);
    return existed;
  }

  getBlockState(x: number, y: number, z: number): number {
    if (y < WORLD_MIN_Y || y >= WORLD_MAX_Y) return 0;
    const chunk = this.chunks.get(this.key(floorDiv(x, CHUNK_SIZE), floorDiv(z, CHUNK_SIZE)));
    if (!chunk) return 0;
    return chunk.getBlockState(floorMod(x, CHUNK_SIZE), y, floorMod(z, CHUNK_SIZE));
  }

  setBlockState(x: number, y: number, z: number, stateId: number): void {
    if (y < WORLD_MIN_Y || y >= WORLD_MAX_Y) throw new RangeError(`世界 Y 坐标越界: ${y}`);
    const chunk = this.chunk(floorDiv(x, CHUNK_SIZE), floorDiv(z, CHUNK_SIZE));
    chunk.setBlockState(floorMod(x, CHUNK_SIZE), y, floorMod(z, CHUNK_SIZE), stateId);
  }

  getBlock(x: number, y: number, z: number): string {
    return blocks.state(this.getBlockState(x, y, z)).block.id;
  }

  setBlock(x: number, y: number, z: number, id: string): void {
    this.setBlockState(x, y, z, blocks.stateOf(id));
  }

  genChunk(cx: number, cz: number): void {
    const chunk = this.chunk(cx, cz);
    const grass = blocks.stateOf('grass_block');
    const dirt = blocks.stateOf('dirt');
    const stone = blocks.stateOf('stone');
    for (let lx = 0; lx < CHUNK_SIZE; lx++) {
      for (let lz = 0; lz < CHUNK_SIZE; lz++) {
        const x = cx * CHUNK_SIZE + lx;
        const z = cz * CHUNK_SIZE + lz;
        const height = 64 + floorMod(x * 31 + z * 17, 4);
        chunk.setBlockState(lx, height, lz, grass);
        chunk.setBlockState(lx, height - 1, lz, dirt);
        chunk.setBlockState(lx, height - 2, lz, dirt);
        chunk.setBlockState(lx, height - 3, lz, stone);
      }
    }
  }

  tick(): void {
    this.tickCount++;
  }

  time(): number {
    return this.tickCount;
  }

  chunkHash(cx: number, cz: number): string {
    const chunk = this.chunks.get(this.key(cx, cz));
    if (!chunk) {
      const hasher = new StateHasher();
      hasher.updateInt32(cx);
      hasher.updateInt32(cz);
      return hasher.digest();
    }
    return chunk.hash();
  }

  hashArea(radius: number): string {
    const hasher = new StateHasher();
    hasher.updateInt32(radius);
    for (const key of [...this.chunks.keys()].sort()) {
      const chunk = this.chunks.get(key);
      if (!chunk) continue;
      hasher.updateString(key);
      hasher.updateString(chunk.hash());
    }
    return hasher.digest();
  }
}