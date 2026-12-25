import { describe, expect, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { SEA_LEVEL } from '@mc/core';
import { WorldGenerator } from '../src/gen/generator';
import { biomeById } from '../src/gen/biomes';
import { surfaceLayerBlock } from '../src/gen/surface';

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

function chunk(type: string, data: Uint8Array): Buffer {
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
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', new Uint8Array(0)),
  ]);
}

const COLORS: Record<string, [number, number, number]> = {
  grass_block: [95, 159, 53],
  sand: [219, 207, 163],
  gravel: [130, 126, 126],
  stone: [128, 128, 128],
  snow_block: [240, 248, 255],
  dirt: [134, 96, 67],
  sandstone: [216, 203, 155],
  clay: [158, 164, 176],
  water: [63, 118, 228],
  deepslate: [70, 70, 76],
  bedrock: [40, 40, 40],
};

describe('P2-002 地形剖面图', () => {
  it('生成确定性 256×160 RGB 剖面 PNG', () => {
    const generator = new WorldGenerator(12345);
    const width = 256;
    const height = 160;
    const maxY = 127;
    const pixels = new Uint8Array(width * height * 3);
    for (let x = 0; x < width; x++) {
      const h = generator.heightAt(x, 0);
      const biome = generator.biomeAt(x, 0);
      for (let row = 0; row < height; row++) {
        const y = maxY - row;
        let color: [number, number, number] = [190, 220, 245];
        if (y <= h) {
          const depth = h - y;
          if (y === h) color = COLORS[surfaceLayerBlock(biome, h, 0) ?? 'stone'] ?? [128, 128, 128];
          else {
            const layer = surfaceLayerBlock(biome, h, depth);
            if (layer && COLORS[layer]) color = COLORS[layer]!;
            else color = y < 0 ? COLORS.deepslate! : COLORS.stone!;
          }
        } else if (y <= SEA_LEVEL && h < SEA_LEVEL) {
          color = COLORS.water!;
        }
        const offset = (row * width + x) * 3;
        pixels[offset] = color[0];
        pixels[offset + 1] = color[1];
        pixels[offset + 2] = color[2];
      }
    }
    mkdirSync('docs/evidence/p2', { recursive: true });
    const png = encodeRgbPng(width, height, pixels);
    writeFileSync('docs/evidence/p2/terrain-profile.png', png);
    expect(png.readUInt32BE(16)).toBe(width);
    expect(png.readUInt32BE(20)).toBe(height);
    expect(biomeById(generator.biomeAt(0, 0)).name.length).toBeGreaterThan(0);
  });
});
