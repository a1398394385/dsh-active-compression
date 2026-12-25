import { beforeAll, describe, expect, it } from "vitest";
import { blockOf, blocks, SEA_LEVEL, WORLD_MIN_Y } from "@mc/core";
import { BIOME, WorldGenerator } from "@mc/world";

const SEED = 12345;
const FEATURE_IDS = [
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

interface RegionData {
  placements: Record<string, number>;
  blocks: Record<string, Record<string, number>>;
  chunks: Map<string, ReturnType<WorldGenerator["generateChunk"]>>;
  biomeAtCell: (x: number, z: number) => number;
}

function generateRegion(): RegionData {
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
  return {
    placements,
    blocks: blocksBy,
    chunks,
    biomeAtCell: (x, z) =>
      gen.biomeSource.biomeAt(Math.floor(x / 4) * 4 + 2, Math.floor(z / 4) * 4 + 2),
  };
}

let regionA: RegionData;

beforeAll(() => {
  regionA = generateRegion();
}, 60000);

describe("P2-010 植被与地貌特征", () => {
  it("11 类特征在 8×8 多群系区域 placements 全部 > 0", () => {
    for (const id of FEATURE_IDS) {
      expect(regionA.placements[id] ?? 0).toBeGreaterThan(0);
    }
    console.log(JSON.stringify({ placements: regionA.placements }));
  });

  it("分布约束违反数 = 0", () => {
    const waterState = blocks.defaultState("water");
    let violations = 0;
    let cactus = 0;
    let deadBush = 0;
    let coral = 0;
    let sugarCane = 0;
    let iceSpike = 0;
    for (const [key, chunk] of regionA.chunks) {
      const [cxs, czs] = key.split(",");
      const cx = Number(cxs);
      const cz = Number(czs);
      for (let lz = 0; lz < 16; lz++) {
        for (let lx = 0; lx < 16; lx++) {
          const wx = cx * 16 + lx;
          const wz = cz * 16 + lz;
          const biome = regionA.biomeAtCell(wx, wz);
          for (let y = WORLD_MIN_Y; y < 160; y++) {
            const state = chunk.getBlockState(lx, y, lz);
            if (state === 0) continue;
            const name = blockOf(state).name;
            if (name === "cactus") {
              cactus++;
              if (biome !== BIOME.DESERT) violations++;
            }
            if (name === "packed_ice") {
              iceSpike++;
              if (biome !== BIOME.SNOWY_TAIGA && biome !== BIOME.MOUNTAINS) violations++;
            }
            if (name === "dead_bush") {
              deadBush++;
              if (biome !== BIOME.DESERT && biome !== BIOME.BEACH) violations++;
            }
            if (name === "coral_block") {
              coral++;
              if (y >= SEA_LEVEL) violations++;
              if (chunk.getBlockState(lx, y + 1, lz) !== waterState) violations++;
            }
            if (name === "sugar_cane") {
              sugarCane++;
              let adjacentWater = false;
              for (const [dx, dz] of [
                [1, 0],
                [-1, 0],
                [0, 1],
                [0, -1],
              ] as const) {
                const nx = lx + dx;
                const nz = lz + dz;
                if (nx < 0 || nx >= 16 || nz < 0 || nz >= 16) continue;
                for (let dy = 0; dy <= 2; dy++) {
                  if (chunk.getBlockState(nx, y - dy, nz) === waterState) {
                    adjacentWater = true;
                    break;
                  }
                }
                if (adjacentWater) break;
              }
              if (!adjacentWater) violations++;
            }
          }
        }
      }
    }
    console.log(JSON.stringify({ violations, cactus, deadBush, coral, sugarCane, iceSpike }));
    expect(cactus).toBeGreaterThan(0);
    expect(deadBush).toBeGreaterThan(0);
    expect(coral).toBeGreaterThan(0);
    expect(sugarCane).toBeGreaterThan(0);
    expect(iceSpike).toBeGreaterThan(0);
    expect(violations).toBe(0);
  }, 60000);

  it("确定性：同种子同区域两次 placements 与方块计数完全一致", () => {
    const regionB = generateRegion();
    expect(regionB.placements).toEqual(regionA.placements);
    expect(regionB.blocks).toEqual(regionA.blocks);
    for (const id of FEATURE_IDS) {
      expect(Object.keys(regionA.blocks[id] ?? {}).length).toBeGreaterThan(0);
      const sum = Object.values(regionA.blocks[id] ?? {}).reduce((a, b) => a + b, 0);
      expect(sum).toBeGreaterThan(0);
    }
    console.log(
      JSON.stringify({
        placements: regionA.placements,
        blockCounts: Object.fromEntries(
          FEATURE_IDS.map((id) => [
            id,
            Object.values(regionA.blocks[id] ?? {}).reduce((a, b) => a + b, 0),
          ]),
        ),
      }),
    );
  }, 60000);

  it("各类特征对应方块计数 > 0、名称已注册且与 placements 相符", () => {
    const expectedKeyPatterns: Record<string, RegExp> = {
      flower_patch: /^(poppy|dandelion|blue_orchid|azure_bluet|oxeye_daisy)$/,
      fern_patch: /^fern$/,
      pumpkin_patch: /^pumpkin$/,
      sugar_cane: /^sugar_cane$/,
      cactus: /^cactus$/,
      dead_bush: /^dead_bush$/,
      sea_vegetation: /^(kelp|seagrass)$/,
      coral_reef: /^coral_block$/,
      ice_spike: /^(packed_ice|snow_block)$/,
      lake: /^water$/,
      spring: /^water$/,
    };
    for (const id of FEATURE_IDS) {
      const featureBlocks = regionA.blocks[id] ?? {};
      const names = Object.keys(featureBlocks);
      expect(names.length).toBeGreaterThan(0);
      for (const name of names) {
        expect(() => blocks.require(name)).not.toThrow();
        expect(name).toMatch(expectedKeyPatterns[id]!);
      }
      const totalBlocks = Object.values(featureBlocks).reduce((a, b) => a + b, 0);
      const placements = regionA.placements[id] ?? 0;
      expect(totalBlocks).toBeGreaterThan(0);
      expect(totalBlocks).toBeGreaterThanOrEqual(placements);
      if (id === "ice_spike") {
        expect((featureBlocks.packed_ice ?? 0)).toBe(placements);
        expect((featureBlocks.snow_block ?? 0)).toBe(placements * 2);
      }
    }
  });
});
