import { describe, expect, it } from "vitest";
import { blockOf, blocks, CHUNK_SIZE, WORLD_MIN_Y } from "@mc/core";
import { floorDiv, floorMod } from "@mc/math";
import {
  BIOME,
  ChunkColumn,
  STRUCTURE_PROVIDERS,
  WorldGenerator,
  applyStructureBlocksToChunk,
  canPlaceStructure,
  countSupportMissing,
  getStructureProvider,
  piecesOverlap,
  placeVillageStart,
  verifyChunkAgainstReference,
  type TerrainHeight,
} from "@mc/world";

const SEED = 12345;
const flatTerrain: TerrainHeight = () => 64;

function slopeTerrain(x: number, z: number): number {
  return 40 + Math.floor(x / 2) + Math.floor(z / 3);
}

function applyAndVerify(
  blocksList: ReturnType<ReturnType<typeof getStructureProvider>["buildBlocks"]>,
  terrainHeight: TerrainHeight,
): { chunks: number; diffs: number; checked: number; missing: number } {
  const chunkKeys = new Set<string>();
  for (const block of blocksList) {
    chunkKeys.add(`${floorDiv(block.x, CHUNK_SIZE)},${floorDiv(block.z, CHUNK_SIZE)}`);
  }
  let diffs = 0;
  let checked = 0;
  for (const key of chunkKeys) {
    const [cxs, czs] = key.split(",");
    const cx = Number(cxs);
    const cz = Number(czs);
    const chunk = new ChunkColumn(cx, cz);
    applyStructureBlocksToChunk(chunk, blocksList);
    const result = verifyChunkAgainstReference(blocksList, chunk);
    diffs += result.diffs;
    checked += result.checked;
  }
  const missing = countSupportMissing(blocksList, terrainHeight);
  return { chunks: chunkKeys.size, diffs, checked, missing };
}

