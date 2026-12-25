import {
  dirFromYawPitch,
  frustumFromViewProjection,
  identity,
  lookAt,
  multiply,
  perspective,
  vec3,
  vec3Add,
  type Frustum,
  type Mat4,
  type Vec3,
} from '@mc/math';

export const CAMERA_FOV_DEG = 70;
export const CAMERA_NEAR = 0.05;
export const CAMERA_FAR = 1000;
export const CAMERA_PITCH_LIMIT = 89;

export class Camera {
  readonly fovDeg = CAMERA_FOV_DEG;
  readonly near = CAMERA_NEAR;
  readonly far = CAMERA_FAR;
  aspect = 16 / 9;
  readonly position: Vec3 = vec3(0, 80, 0);
  yawDeg = 0;
  pitchDeg = 0;
  projection: Mat4 = identity();
  view: Mat4 = identity();
  viewProjection: Mat4 = identity();
  frustum: Frustum = { planes: [] };

  setViewport(width: number, height: number): this {
    const w = Math.max(1, width);
    const h = Math.max(1, height);
    this.aspect = w / h;
    return this;
  }

  setPosition(x: number, y: number, z: number): this {
    this.position.x = x;
    this.position.y = y;
    this.position.z = z;
    return this;
  }

  setRotation(yawDeg: number, pitchDeg: number): this {
    this.yawDeg = ((yawDeg % 360) + 360) % 360;
    this.pitchDeg = Math.max(-CAMERA_PITCH_LIMIT, Math.min(CAMERA_PITCH_LIMIT, pitchDeg));
    return this;
  }

  direction(): Vec3 {
    return dirFromYawPitch(this.yawDeg, this.pitchDeg);
  }

  update(): this {
    this.projection = perspective((this.fovDeg * Math.PI) / 180, this.aspect, this.near, this.far);
    const dir = this.direction();
    const target = vec3Add(this.position, dir);
    this.view = lookAt(this.position, target, vec3(0, 1, 0));
    this.viewProjection = multiply(this.projection, this.view);
    this.frustum = frustumFromViewProjection(this.viewProjection);
    return this;
  }
}
