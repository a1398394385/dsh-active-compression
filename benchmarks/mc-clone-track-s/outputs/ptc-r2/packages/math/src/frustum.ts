// 视锥体：Gribb–Hartmann 从视图投影矩阵提取 6 平面并进行 AABB/点包含测试。

import type { AABB } from './aabb';

export interface Plane {
  nx: number;
  ny: number;
  nz: number;
  d: number;
}

function normalizePlane(a: number, b: number, c: number, d: number): Plane {
  const len = Math.hypot(a, b, c) || 1;
  return { nx: a / len, ny: b / len, nz: c / len, d: d / len };
}

export function extractFrustumPlanes(viewProj: Float32Array): Plane[] {
  const m = (i: number): number => viewProj[i] ?? 0;
  const r0: [number, number, number, number] = [m(0), m(4), m(8), m(12)];
  const r1: [number, number, number, number] = [m(1), m(5), m(9), m(13)];
  const r2: [number, number, number, number] = [m(2), m(6), m(10), m(14)];
  const r3: [number, number, number, number] = [m(3), m(7), m(11), m(15)];
  const add = (a: [number, number, number, number], b: [number, number, number, number]): Plane => normalizePlane(a[0] + b[0], a[1] + b[1], a[2] + b[2], a[3] + b[3]);
  const sub = (a: [number, number, number, number], b: [number, number, number, number]): Plane => normalizePlane(a[0] - b[0], a[1] - b[1], a[2] - b[2], a[3] - b[3]);
  return [add(r3, r0), sub(r3, r0), add(r3, r1), sub(r3, r1), add(r3, r2), sub(r3, r2)];
}

export function planeDistance(plane: Plane, x: number, y: number, z: number): number {
  return plane.nx * x + plane.ny * y + plane.nz * z + plane.d;
}

export function pointInFrustum(planes: readonly Plane[], x: number, y: number, z: number): boolean {
  for (const plane of planes) {
    if (planeDistance(plane, x, y, z) < 0) return false;
  }
  return true;
}

export function aabbInFrustum(planes: readonly Plane[], box: AABB): boolean {
  for (const plane of planes) {
    const px = plane.nx >= 0 ? box.maxX : box.minX;
    const py = plane.ny >= 0 ? box.maxY : box.minY;
    const pz = plane.nz >= 0 ? box.maxZ : box.minZ;
    if (planeDistance(plane, px, py, pz) < 0) return false;
  }
  return true;
}