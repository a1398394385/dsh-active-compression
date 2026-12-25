import type { AABB, Vec3 } from "@mc/math";

export function distanceToAABB(position: Vec3, bounds: AABB): number {
  const dx =
    position.x < bounds.min.x
      ? bounds.min.x - position.x
      : position.x > bounds.max.x
        ? position.x - bounds.max.x
        : 0;
  const dy =
    position.y < bounds.min.y
      ? bounds.min.y - position.y
      : position.y > bounds.max.y
        ? position.y - bounds.max.y
        : 0;
  const dz =
    position.z < bounds.min.z
      ? bounds.min.z - position.z
      : position.z > bounds.max.z
        ? position.z - bounds.max.z
        : 0;
  return Math.hypot(dx, dy, dz);
}

export function isAABBWithinDistance(
  position: Vec3,
  bounds: AABB,
  maxDistance: number,
): boolean {
  return distanceToAABB(position, bounds) <= maxDistance;
}
