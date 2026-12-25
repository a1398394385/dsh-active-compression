import type { Mat4 } from "./mat4";
import type { Vec3 } from "./vec3";
import type { AABB } from "./aabb";

export interface Plane {
  normal: Vec3;
  distance: number;
}

export interface Frustum {
  planes: Plane[];
}

function normalizePlane(a: number, b: number, c: number, d: number): Plane {
  const len = Math.hypot(a, b, c);
  if (len === 0) return { normal: { x: 0, y: 0, z: 0 }, distance: 0 };
  return {
    normal: { x: a / len, y: b / len, z: c / len },
    distance: d / len,
  };
}

// Gribb–Hartmann：从 column-major VP 矩阵的行组合提取 6 个半空间平面（内侧 dot(n,p)+d >= 0）。
export function fromViewProjection(vp: Mat4): Frustum {
  const m = (row: number, col: number): number => vp[col * 4 + row] ?? 0;
  const rows = [
    [m(0, 0), m(0, 1), m(0, 2), m(0, 3)],
    [m(1, 0), m(1, 1), m(1, 2), m(1, 3)],
    [m(2, 0), m(2, 1), m(2, 2), m(2, 3)],
    [m(3, 0), m(3, 1), m(3, 2), m(3, 3)],
  ] as const;
  const [r0, r1, r2, r3] = rows;
  const combos: Array<[number, number, number, number]> = [
    [r3[0] + r0[0], r3[1] + r0[1], r3[2] + r0[2], r3[3] + r0[3]],
    [r3[0] - r0[0], r3[1] - r0[1], r3[2] - r0[2], r3[3] - r0[3]],
    [r3[0] + r1[0], r3[1] + r1[1], r3[2] + r1[2], r3[3] + r1[3]],
    [r3[0] - r1[0], r3[1] - r1[1], r3[2] - r1[2], r3[3] - r1[3]],
    [r3[0] + r2[0], r3[1] + r2[1], r3[2] + r2[2], r3[3] + r2[3]],
    [r3[0] - r2[0], r3[1] - r2[1], r3[2] - r2[2], r3[3] - r2[3]],
  ];
  return { planes: combos.map(([a, b, c, d]) => normalizePlane(a, b, c, d)) };
}

export function planeSign(plane: Plane, point: Vec3): number {
  const n = plane.normal;
  return n.x * point.x + n.y * point.y + n.z * point.z + plane.distance;
}

export function intersectsAABB(frustum: Frustum, box: AABB): boolean {
  for (const plane of frustum.planes) {
    const n = plane.normal;
    const px = n.x >= 0 ? box.max.x : box.min.x;
    const py = n.y >= 0 ? box.max.y : box.min.y;
    const pz = n.z >= 0 ? box.max.z : box.min.z;
    if (n.x * px + n.y * py + n.z * pz + plane.distance < 0) return false;
  }
  return true;
}

export function containsPoint(frustum: Frustum, point: Vec3): boolean {
  for (const plane of frustum.planes) {
    if (planeSign(plane, point) < 0) return false;
  }
  return true;
}

