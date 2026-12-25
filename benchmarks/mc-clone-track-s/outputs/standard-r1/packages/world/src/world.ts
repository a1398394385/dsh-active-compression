import {
  CHUNK_SIZE,
  SEA_LEVEL,
  WORLD_MAX_Y,
  WORLD_MIN_Y,
} from "@mc/core";
import { StateHasher, floorDiv, floorMod } from "@mc/math";
import { ChunkColumn } from "./chunk";

export class World {
  readonly seed: number;
  time = 0;
  private overrides = new Map<string, string>();
  private generatedChunks = new Set<string>();
  private chunks = new Map<string, ChunkColumn>();

  constructor(seed = 0) {
    this.seed = seed >>> 0;
  }

  private key(x: number, y: number, z: number): string {
    return `${x},${y},${z}`;
  }

  surfaceHeight(x: number, z: number): number {
    const s = (this.seed % 997) * 0.001;
    return Math.floor(
      SEA_LEVEL + 5 * Math.sin(x * 0.09 + s) + 4 * Math.cos(z * 0.11 - s) + 2 * Math.sin((x + z) * 0.05),
    );
  }

  private sampleGenerated(x: number, y: number, z: number): string {
    const height = this.surfaceHeight(x, z);
    if (y <= SEA_LEVEL && height < SEA_LEVEL && y > height) return "mc:water";
    if (y < height - 3) return "mc:stone";
    if (y < height) return "mc:dirt";
    if (y === height) return "mc:grass_block";
    return "mc:air";
  }

  getBlock(x: number, y: number, z: number): string {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const iz = Math.floor(z);
    if (iy < WORLD_MIN_Y || iy > WORLD_MAX_Y) return "mc:air";
    const override = this.overrides.get(this.key(ix, iy, iz));
    if (override !== undefined) return override;
    return this.sampleGenerated(ix, iy, iz);
  }

  setBlock(x: number, y: number, z: number, id: string): boolean {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const iz = Math.floor(z);
    if (iy < WORLD_MIN_Y || iy > WORLD_MAX_Y) return false;
    if (!id.startsWith("mc:")) throw new RangeError(`方块 id 必须位于 mc: 命名空间: ${id}`);
    this.overrides.set(this.key(ix, iy, iz), id);
    return true;
  }

  tick(ticks = 1): void {
    this.time += ticks;
  }

  getTime(): number {
    return this.time;
  }

  gen(radius = 0): number {
    let count = 0;
    for (let cz = -radius; cz <= radius; cz++) {
      for (let cx = -radius; cx <= radius; cx++) {
        this.generatedChunks.add(`${cx},${cz}`);
        count++;
      }
    }
    return count;
  }

  getLoadedChunkCount(): number {
    return Math.max(1, this.generatedChunks.size + this.chunks.size);
  }

  chunk(cx: number, cz: number): ChunkColumn {
    const ix = Math.floor(cx);
    const iz = Math.floor(cz);
    const key = `${ix},${iz}`;
    let chunk = this.chunks.get(key);
    if (!chunk) {
      chunk = new ChunkColumn(ix, iz);
      this.chunks.set(key, chunk);
    }
    return chunk;
  }

  isLoadedAt(cx: number, cz: number): boolean {
    return this.chunks.has(`${Math.floor(cx)},${Math.floor(cz)}`);
  }

  removeChunk(cx: number, cz: number): boolean {
    const key = `${Math.floor(cx)},${Math.floor(cz)}`;
    const removedChunk = this.chunks.delete(key);
    const removedGenerated = this.generatedChunks.delete(key);
    return removedChunk || removedGenerated;
  }

  getBlockState(x: number, y: number, z: number): number {
    const iy = Math.floor(y);
    if (iy < WORLD_MIN_Y || iy >= WORLD_MAX_Y) return 0;
    const ix = Math.floor(x);
    const iz = Math.floor(z);
    const chunk = this.chunks.get(`${floorDiv(ix, CHUNK_SIZE)},${floorDiv(iz, CHUNK_SIZE)}`);
    if (!chunk) return 0;
    return chunk.getBlockState(floorMod(ix, CHUNK_SIZE), iy, floorMod(iz, CHUNK_SIZE));
  }

  setBlockState(x: number, y: number, z: number, state: number): boolean {
    const iy = Math.floor(y);
    if (iy < WORLD_MIN_Y || iy >= WORLD_MAX_Y) return false;
    const ix = Math.floor(x);
    const iz = Math.floor(z);
    const cx = floorDiv(ix, CHUNK_SIZE);
    const cz = floorDiv(iz, CHUNK_SIZE);
    const chunk = this.chunk(cx, cz);
    return chunk.setBlockState(floorMod(ix, CHUNK_SIZE), iy, floorMod(iz, CHUNK_SIZE), state);
  }

  chunkHash(cx: number, cz: number): string {
    const hasher = new StateHasher();
    hasher.updateUint32(this.seed);
    hasher.updateUint32(cx);
    hasher.updateUint32(cz);
    const baseX = floorDiv(cx * CHUNK_SIZE, 1);
    const baseZ = floorDiv(cz * CHUNK_SIZE, 1);
    for (let dz = 0; dz < CHUNK_SIZE; dz++) {
      for (let dx = 0; dx < CHUNK_SIZE; dx++) {
        const wx = baseX + dx;
        const wz = baseZ + dz;
        const h = this.surfaceHeight(wx, wz);
        hasher.updateUint32(floorMod(wx, CHUNK_SIZE));
        hasher.updateUint32(floorMod(wz, CHUNK_SIZE));
        hasher.updateUint32(h);
        hasher.updateString(this.getBlock(wx, h, wz));
      }
    }
    for (const [key, id] of [...this.overrides.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
      const [x, y, z] = key.split(",").map(Number) as [number, number, number];
      if (floorDiv(x, CHUNK_SIZE) === cx && floorDiv(z, CHUNK_SIZE) === cz) {
        hasher.updateUint32(x - baseX);
        hasher.updateUint32(y);
        hasher.updateUint32(z - baseZ);
        hasher.updateString(id);
      }
    }
    return hasher.digest();
  }

  snapshot(): { seed: number; time: number; overrides: number; chunks: number } {
    return {
      seed: this.seed,
      time: this.time,
      overrides: this.overrides.size,
      chunks: this.getLoadedChunkCount(),
    };
  }
}
