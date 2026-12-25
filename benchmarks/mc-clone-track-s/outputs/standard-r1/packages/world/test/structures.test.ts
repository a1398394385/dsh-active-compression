import { describe, expect, it } from "vitest";
import { blocks, CHUNK_SIZE } from "@mc/core";
import { floorDiv, floorMod } from "@mc/math";
import {
  BIOME,
  ChunkColumn,
  STRUCTURE_PROVIDERS,
  applyStructureBlocksToChunk,
  canPlaceStructure,
  getStructureProvider,
  type StructureBlock,
  type TerrainHeight,
} from "@mc/world";

const SEEDS = [777, 12345, 2024, 99];
const LAND_TYPES = ["watchtower", "mineshaft", "stronghold", "desert_temple", "jungle_temple"];
const OCEAN_TYPES = [
  "monument",
  "shipwreck",
  "ocean_ruins",
  "buried_treasure",
  "fossil",
  "amethyst_geode",
];
const flatTerrain: TerrainHeight = () => 64;

function countBlock(blocksList: readonly StructureBlock[], name: string): number {
  return blocksList.filter((b) => b.block === name).length;
}

function placeInCenterChunk(
  provider: ReturnType<typeof getStructureProvider>,
  start: ReturnType<ReturnType<typeof getStructureProvider>["starts"]>[number],
): number {
  const blocksList = provider.buildBlocks(start, flatTerrain);
  const cx = floorDiv(start.anchorX, CHUNK_SIZE);
  const cz = floorDiv(start.anchorZ, CHUNK_SIZE);
  const chunk = new ChunkColumn(cx, cz);
  return applyStructureBlocksToChunk(chunk, blocksList);
}

