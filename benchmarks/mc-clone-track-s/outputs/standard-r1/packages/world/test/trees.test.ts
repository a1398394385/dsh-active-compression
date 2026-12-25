import { describe, expect, it } from "vitest";
import { blockOf, blocks, CHUNK_SIZE, WORLD_MAX_Y, WORLD_MIN_Y } from "@mc/core";
import { Rng, floorDiv, floorMod } from "@mc/math";
import {
  TREE_SPECIES,
  WorldGenerator,
  maxTreeHorizontalRadius,
  treeBlocks,
  type TreeSpecies,
} from "@mc/world";

const SEED = 12345;

function regionTreeStats(): {
  placements: Record<string, number>;
  blocks: Record<string, Record<string, number>>;
  chunks: Map<string, ReturnType<WorldGenerator["generateChunk"]>>;
  species: Set<string>;
} {
  const gen = new WorldGenerator(SEED, {
    caves: false,
    canyons: false,
    ores: false,
    features: true,
  });
  const placements: Record<string, number> = {};
  const blocksBy: Record<string, Record<string, number>> = {};
  const chunks = new Map<string, ReturnType<WorldGenerator["generateChunk"]>>();
  for (let cz = -4; cz < 4; cz++) {
    for (let cx = -4; cx < 4; cx++) {
      const chunk = gen.generateChunk(cx, cz);
      chunks.set(`${cx},${cz}`, chunk);
      const stats = gen.lastFeatureStats!;
      for (const id of stats.order) {
        placements[id] = (placements[id] ?? 0) + (stats.placements[id] ?? 0);
        blocksBy[id] ??= {};
        for (const [name, count] of Object.entries(stats.blocks[id] ?? {})) {
          blocksBy[id]![name] = (blocksBy[id]![name] ?? 0) + count;
        }
      }
    }
  }
  const species = new Set<string>();
  for (let cz = -5; cz < 5; cz++) {
    for (let cx = -5; cx < 5; cx++) {
      for (const anchor of gen.getTreeAnchors(cx, cz)) species.add(anchor.species);
    }
  }
  return { placements, blocks: blocksBy, chunks, species };
}

