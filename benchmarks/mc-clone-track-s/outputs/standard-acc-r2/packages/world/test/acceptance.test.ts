import { describe, expect, it } from 'vitest';
import { WORLD_MIN_Y } from '@mc/core';
import { CaveSampler, CAVE_CHEESE, CAVE_NOODLE, CAVE_SPAGHETTI } from '../src/gen/caves';
import { WorldGenerator } from '../src/gen/generator';
import { ChunkColumn } from '../src/chunk';

describe('P2-005 噪声洞穴', () => {
  it('cheese/spaghetti/noodle 三套独立生效且确定（重复构造 mismatch=0）', () => {
    const a = new CaveSampler(12345);
    const b = new CaveSampler(12345);
    let cheese = 0;
    let spaghetti = 0;
    let noodle = 0;
    let mismatch = 0;
    for (let x = 0; x < 48; x += 3) {
      for (let z = 0; z < 48; z += 3) {
        for (let y = -40; y <= 10; y += 3) {
          const ma = a.caveTypes(x, y, z);
          const mb = b.caveTypes(x, y, z);
          if (ma !== mb) mismatch++;
          if (ma & CAVE_CHEESE) cheese++;
          if (ma & CAVE_SPAGHETTI) spaghetti++;
          if (ma & CAVE_NOODLE) noodle++;
        }
      }
    }
    expect(mismatch).toBe(0);
    expect(cheese).toBeGreaterThan(0);
    expect(spaghetti).toBeGreaterThan(0);
    expect(noodle).toBeGreaterThan(0);
    const generator = new WorldGenerator(12345);
    expect(generator.caveTypes(8, -20, 8)).toBe(a.caveTypes(8, -20, 8));
  });

  it('连通性：多个种子从近地表开口 BFS 下探至 minY≤0 且同种子两次深度相等', () => {
    const region = 4;
    const width = region * 16;
    const bfs = (seed: number): number => {
      const generator = new WorldGenerator(seed);
      const columns: ChunkColumn[] = [];
      for (let cz = 0; cz < region; cz++) {
        for (let cx = 0; cx < region; cx++) {
          const column = new ChunkColumn(cx, cz);
          generator.generateIntoColumn(column, cx, cz, { ores: false, features: false });
          columns.push(column);
        }
      }
      const heights = new Int16Array(width * width);
      for (let x = 0; x < width; x++) {
        for (let z = 0; z < width; z++) heights[z * width + x] = generator.heightAt(x, z);
      }
      const getColumn = (x: number, z: number) => columns[Math.floor(z / 16) * region + Math.floor(x / 16)]!;
      const ySpan = 400;
      const visited = new Uint8Array(width * width * ySpan);
      const index = (x: number, y: number, z: number) => ((y - WORLD_MIN_Y) * width + z) * width + x;
      const isUndergroundAir = (x: number, y: number, z: number): boolean => {
        if (x < 0 || x >= width || z < 0 || z >= width) return false;
        if (y <= WORLD_MIN_Y || y >= 200) return false;
        if (y >= heights[z * width + x]!) return false;
        return getColumn(x, z).getBlockState(x % 16, y, z % 16) === 0;
      };
      const queueX: number[] = [];
      const queueY: number[] = [];
      const queueZ: number[] = [];
      let starts = 0;
      for (let z = 0; z < width; z++) {
        for (let x = 0; x < width; x++) {
          const top = heights[z * width + x]!;
          for (let y = top - 24; y < top; y++) {
            if (!isUndergroundAir(x, y, z)) continue;
            const i = index(x, y, z);
            if (visited[i]) continue;
            visited[i] = 1;
            queueX.push(x);
            queueY.push(y);
            queueZ.push(z);
            starts++;
          }
        }
      }
      expect(starts).toBeGreaterThan(0);
      let minY = Number.POSITIVE_INFINITY;
      for (let head = 0; head < queueX.length; head++) {
        const x = queueX[head]!;
        const y = queueY[head]!;
        const z = queueZ[head]!;
        if (y < minY) minY = y;
        const neighbors: Array<[number, number, number]> = [
          [x + 1, y, z], [x - 1, y, z], [x, y + 1, z], [x, y - 1, z], [x, y, z + 1], [x, y, z - 1],
        ];
        for (const [nx, ny, nz] of neighbors) {
          if (!isUndergroundAir(nx, ny, nz)) continue;
          const i = index(nx, ny, nz);
          if (visited[i]) continue;
          visited[i] = 1;
          queueX.push(nx);
          queueY.push(ny);
          queueZ.push(nz);
        }
      }
      return minY;
    };
    const depths: number[] = [];
    for (const seed of [12345, 42, 777]) {
      const minY = bfs(seed);
      expect(Number.isFinite(minY)).toBe(true);
      expect(minY).toBeLessThanOrEqual(0);
      depths.push(minY);
    }
    expect(bfs(12345)).toBe(depths[0]);
  });

  it('地下洞穴体积占比 5%–30% 且 caveTypes 位掩码 1/2/4 可查询', () => {
    const sampler = new CaveSampler(12345);
    let hits = 0;
    let total = 0;
    const bits = [0, 0, 0];
    for (let x = 0; x < 64; x++) {
      for (let z = 0; z < 64; z++) {
        for (let y = -48; y <= 0; y += 2) {
          const mask = sampler.caveTypes(x, y, z);
          total++;
          if (mask !== 0) hits++;
          if (mask & CAVE_CHEESE) bits[0]!++;
          if (mask & CAVE_SPAGHETTI) bits[1]!++;
          if (mask & CAVE_NOODLE) bits[2]!++;
        }
      }
    }
    const ratio = hits / total;
    expect(ratio).toBeGreaterThanOrEqual(0.05);
    expect(ratio).toBeLessThanOrEqual(0.3);
    expect(bits[0]!).toBeGreaterThan(0);
    expect(bits[1]!).toBeGreaterThan(0);
    expect(bits[2]!).toBeGreaterThan(0);
    const generator = new WorldGenerator(12345);
    const column = generator.generateChunk(0, 0);
    let carvedAir = 0;
    for (let lx = 0; lx < 16; lx++) {
      for (let lz = 0; lz < 16; lz++) {
        const top = generator.heightAt(lx, lz);
        for (let y = -40; y < top - 2; y++) {
          if (column.getBlockState(lx, y, lz) === 0) carvedAir++;
        }
      }
    }
    expect(carvedAir).toBeGreaterThan(0);
  });
});
