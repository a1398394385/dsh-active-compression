import { vec3, type Vec3 } from './vec3';

export interface AABB {
  min: Vec3;
  max: Vec3;
}

export function aabb(minX: number, minY: number, minZ: number, maxX: number, maxY: number, maxZ: number): AABB {
  return { min: vec3(minX, minY, minZ), max: vec3(maxX, maxY, maxZ) };
}

export function aabbIntersects(a: AABB, b: AABB): boolean {
  return (
    a.min.x < b.max.x &&
    a.max.x > b.min.x &&
    a.min.y < b.max.y &&
    a.max.y > b.min.y &&
    a.min.z < b.max.z &&
    a.max.z > b.min.z
  );
}

export function aabbContainsPoint(box: AABB, x: number, y: number, z: number): boolean {
  return (
    x >= box.min.x &&
    x < box.max.x &&
    y >= box.min.y &&
    y < box.max.y &&
    z >= box.min.z &&
    z < box.max.z
  );
}

export function rayAabb(origin: Vec3, dir: Vec3, box: AABB, maxDist = Number.POSITIVE_INFINITY): number {
  let tMin = 0;
  let tMax = maxDist;
  const axes: Array<[number, number, number, number]> = [
    [origin.x, dir.x, box.min.x, box.max.x],
    [origin.y, dir.y, box.min.y, box.max.y],
    [origin.z, dir.z, box.min.z, box.max.z],
  ];
  for (const [o, d, min, max] of axes) {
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
