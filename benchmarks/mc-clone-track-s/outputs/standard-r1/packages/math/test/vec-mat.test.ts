import { describe, expect, it } from "vitest";
import { aabb, frustum, mat4, quat, ray, vec2, vec3, vec4 } from "@mc/math";

function expectClose(actual: number, expected: number, tol: number): void {
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(tol);
}

function expectVec3Close(actual: vec3.Vec3, expected: vec3.Vec3, tol: number): void {
  expectClose(actual.x, expected.x, tol);
  expectClose(actual.y, expected.y, tol);
  expectClose(actual.z, expected.z, tol);
}

function angularDiffDeg(a: number, b: number): number {
  let d = (a - b) % 360;
  if (d > 180) d -= 360;
  if (d < -180) d += 360;
  return Math.abs(d);
}

describe("vec2", () => {
  it("基本运算与插值", () => {
    const a = vec2.vec2(1, 2);
    const b = vec2.vec2(3, 4);
    expect(vec2.add(a, b)).toEqual({ x: 4, y: 6 });
    expect(vec2.sub(b, a)).toEqual({ x: 2, y: 2 });
    expect(vec2.scale(a, 3)).toEqual({ x: 3, y: 6 });
    expect(vec2.negate(a)).toEqual({ x: -1, y: -2 });
    expect(vec2.dot(a, b)).toBe(11);
    expect(vec2.length(vec2.vec2(3, 4))).toBe(5);
    expect(vec2.length(vec2.normalize(vec2.vec2(3, 4)))).toBeCloseTo(1, 12);
    expect(vec2.lerp(a, b, 0.5)).toEqual({ x: 2, y: 3 });
    expect(vec2.equals(a, vec2.vec2(1, 2))).toBe(true);
  });
});

describe("vec3", () => {
  it("基本运算", () => {
    const a = vec3.vec3(1, 2, 3);
    const b = vec3.vec3(4, 5, 6);
    expect(vec3.dot(a, b)).toBe(32);
    expect(vec3.cross(a, b)).toEqual({ x: -3, y: 6, z: -3 });
    expect(vec3.length(vec3.vec3(3, 4, 0))).toBe(5);
    const n = vec3.normalize(vec3.vec3(3, 4, 0));
    expect(Math.abs(vec3.length(n) - 1)).toBeLessThanOrEqual(1e-12);
    expect(vec3.add(a, b)).toEqual({ x: 5, y: 7, z: 9 });
    expect(vec3.sub(b, a)).toEqual({ x: 3, y: 3, z: 3 });
    expect(vec3.scale(a, 2)).toEqual({ x: 2, y: 4, z: 6 });
    expect(vec3.negate(a)).toEqual({ x: -1, y: -2, z: -3 });
    expect(vec3.distance(vec3.vec3(0, 0, 0), vec3.vec3(0, 3, 4))).toBe(5);
    expect(vec3.lerp(vec3.vec3(0, 0, 0), vec3.vec3(2, 4, 6), 0.5)).toEqual({ x: 1, y: 2, z: 3 });
    expect(vec3.equals(a, vec3.vec3(1, 2, 3))).toBe(true);
  });

  it("yaw/pitch 朝向约定 (0=南, 90=西)", () => {
    const cases: Array<[number, number, vec3.Vec3]> = [
      [0, 0, { x: 0, y: 0, z: 1 }],
      [90, 0, { x: -1, y: 0, z: 0 }],
      [0, 90, { x: 0, y: -1, z: 0 }],
      [0, -90, { x: 0, y: 1, z: 0 }],
    ];
    for (const [yaw, pitch, expected] of cases) {
      expectVec3Close(vec3.directionFromYawPitch(yaw, pitch), expected, 1e-6);
      const q = quat.fromYawPitch(yaw, pitch);
      const fromMatrix = mat4.transformPoint(quat.toMat4(q), vec3.vec3(0, 0, 1));
      expectVec3Close(fromMatrix, expected, 1e-6);
      expectVec3Close(quat.rotateVec3(q, vec3.vec3(0, 0, 1)), expected, 1e-6);
    }
  });

  it("yaw/pitch 往返", () => {
    const pairs: Array<[number, number]> = [
      [0, 0],
      [90, 0],
      [180, 15],
      [270, -30],
      [45, 60],
    ];
    for (const [yaw, pitch] of pairs) {
      const dir = vec3.directionFromYawPitch(yaw, pitch);
      const back = vec3.yawPitchFromDirection(dir);
      expect(angularDiffDeg(back.yaw, yaw)).toBeLessThan(1e-6);
      expectClose(back.pitch, pitch, 1e-6);
    }
  });
});

