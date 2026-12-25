import { describe, expect, it } from "vitest";
import { blocks, blockOf, SEA_LEVEL, WORLD_MIN_Y } from "@mc/core";
import { StateHasher } from "@mc/math";
import { CanyonCarver, ChunkColumn, WorldGenerator } from "@mc/world";

const SEED = 12345;

describe("P2-006 峡谷/含水层/岩浆湖", () => {
  it("地下水不悬空（4×4 区块全量扫描）", () => {
    const generator = new WorldGenerator(SEED, { ores: false, features: false });
    const waterState = blocks.defaultState("water");
    let checked = 0;
    let violations = 0;
    for (let cz = 0; cz < 4; cz++) {
      for (let cx = 0; cx < 4; cx++) {
        const chunk = generator.generateChunk(cx, cz);
        for (let lz = 0; lz < 16; lz++) {
          for (let lx = 0; lx < 16; lx++) {
            for (let y = WORLD_MIN_Y; y < 160; y++) {
              if (chunk.getBlockState(lx, y, lz) !== waterState) continue;
              checked++;
              const below = y > WORLD_MIN_Y ? chunk.getBlockState(lx, y - 1, lz) : waterState;
              if (below === 0) {
                violations++;
                continue;
              }
              const belowBlock = blockOf(below);
              if (!belowBlock.solid && belowBlock.name !== "water") violations++;
            }
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(0);
    expect(violations).toBe(0);
  }, 30000);

  it("峡谷强噪声列出现 ≥18 格垂直空腔且 cuts/columns > 0.5", () => {
    const carver = new CanyonCarver(SEED);
    let columns = 0;
    let strong = 0;
    let cuts = 0;
    let maxDepth = 0;
    let over18 = 0;
    let chosen: [number, number, number] | null = null;
    for (let z = -64; z < 64; z++) {
      for (let x = -64; x < 64; x++) {
        columns++;
        const c = carver.canyonAt(x, z);
        if (c <= 0.9) continue;
        strong++;
        const depth = carver.canyonDepthFor(c);
        cuts += Math.floor(depth);
        if (depth > maxDepth) maxDepth = depth;
        if (depth >= 18) {
          over18++;
          if (!chosen) chosen = [x, z, Math.floor(depth)];
        }
      }
    }
    expect(strong / columns).toBeGreaterThan(0.02);
    expect(strong / columns).toBeLessThan(0.06);
    expect(over18).toBeGreaterThan(0);
    expect(cuts / columns).toBeGreaterThan(0.5);
    expect(maxDepth).toBeGreaterThanOrEqual(38);
    expect(maxDepth).toBeLessThanOrEqual(40);
    expect(carver.canyonDepthFor(1)).toBeCloseTo(40, 6);
    expect(carver.canyonDepthFor(0.95)).toBeCloseTo(24, 6);
    expect(chosen).not.toBeNull();
    const [wx, wz, expectedDepth] = chosen!;
    const cx = Math.floor(wx / 16);
    const cz = Math.floor(wz / 16);
    const lx = ((wx % 16) + 16) % 16;
    const lz = ((wz % 16) + 16) % 16;
    const chunk = new ChunkColumn(cx, cz);
    const topY = 200;
    for (let y = topY - 45; y <= topY; y++) {
      chunk.setBlockStateRaw(lx, y, lz, blocks.defaultState("stone"));
    }
    const carved = carver.carveColumn(chunk, lx, lz, topY, 0);
    expect(carved).toBe(expectedDepth);
    expect(carved).toBeGreaterThanOrEqual(18);
    let airCells = 0;
    for (let y = topY - 45; y <= topY; y++) {
      if (chunk.getBlockState(lx, y, lz) === 0) airCells++;
    }
    expect(airCells).toBe(expectedDepth);
  });

  it("岩浆湖：y<-48 空腔填岩浆且同种子雕刻结果确定", () => {
    const genA = new WorldGenerator(SEED, { ores: false, features: false });
    const genB = new WorldGenerator(SEED, { ores: false, features: false });
    const chunkA = genA.generateChunk(0, 0);
    const chunkB = genB.generateChunk(0, 0);
    expect(genA.lastCarveStats!.lavaCells).toBeGreaterThan(0);
    expect(genA.lastCarveStats).toEqual(genB.lastCarveStats);
    const lavaState = blocks.defaultState("lava");
    let lavaCount = 0;
    let lavaBelow48 = 0;
    for (let lz = 0; lz < 16; lz++) {
      for (let lx = 0; lx < 16; lx++) {
        for (let y = WORLD_MIN_Y; y < 60; y++) {
          if (chunkA.getBlockState(lx, y, lz) === lavaState) {
            lavaCount++;
            if (y < -48) lavaBelow48++;
          }
        }
      }
    }
    expect(lavaCount).toBeGreaterThanOrEqual(1);
    expect(lavaBelow48).toBe(lavaCount);
    expect(genA.chunkHash(0, 0)).toBe(genB.chunkHash(0, 0));
    expect(chunkA.sections.filter((s) => s !== null).length).toBe(
      chunkB.sections.filter((s) => s !== null).length,
    );
    expect(SEA_LEVEL).toBe(63);
  }, 30000);

  it("峡谷深度图两次计算哈希一致（确定性基线）", () => {
    const run = (): string => {
      const carver = new CanyonCarver(SEED);
      const hasher = new StateHasher();
      for (let z = 0; z < 128; z++) {
        for (let x = 0; x < 256; x++) {
          const c = carver.canyonAt(x, z);
          hasher.updateFloat32(c);
          hasher.updateUint32(Math.floor(carver.canyonDepthFor(c)));
        }
      }
      return hasher.digest();
    };
    const a = run();
    const b = run();
    expect(a).toBe(b);
    expect(a).toHaveLength(16);
  });
});