describe("P2-009 树木特征", () => {
  it("8 种树形态完整且结构特征可区分", () => {
    expect(TREE_SPECIES).toHaveLength(8);
    expect(new Set(TREE_SPECIES).size).toBe(8);
    const signatures = new Set<string>();
    for (const species of TREE_SPECIES) {
      const tree = treeBlocks(species, new Rng(1234));
      const logName = `${species}_log`;
      const leafName = `${species}_leaves`;
      expect(() => blocks.require(logName)).not.toThrow();
      expect(() => blocks.require(leafName)).not.toThrow();
      const unique = new Set(tree.map((b) => `${b.dx},${b.dy},${b.dz}`));
      expect(unique.size).toBe(tree.length);
      const logs = tree.filter((b) => b.block === logName);
      const leaves = tree.filter((b) => b.block === leafName);
      expect(logs.length).toBeGreaterThan(0);
      expect(leaves.length).toBeGreaterThan(0);
      expect(tree.every((b) => b.dy >= 1)).toBe(true);
      const maxDy = Math.max(...tree.map((b) => b.dy));
      const radius = maxTreeHorizontalRadius(tree);
      const horizontalLogs = logs.filter((b) => b.dx !== 0 || b.dz !== 0);
      const logsAtDy1 = logs.filter((b) => b.dy === 1).length;
      signatures.add(
        `${logName}|${maxDy}|${radius}|${logsAtDy1}|${horizontalLogs.length}|${tree.length}`,
      );
      if (species === "oak") {
        expect(maxDy).toBeGreaterThanOrEqual(4);
        expect(radius).toBe(2);
        expect(horizontalLogs).toHaveLength(0);
      } else if (species === "birch") {
        expect(radius).toBe(1);
        expect(maxDy).toBeGreaterThanOrEqual(5);
      } else if (species === "spruce") {
        expect(maxDy).toBeGreaterThanOrEqual(6);
        expect(horizontalLogs).toHaveLength(0);
        expect(radius).toBeLessThanOrEqual(2);
      } else if (species === "jungle") {
        expect(maxDy).toBeGreaterThanOrEqual(8);
        expect(radius).toBe(3);
      } else if (species === "acacia") {
        expect(horizontalLogs.length).toBeGreaterThan(0);
      } else if (species === "dark_oak") {
        expect(logsAtDy1).toBe(4);
        expect(radius).toBe(3);
      } else if (species === "mangrove") {
        expect(logsAtDy1).toBe(4);
        expect(logs.some((b) => b.dx === 0 && b.dz === 0 && b.dy === 1)).toBe(false);
      } else if (species === "cherry") {
        expect(radius).toBe(3);
        expect(leaves.length).toBeGreaterThan(20);
      }
    }
    expect(signatures.size).toBe(8);
  });

  it("8×8 区域实际放置树与树叶且两次统计完全一致", () => {
    const a = regionTreeStats();
    const b = regionTreeStats();
    expect(a.placements.trees).toBeGreaterThan(0);
    const leaves = Object.entries(a.blocks.trees ?? {})
      .filter(([name]) => name.endsWith("_leaves"))
      .reduce((sum, [, count]) => sum + count, 0);
    expect(leaves).toBeGreaterThan(0);
    expect(b.placements).toEqual(a.placements);
    expect(b.blocks).toEqual(a.blocks);
    expect(a.species.size).toBeGreaterThanOrEqual(4);
    console.log(
      JSON.stringify({
        trees: a.placements.trees,
        leaves,
        species: [...a.species],
        blocks: a.blocks.trees,
      }),
    );
  }, 60000);

  it("跨区块不裁剪：5 处区块边界连续缺口 0", () => {
    const minCx = 0;
    const maxCx = 6;
    const minCz = -2;
    const maxCz = 4;
    const genBase = new WorldGenerator(SEED, {
      caves: false,
      canyons: false,
      ores: false,
      features: false,
    });
    const genTree = new WorldGenerator(SEED, {
      caves: false,
      canyons: false,
      ores: false,
      features: false,
    });
    const baseChunks = new Map<string, ReturnType<WorldGenerator["generateChunk"]>>();
    const actualChunks = new Map<string, ReturnType<WorldGenerator["generateChunk"]>>();
    for (let cz = minCz; cz <= maxCz; cz++) {
      for (let cx = minCx; cx <= maxCx; cx++) {
        const key = `${cx},${cz}`;
        baseChunks.set(key, genBase.generateChunk(cx, cz));
        const chunk = genTree.generateChunk(cx, cz);
        genTree.stageTrees(chunk);
        actualChunks.set(key, chunk);
      }
    }
    let gaps = 0;
    let extras = 0;
    let checkedBlocks = 0;
    for (const [key, actual] of actualChunks) {
      const [cxs, czs] = key.split(",");
      const cx = Number(cxs);
      const cz = Number(czs);
      const base = baseChunks.get(key)!;
      const expected = new Map<string, string>();
      for (let az = cz - 1; az <= cz + 1; az++) {
        for (let ax = cx - 1; ax <= cx + 1; ax++) {
          for (const anchor of genTree.getTreeAnchors(ax, az)) {
            for (const block of anchor.blocks) {
              const wx = anchor.x + block.dx;
              const wy = anchor.y + block.dy;
              const wz = anchor.z + block.dz;
              if (wy < WORLD_MIN_Y || wy >= WORLD_MAX_Y) continue;
              if (floorDiv(wx, CHUNK_SIZE) !== cx || floorDiv(wz, CHUNK_SIZE) !== cz) continue;
              const posKey = `${wx},${wy},${wz}`;
              if (expected.has(posKey)) continue;
              const lx = floorMod(wx, CHUNK_SIZE);
              const lz = floorMod(wz, CHUNK_SIZE);
              if (base.getBlockState(lx, wy, lz) !== 0) continue;
              expected.set(posKey, block.block);
            }
          }
        }
      }
      for (const [posKey, block] of expected) {
        const [xs, ys, zs] = posKey.split(",").map(Number) as [number, number, number];
        const state = actual.getBlockState(
          floorMod(xs, CHUNK_SIZE),
          ys,
          floorMod(zs, CHUNK_SIZE),
        );
        checkedBlocks++;
        if (state === 0 || blockOf(state).name !== block) gaps++;
      }
      for (let lz = 0; lz < 16; lz++) {
        for (let lx = 0; lx < 16; lx++) {
          for (let y = -20; y < 160; y++) {
            const actualState = actual.getBlockState(lx, y, lz);
            const baseState = base.getBlockState(lx, y, lz);
            if (actualState === baseState || actualState === 0) continue;
            const name = blockOf(actualState).name;
            if (!name.endsWith("_log") && !name.endsWith("_leaves")) continue;
            const wx = cx * 16 + lx;
            const wz = cz * 16 + lz;
            if (expected.get(`${wx},${y},${wz}`) !== name) extras++;
          }
        }
      }
    }
    let crossing = 0;
    const boundaries = [16, 32, 48, 64, 80];
    const crossingByBoundary = new Map<number, number>();
    for (let az = minCz - 1; az <= maxCz + 1; az++) {
      for (let ax = minCx - 1; ax <= maxCx + 1; ax++) {
        for (const anchor of genTree.getTreeAnchors(ax, az)) {
          for (const boundary of boundaries) {
            const hasLeft = anchor.blocks.some((b) => anchor.x + b.dx < boundary);
            const hasRight = anchor.blocks.some((b) => anchor.x + b.dx >= boundary);
            if (hasLeft && hasRight) {
              crossing++;
              crossingByBoundary.set(boundary, (crossingByBoundary.get(boundary) ?? 0) + 1);
              break;
            }
          }
        }
      }
    }
    console.log(
      JSON.stringify({ gaps, extras, checkedBlocks, crossing, crossingByBoundary: Object.fromEntries(crossingByBoundary) }),
    );
    expect(gaps).toBe(0);
    expect(extras).toBe(0);
    expect(checkedBlocks).toBeGreaterThan(0);
    expect(crossing).toBeGreaterThan(0);
  }, 60000);

  it("树锚点生成确定且异种子不同", () => {
    const a = new WorldGenerator(SEED, { caves: false, canyons: false, ores: false });
    const b = new WorldGenerator(SEED, { caves: false, canyons: false, ores: false });
    const c = new WorldGenerator(SEED + 1, { caves: false, canyons: false, ores: false });
    expect(a.getTreeAnchors(0, 0)).toEqual(b.getTreeAnchors(0, 0));
    expect(JSON.stringify(a.getTreeAnchors(0, 0))).not.toBe(
      JSON.stringify(c.getTreeAnchors(0, 0)),
    );
  });
});
