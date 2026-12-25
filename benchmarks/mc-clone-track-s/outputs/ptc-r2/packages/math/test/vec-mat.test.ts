import { describe, expect, it } from 'vitest';
import {
  aabbContainsPoint, aabbInFrustum, aabbIntersects, add2, add3, add4, createAABB, cross3, directionFromYawPitch,
  dot2, dot3, dot4, extractFrustumPlanes, identity, invert, length2, length3, length4, lookAt,
  multiply, negate2, negate3, negate4, normalize2, normalize3, normalize4, perspective, quatFromYawPitch, quatToMat4,
  rayIntersectAABB, rotateY, scale2, scale3, scale4, sub2, sub3, sub4, transformPoint, transpose, vec2, vec3, vec4,
  yawPitchFromDirection,
} from '@mc/math';

const close = (a: number, b: number, eps: number): void => {
  expect(Math.abs(a - b)).toBeLessThanOrEqual(eps);
};

describe('math/vec-mat', () => {
  it('vec2 基本运算', () => {
    const a = vec2(1, 2);
    const b = vec2(3, 4);
    expect(add2(a, b)).toEqual([4, 6]);
    expect(sub2(a, b)).toEqual([-2, -2]);
    expect(scale2(a, 2)).toEqual([2, 4]);
    expect(dot2(a, b)).toBe(11);
    expect(length2(vec2(3, 4))).toBe(5);
    close(length2(normalize2(vec2(3, 4))), 1, 1e-12);
  });

  it('vec2 取反与归一化零向量', () => {
    expect(negate2(vec2(1, -2))).toEqual([-1, 2]);
    expect(normalize2(vec2(0, 0))).toEqual([0, 0]);
  });

  it('基本运算', () => {
    expect(dot3(vec3(1, 2, 3), vec3(4, 5, 6))).toBe(32);
    const c = cross3(vec3(1, 2, 3), vec3(4, 5, 6));
    close(c[0], -3, 1e-12);
    close(c[1], 6, 1e-12);
    close(c[2], -3, 1e-12);
    expect(length3(vec3(3, 4, 0))).toBe(5);
    close(length3(normalize3(vec3(3, 4, 0))) - 1, 0, 1e-12);
    expect(add3(vec3(1, 2, 3), vec3(4, 5, 6))).toEqual([5, 7, 9]);
    expect(sub3(vec3(4, 5, 6), vec3(1, 2, 3))).toEqual([3, 3, 3]);
    expect(scale3(vec3(1, 2, 3), 2)).toEqual([2, 4, 6]);
    expect(negate3(vec3(1, 2, 3))).toEqual([-1, -2, -3]);
  });

  it('yaw/pitch 朝向约定 (0=南, 90=西)', () => {
    const south = directionFromYawPitch(0, 0);
    close(south[0], 0, 1e-6); close(south[1], 0, 1e-6); close(south[2], 1, 1e-6);
    const west = directionFromYawPitch(90, 0);
    close(west[0], -1, 1e-6); close(west[1], 0, 1e-6); close(west[2], 0, 1e-6);
    const down = directionFromYawPitch(0, 90);
    close(down[0], 0, 1e-6); close(down[1], -1, 1e-6); close(down[2], 0, 1e-6);
    const up = directionFromYawPitch(0, -90);
    close(up[0], 0, 1e-6); close(up[1], 1, 1e-6); close(up[2], 0, 1e-6);
  });

  it('yaw/pitch 往返', () => {
    const cases: Array<[number, number]> = [[0, 0], [90, 0], [180, 15], [270, -30], [45, 60]];
    for (const [yaw, pitch] of cases) {
      const dir = directionFromYawPitch(yaw, pitch);
      const back = yawPitchFromDirection(dir);
      close(back.yaw, yaw, 1e-6);
      close(back.pitch, pitch, 1e-6);
    }
  });

  it('vec4 基本运算', () => {
    const a = vec4(1, 2, 3, 4);
    const b = vec4(5, 6, 7, 8);
    expect(add4(a, b)).toEqual([6, 8, 10, 12]);
    expect(sub4(b, a)).toEqual([4, 4, 4, 4]);
    expect(scale4(a, 2)).toEqual([2, 4, 6, 8]);
    expect(negate4(a)).toEqual([-1, -2, -3, -4]);
    expect(dot4(a, b)).toBe(70);
    close(length4(vec4(1, 2, 2, 0)), 3, 1e-12);
    close(length4(normalize4(vec4(1, 2, 2, 0))), 1, 1e-12);
  });

  it('identity×perspective 与 perspective 逐元素一致', () => {
    const p = perspective(Math.PI / 2, 16 / 9, 0.1, 200);
    const prod = multiply(identity(), p);
    for (let i = 0; i < 16; i++) close(prod[i] as number, p[i] as number, 1e-10);
  });

  it('lookAt 乘其逆后与单位阵一致', () => {
    const view = lookAt(vec3(3, 4, 5), vec3(0, 0, 0), vec3(0, 1, 0));
    const inv = invert(view);
    const prod = multiply(view, inv);
    const id = identity();
    for (let i = 0; i < 16; i++) close(prod[i] as number, id[i] as number, 1e-5);
  });

  it('透视投影近平面 z_ndc=-1、远平面 z_ndc=+1', () => {
    const near = 0.1;
    const far = 100;
    const p = perspective(Math.PI / 2, 1, near, far);
    const nearPoint = transformPoint(p, vec3(0, 0, -near));
    const farPoint = transformPoint(p, vec3(0, 0, -far));
    close(nearPoint[2], -1, 1e-5);
    close(farPoint[2], 1, 1e-5);
  });

  it('rotateY(90°) 将 (0,0,1) 变为 (1,0,0) 且旋转矩阵正交', () => {
    const r = rotateY(identity(), Math.PI / 2);
    const v = transformPoint(r, vec3(0, 0, 1));
    close(v[0], 1, 1e-6); close(v[1], 0, 1e-6); close(v[2], 0, 1e-6);
    const prod = multiply(transpose(r), r);
    const id = identity();
    for (let i = 0; i < 16; i++) close(prod[i] as number, id[i] as number, 1e-5);
  });

  it('yaw/pitch 四元数转矩阵与方向一致', () => {
    const m = quatToMat4(quatFromYawPitch(90, 0));
    const v = transformPoint(m, vec3(0, 0, 1));
    close(v[0], -1, 1e-5);
    close(v[2], 0, 1e-5);
  });

  it('视锥剔除：内外各 20 个样例', () => {
    const vp = multiply(
      perspective((60 * Math.PI) / 180, 16 / 9, 0.1, 100),
      lookAt(vec3(0, 0, 0), vec3(0, 0, -1), vec3(0, 1, 0))
    );
    const planes = extractFrustumPlanes(vp);
    let hit = 0;
    let culled = 0;
    for (let i = 0; i < 20; i++) {
      const z = -5 - i;
      const box = createAABB(-0.5, -0.5, z - 0.5, 0.5, 0.5, z + 0.5);
      if (aabbInFrustum(planes, box)) hit++;
    }
    for (let i = 0; i < 20; i++) {
      const x = 50 + i * 10;
      const box = createAABB(x, -0.5, -20.5, x + 1, 0.5, -19.5);
      if (!aabbInFrustum(planes, box)) culled++;
    }
    expect(hit).toBe(20);
    expect(culled).toBe(20);
  });

  it('AABB 与射线数值', () => {
    const a = createAABB(0, 0, 0, 1, 1, 1);
    expect(aabbIntersects(a, createAABB(0.5, 0.5, 0.5, 2, 2, 2))).toBe(true);
    expect(aabbIntersects(a, createAABB(2, 2, 2, 3, 3, 3))).toBe(false);
    expect(aabbContainsPoint(a, 0.5, 0.5, 0.5)).toBe(true);
    expect(aabbContainsPoint(a, 1, 1, 1)).toBe(false);
    const hit = rayIntersectAABB({ origin: vec3(0.5, 0.5, 5), direction: vec3(0, 0, -1) }, a);
    close(hit, 4, 1e-6);
    expect(rayIntersectAABB({ origin: vec3(0.5, 0.5, 5), direction: vec3(0, 0, 1) }, a)).toBe(-1);
  });
});
