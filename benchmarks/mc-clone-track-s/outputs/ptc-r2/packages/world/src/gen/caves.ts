// 三套 3D 噪声洞穴系统（cheese/spaghetti/noodle）与类型位掩码查询。

import { PerlinNoise } from '@mc/math';

export const CAVE_CHEESE = 1;
export const CAVE_SPAGHETTI = 2;
export const CAVE_NOODLE = 4;

export const CHEESE_THRESHOLD = 0.24;
export const SPAGHETTI_WIDTH = 0.085;
export const NOODLE_WIDTH = 0.055;
// 固定采样原点偏移，避免噪声格点与世界原点重合带来的退化分布。
const CAVE_OFFSET_X = 3406;
const CAVE_OFFSET_Z = 16565;

function mix(seed: number, salt: number): number {
  let h = (seed | 0) ^ Math.imul(salt, 0x9e3779b9);
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

export function classifyCaveFields(cheese: number, s1: number, s2: number, n1: number, n2: number): number {
  let mask = 0;
  if (cheese > CHEESE_THRESHOLD) mask |= CAVE_CHEESE;
  if (Math.abs(s1) < SPAGHETTI_WIDTH && Math.abs(s2) < SPAGHETTI_WIDTH) mask |= CAVE_SPAGHETTI;
  if (Math.abs(n1) < NOODLE_WIDTH && Math.abs(n2) < NOODLE_WIDTH) mask |= CAVE_NOODLE;
  return mask;
}

export class CaveSystem {
  readonly seed: number;
  private readonly cheeseNoise: PerlinNoise;
  private readonly spaghettiA: PerlinNoise;
  private readonly spaghettiB: PerlinNoise;
  private readonly noodleA: PerlinNoise;
  private readonly noodleB: PerlinNoise;

  constructor(seed: number) {
    this.seed = seed;
    this.cheeseNoise = new PerlinNoise(mix(seed, 1101));
    this.spaghettiA = new PerlinNoise(mix(seed, 1202));
    this.spaghettiB = new PerlinNoise(mix(seed, 1303));
    this.noodleA = new PerlinNoise(mix(seed, 1404));
    this.noodleB = new PerlinNoise(mix(seed, 1505));
  }

  sampleFields(x: number, y: number, z: number, out: Float32Array, offset = 0): void {
    const sx = x + CAVE_OFFSET_X; const sz = z + CAVE_OFFSET_Z;
    out[offset] = this.cheeseNoise.noise3(sx * 0.018, y * 0.03, sz * 0.018);
    out[offset + 1] = this.spaghettiA.noise3(sx * 0.026, y * 0.036, sz * 0.026);
    out[offset + 2] = this.spaghettiB.noise3(sx * 0.026 + 31.7, y * 0.036 - 11.3, sz * 0.026 + 7.1);
    out[offset + 3] = this.noodleA.noise3(sx * 0.052, y * 0.065, sz * 0.052);
    out[offset + 4] = this.noodleB.noise3(sx * 0.052 - 19.2, y * 0.065 + 23.4, sz * 0.052 - 5.8);
  }

  caveTypes(x: number, y: number, z: number): number {
    const sx = x + CAVE_OFFSET_X; const sz = z + CAVE_OFFSET_Z;
    const cheese = this.cheeseNoise.noise3(sx * 0.018, y * 0.03, sz * 0.018);
    const s1 = this.spaghettiA.noise3(sx * 0.026, y * 0.036, sz * 0.026);
    const s2 = this.spaghettiB.noise3(sx * 0.026 + 31.7, y * 0.036 - 11.3, sz * 0.026 + 7.1);
    const n1 = this.noodleA.noise3(sx * 0.052, y * 0.065, sz * 0.052);
    const n2 = this.noodleB.noise3(sx * 0.052 - 19.2, y * 0.065 + 23.4, sz * 0.052 - 5.8);
    return classifyCaveFields(cheese, s1, s2, n1, n2);
  }
}