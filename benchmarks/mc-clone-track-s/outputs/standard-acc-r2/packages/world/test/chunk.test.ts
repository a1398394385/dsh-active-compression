import { describe, expect, it } from 'vitest';
import { BIOME_RES, WORLD_MAX_Y, WORLD_MIN_Y, defaultState } from '@mc/core';
import { Rng } from '@mc/math';
import { ChunkColumn } from '../src/chunk';
import { World } from '../src/world';

describe('ChunkColumn 与 World 坐标 API', () => {
  it('负坐标与跨 section 边界正确', () => {
    const column = new ChunkColumn(-1, -1);
    expect(column.x0).toBe(-16);
    expect(column.z0).toBe(-16);
    const stone = defaultState('stone');
    const grass = defaultState('grass_block');
    column.setBlockState(0, -64, 0, stone);
    expect(column.getBlockState(0, -64, 0)).toBe(stone);
    column.setBlockState(15, 319, 15, grass);
    expect(column.getBlockState(15, 319, 15)).toBe(grass);
    expect(column.getBlockState(0, 320, 0)).toBe(0);
    expect(column.getBlockState(0, -65, 0)).toBe(0);
  });

  it('空 Section 惰性分配', () => {
    const column = new ChunkColumn(0, 0);
    const stone = defaultState('stone');
    column.setBlockState(0, 0, 0, stone);
    expect(column.isSectionAllocated((0 + 64) >> 4)).toBe(true);
    expect(column.isSectionAllocated(0)).toBe(false);
    let allocated = 0;
    for (let i = 0; i < 24; i++) {
      if (column.isSectionAllocated(i)) allocated++;
    }
    expect(allocated).toBe(1);
    expect(column.sections.filter((section) => section !== null)).toHaveLength(1);
  });

  it('跨区块边界读写', () => {
    const world = new World();
    const stone = defaultState('stone');
    const dirt = defaultState('dirt');
    world.chunk(0, 0).setBlockState(15, 64, 15, stone);
    expect(world.getBlockState(15, 64, 15)).toBe(stone);
    world.setBlockState(16, 64, 0, dirt);
    expect(world.getBlockState(16, 64, 0)).toBe(dirt);
    expect(world.isLoadedAt(16, 0)).toBe(true);
    expect(world.getBlockState(15, 64, 15)).toBe(stone);
  });

  it('未加载区块返回 air 哨兵不抛异常', () => {
    const world = new World();
    expect(() => world.getBlockState(10000, 64, 10000)).not.toThrow();
    expect(world.getBlockState(10000, 64, 10000)).toBe(0);
    expect(world.isLoadedAt(10000, 10000)).toBe(false);
    expect(world.getChunk(625, 625)).toBeNull();
  });

  it('1000 次随机放/挖后三张高度图与全量重算相等', () => {
    const chunk = new ChunkColumn(0, 0);
    const rng = new Rng(20240601);
    const states = [0, defaultState('stone'), defaultState('grass_block'), defaultState('water')];
    for (let i = 0; i < 1000; i++) {
      const x = rng.nextInt(16);
      const z = rng.nextInt(16);
      const y = -60 + rng.nextInt(261);
      const stateId = states[rng.nextInt(4)]!;
      chunk.setBlockState(x, y, z, stateId);
    }
    const before = {
      surface: new Uint16Array(chunk.heightmaps.surface),
      motionBlocking: new Uint16Array(chunk.heightmaps.motionBlocking),
      oceanFloor: new Uint16Array(chunk.heightmaps.oceanFloor),
    };
    const recomputed = chunk.recomputeAllHeightmaps();
    expect(recomputed.surface).toEqual(before.surface);
    expect(recomputed.motionBlocking).toEqual(before.motionBlocking);
    expect(recomputed.oceanFloor).toEqual(before.oceanFloor);
    expect(chunk.heightmaps.surface).toEqual(before.surface);
    expect(chunk.heightmaps.motionBlocking).toEqual(before.motionBlocking);
    expect(chunk.heightmaps.oceanFloor).toEqual(before.oceanFloor);
  });

  it('高度图编码口径 y+1-WORLD_MIN_Y 与水/实体方块分离', () => {
    const chunk = new ChunkColumn(0, 0);
    const stone = defaultState('stone');
    const grass = defaultState('grass_block');
    const water = defaultState('water');
    chunk.setBlockState(0, WORLD_MIN_Y, 0, stone);
    expect(chunk.heightmaps.surface[0]).toBe(1);
    expect(chunk.getHeightmapHeight('surface', 0, 0)).toBe(WORLD_MIN_Y);
    expect(chunk.heightmaps.surface[1 * 16 + 1]).toBe(0);
    chunk.setBlockState(0, 0, 0, grass);
    expect(chunk.heightmaps.surface[0]).toBe(0 + 1 - WORLD_MIN_Y);
    expect(chunk.getHeightmapHeight('surface', 0, 0)).toBe(0);
    expect(chunk.getHeightmapHeight('motionBlocking', 0, 0)).toBe(0);
    expect(chunk.getHeightmapHeight('oceanFloor', 0, 0)).toBe(0);

    const column = new ChunkColumn(1, 1);
    column.setBlockState(2, 10, 2, stone);
    column.setBlockState(2, 11, 2, water);
    const index = 2 * 16 + 2;
    expect(column.heightmaps.surface[index]).toBe(11 + 1 - WORLD_MIN_Y);
    expect(column.getHeightmapHeight('surface', 2, 2)).toBe(11);
    expect(column.getHeightmapHeight('motionBlocking', 2, 2)).toBe(10);
    expect(column.getHeightmapHeight('oceanFloor', 2, 2)).toBe(10);
    column.setBlockState(2, 11, 2, 0);
    expect(column.getHeightmapHeight('surface', 2, 2)).toBe(10);
    expect(column.getHeightmapHeight('motionBlocking', 2, 2)).toBe(10);
    column.setBlockState(2, 10, 2, 0);
    expect(column.heightmaps.surface[index]).toBe(0);
    expect(column.heightmaps.motionBlocking[index]).toBe(0);
    expect(column.heightmaps.oceanFloor[index]).toBe(0);
  });

  it('生物群系 3D→2D 查询覆盖全坐标', () => {
    const chunk = new ChunkColumn(0, 0);
    const offset = -WORLD_MIN_Y;
    for (let y = WORLD_MIN_Y; y < WORLD_MAX_Y; y += BIOME_RES) {
      chunk.setBiome(0, y, 0, (y - WORLD_MIN_Y) & 0xff);
    }
    expect(chunk.getBiome(0, 0, 0)).toBe(offset & 0xff);
    expect(chunk.getBiome2D(0, 0)).toBeGreaterThanOrEqual(0);
  });

  it('生物群系 4×4×4 存储覆盖 1536 格点且 byteSize 计入', () => {
    const chunk = new ChunkColumn(0, 0);
    expect(chunk.biomes).toBeInstanceOf(Uint8Array);
    expect(chunk.biomes).toHaveLength(1536);
    expect(chunk.byteSize).toBeGreaterThanOrEqual(1536);
    const samples: Array<[number, number, number, number]> = [];
    for (let by = 0; by < 96; by++) {
      for (let bx = 0; bx < 4; bx++) {
        for (let bz = 0; bz < 4; bz++) {
          const y = WORLD_MIN_Y + by * BIOME_RES;
          const x = bx * BIOME_RES;
          const z = bz * BIOME_RES;
          const biome = (by * 16 + bx * 4 + bz) & 0xff;
          chunk.setBiome(x, y, z, biome);
          samples.push([x, y, z, biome]);
        }
      }
    }
    expect(samples).toHaveLength(1536);
    for (const [x, y, z, biome] of samples) {
      const value = chunk.getBiome(x, y, z);
      expect(Number.isNaN(value)).toBe(false);
      expect(value).toBe(biome);
    }
    expect(chunk.getBiome(0, WORLD_MIN_Y, 0)).toBe(0);
    expect(typeof chunk.getBiome(0, WORLD_MAX_Y - 1, 0)).toBe('number');
  });
});
