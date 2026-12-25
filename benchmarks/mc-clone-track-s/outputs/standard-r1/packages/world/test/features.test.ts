import { describe, expect, it } from "vitest";
import { blocks, blockOf, WORLD_MAX_Y } from "@mc/core";
import {
  DEFAULT_FEATURE_CONFIGS,
  FeatureRegistry,
  WorldGenerator,
  columnSurfaceY,
  createDefaultFeatureRegistry,
  type FeatureConfig,
} from "@mc/world";

const SEED = 12345;
const EXPECTED_ORDER = [
  "trees",
  "flower_patch",
  "fern_patch",
  "pumpkin_patch",
  "sugar_cane",
  "cactus",
  "dead_bush",
  "sea_vegetation",
  "coral_reef",
  "ice_spike",
  "lake",
  "spring",
];

function plainChunk(cx: number, cz: number): ReturnType<WorldGenerator["generateChunk"]> {
  const generator = new WorldGenerator(SEED, { caves: false, canyons: false, ores: false });
  const chunk = generator.generateChunk(cx, cz);
  chunk.recomputeAllHeightmaps();
  return chunk;
}

describe("P2-008 特征框架", () => {
  it("默认 12 条配置为纯 JSON 形状且 id 唯一", () => {
    expect(DEFAULT_FEATURE_CONFIGS).toHaveLength(12);
    const ids = new Set<string>();
    for (const config of DEFAULT_FEATURE_CONFIGS) {
      const roundtrip = JSON.parse(JSON.stringify(config)) as FeatureConfig;
      expect(JSON.stringify(roundtrip)).toBe(JSON.stringify(config));
      expect(typeof roundtrip.id).toBe("string");
      expect(roundtrip.id.length).toBeGreaterThan(0);
      expect(typeof roundtrip.type).toBe("string");
      expect(Number.isInteger(roundtrip.priority)).toBe(true);
      expect(Number.isInteger(roundtrip.count)).toBe(true);
      expect(roundtrip.count).toBeGreaterThanOrEqual(0);
      ids.add(roundtrip.id);
    }
    expect(ids.size).toBe(12);
  });

  it("默认注册表执行顺序覆盖 12 条配置且 priority 稳定排序", () => {
    const registry = createDefaultFeatureRegistry();
    const order = registry.executionOrder();
    expect(order.map((c) => c.id)).toEqual(EXPECTED_ORDER);
    for (let i = 1; i < order.length; i++) {
      expect(order[i]!.priority).toBeGreaterThanOrEqual(order[i - 1]!.priority);
    }
    const priorityOf = Object.fromEntries(order.map((c) => [c.id, c.priority]));
    expect(priorityOf.flower_patch).toBe(priorityOf.fern_patch);
    expect(priorityOf.pumpkin_patch).toBe(priorityOf.sugar_cane);
    expect(priorityOf.cactus).toBe(priorityOf.dead_bush);
    expect(priorityOf.sea_vegetation).toBe(priorityOf.coral_reef);
  });

  it("扩展 stone_pile：1 条 JSON + 1 行注册即可在区块放置小石堆", () => {
    const registry = new FeatureRegistry();
    const stonePileConfig: FeatureConfig = {
      id: "stone_pile",
      type: "stone_pile",
      priority: 0,
      count: 1,
    };
    const stonePilePlacer = ({ chunk }: { chunk: ReturnType<WorldGenerator["generateChunk"]> }) => {
      const lx = 8;
      const lz = 8;
      const top = columnSurfaceY(chunk, lx, lz);
      let placed = 0;
      for (let k = 1; k <= 3; k++) {
        if (top + k >= WORLD_MAX_Y) break;
        if (chunk.getBlockState(lx, top + k, lz) !== 0) continue;
        chunk.setBlockStateRaw(lx, top + k, lz, blocks.defaultState("stone"));
        placed++;
      }
      return { placements: 1, blocks: { stone: placed } };
    };
    registry.register(stonePileConfig, stonePilePlacer);
    const chunk = plainChunk(0, 0);
    const top = columnSurfaceY(chunk, 8, 8);
    const stats = registry.run(chunk, SEED);
    expect(stats.placements.stone_pile).toBe(1);
    let stonesAbove = 0;
    for (let k = 1; k <= 3; k++) {
      const state = chunk.getBlockState(8, top + k, 8);
      if (state !== 0 && blockOf(state).name === "stone") stonesAbove++;
    }
    expect(stonesAbove).toBeGreaterThan(0);
    expect(stats.blocks.stone_pile?.stone).toBe(stonesAbove);
  });

  it("12 条配置同种子同区域两次 placements 完全一致", () => {
    const runRegion = () => {
      const registry = createDefaultFeatureRegistry();
      const placements: Record<string, number> = {};
      const blocksByFeature: Record<string, Record<string, number>> = {};
      for (let cz = 0; cz < 2; cz++) {
        for (let cx = 0; cx < 2; cx++) {
          const chunk = plainChunk(cx, cz);
          const stats = registry.run(chunk, SEED);
          for (const id of stats.order) {
            placements[id] = (placements[id] ?? 0) + (stats.placements[id] ?? 0);
            blocksByFeature[id] ??= {};
            for (const [name, count] of Object.entries(stats.blocks[id] ?? {})) {
              blocksByFeature[id]![name] = (blocksByFeature[id]![name] ?? 0) + count;
            }
          }
        }
      }
      return { placements, blocksByFeature };
    };
    const a = runRegion();
    const b = runRegion();
    console.log(JSON.stringify(a.placements));
    expect(b).toEqual(a);
    expect(Object.keys(a.placements).sort()).toEqual([...EXPECTED_ORDER].sort());
  }, 30000);

  it("非法特征配置被拒绝", () => {
    const registry = new FeatureRegistry();
    const placer = () => ({ placements: 0 });
    expect(() => registry.register({ id: "", type: "x", priority: 0, count: 1 }, placer)).toThrow();
    expect(() => registry.register({ id: "a", type: "", priority: 0, count: 1 }, placer)).toThrow();
    expect(() => registry.register({ id: "a", type: "x", priority: 1.5, count: 1 }, placer)).toThrow();
    expect(() => registry.register({ id: "a", type: "x", priority: 0, count: -1 }, placer)).toThrow();
    expect(() =>
      registry.register(
        { id: "a", type: "x", priority: 0, count: 1, bad: (() => 1) as unknown as number },
        placer,
      ),
    ).toThrow();
    registry.register({ id: "a", type: "x", priority: 0, count: 1 }, placer);
    expect(() => registry.register({ id: "a", type: "y", priority: 0, count: 1 }, placer)).toThrow();
  });

  it("同优先级稳定排序并保留配置顺序", () => {
    const registry = new FeatureRegistry();
    registry.register({ id: "b", type: "b", priority: 5, count: 0 }, () => 0);
    registry.register({ id: "a", type: "a", priority: 5, count: 0 }, () => 0);
    registry.register({ id: "z", type: "z", priority: 1, count: 0 }, () => 0);
    registry.register({ id: "c", type: "c", priority: 9, count: 0 }, () => 0);
    expect(registry.executionOrder().map((c) => c.id)).toEqual(["z", "b", "a", "c"]);
  });

  it("run 返回聚合 placement 与方块统计", () => {
    const registry = new FeatureRegistry();
    registry.register({ id: "one", type: "one", priority: 2, count: 1 }, ({ chunk }) => {
      chunk.setBlockStateRaw(0, 100, 0, blocks.defaultState("stone"));
      return { placements: 1, blocks: { stone: 1 } };
    });
    registry.register({ id: "two", type: "two", priority: 1, count: 2 }, () => 2);
    const chunk = plainChunk(0, 0);
    const stats = registry.run(chunk, SEED);
    expect(stats.order).toEqual(["two", "one"]);
    expect(stats.placements).toEqual({ one: 1, two: 2 });
    expect(stats.blocks.one).toEqual({ stone: 1 });
    expect(stats.blocks.two).toEqual({});
  });

  it("JSON 往返后的扩展配置行为一致且 columnSurfaceY 正确", () => {
    const makeRegistry = (config: FeatureConfig): FeatureRegistry => {
      const registry = new FeatureRegistry();
      registry.register(config, ({ chunk }) => {
        const top = columnSurfaceY(chunk, 3, 4);
        return { placements: top >= 0 ? 1 : 0, blocks: {} };
      });
      return registry;
    };
    const config: FeatureConfig = { id: "json_probe", type: "probe", priority: 3, count: 1 };
    const cloned = JSON.parse(JSON.stringify(config)) as FeatureConfig;
    const chunkA = plainChunk(0, 0);
    const chunkB = plainChunk(0, 0);
    const a = makeRegistry(config).run(chunkA, SEED);
    const b = makeRegistry(cloned).run(chunkB, SEED);
    expect(b).toEqual(a);
    expect(a.placements.json_probe).toBe(1);
    expect(columnSurfaceY(chunkA, 3, 4)).toBeGreaterThan(0);
  });
});
