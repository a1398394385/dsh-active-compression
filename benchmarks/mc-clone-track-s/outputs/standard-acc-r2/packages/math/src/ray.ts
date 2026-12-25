import { vec3, type Vec3 } from './vec3';

export type BlockFace = 'north' | 'south' | 'east' | 'west' | 'up' | 'down';

export interface RaycastHit {
  x: number;
  y: number;
  z: number;
  face: BlockFace;
  distance: number;
}

export type SolidPredicate = (x: number, y: number, z: number) => boolean;

export function raycastVoxels(
  origin: Vec3,
  direction: Vec3,
  maxDistance: number,
  isSolid: SolidPredicate,
): RaycastHit | null {
  const len = Math.hypot(direction.x, direction.y, direction.z);
  if (len === 0) return null;
  const dx = direction.x / len;
  const dy = direction.y / len;
  const dz = direction.z / len;

  let vx = Math.floor(origin.x);
  let vy = Math.floor(origin.y);
  let vz = Math.floor(origin.z);
  if (isSolid(vx, vy, vz)) {
    return { x: vx, y: vy, z: vz, face: 'north', distance: 0 };
  }

  const stepX = dx > 0 ? 1 : dx < 0 ? -1 : 0;
  const stepY = dy > 0 ? 1 : dy < 0 ? -1 : 0;
  const stepZ = dz > 0 ? 1 : dz < 0 ? -1 : 0;
  const tDeltaX = stepX === 0 ? Number.POSITIVE_INFINITY : Math.abs(1 / dx);
  const tDeltaY = stepY === 0 ? Number.POSITIVE_INFINITY : Math.abs(1 / dy);
  const tDeltaZ = stepZ === 0 ? Number.POSITIVE_INFINITY : Math.abs(1 / dz);

  let tMaxX =
    stepX > 0
      ? (vx + 1 - origin.x) / dx
      : stepX < 0
        ? (origin.x - vx) / -dx
        : Number.POSITIVE_INFINITY;
  let tMaxY =
    stepY > 0
      ? (vy + 1 - origin.y) / dy
      : stepY < 0
        ? (origin.y - vy) / -dy
        : Number.POSITIVE_INFINITY;
  let tMaxZ =
    stepZ > 0
      ? (vz + 1 - origin.z) / dz
      : stepZ < 0
        ? (origin.z - vz) / -dz
        : Number.POSITIVE_INFINITY;

  let distance = 0;
  let face: BlockFace = 'north';
  while (true) {
    if (tMaxX <= tMaxY && tMaxX <= tMaxZ) {
      distance = tMaxX;
      if (distance > maxDistance) return null;
      vx += stepX;
      tMaxX += tDeltaX;
      face = stepX > 0 ? 'west' : 'east';
    } else if (tMaxY <= tMaxZ) {
      distance = tMaxY;
      if (distance > maxDistance) return null;
      vy += stepY;
      tMaxY += tDeltaY;
      face = stepY > 0 ? 'down' : 'up';
    } else {
      distance = tMaxZ;
      if (distance > maxDistance) return null;
      vz += stepZ;
      tMaxZ += tDeltaZ;
      face = stepZ > 0 ? 'north' : 'south';
    }
    if (isSolid(vx, vy, vz)) {
      return { x: vx, y: vy, z: vz, face, distance };
    }
  }
}

export function raycastDirection(yawDeg: number, pitchDeg: number): Vec3 {
  const yaw = (yawDeg * Math.PI) / 180;
  const pitch = (pitchDeg * Math.PI) / 180;
  const horizontal = Math.cos(pitch);
  return vec3(-Math.sin(yaw) * horizontal, -Math.sin(pitch), Math.cos(yaw) * horizontal);
}
