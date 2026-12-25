import { describe, expect, it } from 'vitest';
import {
  identity,
  invert,
  lookAt,
  multiply,
  perspective,
  rotateY,
  transformPoint,
  transpose,
} from '../src/mat4';
import { fromYawPitch, toMat4 } from '../src/quat';
import { vec2, vec2Add, vec2Dot, vec2Length, vec2Lerp, vec2Normalize, vec2Scale, vec2Sub } from '../src/vec3';
import {
  dirFromYawPitch,
  vec3,
  vec3Add,
  vec3Cross,
  vec3Distance,
  vec3Dot,
  vec3Length,
  vec3Lerp,
  vec3Normalize,
  vec3Scale,
  vec3Sub,
  yawPitchFromDir,
} from '../src/vec3';
import {
  vec4,
  vec4Add,
  vec4Dot,
  vec4Length,
  vec4Lerp,
  vec4Normalize,
  vec4Scale,
  vec4Sub,
} from '../src/vec3';
import { frustumContainsAabb, frustumFromViewProjection } from '../src/frustum';
import { aabb, aabbContainsPoint, aabbIntersects, rayAabb } from '../src/aabb';
import { raycastVoxels } from '../src/ray';
import { Rng } from '../src/rng';
import { positionHash } from '../src/rng';

function expectVec3Close(actual: { x: number; y: number; z: number }, expected: [number, number, number], tol: number): void {
  expect(Math.abs(actual.x - expected[0])).toBeLessThanOrEqual(tol);
  expect(Math.abs(actual.y - expected[1])).toBeLessThanOrEqual(tol);
  expect(Math.abs(actual.z - expected[2])).toBeLessThanOrEqual(tol);
}

describe('vec2/vec3/vec4', () => {
  it('vec2 构造与运算', () => {
    const a = vec2(3, 4);
    const b = vec2(1, 2);
    expect(a).toEqual({ x: 3, y: 4 });
    expect(vec2Add(a, b)).toEqual({ x: 4, y: 6 });
    expect(vec2Sub(a, b)).toEqual({ x: 2, y: 2 });
    expect(vec2Scale(a, 2)).toEqual({ x: 6, y: 8 });
    expect(vec2Dot(a, b)).toBe(11);
    expect(vec2Length(a)).toBe(5);
    expect(vec2Length(vec2Normalize(a))).toBeCloseTo(1, 12);
    expect(vec2Lerp(vec2(0, 0), vec2(10, 20), 0.5)).toEqual({ x: 5, y: 10 });
  });

  it('基本运算', () => {
    const a = vec3(1, 2, 3);
    const b = vec3(4, 5, 6);
    expect(vec3Dot(a, b)).toBe(32);
    expect(vec3Cross(a, b)).toEqual({ x: -3, y: 6, z: -3 });
    expect(vec3Length(vec3(3, 4, 0))).toBe(5);
    const normalized = vec3Normalize(vec3(3, 4, 0));
    expect(Math.abs(vec3Length(normalized) - 1)).toBeLessThanOrEqual(1e-12);
    expect(vec3Add(a, b)).toEqual({ x: 5, y: 7, z: 9 });
    expect(vec3Sub(a, b)).toEqual({ x: -3, y: -3, z: -3 });
    expect(vec3Scale(a, 2)).toEqual({ x: 2, y: 4, z: 6 });
    expect(vec3Distance(a, b)).toBeCloseTo(Math.sqrt(27), 12);
    expect(vec3Lerp(vec3(0, 0, 0), vec3(2, 4, 6), 0.5)).toEqual({ x: 1, y: 2, z: 3 });
  });

  it('yaw/pitch 朝向约定 (0=南, 90=西)', () => {
    expectVec3Close(dirFromYawPitch(0, 0), [0, 0, 1], 1e-6);
    expectVec3Close(dirFromYawPitch(90, 0), [-1, 0, 0], 1e-6);
    expectVec3Close(dirFromYawPitch(180, 0), [0, 0, -1], 1e-6);
    expectVec3Close(dirFromYawPitch(270, 0), [1, 0, 0], 1e-6);
    expectVec3Close(dirFromYawPitch(0, 90), [0, -1, 0], 1e-6);
    expectVec3Close(dirFromYawPitch(0, -90), [0, 1, 0], 1e-6);
  });

  it('yaw/pitch 往返', () => {
    const samples: Array<[number, number]> = [
      [0, 0],
      [90, 0],
      [180, 15],
      [270, -30],
      [45, 60],
    ];
    for (const [yaw, pitch] of samples) {
      const dir = dirFromYawPitch(yaw, pitch);
      const back = yawPitchFromDir(dir);
      expect(Math.abs(back.yaw - yaw)).toBeLessThan(1e-6);
      expect(Math.abs(back.pitch - pitch)).toBeLessThan(1e-6);
    }
  });

  it('vec4 构造与运算', () => {
    const a = vec4(1, 2, 3, 4);
    const b = vec4(5, 6, 7, 8);
    expect(a).toEqual({ x: 1, y: 2, z: 3, w: 4 });
    expect(vec4Add(a, b)).toEqual({ x: 6, y: 8, z: 10, w: 12 });
    expect(vec4Sub(b, a)).toEqual({ x: 4, y: 4, z: 4, w: 4 });
    expect(vec4Scale(a, 2)).toEqual({ x: 2, y: 4, z: 6, w: 8 });
    expect(vec4Dot(a, b)).toBe(70);
    expect(vec4Length(vec4(1, 2, 2, 4))).toBe(5);
    expect(vec4Length(vec4Normalize(a))).toBeCloseTo(1, 12);
    expect(vec4Lerp(vec4(0, 0, 0, 0), vec4(2, 4, 6, 8), 0.5)).toEqual({ x: 1, y: 2, z: 3, w: 4 });
  });
});

