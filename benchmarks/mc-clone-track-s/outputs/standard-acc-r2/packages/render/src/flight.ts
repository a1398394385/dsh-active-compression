import { WORLD_MAX_Y, WORLD_MIN_Y } from '@mc/core';

export const FLIGHT_SPEED = 12;
export const FLIGHT_SPRINT_MULTIPLIER = 3;
export const FLIGHT_VERTICAL_SPEED = 3;
export const MOUSE_SENSITIVITY = 0.12;
export const PITCH_LIMIT_DEG = 89;

export interface FlightInput {
  forward: number;
  right: number;
  up: number;
  sprint: boolean;
}

export interface FlightState {
  x: number;
  y: number;
  z: number;
  yawDeg: number;
  pitchDeg: number;
}

export function normalizeYaw(yawDeg: number): number {
  let wrapped = yawDeg % 360;
  if (wrapped < 0) wrapped += 360;
  if (wrapped >= 360 - 1e-9 || wrapped < 1e-9) return 0;
  return wrapped;
}

export function clampPitch(pitchDeg: number): number {
  return Math.max(-PITCH_LIMIT_DEG, Math.min(PITCH_LIMIT_DEG, pitchDeg));
}

export function flightVelocity(yawDeg: number, input: FlightInput): { x: number; y: number; z: number } {
  const yawRad = (yawDeg * Math.PI) / 180;
  const forwardX = -Math.sin(yawRad);
  const forwardZ = Math.cos(yawRad);
  const rightX = Math.cos(yawRad);
  const rightZ = Math.sin(yawRad);
  const len = Math.hypot(input.forward, input.right);
  const speed = FLIGHT_SPEED * (input.sprint ? FLIGHT_SPRINT_MULTIPLIER : 1);
  let vx = 0;
  let vz = 0;
  if (len > 0) {
    const normF = input.forward / len;
    const normR = input.right / len;
    vx = (forwardX * normF + rightX * normR) * speed;
    vz = (forwardZ * normF + rightZ * normR) * speed;
  }
  const vy = Math.sign(input.up) * FLIGHT_VERTICAL_SPEED;
  return { x: vx, y: vy, z: vz };
}

export function stepFlight(state: FlightState, input: FlightInput, dtSeconds: number): FlightState {
  const dt = Number.isFinite(dtSeconds) && dtSeconds > 0 ? dtSeconds : 0;
  const velocity = flightVelocity(state.yawDeg, input);
  const x = state.x + velocity.x * dt;
  const z = state.z + velocity.z * dt;
  const y = Math.max(WORLD_MIN_Y, Math.min(WORLD_MAX_Y, state.y + velocity.y * dt));
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
    throw new Error(`飞行坐标非法: (${x}, ${y}, ${z})`);
  }
  return {
    x,
    y,
    z,
    yawDeg: normalizeYaw(state.yawDeg),
    pitchDeg: clampPitch(state.pitchDeg),
  };
}

export function applyMouseLook(
  yawDeg: number,
  pitchDeg: number,
  movementX: number,
  movementY: number,
): { yawDeg: number; pitchDeg: number } {
  return {
    yawDeg: normalizeYaw(yawDeg - movementX * MOUSE_SENSITIVITY),
    pitchDeg: clampPitch(pitchDeg + movementY * MOUSE_SENSITIVITY),
  };
}
