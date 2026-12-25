import { describe, expect, it } from 'vitest';
import { quatAngleBetween, quatFromAxisAngle, quatFromYawPitch, quatIdentity, quatMultiply, quatNormalize, quatRotateVec3, quatSlerp } from '@mc/math';

describe('math/quat slerp', () => {
  it('normalize(slerp(identity, fromYawPitch(90,0), 0.5)) 角度各 45° 且长度为 1', () => {
    const a = quatIdentity();
    const b = quatFromYawPitch(90, 0);
    const mid = quatNormalize(quatSlerp(a, b, 0.5));
    expect(Math.abs(Math.hypot(mid[0], mid[1], mid[2], mid[3]) - 1)).toBeLessThan(1e-6);
    const angleA = (quatAngleBetween(a, mid) * 180) / Math.PI;
    const angleB = (quatAngleBetween(mid, b) * 180) / Math.PI;
    expect(Math.abs(angleA - 45)).toBeLessThan(0.5);
    expect(Math.abs(angleB - 45)).toBeLessThan(0.5);
    const q = quatMultiply(quatFromAxisAngle(vec3Axis(), Math.PI / 2), quatIdentity());
    expect(q).toEqual(quatFromAxisAngle(vec3Axis(), Math.PI / 2));
    const rotated = quatRotateVec3(quatFromAxisAngle(vec3Axis(), Math.PI / 2), [1, 0, 0]);
    expect(Math.abs(rotated[0])).toBeLessThan(1e-6);
    expect(Math.abs(rotated[1] - 1)).toBeLessThan(1e-6);
  });
});

function vec3Axis(): [number, number, number] {
  return [0, 0, 1];
}
