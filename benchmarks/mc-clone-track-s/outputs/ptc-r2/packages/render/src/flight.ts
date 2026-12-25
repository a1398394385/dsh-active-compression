// 飞行相机控制器：WASD 平移、Space/Shift 升降、冲刺 ×3、鼠标 yaw/pitch 与坐标同步。

import { directionFromYawPitch } from '@mc/math';
import { WORLD_MIN_Y } from '@mc/core';

export const FLY_SPEED = 12;
export const FLY_SPRINT_MULTIPLIER = 3;
export const FLIGHT_PITCH_LIMIT = 89;

export interface FlightInputState {
  forward: boolean; back: boolean; left: boolean; right: boolean; up: boolean; down: boolean; sprint: boolean;
}

export interface FlightPlayerState { x: number; y: number; z: number; yaw: number; pitch: number; }

export class FlightController {
  x = 0;
  y = 80;
  z = 0;
  yaw = 0;
  pitch = 0;
  speed = FLY_SPEED;
  sprintMultiplier = FLY_SPRINT_MULTIPLIER;
  pointerLocked = false;
  readonly input: FlightInputState = { forward: false, back: false, left: false, right: false, up: false, down: false, sprint: false };

  setPosition(x: number, y: number, z: number): void {
    this.x = x; this.y = Math.max(WORLD_MIN_Y, y); this.z = z;
  }

  setYawPitch(yaw: number, pitch: number): void {
    this.yaw = yaw;
    this.pitch = Math.max(-FLIGHT_PITCH_LIMIT, Math.min(FLIGHT_PITCH_LIMIT, pitch));
  }

  addMouseDelta(dx: number, dy: number, sensitivity = 0.15): void {
    this.yaw += dx * sensitivity;
    this.pitch = Math.max(-FLIGHT_PITCH_LIMIT, Math.min(FLIGHT_PITCH_LIMIT, this.pitch + dy * sensitivity));
  }

  setKey(code: string, pressed: boolean): void {
    switch (code) {
      case 'KeyW': case 'ArrowUp': this.input.forward = pressed; break;
      case 'KeyS': case 'ArrowDown': this.input.back = pressed; break;
      case 'KeyA': case 'ArrowLeft': this.input.left = pressed; break;
      case 'KeyD': case 'ArrowRight': this.input.right = pressed; break;
      case 'Space': this.input.up = pressed; break;
      case 'ShiftLeft': case 'ShiftRight': this.input.down = pressed; break;
      case 'ControlLeft': case 'ControlRight': this.input.sprint = pressed; break;
      default: break;
    }
  }

  clearKeys(): void {
    for (const key of Object.keys(this.input) as Array<keyof FlightInputState>) this.input[key] = false;
  }

  update(dtSeconds: number): FlightPlayerState {
    const dt = Number.isFinite(dtSeconds) && dtSeconds > 0 ? dtSeconds : 0;
    const forwardAmount = (this.input.forward ? 1 : 0) - (this.input.back ? 1 : 0);
    const strafeAmount = (this.input.right ? 1 : 0) - (this.input.left ? 1 : 0);
    const verticalAmount = (this.input.up ? 1 : 0) - (this.input.down ? 1 : 0);
    const speed = this.speed * (this.input.sprint ? this.sprintMultiplier : 1);
    const forward = directionFromYawPitch(this.yaw, 0);
    const forwardX = forward[0]; const forwardZ = forward[2];
    const rightX = -forwardZ; const rightZ = forwardX;
    let moveX = forwardX * forwardAmount + rightX * strafeAmount;
    let moveZ = forwardZ * forwardAmount + rightZ * strafeAmount;
    let moveY = verticalAmount;
    const horizontalLength = Math.hypot(moveX, moveZ);
    if (horizontalLength > 1) { moveX /= horizontalLength; moveZ /= horizontalLength; }
    const moveLength = Math.hypot(moveX, moveZ, moveY);
    if (moveLength > 1) { moveX /= moveLength; moveZ /= moveLength; moveY /= moveLength; }
    this.x += moveX * speed * dt;
    this.z += moveZ * speed * dt;
    this.y = Math.max(WORLD_MIN_Y, this.y + moveY * speed * dt);
    return { x: this.x, y: this.y, z: this.z, yaw: this.yaw, pitch: this.pitch };
  }
}
