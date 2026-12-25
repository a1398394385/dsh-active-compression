import { describe, expect, it } from "vitest";
import {
  blockOf,
  blocks,
  SEA_LEVEL,
  WORLD_MAX_Y,
  WORLD_MIN_Y,
} from "@mc/core";
import {
  BIOME,
  BIOMES,
  ChunkColumn,
  WorldGenerator,
  isMyceliumPatch,
  surfaceBlockFor,
} from "@mc/world";

const SEED = 12345;

function blockNameAt(chunk: ChunkColumn, lx: number, y: number, lz: number): string {
  const state = chunk.getBlockState(lx, y, lz);
  return state === 0 ? "air" : blockOf(state).name;
}

function decodeHeight(value: number): number | null {
  return value === 0 ? null : value + WORLD_MIN_Y - 1;
}

function scanHeight(chunk: ChunkColumn, lx: number, lz: number): number {
  for (let y = WORLD_MAX_Y - 1; y >= WORLD_MIN_Y; y--) {
    const state = chunk.getBlockState(lx, y, lz);
    if (state !== 0 && blockOf(state).solid) return y;
  }
  return WORLD_MIN_Y - 1;
}

describe("P2-002/P2-004 地形生成与表面规则", () => {
  it("同种子同坐标 chunkHash 稳定且异种子不同", () => {
    const a = new WorldGenerator(SEED);
    const h1 = a.chunkHash(0, 0);
    const h2 = a.chunkHash(0, 0);
    const h3 = new WorldGenerator(SEED + 1).chunkHash(0, 0);
    expect(h1).toBe(h2);
    expect(h1).not.toBe(h3);
    expect(h1).toHaveLength(16);
  });

  it("相邻区块共享边界高度（无断层）", () => {
    const generator = new WorldGenerator(SEED);
    const left = generator.generateChunk(0, 0);
    const right = generator.generateChunk(1, 0);
    let over24 = 0;
    for (let z = 0; z < 16; z++) {
      const ha = decodeHeight(left.surface[(z << 4) | 15]!);
      const hb = decodeHeight(right.surface[(z << 4) | 0]!);
      expect(ha).not.toBeNull();
      expect(hb).not.toBeNull();
      if (Math.abs(ha! - hb!) > 24) over24++;
    }
    expect(over24).toBe(0);
    const north = generator.generateChunk(0, -1);
    let over24Z = 0;
    for (let x = 0; x < 16; x++) {
      const ha = decodeHeight(left.surface[(0 << 4) | x]!);
      const hb = decodeHeight(north.surface[(15 << 4) | x]!);
      if (Math.abs(ha! - hb!) > 24) over24Z++;
    }
    expect(over24Z).toBe(0);
  });

  it("每列都有地面（无空洞）", () => {
    const generator = new WorldGenerator(SEED);
    const coords: Array<[number, number]> = [
      [0, 0],
      [1, 0],
      [0, 1],
    ];
    let failedColumns = 0;
    let checkedColumns = 0;
    for (const [cx, cz] of coords) {
      const chunk = generator.generateChunk(cx, cz);
      for (let lz = 0; lz < 16; lz++) {
        for (let lx = 0; lx < 16; lx++) {
          checkedColumns++;
          let found = false;
          for (let y = WORLD_MIN_Y + 1; y <= SEA_LEVEL + 8; y++) {
            if (chunk.getBlockState(lx, y, lz) !== 0) {
              found = true;
              break;
            }
          }
          if (!found) failedColumns++;
        }
      }
    }
    expect(checkedColumns).toBe(3 * 256);
    expect(failedColumns).toBe(0);
  });

  it("stageNoise 深板岩与石头分层正确", () => {
    const generator = new WorldGenerator(SEED);
    const chunk = new ChunkColumn(0, 0);
    generator.stageBiomes(chunk, 0, 0);
    generator.stageNoise(chunk, 0, 0, generator.density.createContext());
    let sampled = 0;
    for (let lz = 0; lz < 16; lz += 5) {
      for (let lx = 0; lx < 16; lx += 5) {
        const top = scanHeight(chunk, lx, lz);
        expect(top).toBeGreaterThan(10);
        expect(blockNameAt(chunk, lx, -10, lz)).toBe("deepslate");
        expect(blockNameAt(chunk, lx, 10, lz)).toBe("stone");
        expect(blockNameAt(chunk, lx, top + 1, lz)).toBe("air");
        sampled++;
      }
    }
    expect(sampled).toBeGreaterThan(0);
  });

  it("15 个群系表面与子表面定义齐全且表面合法", () => {
    expect(BIOMES).toHaveLength(15);
    const allowedSurfaces = new Set(["grass_block", "sand", "gravel", "stone", "snow_block"]);
    const names = new Set<string>();
    for (let id = 0; id < 15; id++) {
      const biome = BIOMES[id]!;
      expect(biome.id).toBe(id);
      expect(typeof biome.surface).toBe("string");
      expect(allowedSurfaces.has(biome.surface)).toBe(true);
      expect(typeof biome.subSurface).toBe("string");
      expect(biome.subSurface.length).toBeGreaterThan(0);
      expect(["gravel", "clay", "sand"]).toContain(biome.underWater);
      names.add(biome.name);
    }
    expect(names.size).toBe(15);
    for (const required of [
      "ocean",
      "deep_ocean",
      "beach",
      "plains",
      "forest",
      "birch_forest",
      "taiga",
      "snowy_taiga",
      "desert",
      "savanna",
      "jungle",
      "swamp",
      "mountains",
      "cherry_grove",
      "river",
    ]) {
      expect(names.has(required)).toBe(true);
    }
  });

  it("10 个不同群系抽查顶格方块与 BIOMES 表面一致", () => {
    const generator = new WorldGenerator(SEED);
    const found = new Map<number, [number, number]>();
    for (let z = -510; z <= 510 && found.size < 10; z += 4) {
      for (let x = -510; x <= 510 && found.size < 10; x += 4) {
        const biome = generator.biomeSource.biomeAt(x, z);
        if (found.has(biome)) continue;
        const h = generator.heightAt(x, z);
        if (h > 120) continue;
        if (isMyceliumPatch(x, z) && BIOMES[biome]!.surface === "grass_block") continue;
        found.set(biome, [x, z]);
      }
    }
    expect(found.size).toBeGreaterThanOrEqual(10);
    let checked = 0;
    let mismatches = 0;
    let index = 0;
    for (const [biomeId, [wx, wz]] of found) {
      if (index++ >= 10) break;
      const chunk = generator.generateChunk(Math.floor(wx / 16), Math.floor(wz / 16));
      const lx = ((wx % 16) + 16) % 16;
      const lz = ((wz % 16) + 16) % 16;
      const top = scanHeight(chunk, lx, lz);
      const expected =
        top < SEA_LEVEL ? BIOMES[biomeId]!.underWater : BIOMES[biomeId]!.surface;
      const actual = blockNameAt(chunk, lx, top, lz);
      if (actual !== expected) mismatches++;
      checked++;
    }
    expect(checked).toBe(10);
    expect(mismatches).toBe(0);
  });

  it("沙漠 5 层 sand→sandstone（d>3）", () => {
    const generator = new WorldGenerator(SEED);
    let desertCoord: [number, number] | null = null;
    for (let z = -1022; z <= 1022 && !desertCoord; z += 4) {
      for (let x = -1022; x <= 1022 && !desertCoord; x += 4) {
        if (generator.biomeSource.biomeAt(x, z) !== BIOME.DESERT) continue;
        const h = generator.heightAt(x, z);
        if (h >= SEA_LEVEL && h <= 120) desertCoord = [x, z];
      }
    }
    expect(desertCoord).not.toBeNull();
    const [wx, wz] = desertCoord!;
    const chunk = generator.generateChunk(Math.floor(wx / 16), Math.floor(wz / 16));
    const lx = ((wx % 16) + 16) % 16;
    const lz = ((wz % 16) + 16) % 16;
    const top = scanHeight(chunk, lx, lz);
    for (let d = 0; d <= 3; d++) {
      expect(blockNameAt(chunk, lx, top - d, lz)).toBe("sand");
    }
    for (let d = 4; d <= 8; d++) {
      expect(blockNameAt(chunk, lx, top - d, lz)).toBe("sandstone");
    }
    expect(blockNameAt(chunk, lx, top - 9, lz)).toBe("stone");
  });

  it("特殊表面覆盖：雪线/水下/深板岩/菌丝/岩浆面", () => {
    const generator = new WorldGenerator(SEED);
    // 雪线：寻找 h>120 的列，经 stageNoise+stageSurface 后 h 上方 3 格为 snow_block。
    let snowCoord: [number, number] | null = null;
    for (let z = -126; z <= 126 && !snowCoord; z += 4) {
      for (let x = -126; x <= 126 && !snowCoord; x += 4) {
        if (generator.heightAt(x, z) > 120) snowCoord = [x, z];
      }
    }
    expect(snowCoord).not.toBeNull();
    const [sx, sz] = snowCoord!;
    const scx = Math.floor(sx / 16);
    const scz = Math.floor(sz / 16);
    const snowChunk = new ChunkColumn(scx, scz);
    generator.stageBiomes(snowChunk, scx, scz);
    const ctx = generator.density.createContext();
    const topSolid = generator.stageNoise(snowChunk, scx, scz, ctx);
    const slx = ((sx % 16) + 16) % 16;
    const slz = ((sz % 16) + 16) % 16;
    const baseTop = topSolid[(slz << 4) | slx]!;
    expect(baseTop).toBeGreaterThan(120);
    generator.stageSurface(snowChunk, scx, scz, topSolid);
    for (let k = 1; k <= 3; k++) {
      expect(blockNameAt(snowChunk, slx, baseTop + k, slz)).toBe("snow_block");
    }

    // 水下：h < SEA_LEVEL 的列顶格为 biome.underWater。
    let waterCoord: [number, number, number] | null = null;
    for (let z = -254; z <= 254 && !waterCoord; z += 4) {
      for (let x = -254; x <= 254 && !waterCoord; x += 4) {
        if (generator.heightAt(x, z) < SEA_LEVEL) {
          waterCoord = [x, z, generator.biomeSource.biomeAt(x, z)];
        }
      }
    }
    expect(waterCoord).not.toBeNull();
    const [wx, wz, waterBiome] = waterCoord!;
    const waterChunk = generator.generateChunk(Math.floor(wx / 16), Math.floor(wz / 16));
    const wlx = ((wx % 16) + 16) % 16;
    const wlz = ((wz % 16) + 16) % 16;
    const wtop = scanHeight(waterChunk, wlx, wlz);
    expect(blockNameAt(waterChunk, wlx, wtop, wlz)).toBe(BIOMES[waterBiome]!.underWater);
    expect(surfaceBlockFor(BIOME.BEACH, 50, 0, 0, 0)).toBe("sand");

    // 深板岩带：y<0 且位于地表之下为 deepslate。
    const normalChunk = generator.generateChunk(0, 0);
    expect(blockNameAt(normalChunk, 0, -1, 0)).toBe("deepslate");
    expect(blockNameAt(normalChunk, 0, -32, 0)).toBe("deepslate");

    // 菌丝：找到满足 patch 条件且为草方块表面的坐标并生成验证。
    let myceliumCoord: [number, number] | null = null;
    for (let z = -1022; z <= 1022 && !myceliumCoord; z += 4) {
      for (let x = -1022; x <= 1022 && !myceliumCoord; x += 4) {
        if (!isMyceliumPatch(x, z)) continue;
        const biome = generator.biomeSource.biomeAt(x, z);
        const h = generator.heightAt(x, z);
        if (BIOMES[biome]!.surface === "grass_block" && h >= SEA_LEVEL && h <= 120) {
          const testChunk = generator.generateChunk(Math.floor(x / 16), Math.floor(z / 16));
          const tlx = ((x % 16) + 16) % 16;
          const tlz = ((z % 16) + 16) % 16;
          if (blockNameAt(testChunk, tlx, scanHeight(testChunk, tlx, tlz), tlz) === "mycelium") {
            myceliumCoord = [x, z];
          }
        }
      }
    }
    expect(myceliumCoord).not.toBeNull();
    const [mx, mz] = myceliumCoord!;
    const myChunk = generator.generateChunk(Math.floor(mx / 16), Math.floor(mz / 16));
    const mlx = ((mx % 16) + 16) % 16;
    const mlz = ((mz % 16) + 16) % 16;
    expect(blockNameAt(myChunk, mlx, scanHeight(myChunk, mlx, mlz), mlz)).toBe("mycelium");
    expect(surfaceBlockFor(BIOME.PLAINS, 80, 0, mx, mz)).toBe("mycelium");

    // 岩浆面：极低地形列顶格使用 lava。
    expect(surfaceBlockFor(BIOME.OCEAN, -60, 0, 0, 0)).toBe("lava");
    expect(surfaceBlockFor(BIOME.OCEAN, -60, 1, 0, 0)).toBe("");
    expect(blocks.require("lava").liquid).toBe(true);
  });
});
