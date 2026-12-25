import { describe, expect, it } from "vitest";
import { blockOf, blocks, CHUNK_SIZE, SEA_LEVEL } from "@mc/core";
import { floorDiv, floorMod } from "@mc/math";
import {
  ChunkColumn,
  STRUCTURE_PROVIDERS,
  applyStructureBlocksToChunk,
  getStructureProvider,
  type StructureBlock,
  type StructureStart,
  type TerrainHeight,
} from "@mc/world";

const SEEDS = [777, 12345, 2024, 99];
const OCEAN_TYPES = [
  "monument",
  "shipwreck",
  "ocean_ruins",
  "buried_treasure",
  "fossil",
  "amethyst_geode",
];
const UNDERWATER_TYPES = ["monument", "shipwreck", "ocean_ruins", "buried_treasure"];
const NEW_BLOCKS = [
  "prismarine",
  "prismarine_bricks",
  "sea_lantern",
  "bone_block",
  "amethyst_block",
  "budding_amethyst",
  "calcite",
  "smooth_basalt",
];
const flatTerrain: TerrainHeight = () => SEA_LEVEL;

interface PlacementCheck {
  start: StructureStart;
  blocksList: StructureBlock[];
  waterInside: number;
  nonAir: number;
  applied: number;
}

function placeUnderwater(
  type: string,
  seed: number,
  rx: number,
  rz: number,
): PlacementCheck {
  const provider = getStructureProvider(type);
  const start = provider.starts(seed, rx, rz, flatTerrain)[0]!;
  const blocksList = provider.buildBlocks(start, flatTerrain);
  const cx = floorDiv(start.anchorX, CHUNK_SIZE);
  const cz = floorDiv(start.anchorZ, CHUNK_SIZE);
  const chunk = new ChunkColumn(cx, cz);
  const waterState = blocks.defaultState("water");
  const solid = blocksList.filter((b) => b.block !== "air");
  const minX = Math.min(...solid.map((b) => b.x));
  const maxX = Math.max(...solid.map((b) => b.x));
  const minY = Math.min(...solid.map((b) => b.y));
  const maxY = Math.max(...solid.map((b) => b.y));
  const minZ = Math.min(...solid.map((b) => b.z));
  const maxZ = Math.max(...solid.map((b) => b.z));
  for (let y = minY; y <= maxY; y++) {
    for (let z = minZ; z <= maxZ; z++) {
      for (let x = minX; x <= maxX; x++) {
        chunk.setBlockStateRaw(floorMod(x, CHUNK_SIZE), y, floorMod(z, CHUNK_SIZE), waterState);
      }
    }
  }
  const applied = applyStructureBlocksToChunk(chunk, blocksList);
  let waterInside = 0;
  for (let y = minY; y <= maxY; y++) {
    for (let z = minZ; z <= maxZ; z++) {
      for (let x = minX; x <= maxX; x++) {
        const state = chunk.getBlockState(floorMod(x, CHUNK_SIZE), y, floorMod(z, CHUNK_SIZE));
        if (state !== 0 && blockOf(state).name === "water") waterInside++;
      }
    }
  }
  return {
    start,
    blocksList,
    waterInside,
    nonAir: solid.length,
    applied,
  };
}

function sampleChecks(type: string, count = 5): PlacementCheck[] {
  const results: PlacementCheck[] = [];
  for (let i = 0; i < count; i++) {
    results.push(placeUnderwater(type, SEEDS[i % SEEDS.length]!, i - 2, (i % 3) - 1));
  }
  return results;
}

function namesOf(blocksList: readonly StructureBlock[]): Set<string> {
  return new Set(blocksList.filter((b) => b.block !== "air").map((b) => b.block));
}

