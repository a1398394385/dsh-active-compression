// 视锥与距离剔除辅助。

import { aabbInFrustum, type AABB, type Plane } from '@mc/math';
import type { TerrainBounds } from './renderer';

export function boundsToAABB(bounds: TerrainBounds): AABB {
  return { minX: bounds.minX, minY: bounds.minY, minZ: bounds.minZ, maxX: bounds.maxX, maxY: bounds.maxY, maxZ: bounds.maxZ };
}

export function inFrustum(planes: readonly Plane[], bounds: TerrainBounds): boolean {
  return aabbInFrustum(planes, boundsToAABB(bounds));
}

export function withinViewDistance(cx: number, cz: number, cameraX: number, cameraZ: number, viewDistanceChunks: number): boolean {
  const cameraChunkX = Math.floor(cameraX / 16); const cameraChunkZ = Math.floor(cameraZ / 16);
  return Math.max(Math.abs(cx - cameraChunkX), Math.abs(cz - cameraChunkZ)) <= viewDistanceChunks;
}
