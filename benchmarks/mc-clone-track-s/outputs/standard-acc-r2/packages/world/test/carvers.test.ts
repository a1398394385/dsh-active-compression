import { describe, expect, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { SEA_LEVEL, WORLD_MIN_Y, blockOf, defaultState } from '@mc/core';
import { AQUIFER_MAX_Y, AQUIFER_MIN_Y, LAVA_LEVEL, WorldGenerator } from '../src';
import { ChunkColumn } from '../src/chunk';

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i++) crc = CRC_TABLE[(crc ^ buffer[i]!) & 0xff]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Uint8Array): Buffer {
  const typeBytes = Buffer.from(type, 'ascii');
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBytes, Buffer.from(data)])), 0);
  return Buffer.concat([length, typeBytes, Buffer.from(data), crc]);
}

function encodeRgbPng(width: number, height: number, pixels: Uint8Array): Buffer {
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 3 + 1)] = 0;
    Buffer.from(pixels.buffer, pixels.byteOffset + y * width * 3, width * 3).copy(raw, y * (width * 3 + 1) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw)),
    pngChunk('IEND', new Uint8Array(0)),
  ]);
}

describe('P2-006 峡谷 carver + 含水层 + 地下水 + 岩浆湖', () => {
  it('地下水不悬空：4×4 区块每格含水层水下方为方块或水', () => {
    const generator = new WorldGenerator(12345);
    const water = defaultState('water');
    let checked = 0;
    let violations = 0;
    for (let cz = 0; cz < 4; cz++) {
      for (let cx = 0; cx < 4; cx++) {
        const column = generator.generateChunk(cx, cz);
        for (let lx = 0; lx < 16; lx++) {
          for (let lz = 0; lz < 16; lz++) {
            for (let y = AQUIFER_MIN_Y; y <= AQUIFER_MAX_Y; y++) {
              if (column.getBlockState(lx, y, lz) !== water) continue;
              checked++;
              const below = column.getBlockState(lx, y - 1, lz);
              if (below === 0) violations++;
              else if (below !== water && !blockOf(below).solid) violations++;
            }
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(0);
    expect(violations).toBe(0);
  });

  it('峡谷：强噪声列占比约 3.7%、强列垂直空腔≥18、cuts/columns>0.5、最深约 40', () => {
    const generator = new WorldGenerator(12345);
    let strongColumns = 0;
    let totalColumns = 0;
    let maxC = Number.NEGATIVE_INFINITY;
    let maxX = 0;
    let maxZ = 0;
    for (let x = 0; x < 1024; x += 8) {
      for (let z = 0; z < 1024; z += 8) {
        totalColumns++;
        const c = generator.canyonAt(x, z);
        if (c > 0.9) strongColumns++;
        if (c > maxC) {
          maxC = c;
          maxX = x;
          maxZ = z;
        }
      }
    }
    const strongRatio = strongColumns / totalColumns;
    expect(strongRatio).toBeGreaterThan(0.02);
    expect(strongRatio).toBeLessThan(0.055);
    expect(generator.canyonCarver.depthFor(1.0)).toBeCloseTo(40, 5);
    expect(generator.canyonCarver.depthFor(0.95)).toBeCloseTo(24, 5);
    expect(generator.canyonCarver.depthFor(0.9)).toBeCloseTo(8, 5);
    let cuts = 0;
    let strongSampled = 0;
    let maxCavity = 0;
    let maxDepth = 0;
    const baseCx = Math.floor(maxX / 16);
    const baseCz = Math.floor(maxZ / 16);
    for (let dcz = -1; dcz <= 2; dcz++) {
      for (let dcx = -1; dcx <= 2; dcx++) {
        const cx = baseCx + dcx;
        const cz = baseCz + dcz;
        const column = generator.generateChunk(cx, cz);
        for (let lx = 0; lx < 16; lx++) {
          for (let lz = 0; lz < 16; lz++) {
            const wx = cx * 16 + lx;
            const wz = cz * 16 + lz;
            const c = generator.canyonAt(wx, wz);
            if (c <= 0.9) continue;
            strongSampled++;
            const height = generator.heightAt(wx, wz);
            const depth = generator.canyonCarver.carveDepthFor(c);
            maxDepth = Math.max(maxDepth, depth);
            let cavity = 0;
            for (let y = height - depth; y <= height - 1; y++) {
              if (column.getBlockState(lx, y, lz) === 0) cavity++;
            }
            if (cavity > maxCavity) maxCavity = cavity;
            if (cavity >= 18) cuts++;
          }
        }
      }
    }
    expect(strongSampled).toBeGreaterThan(0);
    expect(cuts / strongSampled).toBeGreaterThan(0.5);
    expect(maxCavity).toBeGreaterThanOrEqual(18);
    expect(maxDepth).toBeLessThanOrEqual(40);
    expect(maxDepth).toBeGreaterThanOrEqual(30);
  });

  it('岩浆湖：y<-48 空腔填岩浆且同种子雕刻结果确定', () => {
    const generator = new WorldGenerator(12345);
    const generator2 = new WorldGenerator(12345);
    const lava = defaultState('lava');
    let lavaCount = 0;
    let mismatches = 0;
    for (let cz = 0; cz < 2; cz++) {
      for (let cx = 0; cx < 2; cx++) {
        const a = generator.generateChunk(cx, cz);
        const b = generator2.generateChunk(cx, cz);
        for (let lx = 0; lx < 16; lx++) {
          for (let lz = 0; lz < 16; lz++) {
            const height = generator.heightAt(cx * 16 + lx, cz * 16 + lz);
            for (let y = WORLD_MIN_Y + 1; y < LAVA_LEVEL; y++) {
              const sa = a.getBlockState(lx, y, lz);
              const sb = b.getBlockState(lx, y, lz);
              if (sa !== sb) mismatches++;
              if (sa === lava) lavaCount++;
            }
          }
        }
        expect(a.getHeightmapHeight('motionBlocking', 0, 0)).toBeLessThanOrEqual(SEA_LEVEL + 300);
      }
    }
    expect(lavaCount).toBeGreaterThan(0);
    expect(mismatches).toBe(0);
  });

  it('峡谷视觉基线 docs/screenshots/baseline/canyon.png（1280×720）', () => {
    const generator = new WorldGenerator(12345);
    let bestZ = 0;
    let bestScore = -1;
    for (let z = 0; z < 256; z += 4) {
      let score = 0;
      for (let x = 0; x < 256; x += 4) if (generator.canyonAt(x, z) > 0.9) score++;
      if (score > bestScore) {
        bestScore = score;
        bestZ = z;
      }
    }
    expect(bestScore).toBeGreaterThan(0);
    const cz = Math.floor(bestZ / 16);
    const lz = bestZ % 16;
    const columns = [];
    for (let cx = 0; cx < 16; cx++) {
      const column = new ChunkColumn(cx, cz);
      generator.generateIntoColumn(column, cx, cz, { ores: false, features: false });
      columns.push(column);
    }
    const width = 1280;
    const height = 720;
    const pixels = new Uint8Array(width * height * 3);
    const water = defaultState('water');
    const colors: Record<string, [number, number, number]> = {
      sky: [170, 205, 238],
      grass: [94, 157, 52],
      stone: [128, 128, 128],
      deepslate: [66, 66, 74],
      water: [56, 108, 216],
      lava: [234, 92, 32],
      cavity: [245, 178, 66],
      sand: [219, 207, 163],
    };
    for (let py = 0; py < height; py++) {
      const wy = 150 - Math.floor((py * 220) / height);
      for (let px = 0; px < width; px++) {
        const wx = Math.floor(px / 5);
        const cx = Math.floor(wx / 16);
        const lx = wx % 16;
        const column = columns[cx]!;
        const top = generator.heightAt(wx, bestZ);
        const stateId = column.getBlockState(lx, wy, lz);
        let color = colors.sky!;
        if (stateId === water) color = colors.water!;
        else if (stateId !== 0) {
          const id = blockOf(stateId).id;
          if (id.includes('lava')) color = colors.lava!;
          else if (wy < 0) color = colors.deepslate!;
          else if (wy === top) color = id.includes('sand') ? colors.sand! : colors.grass!;
          else if (stateId === defaultState('stone') || id.includes('ore') || id.includes('deepslate')) color = colors.stone!;
          else color = colors.grass!;
        } else if (wy < top && wy > WORLD_MIN_Y + 1 && wy <= SEA_LEVEL + 20) {
          color = colors.cavity!;
        }
        const offset = (py * width + px) * 3;
        pixels[offset] = color[0];
        pixels[offset + 1] = color[1];
        pixels[offset + 2] = color[2];
      }
    }
    mkdirSync('docs/screenshots/baseline', { recursive: true });
    const png = encodeRgbPng(width, height, pixels);
    writeFileSync('docs/screenshots/baseline/canyon.png', png);
    expect(png.readUInt32BE(16)).toBe(1280);
    expect(png.readUInt32BE(20)).toBe(720);
    expect(png.length).toBeGreaterThan(10000);
  });
});