describe("P2-014 海洋结构内容", () => {
  it("导出全部 6 个海洋 provider，且新增方块已注册", () => {
    const types = STRUCTURE_PROVIDERS.map((p) => p.type);
    expect(new Set(types).size).toBe(types.length);
    for (const type of OCEAN_TYPES) {
      expect(types).toContain(type);
    }
    for (const name of NEW_BLOCKS) {
      expect(blocks.require(name).name).toBe(name);
    }
    const monumentNames = namesOf(
      getStructureProvider("monument").buildBlocks(
        getStructureProvider("monument").starts(777, 0, 0, flatTerrain)[0]!,
        flatTerrain,
      ),
    );
    for (const name of ["prismarine", "prismarine_bricks", "sea_lantern"]) {
      expect(monumentNames.has(name)).toBe(true);
    }
    const fossilNames = namesOf(
      getStructureProvider("fossil").buildBlocks(
        getStructureProvider("fossil").starts(777, 0, 0, flatTerrain)[0]!,
        flatTerrain,
      ),
    );
    expect(fossilNames.has("bone_block")).toBe(true);
    const geodeNames = namesOf(
      getStructureProvider("amethyst_geode").buildBlocks(
        getStructureProvider("amethyst_geode").starts(777, 0, 0, flatTerrain)[0]!,
        flatTerrain,
      ),
    );
    for (const name of ["amethyst_block", "budding_amethyst", "calcite", "smooth_basalt"]) {
      expect(geodeNames.has(name)).toBe(true);
    }
  });

  it("水下 place：每种结构写入 >50 方块，包围盒内无残留水（4 类 ×5 处）", () => {
    let sampled = 0;
    for (const type of UNDERWATER_TYPES) {
      for (const check of sampleChecks(type, 5)) {
        expect(check.nonAir).toBeGreaterThan(50);
        expect(check.applied).toBeGreaterThan(50);
        expect(check.waterInside).toBe(0);
        sampled++;
      }
    }
    expect(sampled).toBe(20);
  });

  it("海底神殿水下放置无残水且使用三件套", () => {
    for (const check of sampleChecks("monument", 5)) {
      expect(check.nonAir).toBeGreaterThan(50);
      expect(check.waterInside).toBe(0);
      const names = namesOf(check.blocksList);
      expect(names.has("prismarine")).toBe(true);
      expect(names.has("prismarine_bricks")).toBe(true);
      expect(names.has("sea_lantern")).toBe(true);
    }
  });

  it("沉船内部保留 2 个箱子位置且水下无残水", () => {
    for (const check of sampleChecks("shipwreck", 5)) {
      expect(check.nonAir).toBeGreaterThan(50);
      expect(check.waterInside).toBe(0);
      const chests = check.blocksList.filter((b) => b.block === "chest");
      expect(chests).toHaveLength(2);
      const solid = check.blocksList.filter((b) => b.block !== "air");
      const minX = Math.min(...solid.map((b) => b.x));
      const maxX = Math.max(...solid.map((b) => b.x));
      const minY = Math.min(...solid.map((b) => b.y));
      const maxY = Math.max(...solid.map((b) => b.y));
      const minZ = Math.min(...solid.map((b) => b.z));
      const maxZ = Math.max(...solid.map((b) => b.z));
      for (const chest of chests) {
        expect(chest.x).toBeGreaterThan(minX);
        expect(chest.x).toBeLessThan(maxX);
        expect(chest.y).toBeGreaterThan(minY);
        expect(chest.y).toBeLessThan(maxY);
        expect(chest.z).toBeGreaterThan(minZ);
        expect(chest.z).toBeLessThan(maxZ);
      }
    }
  });

  it("海底废墟水下放置写入 >50 方块且无残水", () => {
    for (const check of sampleChecks("ocean_ruins", 5)) {
      expect(check.nonAir).toBeGreaterThan(50);
      expect(check.waterInside).toBe(0);
    }
  });

  it("埋藏宝藏位于地表下约 4 格且包围盒无残水", () => {
    for (const check of sampleChecks("buried_treasure", 5)) {
      expect(check.nonAir).toBeGreaterThan(50);
      expect(check.waterInside).toBe(0);
      const chests = check.blocksList.filter((b) => b.block === "chest");
      expect(chests.length).toBeGreaterThanOrEqual(1);
      const chest = chests[0]!;
      const terrainY = flatTerrain(chest.x, chest.z);
      expect(terrainY - chest.y).toBe(4);
      expect(check.start.anchorY - chest.y).toBe(4);
    }
  });

  it("化石与紫晶洞放置方块并使用新增方块", () => {
    for (const type of ["fossil", "amethyst_geode"]) {
      const provider = getStructureProvider(type);
      const start = provider.starts(777, 0, 0, flatTerrain)[0]!;
      const blocksList = provider.buildBlocks(start, flatTerrain);
      const names = namesOf(blocksList);
      expect(names.size).toBeGreaterThan(0);
      expect(blocksList.filter((b) => b.block !== "air").length).toBeGreaterThan(50);
      if (type === "fossil") expect(names.has("bone_block")).toBe(true);
      else {
        expect(names.has("amethyst_block")).toBe(true);
        expect(names.has("budding_amethyst")).toBe(true);
        expect(names.has("calcite")).toBe(true);
        expect(names.has("smooth_basalt")).toBe(true);
      }
    }
  });

  it("4 个种子 rx/rz∈[-3,3] 内每种海洋结构 ≥1 次 starts", () => {
    for (const seed of SEEDS) {
      for (const type of OCEAN_TYPES) {
        const provider = getStructureProvider(type);
        let count = 0;
        for (let rz = -3; rz <= 3; rz++) {
          for (let rx = -3; rx <= 3; rx++) {
            count += provider.starts(seed, rx, rz, flatTerrain).length;
          }
        }
        expect(count).toBeGreaterThanOrEqual(1);
      }
    }
  });

  it("同一 (seed,type,rx,rz) 两次 starts 全等", () => {
    for (const seed of SEEDS) {
      for (const type of OCEAN_TYPES) {
        const provider = getStructureProvider(type);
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
});

