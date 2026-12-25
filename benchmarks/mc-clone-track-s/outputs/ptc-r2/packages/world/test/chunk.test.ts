import { describe, expect, it } from 'vitest';
import { WORLD_MAX_Y, WORLD_MIN_Y, blocks } from '@mc/core';
import { SeededRng } from '@mc/math';
import { ChunkColumn, World } from '@mc/world';

describe('world/chunk', () => {
  it('负坐标与跨 section 边界正确', () => {
    const chunk = new ChunkColumn(-1, -1);
    expect(chunk.x0).toBe(-16);
    expect(chunk.z0).toBe(-16);
    const stone = blocks.stateOf('stone');
    const dirt = blocks.stateOf('dirt');
    chunk.setBlockState(0, -64, 0, stone);
    chunk.setBlockState(15, 319, 15, dirt);
    chunk.setBlockState(5, -1, 7, dirt);
    chunk.setBlockState(5, 0, 7, stone);
    expect(chunk.getBlockState(0, -64, 0)).toBe(stone);
    expect(chunk.getBlockState(15, 319, 15)).toBe(dirt);
    expect(chunk.getBlockState(5, -1, 7)).toBe(dirt);
    expect(chunk.getBlockState(5, 0, 7)).toBe(stone);
    expect(chunk.getBlockState(0, 320, 0)).toBe(0);
    expect(chunk.isSectionAllocated(0)).toBe(true);
    expect(chunk.isSectionAllocated(23)).toBe(true);
  });

  it('空 Section 惰性分配', () => {
    const chunk = new ChunkColumn(0, 0);
    expect(chunk.isSectionAllocated((0 + 64) >> 4)).toBe(false);
    expect(chunk.isSectionAllocated(0)).toBe(false);
    expect(chunk.allocatedSectionCount()).toBe(0);
    chunk.setBlockState(0, 0, 0, blocks.stateOf('stone'));
    expect(chunk.isSectionAllocated((0 + 64) >> 4)).toBe(true);
    expect(chunk.isSectionAllocated(0)).toBe(false);
    expect(chunk.allocatedSectionCount()).toBe(1);
    expect(chunk.dirty).toBe(true);
  });

  it('跨区块边界读写', () => {
    const world = new World(7);
    const stone = blocks.stateOf('stone');
    world.chunk(0, 0).setBlockState(15, 64, 15, stone);
    expect(world.getBlockState(15, 64, 15)).toBe(stone);
    expect(world.getBlockState(16, 64, 15)).toBe(0);
    expect(world.isLoadedAt(1, 0)).toBe(false);
    world.setBlockState(16, 64, 15, stone);
    expect(world.getBlockState(16, 64, 15)).toBe(stone);
    expect(world.isLoadedAt(1, 0)).toBe(true);
  });

  it('未加载区块返回 air 哨兵不抛异常', () => {
    const world = new World(9);
    expect(world.isLoadedAt(10000, 10000)).toBe(false);
    expect(() => world.getBlockState(10000, 64, 10000)).not.toThrow();
    expect(world.getBlockState(10000, 64, 10000)).toBe(0);
    expect(world.getBlock(10000, 64, 10000)).toBe('mc:air');
  });

  it('1000 次随机放/挖后三张高度图与全量重算相等', () => {
    const chunk = new ChunkColumn(0, 0);
    const rng = new SeededRng(777);
    const states = [0, blocks.stateOf('stone'), blocks.stateOf('grass_block'), blocks.stateOf('water')];
    for (let i = 0; i < 1000; i++) {
      const x = rng.nextInt(16);
      const z = rng.nextInt(16);
      const y = rng.nextInt(261) - 60;
      const state = states[rng.nextInt(4)] ?? 0;
      chunk.setBlockState(x, y, z, state);
    }
    const surfaceBefore = Array.from(chunk.surface);
    const motionBefore = Array.from(chunk.motionBlocking);
    const oceanBefore = Array.from(chunk.oceanFloor);
    chunk.recomputeAllHeightmaps();
    expect(Array.from(chunk.surface)).toEqual(surfaceBefore);
    expect(Array.from(chunk.motionBlocking)).toEqual(motionBefore);
    expect(Array.from(chunk.oceanFloor)).toEqual(oceanBefore);
    expect(chunk.surface).toBeInstanceOf(Uint16Array);
    expect(chunk.surface).toHaveLength(256);
  });

  it('高度图编码正确且水与实体方块分离', () => {
    const chunk = new ChunkColumn(0, 0);
    const stone = blocks.stateOf('stone');
    const water = blocks.stateOf('water');
    chunk.setBlockState(0, 60, 0, stone);
    chunk.setBlockState(0, 64, 0, water);
    expect(chunk.surface[0]).toBe(64 + 1 - WORLD_MIN_Y);
    expect(chunk.motionBlocking[0]).toBe(60 + 1 - WORLD_MIN_Y);
    expect(chunk.oceanFloor[0]).toBe(60 + 1 - WORLD_MIN_Y);
    expect(WORLD_MIN_Y).toBe(-64);
    chunk.setBlockState(0, 60, 0, 0);
    expect(chunk.motionBlocking[0]).toBe(0);
    expect(chunk.oceanFloor[0]).toBe(0);
    expect(chunk.surface[0]).toBe(64 + 1 - WORLD_MIN_Y);
  });

  it('生物群系 3D→2D 查询覆盖全坐标', () => {
    const chunk = new ChunkColumn(0, 0);
    for (let y = WORLD_MIN_Y; y < WORLD_MAX_Y; y += 4) {
      chunk.setBiome(0, y, 0, (y + 64) & 0xff);
    }
    expect(chunk.getBiome(0, 0, 0)).toBe(64);
    expect(chunk.getBiome(0, -64, 0)).toBe(0);
    expect(chunk.getBiome(0, 316, 0)).toBe((316 + 64) & 0xff);
    expect(chunk.getBiome2D(0, 0)).toBeGreaterThanOrEqual(0);
    expect(Number.isFinite(chunk.getBiome2D(0, 0))).toBe(true);
  });

  it('生物群系全 1536 采样点覆盖与 byteSize 计入', () => {
    const chunk = new ChunkColumn(0, 0);
    expect(chunk.biomes).toBeInstanceOf(Uint8Array);
    expect(chunk.biomes.length).toBe(1536);
    expect(chunk.byteSize).toBeGreaterThanOrEqual(1536);
    let count = 0;
    for (let s = 0; s < 24; s++) {
      for (let by = 0; by < 4; by++) {
        for (let bz = 0; bz < 4; bz++) {
          for (let bx = 0; bx < 4; bx++) {
            const worldY = WORLD_MIN_Y + s * 16 + by * 4;
            const localX = bx * 4;
            const localZ = bz * 4;
            const biome = (s * 13 + by * 7 + bz * 3 + bx) & 0xff;
            chunk.setBiome(localX, worldY, localZ, biome);
            const got = chunk.getBiome(localX, worldY, localZ);
            expect(got).toBe(biome);
            expect(Number.isInteger(got)).toBe(true);
            expect(Number.isNaN(got)).toBe(false);
            count++;
          }
        }
      }
    }
    expect(count).toBe(1536);
    chunk.setBiome(0, WORLD_MIN_Y, 0, 7);
    chunk.setBiome(0, WORLD_MAX_Y - 1, 0, 9);
    expect(chunk.getBiome(0, WORLD_MIN_Y, 0)).toBe(7);
    expect(chunk.getBiome(0, WORLD_MAX_Y - 1, 0)).toBe(9);
  });
});
