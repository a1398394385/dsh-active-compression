import { describe, expect, it } from 'vitest';
import { identityQuat, fromYawPitch, normalize, slerp, fromAxisAngle, quatMultiply } from '../src/quat';
import { extractFrustumPlanes } from '../src/frustum';
import { ortho } from '../src/mat4';
import { vec3, vec3Length } from '../src/vec3';

function quatAngle(a: { x: number; y: number; z: number; w: number }, b: { x: number; y: number; z: number; w: number }): number {
  const dot = Math.abs(a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w);
  return (2 * Math.acos(Math.min(1, dot)) * 180) / Math.PI;
}

describe('P1 人工检查补充', () => {
  it('quat slerp/normalize/quatMultiply/fromAxisAngle 行为', () => {
    const start = identityQuat();
    const end = fromYawPitch(90, 0);
    const mid = normalize(slerp(start, end, 0.5));
    expect(Math.abs(Math.hypot(mid.x, mid.y, mid.z, mid.w) - 1)).toBeLessThan(1e-6);
    expect(Math.abs(quatAngle(mid, start) - 45)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(quatAngle(mid, end) - 45)).toBeLessThanOrEqual(0.5);
    const rotated = quatMultiply(fromAxisAngle(vec3(0, 1, 0), Math.PI / 2), fromAxisAngle(vec3(0, 1, 0), -Math.PI / 2));
    expect(Math.abs(Math.hypot(rotated.x, rotated.y, rotated.z, rotated.w) - 1)).toBeLessThan(1e-6);
  });

  it('6 个视锥平面各取内 1 点 + 外 1 点共 12 点半空间符号正确', () => {
    const planes = extractFrustumPlanes(ortho(0, 1, 0, 1, -1, 0));
    expect(planes).toHaveLength(6);
    const center = vec3(0.5, 0.5, 0.5);
    let checked = 0;
    for (const plane of planes) {
      const normal = vec3(plane.nx, plane.ny, plane.nz);
      const inside = vec3(center.x + normal.x * 0.25, center.y + normal.y * 0.25, center.z + normal.z * 0.25);
      const outside = vec3(center.x - normal.x * 0.75, center.y - normal.y * 0.75, center.z - normal.z * 0.75);
      const insideSign = plane.nx * inside.x + plane.ny * inside.y + plane.nz * inside.z + plane.d;
      const outsideSign = plane.nx * outside.x + plane.ny * outside.y + plane.nz * outside.z + plane.d;
      expect(insideSign).toBeGreaterThan(0);
      expect(outsideSign).toBeLessThan(0);
      checked += 2;
    }
    expect(checked).toBe(12);
  });
});
