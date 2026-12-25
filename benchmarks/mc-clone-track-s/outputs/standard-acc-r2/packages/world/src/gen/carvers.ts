import { PerlinNoise } from '@mc/math';
import { blockOf } from '@mc/core';

export const CANYON_THRESHOLD = 0.9;
export const CANYON_DEPTH_SCALE = 320;
export const CANYON_MAX_DEPTH = 40;
export const CANYON_MIN_CAVITY = 18;
export const LAVA_LEVEL = -48;
export const AQUIFER_MIN_Y = -36;
export const AQUIFER_MAX_Y = -4;
export const AQUIFER_CHEESE_THRESHOLD = 0.42;

export class CanyonCarver {
  private readonly noise: PerlinNoise;

  constructor(seed = 12345) {
    this.noise = new PerlinNoise((seed + 2003) >>> 0);
  }

  canyonAt(x: number, z: number): number {
    return 0.5 + 0.86 * this.noise.noise2(x * 0.012, z * 0.012);
  }

  depthFor(canyonFactor: number): number {
    return Math.min(CANYON_MAX_DEPTH, 8 + (canyonFactor - CANYON_THRESHOLD) * CANYON_DEPTH_SCALE);
  }

  carveDepthFor(canyonFactor: number): number {
    if (canyonFactor <= CANYON_THRESHOLD) return 0;
    return Math.max(CANYON_MIN_CAVITY, Math.min(CANYON_MAX_DEPTH, Math.round(this.depthFor(canyonFactor))));
  }
}

export function isSolidOrWaterState(stateId: number): boolean {
  if (stateId === 0) return false;
  const block = blockOf(stateId);
  return block.solid || block.id === 'mc:water';
}
