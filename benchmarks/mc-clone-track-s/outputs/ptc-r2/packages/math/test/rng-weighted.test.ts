import { describe, expect, it } from 'vitest';
import { SeededRng } from '@mc/math';

describe('math/rng weighted', () => {
  it('nextWeighted([1,3]) 1000 次 index=1 占比在 [0.68,0.78]', () => {
    const rng = new SeededRng(20260109);
    let ones = 0;
    for (let i = 0; i < 1000; i++) {
      const index = rng.nextWeighted([1, 3]);
      expect(index === 0 || index === 1).toBe(true);
      if (index === 1) ones++;
    }
    const ratio = ones / 1000;
    expect(ratio).toBeGreaterThanOrEqual(0.68);
    expect(ratio).toBeLessThanOrEqual(0.78);
  });

  it('nextWeighted 参数校验与确定性', () => {
    const a = new SeededRng(42);
    const b = new SeededRng(42);
    const seqA = Array.from({ length: 50 }, () => a.nextWeighted([1, 2, 3, 4]));
    const seqB = Array.from({ length: 50 }, () => b.nextWeighted([1, 2, 3, 4]));
    expect(seqA).toEqual(seqB);
    expect(() => a.nextWeighted([])).toThrow();
    expect(() => a.nextWeighted([0, 0])).toThrow();
    expect(() => a.nextWeighted([1, -2])).toThrow();
  });

  it('nextGaussian(mean,stddev) 缩放与既有高斯兼容', () => {
    const rng = new SeededRng(77);
    const n = 20000;
    let sum = 0;
    let sumSq = 0;
    for (let i = 0; i < n; i++) {
      const v = rng.nextGaussian(10, 2);
      sum += v;
      sumSq += v * v;
    }
    const mean = sum / n;
    const variance = sumSq / n - mean * mean;
    expect(Math.abs(mean - 10)).toBeLessThan(0.1);
    expect(Math.abs(variance - 4)).toBeLessThan(0.4);
  });
});
