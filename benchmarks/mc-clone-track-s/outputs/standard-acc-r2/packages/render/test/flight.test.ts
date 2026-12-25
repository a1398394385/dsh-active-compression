import { describe, expect, it } from 'vitest';
import { WORLD_MIN_Y } from '@mc/core';
import {
  FLIGHT_SPEED,
  FLIGHT_SPRINT_MULTIPLIER,
  MOUSE_SENSITIVITY,
  applyMouseLook,
  flightVelocity,
  normalizeYaw,
  stepFlight,
} from '../src/flight';

describe('P2-028 飞行相机与自由观察', () => {
  it('速度可量化：v=12 格/秒、冲刺 ×3=36 格/秒，WASD+Space/Shift 升降', () => {
    const forward = flightVelocity(0, { forward: 1, right: 0, up: 0, sprint: false });
    expect(FLIGHT_SPEED).toBe(12);
    expect(FLIGHT_SPRINT_MULTIPLIER).toBe(3);
    expect(Math.hypot(forward.x, forward.y, forward.z)).toBeCloseTo(12, 10);
    expect(forward.z).toBeCloseTo(12, 10);
    const sprint = flightVelocity(0, { forward: 1, right: 0, up: 0, sprint: true });
    expect(Math.hypot(sprint.x, sprint.y, sprint.z)).toBeCloseTo(36, 10);
    const right = flightVelocity(0, { forward: 0, right: 1, up: 0, sprint: false });
    expect(right.x).toBeCloseTo(12, 10);
    expect(right.z).toBeCloseTo(0, 10);
    const up = flightVelocity(0, { forward: 0, right: 0, up: 1, sprint: false });
    expect(up.y).toBeCloseTo(3, 10);
    const down = flightVelocity(0, { forward: 0, right: 0, up: -1, sprint: false });
    expect(down.y).toBeCloseTo(-3, 10);
    const diagonal = flightVelocity(0, { forward: 1, right: 1, up: 0, sprint: false });
    expect(Math.hypot(diagonal.x, diagonal.y, diagonal.z)).toBeCloseTo(12, 10);
    const yaw90 = flightVelocity(90, { forward: 1, right: 0, up: 0, sprint: false });
    expect(yaw90.x).toBeCloseTo(-12, 10);
    expect(yaw90.z).toBeCloseTo(0, 10);
    const oneSecond = stepFlight({ x: 0, y: 80, z: 0, yawDeg: 0, pitchDeg: 0 }, { forward: 1, right: 0, up: 0, sprint: false }, 1);
    expect(oneSecond.z).toBeCloseTo(12, 10);
    const sprintSecond = stepFlight({ x: 0, y: 80, z: 0, yawDeg: 0, pitchDeg: 0 }, { forward: 1, right: 0, up: 0, sprint: true }, 1);
    expect(sprintSecond.z).toBeCloseTo(36, 10);
    const raised = stepFlight({ x: 0, y: 80, z: 0, yawDeg: 0, pitchDeg: 0 }, { forward: 0, right: 0, up: 1, sprint: false }, 1);
    expect(raised.y).toBeCloseTo(83, 10);
  });

  it('3600 tick 逻辑加速模拟：位移 ≥2160、坐标有限、y≥-64', () => {
    let state = { x: 0.5, y: 80, z: 0.5, yawDeg: 0, pitchDeg: 0 };
    const dt = 1 / 20;
    for (let tick = 0; tick < 3600; tick++) {
      state = stepFlight(state, { forward: 1, right: 0, up: 0, sprint: false }, dt);
      expect(Number.isFinite(state.x) && Number.isFinite(state.y) && Number.isFinite(state.z)).toBe(true);
      expect(state.y).toBeGreaterThanOrEqual(-64);
    }
    const displacement = Math.hypot(state.x - 0.5, state.z - 0.5);
    expect(displacement).toBeGreaterThanOrEqual(2159.999);
    expect(displacement).toBeCloseTo(2160, 2);
    let descending = { x: 0, y: 10, z: 0, yawDeg: 45, pitchDeg: 0 };
    for (let tick = 0; tick < 600; tick++) {
      descending = stepFlight(descending, { forward: 1, right: 0, up: -1, sprint: false }, dt);
    }
    expect(descending.y).toBe(WORLD_MIN_Y);
    expect(descending.y).toBeGreaterThanOrEqual(-64);
    expect(Number.isFinite(descending.x) && Number.isFinite(descending.z)).toBe(true);
  });

  it('指针锁定鼠标视角：pitch ±89° 钳制，连续旋转 360° 无跳变/反向', () => {
    let look = { yawDeg: 0, pitchDeg: 0 };
    for (let i = 0; i < 300; i++) {
      const next = applyMouseLook(look.yawDeg, look.pitchDeg, -10, 0);
      const delta = normalizeYaw(next.yawDeg - look.yawDeg);
      expect(delta).toBeGreaterThan(0);
      expect(delta).toBeCloseTo(10 * MOUSE_SENSITIVITY, 10);
      look = next;
    }
    expect(look.yawDeg).toBeCloseTo(0, 6);
    let pitch = 0;
    for (let i = 0; i < 50; i++) {
      const next = applyMouseLook(0, pitch, 0, 100);
      expect(next.pitchDeg).toBeLessThanOrEqual(89);
      expect(next.pitchDeg).toBeGreaterThanOrEqual(-89);
      pitch = next.pitchDeg;
    }
    expect(pitch).toBe(89);
    for (let i = 0; i < 50; i++) {
      const next = applyMouseLook(0, pitch, 0, -100);
      expect(next.pitchDeg).toBeGreaterThanOrEqual(-89);
      pitch = next.pitchDeg;
    }
    expect(pitch).toBe(-89);
    const wrapped = applyMouseLook(359, 0, -100 * MOUSE_SENSITIVITY, 0);
    expect(wrapped.yawDeg).toBeGreaterThanOrEqual(0);
    expect(wrapped.yawDeg).toBeLessThan(10);
  });
});
