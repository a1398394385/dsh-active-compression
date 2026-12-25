// 峡谷 carver、洞穴雕刻、地下水含水层与岩浆湖填充。

import { AQUIFER_LEVEL, CANYON_DEPTH_SCALE, LAVA_LEVEL, SEA_LEVEL, SECTION_SIZE, WORLD_MAX_Y, WORLD_MIN_Y, blocks } from '@mc/core';
import { PerlinNoise, fbm2 } from '@mc/math';
import { CaveSystem, classifyCaveFields } from './caves';
import type { ChunkColumn } from '../chunk';

export const CANYON_THRESHOLD = 0.9;
export const CANYON_NOISE_FREQ = 0.03;
export const WATER_TABLE = AQUIFER_LEVEL;

function mix(seed: number, salt: number): number {
  let h = (seed | 0) ^ Math.imul(salt, 0x9e3779b9);
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

export class CanyonSystem {
  readonly seed: number;
  private readonly noise: PerlinNoise;

  constructor(seed: number) {
    this.seed = seed;
    this.noise = new PerlinNoise(mix(seed, 2101));
  }

  canyonAt(x: number, z: number): number {
    const raw = fbm2(this.noise, x * CANYON_NOISE_FREQ, z * CANYON_NOISE_FREQ, 2);
    return Math.min(1, Math.max(0, 0.5 + raw * 1.286));
  }

  canyonDepthAt(x: number, z: number): number {
    const c = this.canyonAt(x, z);
    if (c <= CANYON_THRESHOLD) return 0;
    return 8 + (c - CANYON_THRESHOLD) * CANYON_DEPTH_SCALE;
  }
}

export class CarverSystem {
  readonly seed: number;
  readonly caves: CaveSystem;
  readonly canyons: CanyonSystem;

  constructor(seed: number) {
    this.seed = seed;
    this.caves = new CaveSystem(seed);
    this.canyons = new CanyonSystem(seed);
  }

  canyonAt(x: number, z: number): number {
    return this.canyons.canyonAt(x, z);
  }

  caveTypes(x: number, y: number, z: number): number {
    return this.caves.caveTypes(x, y, z);
  }

  private recomputeColumnHeightmaps(chunk: ChunkColumn, lx: number, lz: number, startY: number): void {
    const col = lx + lz * 16;
    let surface = 0;
    let motion = 0;
    let ocean = 0;
    for (let y = Math.min(WORLD_MAX_Y - 1, startY); y >= WORLD_MIN_Y; y--) {
      const stateId = chunk.getBlockState(lx, y, lz);
      if (stateId === 0) continue;
      const block = blocks.state(stateId).block;
      const encoded = y + 1 - WORLD_MIN_Y;
      if (surface === 0) surface = encoded;
      if (motion === 0 && block.solid && !block.liquid) motion = encoded;
      if (ocean === 0 && block.solid && !block.liquid && !block.alphaTest) ocean = encoded;
      if (surface !== 0 && motion !== 0 && ocean !== 0) break;
    }
    chunk.surface[col] = surface;
    chunk.motionBlocking[col] = motion;
    chunk.oceanFloor[col] = ocean;
  }

  carveChunk(chunk: ChunkColumn, heights: Int16Array): void {
    const waterState = blocks.stateOf('water');
    const lavaState = blocks.stateOf('lava');
    const step = 4;
    const nx = 5;
    const nz = 5;
    let maxHeight = 0;
    for (let i = 0; i < 256; i++) {
      const h = heights[i] ?? 0;
      if (h > maxHeight) maxHeight = h;
    }
    const ny = Math.ceil((maxHeight - WORLD_MIN_Y) / step) + 2;
    const total = nx * nz * ny;
    const fields: Float32Array[] = [];
    for (let f = 0; f < 5; f++) fields.push(new Float32Array(total));
    const sample = new Float32Array(5);
    for (let gz = 0; gz < nz; gz++) {
      for (let gx = 0; gx < nx; gx++) {
        const wx = chunk.x0 + gx * step;
        const wz = chunk.z0 + gz * step;
        for (let gy = 0; gy < ny; gy++) {
          const wy = WORLD_MIN_Y + gy * step;
          this.caves.sampleFields(wx, wy, wz, sample, 0);
          const index = (gz * nx + gx) * ny + gy;
          for (let f = 0; f < 5; f++) fields[f]![index] = sample[f]!;
        }
      }
    }
    const colFields = new Float32Array(5 * ny);
    const affected = new Uint8Array(256);
    for (let lz = 0; lz < 16; lz++) {
      for (let lx = 0; lx < 16; lx++) {
        const gx = lx >> 2;
        const gz = lz >> 2;
        const fx = (lx & 3) / 4;
        const fz = (lz & 3) / 4;
        for (let gy = 0; gy < ny; gy++) {
          const i00 = (gz * nx + gx) * ny + gy;
          const i10 = (gz * nx + gx + 1) * ny + gy;
          const i01 = ((gz + 1) * nx + gx) * ny + gy;
          const i11 = ((gz + 1) * nx + gx + 1) * ny + gy;
          for (let f = 0; f < 5; f++) {
            const arr = fields[f]!;
            const a = arr[i00]! + (arr[i10]! - arr[i00]!) * fx;
            const b = arr[i01]! + (arr[i11]! - arr[i01]!) * fx;
            colFields[f * ny + gy] = a + (b - a) * fz;
          }
        }
        const col = lx + lz * 16;
        const height = heights[col] ?? 0;
        const wx = chunk.x0 + lx;
        const wz = chunk.z0 + lz;
        const canyon = this.canyons.canyonAt(wx, wz);
        const canyonActive = canyon > CANYON_THRESHOLD;
        const canyonDepth = canyonActive ? Math.round(8 + (canyon - CANYON_THRESHOLD) * CANYON_DEPTH_SCALE) : 0;
        const canyonBottom = height - canyonDepth + 1;
        for (let y = WORLD_MIN_Y + 1; y <= height; y++) {
          const yi = y - WORLD_MIN_Y;
          const gy = yi >> 2;
          const fy = (yi & 3) / 4;
          const c = colFields[gy]! + (colFields[gy + 1]! - colFields[gy]!) * fy;
          const s1 = colFields[ny + gy]! + (colFields[ny + gy + 1]! - colFields[ny + gy]!) * fy;
          const s2 = colFields[2 * ny + gy]! + (colFields[2 * ny + gy + 1]! - colFields[2 * ny + gy]!) * fy;
          const n1 = colFields[3 * ny + gy]! + (colFields[3 * ny + gy + 1]! - colFields[3 * ny + gy]!) * fy;
          const n2 = colFields[4 * ny + gy]! + (colFields[4 * ny + gy + 1]! - colFields[4 * ny + gy]!) * fy;
          const mask = classifyCaveFields(c, s1, s2, n1, n2);
          const canyonCell = canyonActive && y >= canyonBottom;
          if (mask === 0 && !canyonCell) continue;
          if (height < SEA_LEVEL && y === height) continue;
          const fill = y <= LAVA_LEVEL ? lavaState : y <= WATER_TABLE ? waterState : 0;
          const shifted = y - WORLD_MIN_Y;
          const sectionIndex = shifted >> 4;
          let section = chunk.sections[sectionIndex];
          if (!section) section = chunk.ensureSection(sectionIndex);
          const localY = shifted & 15;
          const oldState = section.getLocal(lx, localY, lz);
          if (oldState === fill) continue;
          section.setLocal(lx, localY, lz, fill);
          if (y === height || (canyonActive && y >= height - 1)) affected[col] = 1;
        }
        if (affected[col]) this.recomputeColumnHeightmaps(chunk, lx, lz, Math.max(SEA_LEVEL, height) + 5);
      }
    }
    chunk.dirty = true;
  }
}