describe("P2-011 结构框架", () => {
  it("11 个结构 provider 分块放置与不裁切参考逐格一致（diffs=0）", () => {
    expect(STRUCTURE_PROVIDERS).toHaveLength(11);
    const types = new Set(STRUCTURE_PROVIDERS.map((p) => p.type));
    expect(types.size).toBe(11);
    const expectedTypes = [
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
    for (const type of expectedTypes) expect(types.has(type)).toBe(true);
    let totalBlocks = 0;
    for (const provider of STRUCTURE_PROVIDERS) {
      const start = provider.starts(SEED, 0, 0, slopeTerrain)[0]!;
      expect(start).toBeDefined();
      const blocksList = provider.buildBlocks(start, slopeTerrain);
      expect(blocksList.length).toBeGreaterThan(0);
      totalBlocks += blocksList.length;
      const result = applyAndVerify(blocksList, slopeTerrain);
      expect(result.checked).toBeGreaterThan(0);
      expect(result.diffs).toBe(0);
      expect(result.missing).toBe(0);
    }
    expect(totalBlocks).toBeGreaterThan(0);
  });

  it("村庄分块放置与不裁切参考逐格一致（裂缝=0/缺失=0）", () => {
    const village = placeVillageStart(SEED, 8, 8, BIOME.PLAINS, slopeTerrain);
    const result = applyAndVerify(village.blocks, slopeTerrain);
    expect(result.chunks).toBeGreaterThan(1);
    expect(result.checked).toBeGreaterThan(0);
    expect(result.diffs).toBe(0);
    expect(result.missing).toBe(0);
  });

  it("拼图布局 4..7 块、互不重叠、跨区块且同 start 两次一致", () => {
    const provider = getStructureProvider("watchtower");
    const startA = provider.starts(SEED, 0, 0, flatTerrain)[0]!;
    const startB = provider.starts(SEED, 0, 0, flatTerrain)[0]!;
    expect(startA.pieces.length).toBeGreaterThanOrEqual(4);
    expect(startA.pieces.length).toBeLessThanOrEqual(7);
    for (let i = 0; i < startA.pieces.length; i++) {
      for (let j = i + 1; j < startA.pieces.length; j++) {
        expect(piecesOverlap(startA.pieces[i]!, startA.pieces[j]!)).toBe(false);
      }
    }
    const chunkCols = new Set<number>();
    const chunkRows = new Set<number>();
    for (const piece of startA.pieces) {
      for (const x of [piece.x, piece.x + piece.width - 1]) chunkCols.add(floorDiv(x, CHUNK_SIZE));
      for (const z of [piece.z, piece.z + piece.depth - 1]) chunkRows.add(floorDiv(z, CHUNK_SIZE));
    }
    expect(chunkCols.size).toBeGreaterThan(1);
    expect(
      JSON.stringify(startA.pieces.map((p) => [p.id, p.x, p.y, p.z, p.width, p.height, p.depth])),
    ).toBe(
      JSON.stringify(startB.pieces.map((p) => [p.id, p.x, p.y, p.z, p.width, p.height, p.depth])),
    );
    expect(startA.anchorX).toBe(startB.anchorX);
  });

  it("结构引用：海洋群系不放行哨塔、陆地群系放行", () => {
    expect(canPlaceStructure("watchtower", BIOME.OCEAN)).toBe(false);
    expect(canPlaceStructure("watchtower", BIOME.DEEP_OCEAN)).toBe(false);
    expect(canPlaceStructure("watchtower", BIOME.PLAINS)).toBe(true);
    expect(canPlaceStructure("watchtower", BIOME.FOREST)).toBe(true);
    expect(canPlaceStructure("watchtower", BIOME.MOUNTAINS)).toBe(true);
  });

  it("斜坡地形 placeLayout 悬空支撑缺失 = 0", () => {
    for (const provider of STRUCTURE_PROVIDERS) {
      const start = provider.starts(SEED, 0, 0, slopeTerrain)[0]!;
      const blocksList = provider.buildBlocks(start, slopeTerrain);
      expect(countSupportMissing(blocksList, slopeTerrain)).toBe(0);
    }
    const village = placeVillageStart(SEED, 8, 8, BIOME.PLAINS, slopeTerrain);
    expect(countSupportMissing(village.blocks, slopeTerrain)).toBe(0);
  });

  it("真实 WorldGenerator 4 个边界样本裂缝与支撑缺失合计 = 0", () => {
    const gen = new WorldGenerator(777, {
      caves: false,
      canyons: false,
      ores: false,
      features: false,
      structures: true,
    });
    const entries = gen
      .getStructuresForRegionWithBlocks(0, 0)
      .filter((e) => ["watchtower", "mineshaft", "village", "stronghold"].includes(e.type));
    expect(entries).toHaveLength(4);
    let totalDiffs = 0;
    let totalMissing = 0;
    let totalChecked = 0;
    const samples: Array<Record<string, unknown>> = [];
    for (const entry of entries) {
      const chunkKeys = new Set<string>();
      for (const block of entry.blocks) {
        chunkKeys.add(`${floorDiv(block.x, CHUNK_SIZE)},${floorDiv(block.z, CHUNK_SIZE)}`);
      }
      for (const key of chunkKeys) {
        const [cxs, czs] = key.split(",");
        const cx = Number(cxs);
        const cz = Number(czs);
        const chunk = gen.generateChunk(cx, cz);
        const reference = entry.blocks.filter(
          (b) => floorDiv(b.x, CHUNK_SIZE) === cx && floorDiv(b.z, CHUNK_SIZE) === cz,
        );
        for (const block of reference) {
          const lx = floorMod(block.x, CHUNK_SIZE);
          const lz = floorMod(block.z, CHUNK_SIZE);
          const state = chunk.getBlockState(lx, block.y, lz);
          const actual = state === 0 ? "air" : blockOf(state).name;
          totalChecked++;
          if (actual !== block.block) totalDiffs++;
        }
        const localBlocks = reference.filter((b) => b.block !== "air");
        const cols = new Map<string, number>();
        for (const block of localBlocks) {
          const colKey = `${block.x},${block.z}`;
          const existing = cols.get(colKey);
          if (existing === undefined || block.y < existing) cols.set(colKey, block.y);
        }
        for (const [colKey, minY] of cols) {
          const [xs, zs] = colKey.split(",").map(Number) as [number, number];
          const lx = floorMod(xs, CHUNK_SIZE);
          const lz = floorMod(zs, CHUNK_SIZE);
          const below = chunk.getBlockState(lx, minY - 1, lz);
          if (minY > WORLD_MIN_Y && below === 0) totalMissing++;
        }
      }
      const minX = Math.min(...entry.blocks.map((b) => b.x));
      const maxX = Math.max(...entry.blocks.map((b) => b.x));
      const minZ = Math.min(...entry.blocks.map((b) => b.z));
      const maxZ = Math.max(...entry.blocks.map((b) => b.z));
      samples.push({
        type: entry.type,
        chunkColumns: floorDiv(maxX, CHUNK_SIZE) - floorDiv(minX, CHUNK_SIZE) + 1,
        chunkRows: floorDiv(maxZ, CHUNK_SIZE) - floorDiv(minZ, CHUNK_SIZE) + 1,
        cross128Boundary:
          floorDiv(minX, 128) !== floorDiv(maxX, 128) ||
          floorDiv(minZ, 128) !== floorDiv(maxZ, 128),
        crossChunkBoundary:
          floorDiv(minX, CHUNK_SIZE) !== floorDiv(maxX, CHUNK_SIZE) ||
          floorDiv(minZ, CHUNK_SIZE) !== floorDiv(maxZ, CHUNK_SIZE),
      });
    }
    console.log(JSON.stringify({ totalChecked, totalDiffs, totalMissing, samples }));
    expect(totalChecked).toBeGreaterThan(0);
    expect(totalDiffs).toBe(0);
    expect(totalMissing).toBe(0);
    expect(samples.some((s) => s.crossChunkBoundary === true)).toBe(true);
    expect(samples.some((s) => s.cross128Boundary === true)).toBe(true);
    expect(samples.some((s) => (s.chunkColumns as number) >= 3)).toBe(true);
    expect(samples.some((s) => s.type === "mineshaft")).toBe(true);
  }, 60000);
});
