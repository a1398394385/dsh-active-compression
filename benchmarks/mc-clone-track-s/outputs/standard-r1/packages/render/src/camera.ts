import { vec3, mat4, frustum, type Mat4, type Plane, type Vec3 } from "@mc/math";

export const CAMERA_FOV_DEG = 70;
export const CAMERA_NEAR = 0.05;
export const CAMERA_FAR = 1000;
export const CAMERA_PITCH_LIMIT = 89;

export class CameraFrustum {
  planes: Plane[] = [];

  setFromMatrix(matrix: Mat4): void {
    this.planes = frustum.fromViewProjection(matrix).planes;
  }
}

export class Camera {
  readonly fov = CAMERA_FOV_DEG;
  readonly near = CAMERA_NEAR;
  readonly far = CAMERA_FAR;
  aspect = 16 / 9;
  position: Vec3 = vec3.vec3(0, 80, 0);
  yaw = 0;
  pitch = 0;
  projection: Mat4 = mat4.identity();
  view: Mat4 = mat4.identity();
  viewProjection: Mat4 = mat4.identity();
  readonly frustum = new CameraFrustum();

  constructor(position?: Vec3, yaw = 0, pitch = 0, aspect = 16 / 9) {
    if (position) this.position = { ...position };
    this.yaw = yaw;
    this.pitch = Math.max(-CAMERA_PITCH_LIMIT, Math.min(CAMERA_PITCH_LIMIT, pitch));
    this.aspect = Math.max(1e-6, aspect);
    this.update();
  }

  setAspect(aspect: number): void {
    this.aspect = Math.max(1e-6, aspect);
    this.update();
  }

  setViewport(width: number, height: number): void {
    this.setAspect(width / Math.max(1, height));
  }

  setPose(position: Vec3, yaw: number, pitch: number): void {
    this.position = { ...position };
    this.yaw = yaw;
    this.pitch = Math.max(-CAMERA_PITCH_LIMIT, Math.min(CAMERA_PITCH_LIMIT, pitch));
    this.update();
  }

  rotate(deltaYaw: number, deltaPitch: number): void {
    this.yaw += deltaYaw;
    this.pitch = Math.max(
      -CAMERA_PITCH_LIMIT,
      Math.min(CAMERA_PITCH_LIMIT, this.pitch + deltaPitch),
    );
    this.update();
  }

  update(): void {
    this.projection = mat4.perspective(
      (this.fov * Math.PI) / 180,
      this.aspect,
      this.near,
      this.far,
    );
    const dir = vec3.directionFromYawPitch(this.yaw, this.pitch);
    const target = vec3.vec3(
      this.position.x + dir.x,
      this.position.y + dir.y,
      this.position.z + dir.z,
    );
    this.view = mat4.lookAt(this.position, target, vec3.vec3(0, 1, 0));
    this.viewProjection = mat4.multiply(this.projection, this.view);
    this.frustum.setFromMatrix(this.viewProjection);
  }
}

