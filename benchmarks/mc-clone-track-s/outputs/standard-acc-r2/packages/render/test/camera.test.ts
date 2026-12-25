import { describe, expect, it } from 'vitest';
import { transformPoint, vec3 } from '@mc/math';
import { Camera, CAMERA_FOV_DEG, CAMERA_NEAR, CAMERA_FAR } from '../src/camera';

function expectVecClose(a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }, eps = 1e-6): void {
  expect(Math.abs(a.x - b.x)).toBeLessThan(eps);
  expect(Math.abs(a.y - b.y)).toBeLessThan(eps);
  expect(Math.abs(a.z - b.z)).toBeLessThan(eps);
}

describe('P2-020 相机与投影/视图矩阵', () => {
  it('相机参数 fov=70 near=0.05 far=1000、aspect 随视口更新、每帧更新矩阵与视锥', () => {
    const camera = new Camera();
    expect(camera.fovDeg).toBe(70);
    expect(CAMERA_FOV_DEG).toBe(70);
    expect(camera.near).toBe(0.05);
    expect(camera.near).toBe(CAMERA_NEAR);
    expect(camera.far).toBe(1000);
    expect(camera.far).toBe(CAMERA_FAR);
    camera.setViewport(1280, 720).update();
    expect(camera.aspect).toBeCloseTo(1280 / 720, 10);
    expect(camera.frustum.planes).toHaveLength(6);
    expect(camera.viewProjection).toHaveLength(16);
    camera.setViewport(800, 800);
    expect(camera.aspect).toBeCloseTo(1, 10);
    camera.setPosition(12, 80, -4).setRotation(37, -12).update();
    expect(camera.frustum.planes).toHaveLength(6);
    for (const plane of camera.frustum.planes) {
      expect(Math.hypot(plane.nx, plane.ny, plane.nz)).toBeCloseTo(1, 6);
    }
  });

  it('世界坐标对齐：前向点映射到 NDC 中心/近裁剪面，近远裁剪面与 0.05 近裁剪一致', () => {
    const camera = new Camera();
    camera.setViewport(1280, 720).setPosition(0, 80, 0).setRotation(0, 0).update();
    const forward = transformPoint(camera.viewProjection, vec3(0, 80, 5));
    expectVecClose(forward, vec3(0, 0, forward.z), 1e-6);
    expect(forward.z).toBeGreaterThan(-1);
    expect(forward.z).toBeLessThan(1);
    const behind = transformPoint(camera.viewProjection, vec3(0, 80, -5));
    expect(behind.z).toBeGreaterThan(1);
    const nearPoint = transformPoint(camera.viewProjection, vec3(0, 80, 0.06));
    expect(nearPoint.z).toBeGreaterThan(-1);
    expect(nearPoint.z).toBeLessThan(1);
    const clipped = transformPoint(camera.viewProjection, vec3(0, 80, 0.04));
    expect(clipped.z).toBeLessThan(-1);
    const farPoint = transformPoint(camera.viewProjection, vec3(0, 80, 999));
    expect(farPoint.z).toBeGreaterThan(0.9);
    expect(farPoint.z).toBeLessThan(1);
  });

  it('俯仰 ±89° 钳制、连续 6 帧同 yaw 无抖动/位置不漂移', () => {
    const camera = new Camera();
    camera.setViewport(1280, 720).setPosition(3, 70, 5);
    camera.setRotation(0, 120);
    expect(camera.pitchDeg).toBe(89);
    camera.setRotation(0, -120);
    expect(camera.pitchDeg).toBe(-89);
    camera.setRotation(360, 0);
    expect(camera.yawDeg).toBe(0);
    camera.setRotation(-15, 0);
    expect(camera.yawDeg).toBe(345);
    camera.setRotation(45, -10).update();
    const first = [...camera.viewProjection];
    for (let i = 0; i < 6; i++) {
      camera.update();
      expect(camera.position.x).toBe(3);
      expect(camera.position.y).toBe(70);
      expect(camera.position.z).toBe(5);
      expect(camera.viewProjection).toEqual(first);
    }
  });
});
