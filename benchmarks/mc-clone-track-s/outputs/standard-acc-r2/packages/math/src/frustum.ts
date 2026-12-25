import type { Mat4 } from './mat4';
import type { AABB } from './aabb';

export interface Plane {
  nx: number;
  ny: number;
  nz: number;
  d: number;
}

export interface Frustum {
  planes: Plane[];
}

function row(m: Mat4, index: number): [number, number, number, number] {
  return [m[index]!, m[4 + index]!, m[8 + index]!, m[12 + index]!];
}

function combine(a: [number, number, number, number], b: [number, number, number, number], sign: number): Plane {
  const nx = a[0] + sign * b[0];
  const ny = a[1] + sign * b[1];
  const nz = a[2] + sign * b[2];
  const d = a[3] + sign * b[3];
  const len = Math.hypot(nx, ny, nz) || 1;
  return { nx: nx / len, ny: ny / len, nz: nz / len, d: d / len };
}

export function extractFrustumPlanes(viewProjection: Mat4): Plane[] {
  const r0 = row(viewProjection, 0);
  const r1 = row(viewProjection, 1);
  const r2 = row(viewProjection, 2);
  const r3 = row(viewProjection, 3);
  return [
    combine(r3, r0, 1),
    combine(r3, r0, -1),
    combine(r3, r1, 1),
    combine(r3, r1, -1),
    combine(r3, r2, 1),
    combine(r3, r2, -1),
  ];
}

export function frustumFromViewProjection(viewProjection: Mat4): Frustum {
  return { planes: extractFrustumPlanes(viewProjection) };
}

export function frustumContainsPoint(frustum: Frustum, x: number, y: number, z: number): boolean {
  for (const plane of frustum.planes) {
    if (plane.nx * x + plane.ny * y + plane.nz * z + plane.d < 0) return false;
  }
  return true;
}

export function frustumContainsAabb(frustum: Frustum, box: AABB): boolean {
  for (const plane of frustum.planes) {
    const px = plane.nx >= 0 ? box.max.x : box.min.x;
    const py = plane.ny >= 0 ? box.max.y : box.min.y;
    const pz = plane.nz >= 0 ? box.max.z : box.min.z;
    if (plane.nx * px + plane.ny * py + plane.nz * pz + plane.d < 0) return false;
  }
  return true;
}

export class FrustumVolume implements Frustum {
  planes: Plane[] = [];

  setFromMatrix(viewProjection: Mat4): this {
    this.planes = extractFrustumPlanes(viewProjection);
    return this;
  }

  containsPoint(x: number, y: number, z: number): boolean {
    return frustumContainsPoint(this, x, y, z);
  }

  containsAabb(box: AABB): boolean {
    return frustumContainsAabb(this, box);
  }
}
