import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { blockOf, CHUNK_SIZE, WORLD_MAX_Y, WORLD_MIN_Y } from "@mc/core";
import { floorDiv, floorMod } from "@mc/math";
import { BIOME, BIOMES, BiomeSource, CanyonCarver, WorldGenerator } from "@mc/world";

function crc32(buffer: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i++) {
    crc ^= buffer[i]!;
    for (let k = 0; k < 8; k++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const typeBuf = Buffer.from(type, "ascii");
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}

function encodeRgbPng(width: number, height: number, pixels: Uint8Array): Buffer {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 3 + 1)] = 0;
    Buffer.from(pixels.buffer, pixels.byteOffset + y * width * 3, width * 3).copy(
      raw,
      y * (width * 3 + 1) + 1,
    );
  }
  return Buffer.concat([
    signature,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", deflateSync(raw, { level: 9 })),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

const BLOCK_COLORS: Record<string, [number, number, number]> = {
  air: [24, 36, 58],
  deepslate: [52, 52, 58],
  stone: [112, 112, 118],
  dirt: [122, 86, 56],
  grass_block: [86, 148, 62],
  sand: [220, 206, 140],
  sandstone: [194, 174, 122],
  gravel: [132, 128, 122],
  clay: [146, 158, 176],
  snow_block: [238, 242, 248],
  mycelium: [128, 92, 128],
  lava: [224, 96, 32],
  ice: [150, 200, 230],
};

const BIOME_COLORS: Record<number, [number, number, number]> = {
  [BIOME.OCEAN]: [40, 80, 160],
  [BIOME.DEEP_OCEAN]: [20, 40, 110],
  [BIOME.BEACH]: [230, 220, 150],
  [BIOME.PLAINS]: [130, 190, 90],
  [BIOME.FOREST]: [50, 130, 60],
  [BIOME.BIRCH_FOREST]: [140, 190, 120],
  [BIOME.TAIGA]: [40, 100, 90],
  [BIOME.SNOWY_TAIGA]: [220, 235, 245],
  [BIOME.DESERT]: [230, 200, 100],
  [BIOME.SAVANNA]: [190, 180, 80],
  [BIOME.JUNGLE]: [30, 150, 40],
  [BIOME.SWAMP]: [70, 100, 70],
  [BIOME.MOUNTAINS]: [150, 150, 160],
  [BIOME.CHERRY_GROVE]: [230, 150, 180],
  [BIOME.RIVER]: [90, 150, 210],
};

function buildSectionPng(): Buffer {
  const width = 768;
  const height = 384;
  const columns = 128;
  const xStart = -64;
  const yTop = 159;
  const yBottom = -32;
  const generator = new WorldGenerator(12345);
  const chunks = new Map<number, ReturnType<WorldGenerator["generateChunk"]>>();
  const pixels = new Uint8Array(width * height * 3);
  for (let ci = 0; ci < columns; ci++) {
    const wx = xStart + ci;
    const cx = floorDiv(wx, CHUNK_SIZE);
    let chunk = chunks.get(cx);
    if (!chunk) {
      chunk = generator.generateChunk(cx, 0);
      chunks.set(cx, chunk);
    }
    const lx = floorMod(wx, CHUNK_SIZE);
    for (let y = yTop; y >= yBottom; y--) {
      const state = chunk.getBlockState(lx, y, 0);
      const name = state === 0 ? "air" : blockOf(state).name;
      const [r, g, b] = BLOCK_COLORS[name] ?? [255, 0, 255];
      const rowBase = yTop - y;
      for (let dy = 0; dy < 2; dy++) {
        const py = rowBase * 2 + dy;
        if (py >= height) continue;
        for (let dx = 0; dx < 6; dx++) {
          const px = ci * 6 + dx;
          const offset = (py * width + px) * 3;
          pixels[offset] = r;
          pixels[offset + 1] = g;
          pixels[offset + 2] = b;
        }
      }
    }
  }
  return encodeRgbPng(width, height, pixels);
}

function buildBiomeMap(): { png: Buffer; stats: Record<string, unknown> } {
  const grid = 64;
  const scale = 4;
  const size = grid * scale;
  const pixels = new Uint8Array(size * size * 3);
  const source = new BiomeSource(12345);
  const counts = new Array<number>(15).fill(0);
  for (let gz = 0; gz < grid; gz++) {
    for (let gx = 0; gx < grid; gx++) {
      const biome = source.biomeAt(gx, gz);
      counts[biome]!++;
      const [r, g, b] = BIOME_COLORS[biome] ?? [255, 0, 255];
      for (let dy = 0; dy < scale; dy++) {
        for (let dx = 0; dx < scale; dx++) {
          const px = gx * scale + dx;
          const py = gz * scale + dy;
          const offset = (py * size + px) * 3;
          pixels[offset] = r;
          pixels[offset + 1] = g;
          pixels[offset + 2] = b;
        }
      }
    }
  }
  const ocean = counts[BIOME.OCEAN]! + counts[BIOME.DEEP_OCEAN]!;
  const nonOcean = BIOMES.filter(
    (b) => b.id !== BIOME.OCEAN && b.id !== BIOME.DEEP_OCEAN && counts[b.id]! > 0,
  ).map((b) => b.name);
  return {
    png: encodeRgbPng(size, size, pixels),
    stats: {
      task: "P2-003",
      seed: 12345,
      grid: "64x64",
      columns: grid * grid,
      oceanCount: ocean,
      oceanRatio: ocean / (grid * grid),
      counts: Object.fromEntries(BIOMES.map((b) => [b.name, counts[b.id]!])),
      nonOceanBiomes: nonOcean,
    },
  };
}

function buildCanyonPng(): { png: Buffer; pixelDiffPct: number } {
  const width = 1280;
  const height = 720;
  const scale = 5;
  const cellsX = width / scale;
  const cellsZ = height / scale;
  const render = (): Uint8Array => {
    const carver = new CanyonCarver(12345);
    const pixels = new Uint8Array(width * height * 3);
    for (let cz = 0; cz < cellsZ; cz++) {
      for (let cx = 0; cx < cellsX; cx++) {
        const wx = cx - 128;
        const wz = cz - 72;
        const c = carver.canyonAt(wx, wz);
        const depth = Math.floor(carver.canyonDepthFor(c));
        let r: number;
        let g: number;
        let b: number;
        if (c > 0.9) {
          const t = Math.min(1, depth / 40);
          r = Math.round(200 + 55 * t);
          g = Math.round(120 + 60 * (1 - t));
          b = Math.round(40 + 30 * t);
        } else {
          const shade = Math.round(18 + c * 40);
          r = shade;
          g = shade + 8;
          b = shade + 16;
        }
        for (let dy = 0; dy < scale; dy++) {
          for (let dx = 0; dx < scale; dx++) {
            const px = cx * scale + dx;
            const py = cz * scale + dy;
            const offset = (py * width + px) * 3;
            pixels[offset] = r;
            pixels[offset + 1] = g;
            pixels[offset + 2] = b;
          }
        }
      }
    }
    return pixels;
  };
  const a = render();
  const b = render();
  let differing = 0;
  const totalPixels = width * height;
  for (let i = 0; i < totalPixels; i++) {
    const o = i * 3;
    if (a[o] !== b[o] || a[o + 1] !== b[o + 1] || a[o + 2] !== b[o + 2]) differing++;
  }
  return {
    png: encodeRgbPng(width, height, a),
    pixelDiffPct: (differing / totalPixels) * 100,
  };
}

function buildTreeBoundaryPng(): Buffer {
  const width = 1280;
  const height = 720;
  const scale = 20;
  const cellsX = width / scale;
  const cellsZ = height / scale;
  const gen = new WorldGenerator(12345, {
    caves: false,
    canyons: false,
    ores: false,
    features: true,
  });
  const chunks = new Map<string, ReturnType<WorldGenerator["generateChunk"]>>();
  for (let cz = 0; cz < 3; cz++) {
    for (let cx = 0; cx < 4; cx++) {
      chunks.set(`${cx},${cz}`, gen.generateChunk(cx, cz));
    }
  }
  const topTree = new Map<string, string>();
  for (let wz = 0; wz < cellsZ; wz++) {
    for (let wx = 0; wx < cellsX; wx++) {
      const chunk = chunks.get(`${floorDiv(wx, CHUNK_SIZE)},${floorDiv(wz, CHUNK_SIZE)}`);
      if (!chunk) continue;
      const lx = floorMod(wx, CHUNK_SIZE);
      const lz = floorMod(wz, CHUNK_SIZE);
      for (let y = WORLD_MAX_Y - 1; y >= WORLD_MIN_Y; y--) {
        const state = chunk.getBlockState(lx, y, lz);
        if (state === 0) continue;
        const name = blockOf(state).name;
        if (name.endsWith("_log") || name.endsWith("_leaves")) {
          topTree.set(`${wx},${wz}`, name);
        }
        break;
      }
    }
  }
  const pixels = new Uint8Array(width * height * 3);
  const colorFor = (name: string | undefined, wx: number, wz: number): [number, number, number] => {
    if (name === "oak_log") return [121, 85, 58];
    if (name === "oak_leaves") return [54, 122, 58];
    if (name === "birch_log") return [214, 210, 196];
    if (name === "birch_leaves") return [92, 146, 76];
    if (name === "spruce_log") return [82, 58, 38];
    if (name === "spruce_leaves") return [38, 92, 62];
    if (name === "jungle_log") return [90, 70, 42];
    if (name === "jungle_leaves") return [44, 126, 48];
    if (name === "acacia_log") return [124, 92, 66];
    if (name === "acacia_leaves") return [112, 138, 60];
    if (name === "dark_oak_log") return [58, 42, 28];
    if (name === "dark_oak_leaves") return [40, 84, 42];
    if (name === "cherry_log") return [94, 60, 66];
    if (name === "cherry_leaves") return [224, 152, 184];
    if (name === "mangrove_log") return [78, 54, 42];
    if (name === "mangrove_leaves") return [58, 112, 58];
    const shade = 22 + (((wx * 7 + wz * 13) % 17) | 0);
    return [shade, shade + 8, shade + 14];
  };
  for (let cz = 0; cz < cellsZ; cz++) {
    for (let cx = 0; cx < cellsX; cx++) {
      const blockName = topTree.get(`${cx},${cz}`);
      let [r, g, b] = colorFor(blockName, cx, cz);
      if (blackBoundary(cx) || blackBoundary(cz)) {
        r = 40;
        g = 210;
        b = 230;
      }
      for (let dy = 0; dy < scale; dy++) {
        for (let dx = 0; dx < scale; dx++) {
          const px = cx * scale + dx;
          const py = cz * scale + dy;
          const offset = (py * width + px) * 3;
          pixels[offset] = r;
          pixels[offset + 1] = g;
          pixels[offset + 2] = b;
        }
      }
    }
  }
  return encodeRgbPng(width, height, pixels);
}

function blackBoundary(cell: number): boolean {
  return cell > 0 && cell % CHUNK_SIZE === 0;
}

describe("P2 证据产物", () => {
  it("生成地形剖面与群系分布图（确定性）", () => {
    const sectionA = buildSectionPng();
    const sectionB = buildSectionPng();
    expect(sectionA.equals(sectionB)).toBe(true);
    const mapA = buildBiomeMap();
    const mapB = buildBiomeMap();
    expect(mapA.png.equals(mapB.png)).toBe(true);
    expect(mapA.stats).toEqual(mapB.stats);
    const ratio = mapA.stats.oceanRatio as number;
    const nonOcean = mapA.stats.nonOceanBiomes as string[];
    expect(ratio).toBeGreaterThanOrEqual(0.1);
    expect(ratio).toBeLessThanOrEqual(0.7);
    expect(nonOcean.length).toBeGreaterThanOrEqual(3);
    console.log(
      JSON.stringify({
        sectionBytes: sectionA.length,
        biomeMapBytes: mapA.png.length,
        oceanRatio: ratio,
        nonOceanBiomes: nonOcean,
      }),
    );
    const outDir = process.env.P2_EVIDENCE_OUT;
    if (outDir) {
      mkdirSync(outDir, { recursive: true });
      writeFileSync(join(outDir, "P2-002-terrain-section.png"), sectionA);
      writeFileSync(join(outDir, "P2-003-biome-map-256x256.png"), mapA.png);
      writeFileSync(
        join(outDir, "P2-003-biomes.json"),
        JSON.stringify(mapA.stats, null, 2) + "\n",
      );
    }
  });

  it("生成峡谷视觉基线（两轮像素差异 < 0.5% 且 1280×720）", () => {
    const canyon = buildCanyonPng();
    expect(canyon.pixelDiffPct).toBeLessThan(0.5);
    const header = canyon.png.subarray(0, 24);
    expect(header.readUInt32BE(16)).toBe(1280);
    expect(header.readUInt32BE(20)).toBe(720);
    console.log(
      JSON.stringify({ canyonBytes: canyon.png.length, pixelDiffPct: canyon.pixelDiffPct }),
    );
    const canyonOut = process.env.P2_CANYON_OUT;
    if (canyonOut) {
      mkdirSync(dirname(canyonOut), { recursive: true });
      writeFileSync(canyonOut, canyon.png);
    }
  });

  it("生成 P2-009 树冠跨区块边界视觉证据（1280×720）", () => {
    const png = buildTreeBoundaryPng();
    const header = png.subarray(0, 24);
    expect(header.readUInt32BE(16)).toBe(1280);
    expect(header.readUInt32BE(20)).toBe(720);
    console.log(JSON.stringify({ treeBoundaryBytes: png.length }));
    const out = process.env.P2_TREE_OUT;
    if (out) {
      mkdirSync(dirname(out), { recursive: true });
      writeFileSync(out, png);
    }
  }, 60000);
});
