import { describe, expect, it } from "vitest";
import { blocks, SEA_LEVEL, WORLD_MAX_Y, WORLD_MIN_Y } from "@mc/core";
import { Rng } from "@mc/math";
import { BIOME, BIOMES, BiomeSource, ChunkColumn, World } from "@mc/world";

describe("ChunkColumn 与 World", () => {
  it("负坐标与跨 section 边界正确", () => {
    const chunk = new ChunkColumn(-1, -1);
    expect(chunk.x0).toBe(-16);
    expect(chunk.z0).toBe(-16);
    expect(chunk.setBlockState(0, -64, 0, 11)).toBe(true);
    expect(chunk.getBlockState(0, -64, 0)).toBe(11);
    expect(chunk.setBlockState(15, 319, 15, 12)).toBe(true);
    expect(chunk.getBlockState(15, 319, 15)).toBe(12);
    expect(chunk.getBlockState(0, 320, 0)).toBe(0);
    expect(chunk.setBlockState(0, 320, 0, 5)).toBe(false);
    expect(chunk.getSection(0)?.sectionIndex).toBe(0);
    expect(chunk.getSection(23)?.sectionIndex).toBe(23);
  });

  it("空 Section 惰性分配", () => {
    const chunk = new ChunkColumn(0, 0);
    for (let i = 0; i < 24; i++) expect(chunk.isSectionAllocated(i)).toBe(false);
    expect(chunk.setBlockState(0, 0, 0, 7)).toBe(true);
    expect(chunk.isSectionAllocated((0 + 64) >> 4)).toBe(true);
    expect(chunk.isSectionAllocated(0)).toBe(false);
    expect(chunk.isSectionAllocated(4)).toBe(true);
    expect(chunk.sections.filter((s) => s !== null)).toHaveLength(1);
  });

  it("跨区块边界读写", () => {
    const world = new World(1);
    const stone = 1;
    world.chunk(0, 0).setBlockState(15, 64, 15, stone);
    expect(world.getBlockState(15, 64, 15)).toBe(stone);
    expect(world.isLoadedAt(0, 0)).toBe(true);
    expect(world.isLoadedAt(1, 0)).toBe(false);
    expect(world.setBlockState(16, 64, 0, 9)).toBe(true);
    expect(world.getBlockState(16, 64, 0)).toBe(9);
    expect(world.getBlockState(15, 64, 15)).toBe(stone);
    expect(world.isLoadedAt(1, 0)).toBe(true);
    expect(world.setBlockState(-1, 64, -1, 10)).toBe(true);
    expect(world.getBlockState(-1, 64, -1)).toBe(10);
    expect(world.isLoadedAt(-1, -1)).toBe(true);
  });

  it("未加载区块返回 air 哨兵不抛异常", () => {
    const world = new World(2);
    expect(world.isLoadedAt(10000, 10000)).toBe(false);
    expect(() => world.getBlockState(10000, 64, 10000)).not.toThrow();
    expect(world.getBlockState(10000, 64, 10000)).toBe(0);
    expect(world.getBlockState(10000, -65, 10000)).toBe(0);
    expect(world.getBlockState(10000, 320, 10000)).toBe(0);
  });

  it("1000 次随机放/挖后三张高度图与全量重算相等", () => {
    const chunk = new ChunkColumn(0, 0);
    const rng = new Rng(424242);
    const states = [
      0,
      blocks.defaultState("stone"),
      blocks.defaultState("grass_block"),
      blocks.defaultState("water"),
    ];
    for (let i = 0; i < 1000; i++) {
      const x = rng.nextInt(16);
      const z = rng.nextInt(16);
      const y = -60 + rng.nextInt(261);
      const state = states[rng.nextInt(4)]!;
      chunk.setBlockState(x, y, z, state);
    }
    expect(chunk.surface).toBeInstanceOf(Uint16Array);
    expect(chunk.surface.length).toBe(256);
    expect(chunk.motionBlocking.length).toBe(256);
    expect(chunk.oceanFloor.length).toBe(256);
    const surface = new Uint16Array(chunk.surface);
    const motion = new Uint16Array(chunk.motionBlocking);
    const ocean = new Uint16Array(chunk.oceanFloor);
    chunk.recomputeAllHeightmaps();
    expect(chunk.heightmaps.surface).toEqual(surface);
    expect(chunk.heightmaps.motionBlocking).toEqual(motion);
    expect(chunk.heightmaps.oceanFloor).toEqual(ocean);
    expect(chunk.surface).toEqual(surface);
    expect(chunk.motionBlocking).toEqual(motion);
    expect(chunk.oceanFloor).toEqual(ocean);
  });

  it("生物群系 3D→2D 查询覆盖全坐标", () => {
    const chunk = new ChunkColumn(0, 0);
    expect(chunk.biomes).toBeInstanceOf(Uint8Array);
    expect(chunk.biomes.length).toBe(1536);
    expect(chunk.byteSize).toBe(1536);
    for (let y = WORLD_MIN_Y; y < WORLD_MAX_Y; y += 4) {
      expect(chunk.setBiome(0, y, 0, (y + 64) & 0xff)).toBe(true);
    }
    expect(chunk.getBiome(0, 0, 0)).toBe(64);
    expect(chunk.getBiome2D(0, 0)).toBeGreaterThanOrEqual(0);
    let samples = 0;
    for (let section = 0; section < 24; section++) {
      for (let by = 0; by < 4; by++) {
        for (let bz = 0; bz < 4; bz++) {
          for (let bx = 0; bx < 4; bx++) {
            const y = WORLD_MIN_Y + section * 16 + by * 4;
            const biome = chunk.getBiome(bx * 4, y, bz * 4);
            expect(typeof biome).toBe("number");
            expect(biome).toBeGreaterThanOrEqual(0);
            expect(biome).toBeLessThanOrEqual(255);
            samples++;
          }
        }
      }
    }
    expect(samples).toBe(1536);
    expect(chunk.getBiome(0, -64, 0)).toBe(0);
    expect(chunk.getBiome(15, 319, 15)).toBeGreaterThanOrEqual(0);
    chunk.setBlockState(0, 0, 0, blocks.defaultState("stone"));
    expect(chunk.byteSize).toBe(1536 + chunk.sections[4]!.byteSize);
  });

  it("15 群系常量齐全且固定种子海洋占比合理", () => {
    expect(Object.values(BIOME)).toHaveLength(15);
    expect(new Set(Object.values(BIOME)).size).toBe(15);
    expect(BIOMES).toHaveLength(15);
    const names = new Set(BIOMES.map((b) => b.name));
    expect(names.size).toBe(15);
    expect(names.has("ocean")).toBe(true);
    expect(names.has("river")).toBe(true);
    const source = new BiomeSource(12345);
    const counts = new Array<number>(15).fill(0);
    for (let z = 0; z < 64; z++) {
      for (let x = 0; x < 64; x++) counts[source.biomeAt(x, z)]!++;
    }
    const ocean = (counts[BIOME.OCEAN]! + counts[BIOME.DEEP_OCEAN]!) / 4096;
    expect(ocean).toBeGreaterThanOrEqual(0.1);
    expect(ocean).toBeLessThanOrEqual(0.7);
    const landBiomes = BIOMES.filter(
      (b) => b.id !== BIOME.OCEAN && b.id !== BIOME.DEEP_OCEAN && counts[b.id]! > 0,
    );
    expect(landBiomes.length).toBeGreaterThanOrEqual(3);
    expect(SEA_LEVEL).toBe(63);
  });
});
