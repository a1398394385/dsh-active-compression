import { describe, expect, it } from "vitest";
import { WORLD_MIN_Y } from "@mc/core";
import {
  CAVE_CHEESE,
  CAVE_NOODLE,
  CAVE_SPAGHETTI,
  NoiseCaves,
} from "@mc/world";

function bfsMinY(seed: number): number {
  const caves = new NoiseCaves(seed);
  const minX = -16;
  const maxX = 32;
  const minZ = -16;
  const maxZ = 32;
  const minY = WORLD_MIN_Y;
  const maxY = 78;
  const sx = maxX - minX;
  const sz = maxZ - minZ;
  const sy = maxY - minY + 1;
  const grid = new Uint8Array(sx * sz * sy);
  const index = (x: number, y: number, z: number): number =>
    ((y - minY) * sz + (z - minZ)) * sx + (x - minX);
  for (let y = minY; y <= maxY; y++) {
    for (let z = minZ; z < maxZ; z++) {
      for (let x = minX; x < maxX; x++) {
        if (caves.caveTypes(x, y, z) !== 0) grid[index(x, y, z)] = 1;
      }
    }
  }
  const queue = new Int32Array(grid.length);
  let head = 0;
  let tail = 0;
  const seen = new Uint8Array(grid.length);
  for (let z = minZ; z < maxZ; z++) {
    for (let x = minX; x < maxX; x++) {
      for (let y = maxY; y >= 50; y--) {
        const idx = index(x, y, z);
        if (grid[idx] === 1 && seen[idx] === 0) {
          seen[idx] = 1;
          queue[tail++] = idx;
        }
      }
    }
  }
  let deepest = maxY;
  const offsets = [1, -1, sx, -sx, sx * sz, -sx * sz];
  while (head < tail) {
    const cur = queue[head++]!;
    const y = Math.floor(cur / (sx * sz)) + minY;
    if (y < deepest) deepest = y;
    const x = cur % sx;
    const z = Math.floor(cur / sx) % sz;
    for (const off of offsets) {
      const next = cur + off;
      if (next < 0 || next >= grid.length) continue;
      if (off === 1 && x === sx - 1) continue;
      if (off === -1 && x === 0) continue;
      if (off === sx && z === sz - 1) continue;
      if (off === -sx && z === 0) continue;
      if (grid[next] !== 1 || seen[next] === 1) continue;
      seen[next] = 1;
      queue[tail++] = next;
    }
  }
  return deepest;
}

describe("P2-005 噪声洞穴", () => {
  it("三套洞穴各自独立非空且重复构造 mismatch 0", () => {
    const a = new NoiseCaves(12345);
    const b = new NoiseCaves(12345);
    const counts = new Map<number, number>();
    let mismatches = 0;
    for (let y = -60; y <= 40; y += 2) {
      for (let z = -24; z < 24; z += 2) {
        for (let x = -24; x < 24; x += 2) {
          const ma = a.caveTypes(x, y, z);
          const mb = b.caveTypes(x, y, z);
          if (ma !== mb) mismatches++;
          counts.set(ma, (counts.get(ma) ?? 0) + 1);
        }
      }
    }
    expect(mismatches).toBe(0);
    let cheese = 0;
    let spaghetti = 0;
    let noodle = 0;
    for (const [mask, count] of counts) {
      if (mask & CAVE_CHEESE) cheese += count;
      if (mask & CAVE_SPAGHETTI) spaghetti += count;
      if (mask & CAVE_NOODLE) noodle += count;
    }
    expect(cheese).toBeGreaterThan(0);
    expect(spaghetti).toBeGreaterThan(0);
    expect(noodle).toBeGreaterThan(0);
    expect((counts.get(CAVE_CHEESE) ?? 0) + (counts.get(CAVE_CHEESE | CAVE_SPAGHETTI) ?? 0)).toBeGreaterThan(0);
    expect((counts.get(CAVE_SPAGHETTI) ?? 0) + (counts.get(CAVE_SPAGHETTI | CAVE_NOODLE) ?? 0) + (counts.get(CAVE_CHEESE | CAVE_SPAGHETTI) ?? 0)).toBeGreaterThan(0);
    expect((counts.get(CAVE_NOODLE) ?? 0) + (counts.get(CAVE_SPAGHETTI | CAVE_NOODLE) ?? 0)).toBeGreaterThan(0);
  });

  it("多 seed 从近地表开口 BFS 下探 minY ≤ 0 且同种子两次结果相等", () => {
    for (const seed of [12345, 54321, 42]) {
      const first = bfsMinY(seed);
      const second = bfsMinY(seed);
      expect(first).toBe(second);
      expect(first).toBeLessThanOrEqual(0);
    }
  }, 30000);

  it("地下洞穴体积占比 5%–30% 且 caveTypes 位掩码 1/2/4 可查询", () => {
    const caves = new NoiseCaves(12345);
    let total = 0;
    let carved = 0;
    let cheeseOnly = 0;
    let spaghettiOnly = 0;
    let noodleOnly = 0;
    for (let y = -60; y <= 40; y += 2) {
      for (let z = -24; z < 24; z += 2) {
        for (let x = -24; x < 24; x += 2) {
          total++;
          const mask = caves.caveTypes(x, y, z);
          expect(mask >= 0 && mask <= 7).toBe(true);
          if (mask !== 0) carved++;
          if (mask === CAVE_CHEESE) cheeseOnly++;
          if (mask === CAVE_SPAGHETTI) spaghettiOnly++;
          if (mask === CAVE_NOODLE) noodleOnly++;
        }
      }
    }
    const ratio = carved / total;
    expect(ratio).toBeGreaterThanOrEqual(0.05);
    expect(ratio).toBeLessThanOrEqual(0.3);
    expect(cheeseOnly).toBeGreaterThan(0);
    expect(spaghettiOnly).toBeGreaterThan(0);
    expect(noodleOnly).toBeGreaterThan(0);
  });
});