describe("P2-013 陆上结构内容", () => {
  it("导出结构 provider 完整且 type 唯一（陆上 5 类齐全）", () => {
    const types = STRUCTURE_PROVIDERS.map((p) => p.type);
    expect(new Set(types).size).toBe(types.length);
    expect(STRUCTURE_PROVIDERS).toHaveLength(11);
    for (const type of [...LAND_TYPES, ...OCEAN_TYPES]) {
      expect(types).toContain(type);
      expect(() => getStructureProvider(type)).not.toThrow();
    }
  });

  it("4 个种子 rx/rz∈[-3,3] 内每种结构 ≥1 个起始点", () => {
    for (const seed of SEEDS) {
      for (const provider of STRUCTURE_PROVIDERS) {
        let count = 0;
        for (let rz = -3; rz <= 3; rz++) {
          for (let rx = -3; rx <= 3; rx++) {
            const starts = provider.starts(seed, rx, rz, flatTerrain);
            expect(starts.length).toBeGreaterThanOrEqual(1);
            count += starts.length;
          }
        }
        expect(count).toBeGreaterThanOrEqual(1);
      }
    }
  });

  it("同一 (seed,type,rx,rz) 两次 starts 全等", () => {
    for (const seed of SEEDS) {
      for (const provider of STRUCTURE_PROVIDERS) {
        for (let rz = -1; rz <= 1; rz++) {
          for (let rx = -1; rx <= 1; rx++) {
            expect(provider.starts(seed, rx, rz, flatTerrain)).toEqual(
              provider.starts(seed, rx, rz, flatTerrain),
            );
          }
        }
      }
    }
  });

  it("每个真实起始点均可放置且中心区块写入方块", () => {
    let placements = 0;
    for (const seed of SEEDS) {
      for (const type of LAND_TYPES) {
        const provider = getStructureProvider(type);
        for (let rz = -3; rz <= 3; rz++) {
          for (let rx = -3; rx <= 3; rx++) {
            for (const start of provider.starts(seed, rx, rz, flatTerrain)) {
              expect(placeInCenterChunk(provider, start)).toBeGreaterThan(0);
              placements++;
            }
          }
        }
      }
    }
    expect(placements).toBe(4 * 5 * 49);
  }, 30000);

  it("越界 start(200,200) 写入目标区块 0 方块", () => {
    for (const type of LAND_TYPES) {
      const provider = getStructureProvider(type);
      const farStart = provider.starts(777, 200, 200, flatTerrain)[0]!;
      const farBlocks = provider.buildBlocks(farStart, flatTerrain);
      expect(farBlocks.length).toBeGreaterThan(0);
      const chunk = new ChunkColumn(0, 0);
      expect(applyStructureBlocksToChunk(chunk, farBlocks)).toBe(0);
      for (const block of farBlocks) {
        const state = chunk.getBlockState(
          floorMod(block.x, CHUNK_SIZE),
          block.y,
          floorMod(block.z, CHUNK_SIZE),
        );
        expect(state).toBe(0);
      }
    }
  });

  it("废弃矿井含铁轨且铁轨方块已注册", () => {
    expect(blocks.require("rail").name).toBe("rail");
    for (const seed of SEEDS) {
      const provider = getStructureProvider("mineshaft");
      const start = provider.starts(seed, 0, 0, flatTerrain)[0]!;
      const blocksList = provider.buildBlocks(start, flatTerrain);
      expect(countBlock(blocksList, "rail")).toBeGreaterThan(0);
    }
  });

  it("沙漠神殿含宝箱与火把", () => {
    for (const seed of SEEDS) {
      const provider = getStructureProvider("desert_temple");
      const start = provider.starts(seed, 1, -1, flatTerrain)[0]!;
      const blocksList = provider.buildBlocks(start, flatTerrain);
      expect(countBlock(blocksList, "chest")).toBeGreaterThan(0);
      expect(countBlock(blocksList, "torch")).toBeGreaterThan(0);
    }
  });

  it("丛林神庙含宝箱与火把", () => {
    for (const seed of SEEDS) {
      const provider = getStructureProvider("jungle_temple");
      const start = provider.starts(seed, -1, 1, flatTerrain)[0]!;
      const blocksList = provider.buildBlocks(start, flatTerrain);
      expect(countBlock(blocksList, "chest")).toBeGreaterThan(0);
      expect(countBlock(blocksList, "torch")).toBeGreaterThan(0);
    }
  });

  it("要塞位于 y=20..40 且含标志方块", () => {
    for (const seed of SEEDS) {
      const provider = getStructureProvider("stronghold");
      for (let rz = -2; rz <= 2; rz++) {
        for (let rx = -2; rx <= 2; rx++) {
          const start = provider.starts(seed, rx, rz, flatTerrain)[0]!;
          const blocksList = provider.buildBlocks(start, flatTerrain);
          const solid = blocksList.filter((b) => b.block !== "air");
          expect(solid.length).toBeGreaterThan(0);
          expect(solid.every((b) => b.y >= 20 && b.y <= 40)).toBe(true);
          expect(countBlock(blocksList, "chest")).toBeGreaterThan(0);
          expect(countBlock(blocksList, "torch")).toBeGreaterThan(0);
        }
      }
    }
  });

  it("陆上结构群系引用规则正确", () => {
    expect(canPlaceStructure("desert_temple", BIOME.DESERT)).toBe(true);
    expect(canPlaceStructure("desert_temple", BIOME.PLAINS)).toBe(false);
    expect(canPlaceStructure("jungle_temple", BIOME.JUNGLE)).toBe(true);
    expect(canPlaceStructure("jungle_temple", BIOME.DESERT)).toBe(false);
    expect(canPlaceStructure("mineshaft", BIOME.PLAINS)).toBe(true);
    expect(canPlaceStructure("stronghold", BIOME.FOREST)).toBe(true);
    expect(canPlaceStructure("mineshaft", BIOME.OCEAN)).toBe(false);
  });

  it("真实生成器区域可取得全部陆上结构 start 与方块", () => {
    const providerTypes = new Set(STRUCTURE_PROVIDERS.map((p) => p.type));
    expect(LAND_TYPES.every((t) => providerTypes.has(t))).toBe(true);
    for (const seed of SEEDS) {
      for (const type of LAND_TYPES) {
        const provider = getStructureProvider(type);
        const start = provider.starts(seed, 0, 0, flatTerrain)[0]!;
        expect(placeInCenterChunk(provider, start)).toBeGreaterThan(0);
      }
    }
  });
});

