// 相机与视锥：fov=70/near=0.05/far=1000，透视+视图矩阵每帧生成 viewProjection 并同步视锥平面。

import { aabbInFrustum, directionFromYawPitch, extractFrustumPlanes, lookAt, multiply, perspective, type AABB, type Plane } from '@mc/math';

export const CAMERA_FOV = 70;
export const CAMERA_NEAR = 0.05;
export const CAMERA_FAR = 1000;
export const PITCH_LIMIT = 89;

export class Frustum {
  planes: Plane[] = [];

  setFromMatrix(viewProjection: Float32Array): void {
    this.planes = extractFrustumPlanes(viewProjection);
  }

  intersectsAABB(box: AABB): boolean {
    return aabbInFrustum(this.planes, box);
  }
}

export class Camera {
  x = 0;
  y = 64;
  z = 0;
  yaw = 0;
  pitch = 0;
  targetX = 0;
  targetY = 64;
  targetZ = 1;
  fov = CAMERA_FOV;
  near = CAMERA_NEAR;
  far = CAMERA_FAR;
  aspect = 16 / 9;
  width = 1280;
  height = 720;
  viewMatrix: Float32Array = new Float32Array(16);
  projectionMatrix: Float32Array = new Float32Array(16);
  viewProjection: Float32Array = new Float32Array(16);
  readonly frustum = new Frustum();
  private useTarget = true;

  setViewport(width: number, height: number): void {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    this.aspect = this.width / this.height;
  }

  setPosition(x: number, y: number, z: number): void {
    this.x = x; this.y = y; this.z = z;
  }

  setLookTarget(x: number, y: number, z: number): void {
    this.targetX = x; this.targetY = y; this.targetZ = z;
    this.useTarget = true;
  }

  setYawPitch(yaw: number, pitch: number): void {
    this.yaw = yaw;
    this.pitch = Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, pitch));
    this.useTarget = false;
  }

  forward(): [number, number, number] {
    const direction = directionFromYawPitch(this.yaw, this.pitch);
    return [direction[0], direction[1], direction[2]];
  }

  update(): void {
    let target: [number, number, number];
    if (this.useTarget) {
      target = [this.targetX, this.targetY, this.targetZ];
    } else {
      const dir = this.forward();
      target = [this.x + dir[0] * 16, this.y + dir[1] * 16, this.z + dir[2] * 16];
    }
    this.viewMatrix = lookAt([this.x, this.y, this.z], target, [0, 1, 0]);
    this.projectionMatrix = perspective((this.fov * Math.PI) / 180, this.aspect, this.near, this.far);
    this.viewProjection = multiply(this.projectionMatrix, this.viewMatrix);
    this.frustum.setFromMatrix(this.viewProjection);
  }
}