describe("vec4", () => {
  it("基本运算", () => {
    const a = vec4.vec4(1, 2, 3, 4);
    const b = vec4.vec4(5, 6, 7, 8);
    expect(vec4.add(a, b)).toEqual({ x: 6, y: 8, z: 10, w: 12 });
    expect(vec4.sub(b, a)).toEqual({ x: 4, y: 4, z: 4, w: 4 });
    expect(vec4.scale(a, 2)).toEqual({ x: 2, y: 4, z: 6, w: 8 });
    expect(vec4.negate(a)).toEqual({ x: -1, y: -2, z: -3, w: -4 });
    expect(vec4.dot(a, b)).toBe(70);
    expect(vec4.length(vec4.vec4(0, 0, 3, 4))).toBe(5);
    expect(vec4.equals(a, vec4.vec4(1, 2, 3, 4))).toBe(true);
  });

  it("归一化与插值", () => {
    const n = vec4.normalize(vec4.vec4(1, 2, 3, 4));
    expect(Math.abs(vec4.length(n) - 1)).toBeLessThanOrEqual(1e-12);
    expect(vec4.lerp(vec4.vec4(0, 0, 0, 0), vec4.vec4(2, 4, 6, 8), 0.5)).toEqual({
      x: 1,
      y: 2,
      z: 3,
      w: 4,
    });
  });
});

describe("mat4", () => {
  it("identity × perspective 逐元素一致", () => {
    const p = mat4.perspective(Math.PI / 3, 16 / 9, 0.1, 100);
    const i = mat4.identity();
    const right = mat4.multiply(i, p);
    const left = mat4.multiply(p, i);
    for (let k = 0; k < 16; k++) {
      expectClose(right[k]!, p[k]!, 1e-10);
      expectClose(left[k]!, p[k]!, 1e-10);
    }
  });

  it("求逆后相乘为单位阵", () => {
    const view = mat4.lookAt(
      vec3.vec3(10, 5, 8),
      vec3.vec3(0, 0, 0),
      vec3.vec3(0, 1, 0),
    );
    const prod = mat4.multiply(view, mat4.invert(view));
    const id = mat4.identity();
    for (let k = 0; k < 16; k++) expectClose(prod[k]!, id[k]!, 1e-5);
    const m = mat4.multiply(
      mat4.translate(mat4.identity(), 3, -2, 5),
      mat4.multiply(mat4.rotateY(Math.PI / 4), mat4.scale(mat4.identity(), 2, 3, 4)),
    );
    const inv = mat4.invert(m);
    const mm = mat4.multiply(m, inv);
    for (let k = 0; k < 16; k++) expectClose(mm[k]!, id[k]!, 1e-5);
    const t = mat4.transpose(m);
    expect(t[1]).toBeCloseTo(m[4]!, 12);
    expect(mat4.getTranslation(mat4.translate(mat4.identity(), 7, 8, 9))).toEqual({
      x: 7,
      y: 8,
      z: 9,
    });
    expect(mat4.transformPoint(mat4.translate(mat4.identity(), 1, 2, 3), vec3.vec3(4, 5, 6))).toEqual({
      x: 5,
      y: 7,
      z: 9,
    });
    expect(mat4.transformDirection(mat4.translate(mat4.identity(), 1, 2, 3), vec3.vec3(4, 5, 6))).toEqual({
      x: 4,
      y: 5,
      z: 6,
    });
    expect(mat4.transformPoint(mat4.scale(mat4.identity(), 2, 3, 4), vec3.vec3(1, 2, 3))).toEqual({
      x: 2,
      y: 6,
      z: 12,
    });
  });

  it("透视投影把近远平面映射到 [-1,1]", () => {
    const near = 0.1;
    const far = 100;
    const p = mat4.perspective(Math.PI / 3, 16 / 9, near, far);
    const nearPoint = mat4.transformPoint(p, vec3.vec3(0, 0, -near));
    const farPoint = mat4.transformPoint(p, vec3.vec3(0, 0, -far));
    expectClose(nearPoint.z, -1, 1e-5);
    expectClose(farPoint.z, 1, 1e-5);
    const o = mat4.ortho(-2, 2, -3, 3, near, far);
    expectClose(mat4.transformPoint(o, vec3.vec3(0, 0, -near)).z, -1, 1e-5);
    expectClose(mat4.transformPoint(o, vec3.vec3(0, 0, -far)).z, 1, 1e-5);
  });

  it("rotateY(90°) 与旋转正交性", () => {
    const r = mat4.rotateY(identityMatrix(), Math.PI / 2);
    const rotated = mat4.transformPoint(r, vec3.vec3(0, 0, 1));
    expectVec3Close(rotated, vec3.vec3(1, 0, 0), 1e-6);
    const rotations = [
      mat4.rotateX(Math.PI / 3),
      mat4.rotateY(Math.PI / 5),
      mat4.rotateZ(-Math.PI / 4),
    ];
    const id = mat4.identity();
    for (const rot of rotations) {
      const ortho = mat4.multiply(mat4.transpose(rot), rot);
      for (let k = 0; k < 16; k++) expectClose(ortho[k]!, id[k]!, 1e-5);
    }
  });
});

