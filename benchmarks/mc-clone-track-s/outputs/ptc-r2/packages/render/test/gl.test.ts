import { describe, expect, it } from 'vitest';
import { GLStatsCounter } from '@mc/render';

describe('render/gl stats', () => {
  it('GLStats 六计数器每帧归零并累计绘制/状态变化', () => {
    const counter = new GLStatsCounter();
    for (const field of ['drawCalls', 'triangles', 'stateChanges', 'programs', 'textures', 'buffers'] as const) {
      expect(counter[field]).toBe(0);
    }
    counter.recordStateChange();
    counter.recordDraw(12);
    counter.recordDraw(6);
    expect(counter.drawCalls).toBe(2);
    expect(counter.triangles).toBe(18);
    expect(counter.stateChanges).toBe(1);
    counter.programs = 1; counter.textures = 1; counter.buffers = 3;
    counter.resetFrame();
    expect(counter.drawCalls).toBe(0);
    expect(counter.triangles).toBe(0);
    expect(counter.stateChanges).toBe(0);
    expect(counter.programs).toBe(1);
    expect(counter.buffers).toBe(3);
  });
});
