import { SEA_LEVEL } from '@mc/core';
import { BIOME_IDS, biomeById } from './biomes';

export const SNOW_LINE = 120;

export type SurfaceCategory =
  | 'grass'
  | 'sand'
  | 'gravel'
  | 'snow'
  | 'mycelium'
  | 'underwater'
  | 'lava'
  | 'deepslate';

export interface SurfaceOptions {
  mycelium?: boolean;
  lavaSurface?: boolean;
}

export function baseRockBlock(y: number): 'deepslate' | 'stone' {
  return y < 0 ? 'deepslate' : 'stone';
}

export function surfaceLayerBlock(
  biomeId: number,
  height: number,
  depth: number,
  options: SurfaceOptions = {},
): string | null {
  const biome = biomeById(biomeId);
  if (depth === 0) {
    if (height > SNOW_LINE) return 'snow_block';
    if (options.mycelium) return 'mycelium';
    if (options.lavaSurface) return 'magma_block';
    if (height < SEA_LEVEL) return biome.underWater;
    return biome.surface;
  }
  if (height > SNOW_LINE && depth <= 2) return 'snow_block';
  if (options.lavaSurface && depth <= 2) return 'magma_block';
  if (height < SEA_LEVEL) {
    return depth <= 3 ? biome.underWater : null;
  }
  if (biomeId === BIOME_IDS.DESERT) {
    if (depth <= 3) return 'sand';
    if (depth <= 8) return 'sandstone';
    return null;
  }
  if (depth <= 3) return biome.subSurface;
  return null;
}

export function surfaceBlockAt(biomeId: number, height: number, options: SurfaceOptions = {}): string {
  return surfaceLayerBlock(biomeId, height, 0, options) ?? baseRockBlock(height);
}

export function coveredSurfaceCategories(): SurfaceCategory[] {
  return ['grass', 'sand', 'gravel', 'snow', 'mycelium', 'underwater', 'lava', 'deepslate'];
}
