import { describe, expect, it } from 'vitest';
import { FixedTickLoop, MAX_TICKS_PER_UPDATE } from '@mc/core';

function simulate(fps: number): number {
  const loop = new FixedTickLoop();
  const dt = 1000 / fps;
  let total = 0;
  for (let i = 0; i < fps; i++) total += loop.update(dt);
  return total;
}

describe('core/tick', () => {
  it('30fps 模拟 1 秒恰好 20 tick', () => {
    expect(simulate(30)).toBe(20);
  });

  it('60fps 模拟 1 秒恰好 20 tick', () => {
    expect(simulate(60)).toBe(20);
  });

  it('144fps 模拟 1 秒恰好 20 tick', () => {
    expect(simulate(144)).toBe(20);
  });

  it('长帧保护 update(5000) 返回 5 且 alpha<1', () => {
    const loop = new FixedTickLoop();
    expect(loop.update(5000)).toBe(5);
    expect(loop.alpha).toBeLessThan(1);
    expect(loop.alpha).toBeGreaterThanOrEqual(0);
  });

  it('alpha 在 [0,1) 且非法 dt 返回 0 tick', () => {
    for (const dt of [1, 5, 16.7, 33.3, 49.9]) {
      const loop = new FixedTickLoop();
      expect(loop.update(dt)).toBe(0);
      expect(loop.alpha).toBeGreaterThanOrEqual(0);
      expect(loop.alpha).toBeLessThan(1);
    }
    const loop = new FixedTickLoop();
    expect(loop.update(-10)).toBe(0);
    expect(loop.update(Number.NaN)).toBe(0);
  });

  it('update(250) 回调 5 次且 loop.ticks=5', () => {
    const loop = new FixedTickLoop();
    const seen: number[] = [];
    expect(loop.update(250, (tick) => seen.push(tick))).toBe(5);
    expect(seen).toEqual([1, 2, 3, 4, 5]);
    expect(loop.ticks).toBe(5);
  });

  it('默认 maxTicksPerUpdate 来自 MAX_TICKS_PER_UPDATE 常量', () => {
    const loop = new FixedTickLoop();
    expect(loop.maxTicksPerUpdate).toBe(MAX_TICKS_PER_UPDATE);
    expect(loop.maxTicksPerUpdate).toBe(5);
    expect(loop.tickMs).toBe(50);
  });
});
