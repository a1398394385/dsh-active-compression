import { describe, expect, it } from 'vitest';
import { LAVA_ANIMATION, WATER_ANIMATION, fluidFrameIndex, fluidUvOffset, sortTransparentQuads } from '@mc/render';

describe('render/fluid', () => {
  it('水 32 帧 0.1s/帧、岩浆 20 帧 0.15s/帧，帧号按时间取模确定', () => {
    expect(fluidFrameIndex(WATER_ANIMATION, 0)).toBe(0);
    expect(fluidFrameIndex(WATER_ANIMATION, 99)).toBe(0);
    expect(fluidFrameIndex(WATER_ANIMATION, 100)).toBe(1);
    expect(fluidFrameIndex(WATER_ANIMATION, 3200)).toBe(0);
    expect(fluidFrameIndex(WATER_ANIMATION, 3250)).toBe(0);
    expect(fluidFrameIndex(WATER_ANIMATION, 3300)).toBe(1);
    expect(fluidFrameIndex(LAVA_ANIMATION, 0)).toBe(0);
    expect(fluidFrameIndex(LAVA_ANIMATION, 150)).toBe(1);
    expect(fluidFrameIndex(LAVA_ANIMATION, 3000)).toBe(0);
    expect(fluidFrameIndex(LAVA_ANIMATION, 3150)).toBe(1);
    expect(fluidFrameIndex(WATER_ANIMATION, -50)).toBe(0);
    expect(fluidUvOffset(WATER_ANIMATION, 100)).toBeCloseTo(1 / 32, 12);
    expect(fluidUvOffset(LAVA_ANIMATION, 150)).toBeCloseTo(1 / 20, 12);
  });

  it('半透明面按相机距离由远及近排序', () => {
    const quads = [{ id: 'near', distance: 2 }, { id: 'far', distance: 12 }, { id: 'mid', distance: 7 }, { id: 'same', distance: 7 }];
    const sorted = sortTransparentQuads(quads);
    expect(sorted.map((q) => q.id)).toEqual(['far', 'mid', 'same', 'near']);
    expect(quads.map((q) => q.id)).toEqual(['near', 'far', 'mid', 'same']);
  });
});