describe('mat4', () => {
  it('identity×perspective 逐元素一致', () => {
    const p = perspective(Math.PI / 3, 16 / 9, 0.1, 100);
    const m = multiply(identity(), p);
    for (let i = 0; i < 16; i++) {
      expect(Math.abs(m[i]! - p[i]!)).toBeLessThanOrEqual(1e-10);
    }
  });

  it('lookAt 乘其逆为单位阵', () => {
    const view = lookAt(vec3(3, 4, 5), vec3(0, 0, 0), vec3(0, 1, 0));
    const product = multiply(view, invert(view));
    for (let i = 0; i < 16; i++) {
      const expected = i % 5 === 0 ? 1 : 0;
      expect(Math.abs(product[i]! - expected)).toBeLessThan(1e-5);
    }
  });

  it('透视投影将近远平面映射到 NDC -1/+1', () => {
    const p = perspective(Math.PI / 3, 16 / 9, 0.1, 100);
    const nearPoint = transformPoint(p, vec3(0, 0, -0.1));
    const farPoint = transformPoint(p, vec3(0, 0, -100));
    expect(Math.abs(nearPoint.z - -1)).toBeLessThanOrEqual(1e-5);
    expect(Math.abs(farPoint.z - 1)).toBeLessThanOrEqual(1e-5);
    const corner = transformPoint(p, vec3(0.1 * Math.tan(Math.PI / 6) * (16 / 9), 0.1 * Math.tan(Math.PI / 6), -0.1));
    expect(Math.abs(corner.x - 1)).toBeLessThanOrEqual(1e-5);
    expect(Math.abs(corner.y - 1)).toBeLessThanOrEqual(1e-5);
  });

  it('rotateY(90°) 将 (0,0,1) 变为 (1,0,0) 且保持正交', () => {
    const r = rotateY(identity(), Math.PI / 2);
    const v = transformPoint(r, vec3(0, 0, 1));
    expectVec3Close(v, [1, 0, 0], 1e-6);
    const ortho = multiply(r, transpose(r));
    for (let i = 0; i < 16; i++) {
      const expected = i % 5 === 0 ? 1 : 0;
      expect(Math.abs(ortho[i]! - expected)).toBeLessThan(1e-5);
    }
  });
});

describe('quat', () => {
  it('yaw/pitch 四元数转矩阵与方向一致', () => {
    const q = fromYawPitch(90, 0);
    const m = toMat4(q);
    const v = transformPoint(m, vec3(0, 0, 1));
    expect(v.x).toBeCloseTo(-1, 5);
    expect(v.y).toBeCloseTo(0, 5);
    expect(v.z).toBeCloseTo(0, 5);
    expectVec3Close(transformPoint(toMat4(fromYawPitch(0, 0)), vec3(0, 0, 1)), [0, 0, 1], 1e-6);
    expectVec3Close(transformPoint(toMat4(fromYawPitch(90, 0)), vec3(0, 0, 1)), [-1, 0, 0], 1e-6);
    expectVec3Close(transformPoint(toMat4(fromYawPitch(0, 90)), vec3(0, 0, 1)), [0, -1, 0], 1e-6);
    expectVec3Close(transformPoint(toMat4(fromYawPitch(0, -90)), vec3(0, 0, 1)), [0, 1, 0], 1e-6);
  });
});

