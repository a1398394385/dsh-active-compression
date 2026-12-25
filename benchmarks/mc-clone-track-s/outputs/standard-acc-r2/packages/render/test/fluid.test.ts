import { describe, expect, it } from 'vitest';
import {
  FLUID_ANIMATIONS,
  LAVA_FRAME_TIME,
  LAVA_FRAMES,
  WATER_FRAME_TIME,
  WATER_FRAMES,
  animatedFluidUv,
  fluidFrameIndex,
  fluidUvOffset,
} from '../src/fx';
import { getDefaultAtlas } from '../src/atlas';

describe('P2-018 流体动画帧', () => {
  it('水 32 帧 0.1s/帧、岩浆 20 帧 0.15s/帧', () => {
    expect(WATER_FRAMES).toBe(32);
    expect(WATER_FRAME_TIME).toBe(0.1);
    expect(LAVA_FRAMES).toBe(20);
    expect(LAVA_FRAME_TIME).toBe(0.15);
    expect(FLUID_ANIMATIONS.water.frames).toBe(32);
    expect(FLUID_ANIMATIONS.lava.frames).toBe(20);
    expect(getDefaultAtlas().fluidAnimations.water.frames).toBe(32);
    expect(getDefaultAtlas().fluidAnimations.lava.frames).toBe(20);
  });

  it('帧号按时间取模且周期循环确定', () => {
    for (let frame = 0; frame < 32; frame++) {
      expect(fluidFrameIndex('water', frame * 0.1)).toBe(frame);
      expect(fluidFrameIndex('water', frame * 0.1 + 0.099)).toBe(frame);
    }
    expect(fluidFrameIndex('water', 3.2)).toBe(0);
    expect(fluidFrameIndex('water', 3.2 + 0.1 * 5)).toBe(5);
    expect(fluidFrameIndex('water', 100.25)).toBe(fluidFrameIndex('water', 100.25));
    for (let frame = 0; frame < 20; frame++) {
      expect(fluidFrameIndex('lava', frame * 0.15)).toBe(frame);
    }
    expect(fluidFrameIndex('lava', 3.0)).toBe(0);
    expect(fluidFrameIndex('lava', 3.0 + 0.15 * 7)).toBe(7);
  });

  it('UV 偏移随帧线性增加且可作用于基础 UV 矩形', () => {
    const a = fluidUvOffset('water', 0);
    const b = fluidUvOffset('water', 0.1 * 16);
    expect(a.frame).toBe(0);
    expect(b.frame).toBe(16);
    expect(b.uOffset).toBeCloseTo(0.5, 10);
    const v0 = fluidUvOffset('lava', 0);
    const v1 = fluidUvOffset('lava', 0.15 * 10);
    expect(v1.frame).toBe(10);
    expect(v1.uOffset).toBeCloseTo(0.5, 10);
    const base = { u0: 0.25, v0: 0.5, u1: 0.75, v1: 0.75 };
    const animated = animatedFluidUv('water', 0.1 * 16, base);
    expect(animated.frame).toBe(16);
    expect(animated.u0 - base.u0).toBeCloseTo(0.25, 10);
    expect(animated.u1 - base.u1).toBeCloseTo(0.25, 10);
    expect(v0.frame).toBe(0);
  });
});
