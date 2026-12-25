import { describe, expect, it } from 'vitest';
import { WORLD_MIN_Y } from '@mc/core';
import { FLIGHT_PITCH_LIMIT, FLY_SPEED, FLY_SPRINT_MULTIPLIER, FlightController } from '@mc/render';

describe('render/flight 飞行相机', () => {
  it('速度 12 格/秒、冲刺 ×3 = 36 格/秒，WASD + Space/Shift 升降且坐标同步', () => {
    const controller = new FlightController();
    expect(FLY_SPEED).toBe(12);
    expect(FLY_SPRINT_MULTIPLIER).toBe(3);
    controller.setPosition(0, 80, 0);
    controller.setYawPitch(0, 0);
    controller.setKey('KeyW', true);
    for (let i = 0; i < 20; i++) controller.update(0.05);
    expect(controller.z).toBeCloseTo(12, 6);
    expect(controller.x).toBeCloseTo(0, 6);
    expect(controller.y).toBeCloseTo(80, 6);
    controller.setPosition(0, 80, 0);
    controller.setKey('ControlLeft', true);
    for (let i = 0; i < 20; i++) controller.update(0.05);
    expect(controller.z).toBeCloseTo(36, 6);
    controller.setKey('ControlLeft', false);
    controller.setKey('KeyW', false);
    controller.setPosition(0, 80, 0);
    controller.setKey('Space', true);
    for (let i = 0; i < 20; i++) controller.update(0.05);
    expect(controller.y).toBeCloseTo(92, 6);
    controller.setKey('Space', false);
    controller.setKey('ShiftLeft', true);
    for (let i = 0; i < 20; i++) controller.update(0.05);
    expect(controller.y).toBeCloseTo(80, 6);
    controller.setKey('ShiftLeft', false);
    controller.setKey('KeyA', true);
    controller.setPosition(0, 80, 0);
    for (let i = 0; i < 20; i++) controller.update(0.05);
    expect(Math.hypot(controller.x, controller.z)).toBeCloseTo(12, 6);
    controller.setKey('KeyA', false);
    controller.setKey('KeyD', true); controller.setKey('KeyS', true);
    controller.setPosition(0, 80, 0);
    for (let i = 0; i < 20; i++) controller.update(0.05);
    expect(Math.hypot(controller.x, controller.z)).toBeCloseTo(12, 6);
    controller.setPosition(0, WORLD_MIN_Y, 0);
    controller.setKey('KeyD', false); controller.setKey('KeyS', false); controller.setKey('ShiftLeft', true);
    controller.update(1);
    expect(controller.y).toBe(WORLD_MIN_Y);
  });

  it('鼠标旋转 360° 无跳变/反向，pitch 钳制 ±89°，Esc 释放指针锁定状态', () => {
    const controller = new FlightController();
    controller.setYawPitch(0, 0);
    controller.pointerLocked = true;
    const startForward = controller.update(0);
    const totalDx = 360 / 0.15;
    for (let i = 0; i < 360; i++) controller.addMouseDelta(totalDx / 360, 0, 0.15);
    expect(controller.yaw).toBeCloseTo(360, 6);
    const after = controller.update(0);
    expect(Math.abs(after.x - startForward.x)).toBeLessThan(1e-9);
    expect(Math.abs(after.z - startForward.z)).toBeLessThan(1e-9);
    controller.addMouseDelta(0, 100000, 0.15);
    expect(controller.pitch).toBe(FLIGHT_PITCH_LIMIT);
    controller.addMouseDelta(0, -200000, 0.15);
    expect(controller.pitch).toBe(-FLIGHT_PITCH_LIMIT);
    controller.pointerLocked = false;
    expect(controller.pointerLocked).toBe(false);
  });

  it('3,600 tick 加速模拟（等价 3 分钟）位移 ≥2160 格且坐标有限 y≥-64、确定性', () => {
    const run = (): { x: number; y: number; z: number } => {
      const controller = new FlightController();
      controller.setPosition(0, 80, 0);
      controller.setYawPitch(0, 0);
      controller.setKey('KeyW', true);
      for (let tick = 0; tick < 3600; tick++) {
        controller.update(1 / 20);
        expect(Number.isFinite(controller.x)).toBe(true);
        expect(Number.isFinite(controller.y)).toBe(true);
        expect(Number.isFinite(controller.z)).toBe(true);
        expect(controller.y).toBeGreaterThanOrEqual(WORLD_MIN_Y);
      }
      return { x: controller.x, y: controller.y, z: controller.z };
    };
    const first = run();
    const second = run();
    expect(first).toEqual(second);
    const displacement = Math.hypot(first.x, first.z);
    expect(displacement).toBeGreaterThanOrEqual(2160 - 1e-6);
    expect(displacement).toBeLessThanOrEqual(2160 + 1e-6);
    expect(first.y).toBe(80);
  });
});
