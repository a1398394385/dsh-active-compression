#!/usr/bin/env node
// P1-007 A4：生成 Perlin 与 Simplex 256×256 灰度对比图（无轴向条纹人工判读证据）。
import { mkdirSync, writeFileSync } from 'node:fs';
import { PNG } from 'pngjs';
import { PerlinNoise, SimplexNoise } from '../packages/math/src/noise.ts';

const SIZE = 256;
const SCALE = 0.035;

function render(name, noise) {
  const png = new PNG({ width: SIZE, height: SIZE });
  let min = Infinity;
  let max = -Infinity;
  const values = new Float64Array(SIZE * SIZE);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const v = noise.noise2(x * SCALE, y * SCALE);
      values[y * SIZE + x] = v;
      if (v < min) min = v;
      if (v > max) max = v;
    }
  }
  const span = max - min || 1;
  for (let i = 0; i < SIZE * SIZE; i++) {
    const g = Math.max(0, Math.min(255, Math.round(((values[i] - min) / span) * 255)));
    png.data[i * 4] = g;
    png.data[i * 4 + 1] = g;
    png.data[i * 4 + 2] = g;
    png.data[i * 4 + 3] = 255;
  }
  const out = `docs/evidence/p1/noise-${name}-256.png`;
  mkdirSync('docs/evidence/p1', { recursive: true });
  writeFileSync(out, PNG.sync.write(png));
  let dxSum = 0; let dySum = 0; let dxCount = 0; let dyCount = 0;
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const v = values[y * SIZE + x] ?? 0;
      if (x + 1 < SIZE) { dxSum += Math.abs(v - (values[y * SIZE + x + 1] ?? 0)); dxCount++; }
      if (y + 1 < SIZE) { dySum += Math.abs(v - (values[(y + 1) * SIZE + x] ?? 0)); dyCount++; }
    }
  }
  const meanDx = dxSum / dxCount;
  const meanDy = dySum / dyCount;
  const ratio = meanDx / meanDy;
  console.log(`${name}: ${out} ${SIZE}x${SIZE} min=${min.toFixed(4)} max=${max.toFixed(4)} meanDx=${meanDx.toFixed(5)} meanDy=${meanDy.toFixed(5)} anisotropyRatio=${ratio.toFixed(3)}`);
  if (ratio < 0.8 || ratio > 1.25) { console.error(`${name} 疑似轴向条纹伪影 ratio=${ratio.toFixed(3)}`); process.exitCode = 1; }
}

render('perlin', new PerlinNoise(1337));
render('simplex', new SimplexNoise(1337));