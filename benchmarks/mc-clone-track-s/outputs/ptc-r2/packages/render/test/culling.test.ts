import { describe, expect, it } from 'vitest';
import { createAABB, extractFrustumPlanes, perspective, lookAt, multiply } from '@mc/math';
import { Camera, buildAtlas, inFrustum, tileUvRect, withinViewDistance } from '@mc/render';

describe('render/culling 视锥、距离与 UV 内缩', () => {
  it('视锥内 AABB 判定与视锥外样例', () => {
    const camera = new Camera();
    camera.setViewport(1280, 720);
    camera.setPosition(0, 0, 0);
    camera.setLookTarget(0, 0, -1);
    camera.update();
    const planes = extractFrustumPlanes(camera.viewProjection);
    expect(inFrustum(planes, { minX: -1, minY: -1, minZ: -10, maxX: 1, maxY: 1, maxZ: -5 })).toBe(true);
    expect(inFrustum(planes, { minX: -1, minY: -1, minZ: 5, maxX: 1, maxY: 1, maxZ: 10 })).toBe(false);
    expect(inFrustum(planes, { minX: 50, minY: -1, minZ: -10, maxX: 60, maxY: 1, maxZ: -5 })).toBe(false);
    const manual = extractFrustumPlanes(multiply(perspective(Math.PI / 2, 16 / 9, 0.05, 100), lookAt([0, 0, 0], [0, 0, 1], [0, 1, 0])));
    expect(inFrustum(manual, { minX: -0.5, minY: -0.5, minZ: 1, maxX: 0.5, maxY: 0.5, maxZ: 2 })).toBe(true);
    expect(inFrustum(manual, { minX: -0.5, minY: -0.5, minZ: -2, maxX: 0.5, maxY: 0.5, maxZ: -1 })).toBe(false);
  });

  it('距离剔除按视距区块范围筛选且图集 UV 半像素内缩', () => {
    expect(withinViewDistance(0, 0, 8, 8, 8)).toBe(true);
    expect(withinViewDistance(8, 0, 8, 8, 8)).toBe(true);
    expect(withinViewDistance(9, 0, 8, 8, 8)).toBe(false);
    expect(withinViewDistance(0, 8, 8, 8, 8)).toBe(true);
    expect(withinViewDistance(0, 9, 8, 8, 8)).toBe(false);
    expect(withinViewDistance(2, 0, 8, 8, 2)).toBe(true);
    expect(withinViewDistance(3, 0, 8, 8, 2)).toBe(false);
    const atlas = buildAtlas();
    const tile = atlas.tiles[atlas.tileIndex.stone!]!;
    const uv = tileUvRect(atlas, 'stone');
    expect((uv.u0 - tile.u0) * atlas.size).toBeCloseTo(0.5, 6);
    expect((tile.u1 - uv.u1) * atlas.size).toBeCloseTo(0.5, 6);
    expect((uv.v0 - tile.v0) * atlas.size).toBeCloseTo(0.5, 6);
    expect((tile.v1 - uv.v1) * atlas.size).toBeCloseTo(0.5, 6);
  });
});
