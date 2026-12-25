import { describe, expect, it } from "vitest";
import { FixedTickLoop, MAX_TICKS_PER_UPDATE, TICK_MS } from "@mc/core";

function simulateFps(fps: number): number {
  const loop = new FixedTickLoop();
  const frameMs = 1000 / fps;
  for (let i = 0; i < fps; i++) loop.update(frameMs);
  return loop.ticks;
}

describe("fixed tick loop", () => {
  it("30fps 模拟 1 秒恰好 20 tick", () => {
    expect(simulateFps(30)).toBe(20);
  });

  it("60fps 模拟 1 秒恰好 20 tick", () => {
    expect(simulateFps(60)).toBe(20);
  });

  it("144fps 模拟 1 秒恰好 20 tick", () => {
    expect(simulateFps(144)).toBe(20);
  });

  it("长帧保护 maxTicksPerUpdate=5 时 update(5000) 返回 5 且 alpha<1", () => {
    const loop = new FixedTickLoop({ maxTicksPerUpdate: 5 });
    const steps = loop.update(5000);
    expect(steps).toBe(5);
    expect(loop.alpha).toBeLessThan(1);
    expect(loop.alpha).toBeGreaterThanOrEqual(0);
    expect(loop.accumulator).toBe(0);
  });

  it("默认值取 constants MAX_TICKS_PER_UPDATE=5 与 TICK_MS=50", () => {
    const loop = new FixedTickLoop();
    expect(MAX_TICKS_PER_UPDATE).toBe(5);
    expect(TICK_MS).toBe(50);
    expect(loop.maxTicksPerUpdate).toBe(5);
    expect(loop.tickMs).toBe(50);
  });

  it("alpha 在 [0,1) 五档且非法 dt 返回 0 tick", () => {
    for (const dt of [1, 5, 16.7, 33.3, 49.9]) {
      const loop = new FixedTickLoop();
      expect(loop.update(dt)).toBe(0);
      expect(loop.alpha).toBeGreaterThanOrEqual(0);
      expect(loop.alpha).toBeLessThan(1);
    }
    const loop = new FixedTickLoop();
    expect(loop.update(-10)).toBe(0);
    expect(loop.update(Number.NaN)).toBe(0);
    expect(loop.ticks).toBe(0);
  });

  it("update(250) 回调 5 次且 loop.ticks=5", () => {
    let callbacks = 0;
    const loop = new FixedTickLoop({
      onTick: () => {
        callbacks++;
      },
    });
    expect(loop.update(250)).toBe(5);
    expect(callbacks).toBe(5);
    expect(loop.ticks).toBe(5);
  });
});

