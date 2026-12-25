import { describe, expect, it } from 'vitest';
import { Rng, positionHash } from '../src/rng';
import { StateHasher } from '../src/hash';

describe('Rng', () => {
  it('同种子(12345)前 1000 个 nextUint32 逐项相等', () => {
    const a = new Rng(12345);
    const b = new Rng(12345);
    for (let i = 0; i < 1000; i++) expect(a.nextUint32()).toBe(b.nextUint32());
  });

  it('不同种子(1 vs 2)100 次采样中相同值 <5', () => {
    const a = new Rng(1);
    const b = new Rng(2);
    let same = 0;
    for (let i = 0; i < 100; i++) {
      if (a.nextUint32() === b.nextUint32()) same++;
    }
    expect(same).toBeLessThan(5);
  });

  it('fork 派生两路互不影响（顺序无关）', () => {
    const rootA = new Rng(999);
    const c1 = rootA.fork(11);
    const c2 = rootA.fork(22);
    const seq11 = Array.from({ length: 20 }, () => c1.nextUint32());
    const seq21 = Array.from({ length: 20 }, () => c2.nextUint32());

    const rootB = new Rng(999);
    const r2 = rootB.fork(22);
    const r1 = rootB.fork(11);
    const seq22 = Array.from({ length: 20 }, () => r2.nextUint32());
    const seq12 = Array.from({ length: 20 }, () => r1.nextUint32());

    expect(seq11).toEqual(seq12);
    expect(seq21).toEqual(seq22);
    expect(seq11).not.toEqual(seq21);
  });

  // p=0.001，df=9 拒绝域临界值 27.88
  it('nextFloat 落在 [0,1) 且分布均匀（卡方）', () => {
    const rng = new Rng(2024);
    const bins = new Array<number>(10).fill(0);
    for (let i = 0; i < 100000; i++) {
      const value = rng.nextFloat();
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
      bins[Math.floor(value * 10)]!++;
    }
    const expected = 10000;
    const chi = bins.reduce((sum, obs) => sum + ((obs - expected) ** 2) / expected, 0);
    expect(chi).toBeLessThan(27.88);
  });

  it('nextInt(6) 1000 次覆盖 0..5', () => {
    const rng = new Rng(7);
    const seen = new Set<number>();
    for (let i = 0; i < 1000; i++) {
      const value = rng.nextInt(6);
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(6);
      seen.add(value);
    }
    expect([...seen].sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it('nextGaussian 20000 样本 |均值|<0.05、|方差-1|<0.1', () => {
    const rng = new Rng(31337);
    let sum = 0;
    let sumSq = 0;
    const n = 20000;
    for (let i = 0; i < n; i++) {
      const value = rng.nextGaussian();
      sum += value;
      sumSq += value * value;
    }
    const mean = sum / n;
    const variance = sumSq / n - mean * mean;
    expect(Math.abs(mean)).toBeLessThan(0.05);
    expect(Math.abs(variance - 1)).toBeLessThan(0.1);
  });

  it('shuffle 保持元素集合且同种子确定', () => {
    const items = Array.from({ length: 32 }, (_, i) => i);
    const shuffledA = new Rng(42).shuffle([...items]);
    const shuffledB = new Rng(42).shuffle([...items]);
    expect(shuffledA).toEqual(shuffledB);
    expect([...shuffledA].sort((a, b) => a - b)).toEqual(items);
    expect(shuffledA).not.toEqual(items);
    const eightA = new Rng(3).shuffle([1, 2, 3, 4, 5, 6, 7, 8]);
    const eightB = new Rng(3).shuffle([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(eightA).toEqual(eightB);
    expect([...eightA].sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it('positionHash 与调用顺序无关', () => {
    const forward = [positionHash(1, 2, 3, 9), positionHash(4, 5, 6, 9), positionHash(-7, 8, -9, 9)];
    const backward = [positionHash(-7, 8, -9, 9), positionHash(4, 5, 6, 9), positionHash(1, 2, 3, 9)].reverse();
    expect(forward).toEqual(backward);
    expect(positionHash(1, 2, 3, 9)).toBe(forward[0]);
  });

  it('序列哈希稳定（跨运行一致）', () => {
    const compute = (): string => {
      const rng = new Rng(777);
      const hasher = new StateHasher();
      for (let i = 0; i < 1000; i++) hasher.updateUint32(rng.nextUint32());
      return hasher.digest();
    };
    const first = compute();
    const second = compute();
    expect(first).toBe(second);
    expect(first).toMatch(/^[0-9a-f]{16}$/);
  });
});
