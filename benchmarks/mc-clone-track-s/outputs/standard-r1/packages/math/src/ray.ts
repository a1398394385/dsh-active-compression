import type { Vec3 } from "./vec3";
import type { AABB } from "./aabb";

export interface Ray {
  origin: Vec3;
  direction: Vec3;
}

export function createRay(origin: Vec3, direction: Vec3): Ray {
  return { origin: { ...origin }, direction: { ...direction } };
}

export function intersectAABB(ray: Ray, box: AABB, maxDistance = Infinity): number {
  let tMin = 0;
  let tMax = maxDistance;
  const axes: Array<"x" | "y" | "z"> = ["x", "y", "z"];
  for (const axis of axes) {
    const origin = ray.origin[axis];
    const dir = ray.direction[axis];
    const min = box.min[axis];
    const max = box.max[axis];
    if (Math.abs(dir) < 1e-12) {
      if (origin < min || origin > max) return -1;
      continue;
    }
    let t1 = (min - origin) / dir;
    let t2 = (max - origin) / dir;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return -1;
  }
  return tMin >= 0 && tMin <= maxDistance ? tMin : -1;
}

export function pointAt(ray: Ray, t: number): Vec3 {
  return {
    x: ray.origin.x + ray.direction.x * t,
    y: ray.origin.y + ray.direction.y * t,
    z: ray.origin.z + ray.direction.z * t,
  };
}

