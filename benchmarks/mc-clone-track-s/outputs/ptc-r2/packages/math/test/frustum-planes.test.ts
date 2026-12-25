import { describe, expect, it } from 'vitest';
import { extractFrustumPlanes, identity, lookAt, multiply, perspective, planeDistance, vec3 } from '@mc/math';

describe('math/frustum planes', () => {
  it('6 个平面半空间符号对 12 个内外点全部正确', () => {
    const vp = multiply(perspective((60 * Math.PI) / 180, 16 / 9, 0.1, 100), lookAt(vec3(0, 0, 5), vec3(0, 0, 0), vec3(0, 1, 0)));
    const planes = extractFrustumPlanes(vp);
    expect(planes).toHaveLength(6);
    let correct = 0;
    for (const plane of planes) {
      const inside = planeDistance(plane, 0, 0, 0);
      const outside = planeDistance(plane, -plane.nx * 500, -plane.ny * 500, -plane.nz * 500);
      if (inside > 0) correct++;
      if (outside < 0) correct++;
    }
    expect(correct).toBe(12);
    expect(extractFrustumPlanes(identity())).toHaveLength(6);
  });
});
