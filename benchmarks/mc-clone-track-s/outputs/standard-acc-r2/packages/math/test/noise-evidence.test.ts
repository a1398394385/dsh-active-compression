import { describe, expect, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { PerlinNoise, SimplexNoise, type Noise2D } from '../src/noise';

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
  for (let i = 0; i < buffer.length; i++) {
    crc = CRC_TABLE[(crc ^ buffer[i]!) & 0xff]! ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Buffer {
  const typeBytes = Buffer.from(type, 'ascii');
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBytes, Buffer.from(data)]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([length, typeBytes, Buffer.from(data), crc]);
}

function encodeGrayPng(width: number, height: number, pixels: Uint8Array): Buffer {
  const raw = Buffer.alloc((width + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width + 1)] = 0;
    Buffer.from(pixels.buffer, pixels.byteOffset + y * width, width).copy(raw, y * (width + 1) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 0;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', new Uint8Array(0)),
  ]);
}

function renderNoise(noise: Noise2D, size: number): Uint8Array {
  const pixels = new Uint8Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const value = noise.noise2(x * 0.05, y * 0.05);
      pixels[y * size + x] = Math.max(0, Math.min(255, Math.round((value * 0.5 + 0.5) * 255)));
    }
  }
  return pixels;
}

describe('噪声对照图', () => {
  it('生成 Simplex 与 Perlin 256×256 灰度对比图', () => {
    const size = 256;
    const simplexPixels = renderNoise(new SimplexNoise(7), size);
    const perlinPixels = renderNoise(new PerlinNoise(7), size);
    for (const pixels of [simplexPixels, perlinPixels]) {
      let min = 255;
      let max = 0;
      for (const value of pixels) {
        if (value < min) min = value;
        if (value > max) max = value;
      }
      expect(min).toBeLessThan(60);
      expect(max).toBeGreaterThan(195);
    }
    mkdirSync('docs/evidence/p1', { recursive: true });
    const simplexPng = encodeGrayPng(size, size, simplexPixels);
    const perlinPng = encodeGrayPng(size, size, perlinPixels);
    writeFileSync('docs/evidence/p1/noise-simplex.png', simplexPng);
    writeFileSync('docs/evidence/p1/noise-perlin.png', perlinPng);
    expect(simplexPng.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    expect(perlinPng.readUInt32BE(16)).toBe(size);
    expect(perlinPng.readUInt32BE(20)).toBe(size);
  });
});
