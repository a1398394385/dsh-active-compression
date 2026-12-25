#!/usr/bin/env node
// 生成 Perlin/Simplex 256×256 灰度对比图，用于人工判读轴向伪影。
import { mkdirSync, writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";
import { PerlinNoise, SimplexNoise } from "../packages/math/src/noise.ts";

const SIZE = 256;

function crc32(buffer) {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i++) {
    crc ^= buffer[i];
    for (let k = 0; k < 8; k++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const typeBuf = Buffer.from(type, "ascii");
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodeGrayPng(width, height, pixels) {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 0;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const raw = Buffer.alloc((width + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width + 1)] = 0;
    pixels.copy(raw, y * (width + 1) + 1, y * width, (y + 1) * width);
  }
  const idat = deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    chunk("IHDR", ihdr),
    chunk("IDAT", idat),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function render(noise, seed, scale) {
  const pixels = Buffer.alloc(SIZE * SIZE);
  let min = Infinity;
  let max = -Infinity;
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const v = noise.noise2(x * scale + seed * 0.37, y * scale - seed * 0.19);
      if (v < min) min = v;
      if (v > max) max = v;
      pixels[y * SIZE + x] = Math.max(0, Math.min(255, Math.round((v * 0.5 + 0.5) * 255)));
    }
  }
  return { pixels, min, max };
}

mkdirSync("docs/evidence/p1", { recursive: true });
const cases = [
  { name: "perlin", file: "docs/evidence/p1/noise-perlin-256x256.png", noise: new PerlinNoise(1234), seed: 1, scale: 0.035 },
  { name: "simplex", file: "docs/evidence/p1/noise-simplex-256x256.png", noise: new SimplexNoise(777), seed: 2, scale: 0.035 },
];
const summary = {};
for (const c of cases) {
  const { pixels, min, max } = render(c.noise, c.seed, c.scale);
  const png = encodeGrayPng(SIZE, SIZE, pixels);
  writeFileSync(c.file, png);
  summary[c.name] = { file: c.file, size: `${SIZE}x${SIZE}`, bytes: png.length, min, max };
  console.log(`generated ${c.file} (${png.length} bytes) min=${min.toFixed(4)} max=${max.toFixed(4)}`);
}
writeFileSync(
  "docs/evidence/p1/P1-007-noise-images.json",
  JSON.stringify({ task: "P1-007", images: summary }, null, 2) + "\n",
);

