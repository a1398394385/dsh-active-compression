// 轴对齐包围盒与射线：半开区间 [min, max) 语义，射线-AABB slab 求交。

import type { Vec3 } from './vec3';

export interface AABB {
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
}

export interface Ray {
  origin: Vec3;
  direction: Vec3;
}

export function createAABB(
  minX: number,
  minY: number,
  minZ: number,
  maxX: number,
  maxY: number,
  maxZ: number
): AABB {
  return { minX, minY, minZ, maxX, maxY, maxZ };
}

export function aabbIntersects(a: AABB, b: AABB): boolean {
  return a.minX <= b.maxX && a.maxX >= b.minX &&
    a.minY <= b.maxY && a.maxY >= b.minY &&
    a.minZ <= b.maxZ && a.maxZ >= b.minZ;
}

export function aabbContainsPoint(a: AABB, x: number, y: number, z: number): boolean {
  return x >= a.minX && x < a.maxX && y >= a.minY && y < a.maxY && z >= a.minZ && z < a.maxZ;
}

export function rayIntersectAABB(ray: Ray, box: AABB, maxDistance = Infinity): number {
  let tMin = 0;
  let tMax = maxDistance;
  const mins = [box.minX, box.minY, box.minZ];
  const maxs = [box.maxX, box.maxY, box.maxZ];
  for (let axis = 0; axis < 3; axis++) {
    const o = ray.origin[axis] as number;
    const d = ray.direction[axis] as number;
    const min = mins[axis] as number;
    const max = maxs[axis] as number;
    if (Math.abs(d) < 1e-12) {
      if (o < min || o > max) return -1;
      continue;
    }
    let t1 = (min - o) / d;
    let t2 = (max - o) / d;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    if (t1 > tMin) tMin = t1;
    if (t2 < tMax) tMax = t2;
    if (tMin > tMax) return -1;
  }
  return tMin;
}
