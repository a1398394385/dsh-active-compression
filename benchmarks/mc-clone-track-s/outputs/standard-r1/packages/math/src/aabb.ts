import type { Vec3 } from "./vec3";

export interface AABB {
  min: Vec3;
  max: Vec3;
}

export function createAABB(min: Vec3, max: Vec3): AABB {
  return { min: { ...min }, max: { ...max } };
}

export function intersects(a: AABB, b: AABB): boolean {
  return (
    a.min.x < b.max.x &&
    a.max.x > b.min.x &&
    a.min.y < b.max.y &&
    a.max.y > b.min.y &&
    a.min.z < b.max.z &&
    a.max.z > b.min.z
  );
}

// AABB 按 [min, max) 半开区间约定，max 边界上的点不属于内部。
export function containsPoint(a: AABB, x: number, y: number, z: number): boolean {
  return (
    x >= a.min.x &&
    x < a.max.x &&
    y >= a.min.y &&
    y < a.max.y &&
    z >= a.min.z &&
    z < a.max.z
  );
}

export function center(a: AABB): Vec3 {
  return {
    x: (a.min.x + a.max.x) / 2,
    y: (a.min.y + a.max.y) / 2,
    z: (a.min.z + a.max.z) / 2,
  };
}

export function size(a: AABB): Vec3 {
  return {
    x: a.max.x - a.min.x,
    y: a.max.y - a.min.y,
    z: a.max.z - a.min.z,
  };
}
