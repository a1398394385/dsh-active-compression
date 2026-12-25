import { SEA_LEVEL } from "@mc/core";
import { BIOME, BIOMES } from "./biomes";

export const SNOW_LINE_Y = 120;
export const LAVA_SURFACE_MAX_Y = -54;

export function isMyceliumPatch(worldX: number, worldZ: number): boolean {
  let h = Math.imul(worldX | 0, 73856093) ^ Math.imul(worldZ | 0, 19349663);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h & 0x3ff) === 0;
}

// 返回 depth 深度处应替换的方块名；空字符串表示保留 stageNoise 的石头/深板岩填充。
export function surfaceBlockFor(
  biome: number,
  height: number,
  depth: number,
  worldX: number,
  worldZ: number,
): string {
  const def = BIOMES[biome];
  if (!def) throw new RangeError(`未知生物群系 id: ${biome}`);
  if (height <= LAVA_SURFACE_MAX_Y) {
    return depth === 0 ? "lava" : "";
  }
  if (height < SEA_LEVEL) {
    if (depth <= 1) return def.underWater;
    if (depth <= 3) return def.subSurface;
    return "";
  }
  if (biome === BIOME.DESERT) {
    if (depth <= 3) return "sand";
    if (depth <= 8) return "sandstone";
    return "";
  }
  if (
    depth === 0 &&
    def.surface === "grass_block" &&
    isMyceliumPatch(worldX, worldZ)
  ) {
    return "mycelium";
  }
  if (depth === 0) return def.surface;
  if (depth <= 3) return def.subSurface;
  return "";
}
