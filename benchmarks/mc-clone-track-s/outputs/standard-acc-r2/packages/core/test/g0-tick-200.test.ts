import { describe, expect, it } from 'vitest';
import { FixedTickLoop } from '../src/tick';

describe('G0 固定 tick 连续运行 200 tick', () => {
  it('200 tick 计数与步长正确', () => {
    const loop = new FixedTickLoop();
    const seen: number[] = [];
    let stepsTotal = 0;
    for (let frame = 0; frame < 600; frame++) {
      const steps = loop.update(1000 / 60, (tick) => seen.push(tick));
      expect(steps).toBeGreaterThanOrEqual(0);
      expect(steps).toBeLessThanOrEqual(5);
      stepsTotal += steps;
    }
    expect(stepsTotal).toBe(200);
    expect(loop.ticks).toBe(200);
    expect(seen).toHaveLength(200);
    expect(seen[0]).toBe(1);
    expect(seen[seen.length - 1]).toBe(200);
    for (let i = 1; i < seen.length; i++) {
      expect(seen[i]! - seen[i - 1]!).toBe(1);
    }
    expect(loop.alpha).toBeGreaterThanOrEqual(0);
    expect(loop.alpha).toBeLessThan(1);
  });
});
