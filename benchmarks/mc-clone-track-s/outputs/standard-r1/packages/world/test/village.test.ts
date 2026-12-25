import { describe, expect, it } from "vitest";
import { blocks, CHUNK_SIZE } from "@mc/core";
import { floorDiv, floorMod } from "@mc/math";
import {
  BIOME,
  ChunkColumn,
  applyStructureBlocksToChunk,
  isVillageBiome,
  placeVillageStart,
  verifyChunkAgainstReference,
  type TerrainHeight,
} from "@mc/world";

const SEED = 12345;

const slopeTerrain: TerrainHeight = (x, z) => 62 + Math.floor(x / 4) + Math.floor(z / 5);

function namesIn(blocksList: ReturnType<typeof placeVillageStart>["blocks"]): Set<string> {
  return new Set(blocksList.filter((b) => b.block !== "air").map((b) => b.block));
}

describe("P2-012 村庄结构", () => {
  it("2 个群系变体材料与 isVillageBiome 仅放行 PLAINS/SAVANNA/DESERT", () => {
    expect(isVillageBiome(BIOME.PLAINS)).toBe(true);
    expect(isVillageBiome(BIOME.SAVANNA)).toBe(true);
    expect(isVillageBiome(BIOME.DESERT)).toBe(true);
    expect(isVillageBiome(BIOME.FOREST)).toBe(false);
    expect(isVillageBiome(BIOME.BIRCH_FOREST)).toBe(false);
    expect(isVillageBiome(BIOME.TAIGA)).toBe(false);
    expect(isVillageBiome(BIOME.OCEAN)).toBe(false);
    expect(isVillageBiome(BIOME.JUNGLE)).toBe(false);
    const plains = placeVillageStart(SEED, 8, 8, BIOME.PLAINS, slopeTerrain);
    expect(plains.variant).toBe("plains");
    const plainsNames = namesIn(plains.blocks);
    for (const name of ["oak_planks", "cobblestone", "glass", "torch", "oak_door"]) {
      expect(plainsNames.has(name)).toBe(true);
    }
    const savanna = placeVillageStart(SEED, 8, 8, BIOME.SAVANNA, slopeTerrain);
    expect(savanna.variant).toBe("plains");
    const desert = placeVillageStart(SEED, 8, 8, BIOME.DESERT, slopeTerrain);
    expect(desert.variant).toBe("desert");
    const desertNames = namesIn(desert.blocks);
    for (const name of [
      "sandstone",
      "smooth_sandstone",
      "chiseled_sandstone",
      "glass",
      "torch",
      "oak_door",
    ]) {
      expect(desertNames.has(name)).toBe(true);
    }
    expect(desertNames.has("oak_planks")).toBe(false);
  });

  it("房屋 3..5 栋含墙窗门顶火把、地基固定 2 层圆石且悬空房屋数 = 0", () => {
    for (const seed of [1, 2, 3, 12345]) {
      const village = placeVillageStart(seed, 8, 8, BIOME.PLAINS, slopeTerrain);
      expect(village.buildings.length).toBeGreaterThanOrEqual(3);
      expect(village.buildings.length).toBeLessThanOrEqual(5);
      const map = new Map<string, string>();
      for (const b of village.blocks) map.set(`${b.x},${b.y},${b.z}`, b.block);
      const at = (x: number, y: number, z: number): string => map.get(`${x},${y},${z}`) ?? "air";
      for (const building of village.buildings) {
        const x0 = building.x - 2;
        const z0 = building.z - 2;
        let suspended = 0;
        for (let ox = 0; ox < 5; ox++) {
          for (let oz = 0; oz < 5; oz++) {
            const wx = x0 + ox;
            const wz = z0 + oz;
            expect(at(wx, building.floorY - 2, wz)).toBe("cobblestone");
            expect(at(wx, building.floorY - 1, wz)).toBe("cobblestone");
            const below = at(wx, building.floorY - 3, wz);
            if (below === "air" && slopeTerrain(wx, wz) < building.floorY - 3) suspended++;
          }
        }
        expect(suspended).toBe(0);
        const footprintNames = new Set<string>();
        for (let ox = 0; ox < 5; ox++) {
          for (let oz = 0; oz < 5; oz++) {
            for (let dy = 0; dy <= 6; dy++) {
              footprintNames.add(at(x0 + ox, building.floorY - 2 + dy, z0 + oz));
            }
          }
        }
        const wallNames = new Set([
          "oak_planks",
          "cobblestone",
          "sandstone",
          "smooth_sandstone",
          "chiseled_sandstone",
        ]);
        expect([...footprintNames].some((n) => wallNames.has(n))).toBe(true);
        expect(footprintNames.has("glass")).toBe(true);
        expect(footprintNames.has("oak_door")).toBe(true);
        expect(footprintNames.has("torch")).toBe(true);
        let roofCount = 0;
        for (let ox = 0; ox < 5; ox++) {
          for (let oz = 0; oz < 5; oz++) {
            if (at(x0 + ox, building.floorY + 4, z0 + oz) !== "air") roofCount++;
          }
        }
        expect(roofCount).toBe(25);
      }
      for (let i = 0; i < village.buildings.length; i++) {
        for (let j = i + 1; j < village.buildings.length; j++) {
          const a = village.buildings[i]!;
          const b = village.buildings[j]!;
          const overlap =
            Math.abs(a.x - b.x) < 5 && Math.abs(a.z - b.z) < 5;
          expect(overlap).toBe(false);
        }
      }
      expect(village.blocks.some((b) => b.block === "dirt_path")).toBe(true);
    }
  });

  it("村庄分块放置与不裁切参考逐格一致（裂缝=0/缺失=0）", () => {
    const village = placeVillageStart(SEED, 8, 8, BIOME.DESERT, slopeTerrain);
    const chunkKeys = new Set<string>();
    for (const block of village.blocks) {
      chunkKeys.add(`${floorDiv(block.x, CHUNK_SIZE)},${floorDiv(block.z, CHUNK_SIZE)}`);
    }
    let diffs = 0;
    let checked = 0;
    const stateCache = new Map<string, number>();
    for (const key of chunkKeys) {
      const [cxs, czs] = key.split(",");
      const chunk = new ChunkColumn(Number(cxs), Number(czs));
      applyStructureBlocksToChunk(chunk, village.blocks, stateCache);
      const result = verifyChunkAgainstReference(village.blocks, chunk);
      diffs += result.diffs;
      checked += result.checked;
    }
    expect(chunkKeys.size).toBeGreaterThan(1);
    expect(checked).toBeGreaterThan(0);
    expect(diffs).toBe(0);
    expect(blocks.require("chiseled_sandstone").name).toBe("chiseled_sandstone");
  });
});
