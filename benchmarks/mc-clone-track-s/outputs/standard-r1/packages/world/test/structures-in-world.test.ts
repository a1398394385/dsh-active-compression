import { beforeAll, describe, expect, it } from "vitest";
import { blockOf, CHUNK_SIZE } from "@mc/core";
import { floorDiv, floorMod } from "@mc/math";
import {
  WorldGenerator,
  type StructureBlock,
  type StructureStart,
} from "@mc/world";

const SEEDS = [777, 12345, 2024, 99];
const ALL_TYPES = [
  "watchtower",
  "mineshaft",
  "stronghold",
  "desert_temple",
  "jungle_temple",
  "monument",
  "shipwreck",
  "ocean_ruins",
  "buried_treasure",
  "fossil",
  "amethyst_geode",
];
const OCEAN_TYPES = [
  "monument",
  "shipwreck",
  "ocean_ruins",
  "buried_treasure",
  "fossil",
  "amethyst_geode",
];
const UNDERWATER_TYPES = ["monument", "shipwreck", "ocean_ruins", "buried_treasure"];

interface Entry {
  type: string;
  start: StructureStart;
  blocks: StructureBlock[];
}

interface SeedWorldData {
  seed: number;
  generator: WorldGenerator;
  entries: Entry[];
  chunks: Map<string, ReturnType<WorldGenerator["generateChunk"]>>;
  placementCounts: Record<string, number>;
}

const worldData: SeedWorldData[] = [];

beforeAll(() => {
  for (const seed of SEEDS) {
    const generator = new WorldGenerator(seed, {
      caves: false,
      canyons: false,
      ores: false,
      features: false,
      structures: true,
    });
    const entries = generator.getStructuresForRegionWithBlocks(0, 0);
    const chunkKeys = new Set<string>();
    for (const entry of entries) {
      for (const block of entry.blocks) {
        chunkKeys.add(`${floorDiv(block.x, CHUNK_SIZE)},${floorDiv(block.z, CHUNK_SIZE)}`);
      }
    }
    const chunks = new Map<string, ReturnType<WorldGenerator["generateChunk"]>>();
    const placementCounts: Record<string, number> = {};
    for (const key of chunkKeys) {
      const [cxs, czs] = key.split(",");
      const chunk = generator.generateChunk(Number(cxs), Number(czs));
      chunks.set(key, chunk);
      for (const [type, count] of Object.entries(generator.lastStructureStats.placements)) {
        placementCounts[type] = (placementCounts[type] ?? 0) + count;
      }
    }
    worldData.push({ seed, generator, entries, chunks, placementCounts });
  }
}, 60000);

function actualBlock(
  data: SeedWorldData,
  x: number,
  y: number,
  z: number,
): string {
  const key = `${floorDiv(x, CHUNK_SIZE)},${floorDiv(z, CHUNK_SIZE)}`;
  const chunk = data.chunks.get(key);
  if (!chunk) return "air";
  const state = chunk.getBlockState(floorMod(x, CHUNK_SIZE), y, floorMod(z, CHUNK_SIZE));
  return state === 0 ? "air" : blockOf(state).name;
}

describe("P2-013/P2-014 结构接入世界生成", () => {
  it("4 个种子 ±256 格内全部结构类型放置数 > 0", () => {
    for (const data of worldData) {
      const types = new Set(data.entries.map((entry) => entry.type));
      for (const type of ALL_TYPES) {
        expect(types.has(type)).toBe(true);
        expect(data.placementCounts[type] ?? 0).toBeGreaterThan(0);
      }
      for (const entry of data.entries) {
        expect(Math.abs(entry.start.anchorX)).toBeLessThanOrEqual(256);
        expect(Math.abs(entry.start.anchorZ)).toBeLessThanOrEqual(256);
        const nonAir = entry.blocks.filter((b) => b.block !== "air");
        let observed = 0;
        for (const block of nonAir) {
          if (actualBlock(data, block.x, block.y, block.z) === block.block) observed++;
        }
        expect(observed).toBeGreaterThan(0);
      }
    }
  }, 30000);

  it("标志性方块：矿井铁轨、神殿宝箱/火把、要塞 y=20..40", () => {
    for (const data of worldData) {
      let rails = 0;
      let templeChests = 0;
      let templeTorches = 0;
      let strongholdBlocks = 0;
      for (const entry of data.entries) {
        if (entry.type === "mineshaft") {
          for (const block of entry.blocks) {
            if (block.block === "rail" && actualBlock(data, block.x, block.y, block.z) === "rail") {
              rails++;
            }
          }
        }
        if (entry.type === "desert_temple" || entry.type === "jungle_temple") {
          for (const block of entry.blocks) {
            const actual = actualBlock(data, block.x, block.y, block.z);
            if (block.block === "chest" && actual === "chest") templeChests++;
            if (block.block === "torch" && actual === "torch") templeTorches++;
          }
        }
        if (entry.type === "stronghold") {
          for (const block of entry.blocks) {
            if (block.block === "air") continue;
            if (block.y >= 20 && block.y <= 40) {
              if (actualBlock(data, block.x, block.y, block.z) === block.block) {
                strongholdBlocks++;
              }
            } else {
              throw new Error(`要塞方块越界 y=${block.y}`);
            }
          }
        }
      }
      expect(rails).toBeGreaterThan(0);
      expect(templeChests).toBeGreaterThan(0);
      expect(templeTorches).toBeGreaterThan(0);
      expect(strongholdBlocks).toBeGreaterThan(0);
    }
  }, 30000);

  it("海洋 6 类接入生成器 ±256 格内全部出现且水下结构无残水", () => {
    for (const data of worldData) {
      const types = new Set(data.entries.map((entry) => entry.type));
      for (const type of OCEAN_TYPES) {
        expect(types.has(type)).toBe(true);
        expect(data.placementCounts[type] ?? 0).toBeGreaterThan(0);
      }
      for (const entry of data.entries) {
        const nonAir = entry.blocks.filter((b) => b.block !== "air");
        let observed = 0;
        for (const block of nonAir) {
          if (actualBlock(data, block.x, block.y, block.z) === block.block) observed++;
        }
        expect(observed).toBeGreaterThan(0);
        if (UNDERWATER_TYPES.includes(entry.type)) {
          const minX = Math.min(...nonAir.map((b) => b.x));
          const maxX = Math.max(...nonAir.map((b) => b.x));
          const minY = Math.min(...nonAir.map((b) => b.y));
          const maxY = Math.max(...nonAir.map((b) => b.y));
          const minZ = Math.min(...nonAir.map((b) => b.z));
          const maxZ = Math.max(...nonAir.map((b) => b.z));
          let water = 0;
          for (let y = minY; y <= maxY; y++) {
            for (let z = minZ; z <= maxZ; z++) {
              for (let x = minX; x <= maxX; x++) {
                if (actualBlock(data, x, y, z) === "water") water++;
              }
            }
          }
          expect(water).toBe(0);
        }
      }
    }
  }, 30000);
});
