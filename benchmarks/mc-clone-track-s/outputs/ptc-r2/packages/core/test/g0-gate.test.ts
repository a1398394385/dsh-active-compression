import { describe, expect, it } from 'vitest';
import { FixedTickLoop, TICK_MS } from '@mc/core';

describe('gate G0', () => {
  it('固定 tick 连续运行 200 tick 计数与步长正确', () => {
    const loop = new FixedTickLoop();
    const frameDt = TICK_MS / 2;
    const tickAt: number[] = [];
    let simulatedMs = 0;
    while (loop.ticks < 200 && simulatedMs < 20000) {
      simulatedMs += frameDt;
      loop.update(frameDt, () => { tickAt.push(simulatedMs); });
    }
    expect(loop.ticks).toBe(200);
    expect(tickAt).toHaveLength(200);
    expect(tickAt[0]).toBe(TICK_MS);
    expect(tickAt[199]).toBe(200 * TICK_MS);
    for (let i = 1; i < tickAt.length; i++) {
      expect((tickAt[i] as number) - (tickAt[i - 1] as number)).toBe(TICK_MS);
    }
    expect(loop.alpha).toBeGreaterThanOrEqual(0);
    expect(loop.alpha).toBeLessThan(1);
  });
});