describe('frustum', () => {
  it('视锥剔除：内外各 20 个样例', () => {
    const box = aabb(0, 0, 0, 1, 1, 1);
    expect(aabbIntersects(box, aabb(0.5, 0.5, 0.5, 2, 2, 2))).toBe(true);
    expect(aabbIntersects(box, aabb(2, 2, 2, 3, 3, 3))).toBe(false);
    expect(aabbContainsPoint(box, 0.5, 0.5, 0.5)).toBe(true);
    expect(aabbContainsPoint(box, 1, 1, 1)).toBe(false);
    const hitT = rayAabb(vec3(0, 0, 5), vec3(0, 0, -1), box);
    expect(Math.abs(hitT - 4)).toBeLessThanOrEqual(1e-6);
    expect(rayAabb(vec3(0, 0, 5), vec3(0, 0, 1), box)).toBe(-1);

    const view = lookAt(vec3(0, 0, 0), vec3(0, 0, -1), vec3(0, 1, 0));
    const projection = perspective(Math.PI / 3, 16 / 9, 0.1, 100);
    const frustum = frustumFromViewProjection(multiply(projection, view));
    let insideHits = 0;
    for (let i = 0; i < 20; i++) {
      const ix = i % 5;
      const iy = Math.floor(i / 5);
      const x = -2 + ix;
      const y = -1 + iy * 0.5;
      const z = -6 - (i % 3);
      if (frustumContainsAabb(frustum, aabb(x, y, z, x + 0.5, y + 0.5, z + 0.5))) insideHits++;
    }
    let sideCulled = 0;
    for (let i = 0; i < 20; i++) {
      const x = 50 + (i % 10) * 20;
      const z = -10 - (i % 4);
      if (!frustumContainsAabb(frustum, aabb(x, -1, z, x + 10, 1, z + 0.5))) sideCulled++;
    }
    expect(insideHits).toBe(20);
    expect(sideCulled).toBe(20);
  });
});

describe('ray DDA', () => {
  it('命中单个方块并给出面法线', () => {
    const isSolid = (x: number, y: number, z: number): boolean => x === 0 && y === 0 && z === 3;
    const hit = raycastVoxels(vec3(0.5, 0.5, 0.5), vec3(0, 0, 1), 10, isSolid);
    expect(hit).not.toBeNull();
    expect(hit!.x).toBe(0);
    expect(hit!.y).toBe(0);
    expect(hit!.z).toBe(3);
    expect(hit!.face).toBe('north');
    expect(Math.abs(hit!.distance - 2.5)).toBeLessThanOrEqual(1e-6);
  });

  it('与暴力步进在 1 万条随机射线上一致', () => {
    const SIZE = 81;
    const OFFSET = 40;
    const grid = new Uint8Array(SIZE * SIZE * SIZE);
    const index = (x: number, y: number, z: number): number =>
      ((x + OFFSET) * SIZE + (y + OFFSET)) * SIZE + (z + OFFSET);
    for (let x = -OFFSET; x <= OFFSET; x++) {
      for (let y = -OFFSET; y <= OFFSET; y++) {
        for (let z = -OFFSET; z <= OFFSET; z++) {
          grid[index(x, y, z)] = positionHash(x, y, z, 7) % 8 === 0 ? 1 : 0;
        }
      }
    }
    const isSolid = (x: number, y: number, z: number): boolean => {
      if (x < -OFFSET || x > OFFSET || y < -OFFSET || y > OFFSET || z < -OFFSET || z > OFFSET) return false;
      return grid[index(x, y, z)] === 1;
    };
    const rng = new Rng(12345);
    const maxD = 20;
    const step = 0.002;
    const steps = Math.round(maxD / step);
    let mismatches = 0;
    for (let i = 0; i < 10000; i++) {
      const origin = vec3(
        (rng.nextFloat() - 0.5) * 40,
        (rng.nextFloat() - 0.5) * 40,
        (rng.nextFloat() - 0.5) * 40,
      );
      const rawDir = vec3(rng.nextGaussian(), rng.nextGaussian(), rng.nextGaussian());
      const hit = raycastVoxels(origin, rawDir, maxD, isSolid);
      const len = vec3Length(rawDir);
      const dir = vec3Scale(rawDir, 1 / len);
      let px = origin.x;
      let py = origin.y;
      let pz = origin.z;
      const sx = dir.x * step;
      const sy = dir.y * step;
      const sz = dir.z * step;
      let bruteHit = false;
      let bx = 0;
      let by = 0;
      let bz = 0;
      for (let s = 0; s <= steps; s++) {
        const vx = Math.floor(px);
        const vy = Math.floor(py);
        const vz = Math.floor(pz);
        if (isSolid(vx, vy, vz)) {
          bruteHit = true;
          bx = vx;
          by = vy;
          bz = vz;
          break;
        }
        px += sx;
        py += sy;
        pz += sz;
      }
      const mismatch = hit === null ? bruteHit : !bruteHit || hit.x !== bx || hit.y !== by || hit.z !== bz;
      if (mismatch) mismatches++;
    }
    expect(mismatches / 10000).toBeLessThan(0.002);
  }, 30000);
});