function identityMatrix(): mat4.Mat4 {
  return mat4.identity();
}

describe("quat", () => {
  it("yaw/pitch 四元数转矩阵与方向一致", () => {
    const q = quat.fromYawPitch(90, 0);
    const m = quat.toMat4(q);
    const dir = mat4.transformPoint(m, vec3.vec3(0, 0, 1));
    expectClose(dir.x, -1, 1e-5);
    expectClose(dir.z, 0, 1e-5);
    expectClose(dir.y, 0, 1e-5);
    const axisQ = quat.fromAxisAngle(vec3.vec3(0, 1, 0), -Math.PI / 2);
    const mult = quat.quatMultiply(quat.quatIdentity(), axisQ);
    expectClose(mult.x, q.x, 1e-12);
    expectClose(mult.y, q.y, 1e-12);
    expectClose(mult.z, q.z, 1e-12);
    expectClose(mult.w, q.w, 1e-12);

    const mid = quat.slerp(quat.quatIdentity(), q, 0.5);
    const normalizedMid = quat.normalize({ x: mid.x * 3, y: mid.y * 3, z: mid.z * 3, w: mid.w * 3 });
    expectClose(quat.length(normalizedMid), 1, 1e-6);
    const dotMidIdentity = Math.abs(normalizedMid.w);
    const dotMidEnd = Math.abs(
      normalizedMid.x * q.x + normalizedMid.y * q.y + normalizedMid.z * q.z + normalizedMid.w * q.w,
    );
    const angle1Deg = (2 * Math.acos(Math.min(1, dotMidIdentity)) * 180) / Math.PI;
    const angle2Deg = (2 * Math.acos(Math.min(1, dotMidEnd)) * 180) / Math.PI;
    expectClose(angle1Deg, 45, 0.5);
    expectClose(angle2Deg, 45, 0.5);
  });
});

describe("aabb/ray/frustum", () => {
  it("视锥剔除：内外各 20 个样例", () => {
    const vp = mat4.multiply(
      mat4.perspective(Math.PI / 3, 16 / 9, 0.1, 500),
      mat4.lookAt(vec3.vec3(0, 0, 10), vec3.vec3(0, 0, 0), vec3.vec3(0, 1, 0)),
    );
    const fr = frustum.fromViewProjection(vp);
    let frontHit = 0;
    for (let i = 0; i < 20; i++) {
      const offset = -4 + (i % 5) * 2;
      const box = aabb.createAABB(
        vec3.vec3(offset, -2, -22 - i),
        vec3.vec3(offset + 1, -1 + (i % 3), -21 - i),
      );
      if (frustum.intersectsAABB(fr, box)) frontHit++;
    }
    let sideCulled = 0;
    for (let i = 0; i < 20; i++) {
      const x = 50 + i * 10;
      const box = aabb.createAABB(
        vec3.vec3(x, -2, -20),
        vec3.vec3(x + 2, 2, -18),
      );
      if (!frustum.intersectsAABB(fr, box)) sideCulled++;
    }
    expect(frontHit).toBe(20);
    expect(sideCulled).toBe(20);
  });

  it("AABB 与射线-AABB 数值", () => {
    const box = aabb.createAABB(vec3.vec3(0, 0, 0), vec3.vec3(1, 1, 1));
    expect(aabb.intersects(box, aabb.createAABB(vec3.vec3(0.5, 0.5, 0.5), vec3.vec3(2, 2, 2)))).toBe(true);
    expect(aabb.intersects(box, aabb.createAABB(vec3.vec3(2, 2, 2), vec3.vec3(3, 3, 3)))).toBe(false);
    expect(aabb.containsPoint(box, 0.5, 0.5, 0.5)).toBe(true);
    expect(aabb.containsPoint(box, 1, 1, 1)).toBe(false);
    const toward = ray.createRay(vec3.vec3(0, 0, 5), vec3.vec3(0, 0, -1));
    const hit = ray.intersectAABB(toward, box);
    expectClose(hit, 4, 1e-6);
    const away = ray.createRay(vec3.vec3(0, 0, 5), vec3.vec3(0, 0, 1));
    expect(ray.intersectAABB(away, box)).toBe(-1);
  });
});
