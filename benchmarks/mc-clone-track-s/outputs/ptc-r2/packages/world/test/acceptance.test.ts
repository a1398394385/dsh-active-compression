import { describe, expect, it } from 'vitest';
import { SEA_LEVEL, WORLD_MIN_Y } from '@mc/core';
import { WorldGenerator, type ChunkColumn } from '@mc/world';

function bfsFromNearSurface(seed: number, cx0: number, cz0: number, n: number): { starts: number; reached: number; minReached: number } {
  const generator = new WorldGenerator(seed);
  const chunks = new Map<string, ChunkColumn>();
  for (let dz = 0; dz < n; dz++) {
    for (let dx = 0; dx < n; dx++) chunks.set(`${cx0 + dx},${cz0 + dz}`, generator.generateChunk(cx0 + dx, cz0 + dz));
  }
  const sx = n * 16;
  const sz = n * 16;
  const minY = WORLD_MIN_Y;
  const maxY = 140;
  const ny = maxY - minY + 1;
  const air = new Uint8Array(sx * sz * ny);
  const starts: Array<{ x: number; y: number; z: number }> = [];
  for (let lz = 0; lz < sz; lz++) {
    for (let lx = 0; lx < sx; lx++) {
      const wx = cx0 * 16 + lx;
      const wz = cz0 * 16 + lz;
      const h = generator.columnHeight(wx, wz);
      const chunk = chunks.get(`${Math.floor(wx / 16)},${Math.floor(wz / 16)}`)!;
      const localX = ((wx % 16) + 16) % 16;
      const localZ = ((wz % 16) + 16) % 16;
      for (let y = Math.max(minY, h - 6); y <= Math.min(maxY, h); y++) {
        if (chunk.getBlockState(localX, y, localZ) === 0) {
          air[(lz * sx + lx) * ny + (y - minY)] = 1;
          if (y >= h - 2 && h > SEA_LEVEL - 2) starts.push({ x: lx, y, z: lz });
        }
      }
      for (let y = minY; y <= Math.min(maxY, h - 7); y++) {
        if (chunk.getBlockState(localX, y, localZ) === 0) air[(lz * sx + lx) * ny + (y - minY)] = 1;
      }
    }
  }
  const seen = new Uint8Array(air.length);
  const queue: number[] = [];
  let minReached = Infinity;
  const push = (lx: number, y: number, lz: number): void => {
    if (lx < 0 || lx >= sx || lz < 0 || lz >= sz || y < minY || y > maxY) return;
    const idx = (lz * sx + lx) * ny + (y - minY);
    if (!air[idx] || seen[idx]) return;
    seen[idx] = 1;
    queue.push(idx);
    if (y < minReached) minReached = y;
  };
  for (const start of starts) push(start.x, start.y, start.z);
  let head = 0;
  while (head < queue.length) {
    const idx = queue[head++]!;
    const yIndex = idx % ny;
    const rest = (idx - yIndex) / ny;
    const lz = Math.floor(rest / sx);
    const lx = rest % sx;
    const y = yIndex + minY;
    push(lx + 1, y, lz); push(lx - 1, y, lz); push(lx, y, lz + 1); push(lx, y, lz - 1); push(lx, y + 1, lz); push(lx, y - 1, lz);
  }
  return { starts: starts.length, reached: queue.length, minReached };
}

describe('world/caves acceptance', () => {
  it('三套洞穴独立生效且确定（cheese/spaghetti/noodle 位掩码）', () => {
    const a = new WorldGenerator(20261225);
    const b = new WorldGenerator(20261225);
    let mismatch = 0;
    let cheese = 0; let spaghetti = 0; let noodle = 0;
    let onlyCheese = 0; let onlySpaghetti = 0; let onlyNoodle = 0;
    for (let z = 0; z < 48; z += 2) {
      for (let x = 0; x < 48; x += 2) {
        for (let y = -50; y <= 50; y += 2) {
          const ma = a.caveTypes(x, y, z);
          const mb = b.caveTypes(x, y, z);
          if (ma !== mb) mismatch++;
          if (ma & 1) cheese++;
          if (ma & 2) spaghetti++;
          if (ma & 4) noodle++;
          if (ma === 1) onlyCheese++;
          if (ma === 2) onlySpaghetti++;
          if (ma === 4) onlyNoodle++;
        }
      }
    }
    expect(mismatch).toBe(0);
    expect(cheese).toBeGreaterThan(0);
    expect(spaghetti).toBeGreaterThan(0);
    expect(noodle).toBeGreaterThan(0);
    expect(onlyCheese).toBeGreaterThan(0);
    expect(onlySpaghetti).toBeGreaterThan(0);
    expect(onlyNoodle).toBeGreaterThan(0);
  }, 30000);

  it('多种子从近地表开口 BFS 下探至深层且确定性', () => {
    for (const seed of [20261225, 777, 12345, 2024]) {
      const first = bfsFromNearSurface(seed, -1, -1, 3);
      const second = bfsFromNearSurface(seed, -1, -1, 3);
      expect(first.starts).toBeGreaterThan(0);
      expect(first.minReached).toBeLessThanOrEqual(0);
      expect(first.minReached).toBeGreaterThan(WORLD_MIN_Y);
      expect(second.minReached).toBe(first.minReached);
      expect(second.reached).toBe(first.reached);
    }
  }, 60000);

  it('地下洞穴占比 5%-30% 且端到端出现雕空', () => {
    const generator = new WorldGenerator(20261225);
    let total = 0; let any = 0; let maskInvalid = 0; const bits = [0, 0, 0];
    for (let z = 0; z < 32; z += 2) {
      for (let x = 0; x < 32; x += 2) {
        for (let y = -40; y <= 60; y += 2) {
          const mask = generator.caveTypes(x, y, z);
          total++;
          if (mask < 0 || mask > 7) maskInvalid++;
          if (mask !== 0) any++;
          if (mask & 1) bits[0]!++;
          if (mask & 2) bits[1]!++;
          if (mask & 4) bits[2]!++;
        }
      }
    }
    const ratio = any / total;
    expect(maskInvalid).toBe(0);
    expect(ratio).toBeGreaterThanOrEqual(0.05);
    expect(ratio).toBeLessThanOrEqual(0.3);
    expect(bits[0]).toBeGreaterThan(0);
    expect(bits[1]).toBeGreaterThan(0);
    expect(bits[2]).toBeGreaterThan(0);
    const chunk = generator.generateChunk(0, 0);
    let carvedAir = 0;
    for (let lz = 0; lz < 16; lz++) {
      for (let lx = 0; lx < 16; lx++) {
        const h = generator.columnHeight(lx, lz);
        for (let y = WORLD_MIN_Y + 1; y < h - 3; y++) {
          if (chunk.getBlockState(lx, y, lz) === 0) carvedAir++;
        }
      }
    }
    expect(carvedAir).toBeGreaterThan(0);
  }, 30000);
});
