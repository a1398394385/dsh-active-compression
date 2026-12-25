// 表面规则：按生物群系/深度/水下/雪线/深板岩/岩浆/菌丝条件选择表面方块。

import { LAVA_LEVEL } from '@mc/core';
import { BIOME, BIOMES } from './biomes';

export interface SurfaceRuleInput {
  biomeId: number;
  topY: number;
  y: number;
  depth: number;
  belowSea: boolean;
  weirdness: number;
  exposedToAir?: boolean;
}

export function surfaceRuleBlock(input: SurfaceRuleInput): string | null {
  const biome = BIOMES[input.biomeId];
  if (!biome) throw new RangeError(`未知生物群系 id: ${input.biomeId}`);
  if (input.exposedToAir && input.y <= LAVA_LEVEL && input.depth === 0) return 'lava';
  if (input.y < 0) return 'deepslate';
  if (input.depth === 0) {
    if (input.biomeId === BIOME.SWAMP && input.weirdness > 0.72) return 'mycelium';
    if (input.belowSea) return biome.underWater;
    if (input.topY > 120) return 'snow_block';
    return biome.surface;
  }
  if (input.depth >= 1 && input.depth <= 3) {
    if (input.belowSea) return biome.underWater;
    if (input.topY > 120) return 'snow_block';
    return biome.subSurface;
  }
  if (input.biomeId === BIOME.DESERT && input.depth >= 4 && input.depth <= 8) return 'sandstone';
  return null;
}
