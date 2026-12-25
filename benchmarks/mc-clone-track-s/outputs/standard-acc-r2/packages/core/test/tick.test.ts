import { describe, expect, it } from 'vitest';
import { MAX_TICKS_PER_UPDATE, TICK_MS } from '../src/constants';
import { FixedTickLoop } from '../src/tick';

describe('FixedTickLoop', () => {
  it('30/60/144fps 各模拟 1 秒均恰好 20 tick', () => {
    for (const fps of [30, 60, 144]) {
      const loop = new FixedTickLoop();
      for (let frame = 0; frame < fps; frame++) loop.update(1000 / fps);
      expect(loop.ticks).toBe(20);
    }
  });

  it('长帧保护：maxTicksPerUpdate=5 时 update(5000) 返回 5 且 alpha<1', () => {
    const loop = new FixedTickLoop(5);
    expect(loop.update(5000)).toBe(5);
    expect(loop.ticks).toBe(5);
    expect(loop.alpha).toBeLessThan(1);
  });

  it('alpha 始终落在 [0,1)', () => {
    for (const dt of [1, 5, 16.7, 33.3, 49.9]) {
      const loop = new FixedTickLoop();
      loop.update(dt);
      expect(loop.alpha).toBeGreaterThanOrEqual(0);
      expect(loop.alpha).toBeLessThan(1);
    }
  });

  it('非法 dt 返回 0 tick', () => {
    const loop = new FixedTickLoop();
    expect(loop.update(-10)).toBe(0);
    expect(loop.update(Number.NaN)).toBe(0);
    expect(loop.ticks).toBe(0);
  });

  it('update(250) 回调 5 次且 loop.ticks=5', () => {
    const loop = new FixedTickLoop();
    const seen: number[] = [];
    expect(loop.update(250, (tick) => seen.push(tick))).toBe(5);
    expect(seen).toEqual([1, 2, 3, 4, 5]);
    expect(loop.ticks).toBe(5);
  });

  it('默认配置来自 constants', () => {
    const loop = new FixedTickLoop();
    expect(loop.maxTicksPerUpdate).toBe(MAX_TICKS_PER_UPDATE);
    expect(loop.tickMs).toBe(TICK_MS);
    expect(MAX_TICKS_PER_UPDATE).toBe(5);
    expect(TICK_MS).toBe(50);
  });

  it('跨帧累加并保留余数', () => {
    const loop = new FixedTickLoop();
    expect(loop.update(25)).toBe(0);
    expect(loop.alpha).toBeCloseTo(0.5, 6);
    expect(loop.update(25)).toBe(1);
    expect(loop.ticks).toBe(1);
    expect(loop.alpha).toBeCloseTo(0, 6);
  });
});
