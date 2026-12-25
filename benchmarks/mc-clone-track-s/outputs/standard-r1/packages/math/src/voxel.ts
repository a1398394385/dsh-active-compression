import type { Vec3 } from "./vec3";

export type VoxelFace = "north" | "south" | "east" | "west" | "up" | "down" | "inside";

export interface VoxelHit {
  x: number;
  y: number;
  z: number;
  distance: number;
  face: VoxelFace;
  normal: Vec3;
}

const FACE_NORMALS: Record<VoxelFace, Vec3> = {
  north: { x: 0, y: 0, z: -1 },
  south: { x: 0, y: 0, z: 1 },
  west: { x: -1, y: 0, z: 0 },
  east: { x: 1, y: 0, z: 0 },
  up: { x: 0, y: 1, z: 0 },
  down: { x: 0, y: -1, z: 0 },
  inside: { x: 0, y: 0, z: 0 },
};

// Amanatides–Woo DDA 体素遍历；方向向量须为单位向量。
export function ddaRaycast(
  origin: Vec3,
  direction: Vec3,
  maxDistance: number,
  isSolid: (x: number, y: number, z: number) => boolean,
): VoxelHit | null {
  let x = Math.floor(origin.x);
  let y = Math.floor(origin.y);
  let z = Math.floor(origin.z);
  if (isSolid(x, y, z)) {
    return { x, y, z, distance: 0, face: "inside", normal: { ...FACE_NORMALS.inside } };
  }
  const stepX = direction.x > 0 ? 1 : direction.x < 0 ? -1 : 0;
  const stepY = direction.y > 0 ? 1 : direction.y < 0 ? -1 : 0;
  const stepZ = direction.z > 0 ? 1 : direction.z < 0 ? -1 : 0;
  const tDeltaX = stepX === 0 ? Infinity : Math.abs(1 / direction.x);
  const tDeltaY = stepY === 0 ? Infinity : Math.abs(1 / direction.y);
  const tDeltaZ = stepZ === 0 ? Infinity : Math.abs(1 / direction.z);
  let tMaxX =
    stepX === 0
      ? Infinity
      : ((stepX > 0 ? x + 1 - origin.x : origin.x - x) / Math.abs(direction.x));
  let tMaxY =
    stepY === 0
      ? Infinity
      : ((stepY > 0 ? y + 1 - origin.y : origin.y - y) / Math.abs(direction.y));
  let tMaxZ =
    stepZ === 0
      ? Infinity
      : ((stepZ > 0 ? z + 1 - origin.z : origin.z - z) / Math.abs(direction.z));

  for (;;) {
    let distance: number;
    let face: VoxelFace;
    if (tMaxX <= tMaxY && tMaxX <= tMaxZ) {
      distance = tMaxX;
      if (distance > maxDistance) return null;
      x += stepX;
      tMaxX += tDeltaX;
      face = stepX > 0 ? "west" : "east";
    } else if (tMaxY <= tMaxZ) {
      distance = tMaxY;
      if (distance > maxDistance) return null;
      y += stepY;
      tMaxY += tDeltaY;
      face = stepY > 0 ? "down" : "up";
    } else {
      distance = tMaxZ;
      if (distance > maxDistance) return null;
      z += stepZ;
      tMaxZ += tDeltaZ;
      face = stepZ > 0 ? "north" : "south";
    }
    if (isSolid(x, y, z)) {
      return {
        x,
        y,
        z,
        distance,
        face,
        normal: { ...FACE_NORMALS[face] },
      };
    }
    if (!Number.isFinite(tMaxX) && !Number.isFinite(tMaxY) && !Number.isFinite(tMaxZ)) {
      return null;
    }
  }
}

