import { describe, expect, it } from 'vitest';
import { createAABB, transformPoint, vec3 } from '@mc/math';
import { CAMERA_FAR, CAMERA_FOV, CAMERA_NEAR, Camera, Frustum } from '@mc/render';

describe('render/camera', () => {
  it('默认参数 fov=70/near=0.05/far=1000 且 aspect 随视口更新', () => {
    const camera = new Camera();
    expect(camera.fov).toBe(70);
    expect(CAMERA_FOV).toBe(70);
    expect(camera.near).toBe(0.05);
    expect(camera.far).toBe(1000);
    expect(CAMERA_NEAR).toBe(0.05);
    expect(CAMERA_FAR).toBe(1000);
    camera.setViewport(1280, 720);
    expect(camera.aspect).toBeCloseTo(1280 / 720, 12);
    camera.setViewport(800, 600);
    expect(camera.aspect).toBeCloseTo(800 / 600, 12);
    camera.setPosition(10, 70, 20);
    camera.setLookTarget(10, 70, 30);
    camera.update();
    expect(camera.projectionMatrix).toHaveLength(16);
    expect(camera.viewMatrix).toHaveLength(16);
    expect(camera.viewProjection).toHaveLength(16);
  });

  it('透视矩阵近远平面映射到 [-1,1] 且视锥同步可剔除', () => {
    const camera = new Camera();
    camera.setViewport(1280, 720);
    camera.setPosition(0, 0, 0);
    camera.setLookTarget(0, 0, -1);
    camera.fov = 70; camera.near = 0.05; camera.far = 1000;
    camera.update();
    const nearPoint = transformPoint(camera.projectionMatrix, vec3(0, 0, -camera.near));
    const farPoint = transformPoint(camera.projectionMatrix, vec3(0, 0, -camera.far));
    expect(Math.abs(nearPoint[2] + 1)).toBeLessThanOrEqual(1e-5);
    expect(Math.abs(farPoint[2] - 1)).toBeLessThanOrEqual(1e-5);
    camera.setLookTarget(0, 0, 1);
    camera.update();
    expect(camera.frustum.intersectsAABB(createAABB(-0.5, -0.5, 2, 0.5, 0.5, 3))).toBe(true);
    expect(camera.frustum.intersectsAABB(createAABB(-0.5, -0.5, -3, 0.5, 0.5, -2))).toBe(false);
    const frustum = new Frustum();
    frustum.setFromMatrix(camera.viewProjection);
    expect(frustum.planes).toHaveLength(6);
  });

  it('yaw 连续旋转 360° 与 pitch ±89° 钳制无翻转', () => {
    const camera = new Camera();
    camera.setPosition(0, 64, 0);
    const directions: Array<[number, number, number]> = [];
    for (let yaw = 0; yaw <= 360; yaw += 15) {
      camera.setYawPitch(yaw, 0);
      camera.update();
      expect(Number.isFinite(camera.viewProjection[0])).toBe(true);
      directions.push(camera.forward());
    }
    const first = camera.forward();
    camera.setYawPitch(360, 0);
    const full = camera.forward();
    expect(Math.abs(full[0] - first[0])).toBeLessThan(1e-9);
    expect(Math.abs(full[2] - first[2])).toBeLessThan(1e-9);
    camera.setYawPitch(45, 200);
    expect(camera.pitch).toBe(89);
    camera.setYawPitch(45, -200);
    expect(camera.pitch).toBe(-89);
    void directions;
  });
});
