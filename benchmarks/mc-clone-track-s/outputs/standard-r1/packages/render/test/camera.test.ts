import { describe, expect, it } from "vitest";
import { mat4, vec3, frustum } from "@mc/math";
import {
  CAMERA_FAR,
  CAMERA_FOV_DEG,
  CAMERA_NEAR,
  CAMERA_PITCH_LIMIT,
  Camera,
} from "@mc/render";

function close(a: number, b: number, eps = 1e-9): void {
  expect(Math.abs(a - b)).toBeLessThanOrEqual(eps);
}

describe("P2-020 相机与投影/视图矩阵", () => {
  it("固定参数 fov=70/near=0.05/far=1000 且 aspect 随视口更新", () => {
    const camera = new Camera(vec3.vec3(0, 80, 0), 0, 0, 16 / 9);
    expect(camera.fov).toBe(70);
    expect(CAMERA_FOV_DEG).toBe(70);
    expect(camera.near).toBe(0.05);
    expect(CAMERA_NEAR).toBe(0.05);
    expect(camera.far).toBe(1000);
    expect(CAMERA_FAR).toBe(1000);
    camera.setViewport(1280, 720);
    close(camera.aspect, 1280 / 720, 1e-12);
    camera.setViewport(1920, 1080);
    close(camera.aspect, 1920 / 1080, 1e-12);
    const expected = mat4.perspective(
      (camera.fov * Math.PI) / 180,
      camera.aspect,
      camera.near,
      camera.far,
    );
    for (let i = 0; i < 16; i++) close(camera.projection[i]!, expected[i]!, 1e-12);
  });

  it("每帧由 perspective+lookAt 生成 viewProjection 并同步 frustum.setFromMatrix", () => {
    const camera = new Camera(vec3.vec3(12, 88, -4), 35, 18, 16 / 9);
    const dir = vec3.directionFromYawPitch(camera.yaw, camera.pitch);
    const expectedView = mat4.lookAt(
      camera.position,
      vec3.vec3(
        camera.position.x + dir.x,
        camera.position.y + dir.y,
        camera.position.z + dir.z,
      ),
      vec3.vec3(0, 1, 0),
    );
    const expectedVp = mat4.multiply(camera.projection, expectedView);
    for (let i = 0; i < 16; i++) close(camera.viewProjection[i]!, expectedVp[i]!, 1e-10);
    expect(camera.frustum.planes).toHaveLength(6);
    const expectedFrustum = frustum.fromViewProjection(expectedVp);
    for (let i = 0; i < 6; i++) {
      close(camera.frustum.planes[i]!.distance, expectedFrustum.planes[i]!.distance, 1e-10);
    }
    const farPoint = mat4.transformPoint(camera.projection, vec3.vec3(0, 0, -camera.far));
    close(farPoint.z, 1, 1e-5);
    const nearPoint = mat4.transformPoint(camera.projection, vec3.vec3(0, 0, -camera.near));
    close(nearPoint.z, -1, 1e-5);
  });

  it("俯仰限制 ±89°、鼠标旋转 360° 无翻转且同 yaw 连续 6 帧稳定", () => {
    const camera = new Camera(vec3.vec3(8, 70, 8), 0, 0, 16 / 9);
    expect(CAMERA_PITCH_LIMIT).toBe(89);
    camera.rotate(360, 0);
    close(camera.yaw, 360, 1e-12);
    const before = camera.viewProjection.slice();
    const frames: number[][] = [];
    for (let i = 0; i < 6; i++) {
      camera.update();
      frames.push(camera.viewProjection.slice());
    }
    for (const frame of frames) {
      for (let k = 0; k < 16; k++) close(frame[k]!, before[k]!, 1e-12);
    }
    camera.rotate(0, 500);
    expect(camera.pitch).toBe(89);
    const upView = camera.view.slice();
    expect(Number.isFinite(upView[0])).toBe(true);
    expect(Number.isFinite(upView[5])).toBe(true);
    camera.rotate(0, -500);
    expect(camera.pitch).toBe(-89);
    const downView = camera.view.slice();
    expect(Number.isFinite(downView[0])).toBe(true);
    expect(camera.viewProjection).toHaveLength(16);
  });

  it("贴墙近裁剪 0.05：距相机 0.06 的墙面点仍在视锥内", () => {
    const camera = new Camera(vec3.vec3(0, 80, 0), 0, 0, 16 / 9);
    const wallPoint = vec3.vec3(0, 80, 0.06);
    expect(frustum.containsPoint({ planes: camera.frustum.planes }, wallPoint)).toBe(true);
    const behindNear = vec3.vec3(0, 80, 0.04);
    expect(frustum.containsPoint({ planes: camera.frustum.planes }, behindNear)).toBe(false);
  });
});

