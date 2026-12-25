import { describe, expect, it } from "vitest";
import { blockOf, blocks, SECTION_COUNT, WORLD_MIN_Y } from "@mc/core";
import { ORES, WorldGenerator, oreBlockFor } from "@mc/world";

const SEED = 12345;

const EXPECTED_ORES: Record<string, [number, number, number, number]> = {
  coal: [18, 9, 0, 128],
  iron: [14, 7, -40, 70],
  copper: [8, 8, -16, 100],
  gold: [4, 6, -56, 32],
  redstone: [7, 7, -60, -8],
  lapis: [2, 5, -56, 40],
  diamond: [2, 5, -62, -12],
  emerald: [1, 3, -16, 120],
};

describe("P2-007 矿脉与矿石分布", () => {
  it("ORES 表 8 项与深板岩变种齐全", () => {
    expect(ORES).toHaveLength(8);
    const ids = new Set<string>();
    for (const ore of ORES) {
      ids.add(ore.id);
      const expected = EXPECTED_ORES[ore.id];
      expect(expected).toBeDefined();
      expect(ore.veinsPerChunk).toBe(expected![0]);
      expect(ore.size).toBe(expected![1]);
      expect(ore.minY).toBe(expected![2]);
      expect(ore.maxY).toBe(expected![3]);
      expect(oreBlockFor(ore.id, -10)).toBe(`deepslate_${ore.id}_ore`);
      expect(oreBlockFor(ore.id, 10)).toBe(`${ore.id}_ore`);
      expect(blocks.require(`deepslate_${ore.id}_ore`).name).toBe(`deepslate_${ore.id}_ore`);
      expect(blocks.require(`${ore.id}_ore`).name).toBe(`${ore.id}_ore`);
    }
    expect(ids.size).toBe(8);
  });

  it("4 区块抽样矿石方块数 > 10 且 leaves > 0", () => {
    const generator = new WorldGenerator(SEED, { features: true });
    const coords: Array<[number, number]> = [
      [0, 0],
      [1, 0],
      [0, 1],
      [1, 1],
    ];
    let ores = 0;
    let leaves = 0;
    const oreIds = new Set(ORES.map((o) => `${o.id}_ore`));
    for (const [cx, cz] of coords) {
      const chunk = generator.generateChunk(cx, cz);
      for (let lz = 0; lz < 16; lz++) {
        for (let lx = 0; lx < 16; lx++) {
          for (let y = WORLD_MIN_Y; y < 160; y++) {
            const state = chunk.getBlockState(lx, y, lz);
            if (state === 0) continue;
            const name = blockOf(state).name;
            if (oreIds.has(name) || name.startsWith("deepslate_") && oreIds.has(name.slice(10))) {
              ores++;
            } else if (name === "oak_leaves" || name === "spruce_leaves" || name === "birch_leaves") {
              leaves++;
            }
          }
        }
      }
    }
    console.log(JSON.stringify({ ores, leaves }));
    expect(ores).toBeGreaterThan(10);
    expect(leaves).toBeGreaterThan(0);
  }, 30000);

  it("抽样 100 区块每种矿的 y 全部落在 [minY,maxY]", () => {
    const generator = new WorldGenerator(SEED, {
      caves: false,
      canyons: false,
      features: false,
    });
    const oreRanges = new Map<number, { id: string; minY: number; maxY: number }>();
    for (const ore of ORES) {
      for (const y of [-1, 1]) {
        oreRanges.set(blocks.defaultState(oreBlockFor(ore.id, y)), {
          id: ore.id,
          minY: ore.minY,
          maxY: ore.maxY,
        });
      }
    }
    const seen = new Map<string, number>();
    let outOfRange = 0;
    let totalOres = 0;
    for (let cz = 0; cz < 10; cz++) {
      for (let cx = 0; cx < 10; cx++) {
        const chunk = generator.generateChunk(cx, cz);
        for (let si = 0; si < SECTION_COUNT; si++) {
          const section = chunk.sections[si];
          if (!section) continue;
          let hasOre = false;
          for (let pid = 0; pid < section.palette.size; pid++) {
            if (oreRanges.has(section.palette.valueFor(pid))) {
              hasOre = true;
              break;
            }
          }
          if (!hasOre) continue;
          for (let idx = 0; idx < 4096; idx++) {
            const value = section.palette.valueFor(section.storage.get(idx));
            const range = oreRanges.get(value);
            if (!range) continue;
            const localY = (idx >> 8) & 15;
            const worldY = WORLD_MIN_Y + si * 16 + localY;
            totalOres++;
            seen.set(range.id, (seen.get(range.id) ?? 0) + 1);
            if (worldY < range.minY || worldY > range.maxY) outOfRange++;
          }
        }
      }
    }
    console.log(JSON.stringify({ totalOres, outOfRange, seen: Object.fromEntries(seen) }));
    expect(totalOres).toBeGreaterThan(0);
    expect(outOfRange).toBe(0);
    expect(seen.size).toBe(8);
  }, 60000);
});

