import { describe, expect, it } from "vitest";
import { WORLD_MIN_Y } from "@mc/core";
import {
  FLIGHT_MIN_Y,
  FLIGHT_PITCH_LIMIT,
  FLIGHT_SPEED,
  FLIGHT_SPRINT_MULTIPLIER,
  FlightController,
} from "@mc/render";

describe("P2-028 飞行相机（WASD + 鼠标 + 升降）", () => {
  it("自由飞行 12 格/秒、冲刺 ×3=36 格/秒，WASD 平移与 Space/Shift 升降", () => {
    expect(FLIGHT_SPEED).toBe(12);
    expect(FLIGHT_SPRINT_MULTIPLIER).toBe(3);
    const c = new FlightController();
    c.setPosition(0, 80, 0);
    c.setKey("KeyW", true);
    const far = c.step(1);
    expect(Math.hypot(far.x, far.z)).toBeCloseTo(12, 6);
    c.setKey("ControlLeft", true);
    expect(c.currentSpeed()).toBe(36);
    const before = { ...c.position };
    const sprint = c.step(1);
    expect(Math.hypot(sprint.x - before.x, sprint.z - before.z)).toBeCloseTo(36, 6);
    c.setKey("ControlLeft", false);
    c.setKey("KeyW", false);
    c.setKey("KeyS", true);
    const back = c.step(1);
    expect(Math.hypot(back.x - sprint.x, back.z - sprint.z)).toBeCloseTo(12, 6);
    c.setKey("KeyS", false);
    c.setKey("KeyD", true);
    const right = c.step(1);
    expect(Math.hypot(right.x - back.x, right.z - back.z)).toBeCloseTo(12, 6);
    c.setKey("KeyD", false);
    c.setKey("Space", true);
    const up = c.step(1);
    expect(up.y).toBeCloseTo(right.y + 12, 6);
    c.setKey("Space", false);
    c.setKey("ShiftLeft", true);
    const down = c.step(0.5);
    expect(down.y).toBeCloseTo(up.y - 6, 6);
    c.clearKeys();
    const still = c.step(1);
    expect(still).toEqual(down);
  });

  it("鼠标控 yaw/pitch 且 pitch ±89° 钳制，连续 360° 无跳变/反向", () => {
    const c = new FlightController();
    c.setPosition(0, 80, 0);
    expect(FLIGHT_PITCH_LIMIT).toBe(89);
    c.handleMouseDelta(100, 0, 0.1);
    expect(c.yaw).toBeCloseTo(-10, 10);
    c.handleMouseDelta(100, 0, 0.1);
    expect(c.yaw).toBeCloseTo(-20, 10);
    const yawBefore = c.yaw;
    c.handleMouseDelta(3600 / 0.1, 0, 0.1);
    expect(c.yaw).toBeCloseTo(yawBefore - 3600, 6);
    c.handleMouseDelta(0, 100000, 0.1);
    expect(c.pitch).toBe(89);
    c.handleMouseDelta(0, -100000, 0.1);
    expect(c.pitch).toBe(-89);
    c.handleMouseDelta(0, 500, 0.1);
    expect(c.pitch).toBe(-89 + 50);
    const signCheck = new FlightController();
    signCheck.handleMouseDelta(0, 10, 0.1);
    expect(signCheck.pitch).toBeGreaterThan(0);
    expect(signCheck.pitch).toBeLessThanOrEqual(FLIGHT_PITCH_LIMIT);
  });

  it("3,600 tick（20Hz 等效 3 分钟）加速模拟位移 ≥2160 格且 y≥-64、坐标始终有限", () => {
    const normal = new FlightController();
    normal.setPosition(0, 80, 0);
    normal.setKey("KeyW", true);
    const normalStart = { ...normal.position };
    for (let tick = 0; tick < 3600; tick++) normal.step(1 / 20);
    const normalDisplacement = Math.hypot(
      normal.position.x - normalStart.x,
      normal.position.z - normalStart.z,
    );
    expect(normalDisplacement).toBeCloseTo(2160, 6);

    const c = new FlightController();
    c.setPosition(0, 80, 0);
    c.setKey("KeyW", true);
    c.setKey("ControlLeft", true);
    const start = { ...c.position };
    let minY = c.position.y;
    let allFinite = true;
    for (let tick = 0; tick < 3600; tick++) {
      const p = c.step(1 / 20);
      if (p.y < minY) minY = p.y;
      if (!Number.isFinite(p.x) || !Number.isFinite(p.y) || !Number.isFinite(p.z)) allFinite = false;
    }
    const displacement = Math.hypot(c.position.x - start.x, c.position.z - start.z);
    console.log(JSON.stringify({ ticks: 3600, normalDisplacement, displacement, minY, finalY: c.position.y }));
    expect(allFinite).toBe(true);
    expect(displacement).toBeGreaterThanOrEqual(2160);
    expect(displacement).toBeCloseTo(6480, 6);
    expect(minY).toBeGreaterThanOrEqual(WORLD_MIN_Y);
    expect(minY).toBeGreaterThanOrEqual(FLIGHT_MIN_Y);
    c.setKey("ShiftLeft", true);
    for (let tick = 0; tick < 3000; tick++) c.step(0.05);
    expect(c.position.y).toBe(FLIGHT_MIN_Y);
    expect(c.position.y).toBeGreaterThanOrEqual(WORLD_MIN_Y);
  });
});
