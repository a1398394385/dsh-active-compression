// Amanatides–Woo DDA 体素射线遍历：返回命中体素、进入面与距离。

import type { Vec3 } from './vec3';

export type BlockFace = 'north' | 'south' | 'east' | 'west' | 'up' | 'down' | 'inside';

export interface VoxelHit {
  x: number;
  y: number;
  z: number;
  face: BlockFace;
  distance: number;
}

export type SolidQuery = (x: number, y: number, z: number) => boolean;

export function ddaVoxelRaycast(
  origin: Vec3,
  direction: Vec3,
  maxDistance: number,
  isSolid: SolidQuery
): VoxelHit | null {
  const len = Math.hypot(direction[0], direction[1], direction[2]);
  if (len === 0) return null;
  const dx = direction[0] / len;
  const dy = direction[1] / len;
  const dz = direction[2] / len;
  const ox = origin[0];
  const oy = origin[1];
  const oz = origin[2];
  let x = Math.floor(ox);
  let y = Math.floor(oy);
  let z = Math.floor(oz);
  if (isSolid(x, y, z)) return { x, y, z, face: 'inside', distance: 0 };
  const stepX = dx > 0 ? 1 : dx < 0 ? -1 : 0;
  const stepY = dy > 0 ? 1 : dy < 0 ? -1 : 0;
  const stepZ = dz > 0 ? 1 : dz < 0 ? -1 : 0;
  const tDeltaX = stepX !== 0 ? Math.abs(1 / dx) : Infinity;
  const tDeltaY = stepY !== 0 ? Math.abs(1 / dy) : Infinity;
  const tDeltaZ = stepZ !== 0 ? Math.abs(1 / dz) : Infinity;
  let tMaxX = stepX > 0 ? (x + 1 - ox) / dx : stepX < 0 ? (ox - x) / -dx : Infinity;
  let tMaxY = stepY > 0 ? (y + 1 - oy) / dy : stepY < 0 ? (oy - y) / -dy : Infinity;
  let tMaxZ = stepZ > 0 ? (z + 1 - oz) / dz : stepZ < 0 ? (oz - z) / -dz : Infinity;
  while (true) {
    let axis: 0 | 1 | 2;
    let t: number;
    if (tMaxX <= tMaxY && tMaxX <= tMaxZ) {
      t = tMaxX;
      tMaxX += tDeltaX;
      x += stepX;
      axis = 0;
    } else if (tMaxY <= tMaxZ) {
      t = tMaxY;
      tMaxY += tDeltaY;
      y += stepY;
      axis = 1;
    } else {
      t = tMaxZ;
      tMaxZ += tDeltaZ;
      z += stepZ;
      axis = 2;
    }
    if (t > maxDistance) return null;
    if (isSolid(x, y, z)) {
      const face: BlockFace = axis === 0
        ? (stepX > 0 ? 'west' : 'east')
        : axis === 1
          ? (stepY > 0 ? 'down' : 'up')
          : (stepZ > 0 ? 'north' : 'south');
      return { x, y, z, face, distance: t };
    }
  }
}
