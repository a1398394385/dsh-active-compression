import { WORLD_MAX_Y, WORLD_MIN_Y } from "@mc/core";

export const FLIGHT_SPEED = 12;
export const FLIGHT_SPRINT_MULTIPLIER = 3;
export const FLIGHT_PITCH_LIMIT = 89;
export const FLIGHT_MIN_Y = WORLD_MIN_Y + 2;
export const FLIGHT_MAX_Y = WORLD_MAX_Y - 4;
export const FLIGHT_MOUSE_SENSITIVITY = 0.15;

export interface FlightPosition {
  x: number;
  y: number;
  z: number;
}

export class FlightController {
  readonly speed = FLIGHT_SPEED;
  readonly sprintMultiplier = FLIGHT_SPRINT_MULTIPLIER;
  readonly pitchLimit = FLIGHT_PITCH_LIMIT;
  position: FlightPosition = { x: 0, y: 80, z: 0 };
  yaw = 0;
  pitch = 0;
  private readonly keys = new Set<string>();
  private lastWTap = -Infinity;
  private doubleTapSprint = false;
  sprintHeld = false;

  setPosition(x: number, y: number, z: number): void {
    this.position = {
      x,
      y: Math.max(FLIGHT_MIN_Y, Math.min(FLIGHT_MAX_Y, y)),
      z,
    };
  }

  setKey(code: string, down: boolean, nowMs = 0): void {
    if (code === "KeyW") {
      if (down) {
        if (!this.keys.has(code) && nowMs - this.lastWTap <= 300) {
          this.doubleTapSprint = true;
        }
        if (!this.keys.has(code)) this.lastWTap = nowMs;
      } else {
        this.doubleTapSprint = false;
      }
    }
    if (code === "ControlLeft" || code === "ControlRight") {
      this.sprintHeld = down;
    }
    if (down) this.keys.add(code);
    else this.keys.delete(code);
  }

  clearKeys(): void {
    this.keys.clear();
    this.doubleTapSprint = false;
    this.sprintHeld = false;
  }

  activeKeyCount(): number {
    return this.keys.size;
  }

  isSprinting(): boolean {
    return this.sprintHeld || this.doubleTapSprint;
  }

  currentSpeed(): number {
    return this.speed * (this.isSprinting() ? this.sprintMultiplier : 1);
  }

  handleMouseDelta(deltaX: number, deltaY: number, sensitivity = FLIGHT_MOUSE_SENSITIVITY): void {
    if (!Number.isFinite(deltaX) || !Number.isFinite(deltaY)) return;
    this.yaw -= deltaX * sensitivity;
    this.pitch = Math.max(
      -this.pitchLimit,
      Math.min(this.pitchLimit, this.pitch + deltaY * sensitivity),
    );
  }

  setYawPitch(yaw: number, pitch: number): void {
    this.yaw = yaw;
    this.pitch = Math.max(-this.pitchLimit, Math.min(this.pitchLimit, pitch));
  }

  step(dtSeconds: number): FlightPosition {
    if (!Number.isFinite(dtSeconds) || dtSeconds <= 0) return { ...this.position };
    const dt = dtSeconds;
    const forward = (this.keys.has("KeyW") ? 1 : 0) - (this.keys.has("KeyS") ? 1 : 0);
    const strafe = (this.keys.has("KeyD") ? 1 : 0) - (this.keys.has("KeyA") ? 1 : 0);
    const vertical =
      (this.keys.has("Space") ? 1 : 0) -
      (this.keys.has("ShiftLeft") || this.keys.has("ShiftRight") ? 1 : 0);
    const yawRad = (this.yaw * Math.PI) / 180;
    const forwardX = -Math.sin(yawRad);
    const forwardZ = Math.cos(yawRad);
    const rightX = Math.cos(yawRad);
    const rightZ = Math.sin(yawRad);
    let moveX = forwardX * forward + rightX * strafe;
    let moveZ = forwardZ * forward + rightZ * strafe;
    const horizontalLen = Math.hypot(moveX, moveZ);
    if (horizontalLen > 1) {
      moveX /= horizontalLen;
      moveZ /= horizontalLen;
    }
    const speed = this.currentSpeed();
    this.position.x += moveX * speed * dt;
    this.position.z += moveZ * speed * dt;
    this.position.y = Math.max(
      FLIGHT_MIN_Y,
      Math.min(FLIGHT_MAX_Y, this.position.y + vertical * speed * dt),
    );
    if (!Number.isFinite(this.position.x) || !Number.isFinite(this.position.y) || !Number.isFinite(this.position.z)) {
      throw new Error("飞行坐标出现非有限值");
    }
    return { ...this.position };
  }
}
