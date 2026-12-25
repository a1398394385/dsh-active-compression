import { describe, expect, it } from 'vitest';
import { SeededRng, StateHasher, createRng } from '@mc/math';

describe('math/rng', () => {
  it('同种子前 1000 个 nextUint32 逐项相等', () => {
    const a = createRng(12345);
    const b = createRng(12345);
    const seqA = Array.from({ length: 1000 }, () => a.nextUint32());
    const seqB = Array.from({ length: 1000 }, () => b.nextUint32());
    expect(seqA).toEqual(seqB);
  });

  it('不同种子 100 次采样相同值少于 5', () => {
    const a = createRng(1);
    const b = createRng(2);
    let equal = 0;
    for (let i = 0; i < 100; i++) {
      if (a.nextUint32() === b.nextUint32()) equal++;
    }
    expect(equal).toBeLessThan(5);
  });

  it('fork 派生两路互不影响（顺序无关）', () => {
    const rootA = createRng(987654321);
    const rootB = createRng(987654321);
    const a1 = rootA.fork(1);
    const a2 = rootA.fork(2);
    const b2 = rootB.fork(2);
    const b1 = rootB.fork(1);
    const seq = (rng: SeededRng, n = 20) => Array.from({ length: n }, () => rng.nextUint32());
    const seq11 = seq(a1);
    const seq12 = seq(a2);
    const seq21 = seq(b1);
    const seq22 = seq(b2);
    expect(seq11).toEqual(seq21);
    expect(seq12).toEqual(seq22);
    expect(seq11).not.toEqual(seq12);
  });

  it('nextFloat 分布均匀（卡方 < 27.88）', () => {
    const rng = createRng(42);
    const bins = new Array<number>(10).fill(0);
    const samples = 100000;
    for (let i = 0; i < samples; i++) {
      const v = rng.nextFloat();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
      const bin = Math.min(9, Math.floor(v * 10));
      bins[bin] = (bins[bin] ?? 0) + 1;
    }
    const expected = samples / 10;
    let chiSquare = 0;
    for (const count of bins) chiSquare += ((count - expected) ** 2) / expected;
    expect(chiSquare).toBeLessThan(27.88);
  });

  it('nextInt(6) 1000 次覆盖 0..5', () => {
    const rng = createRng(7);
    const seen = new Set<number>();
    for (let i = 0; i < 1000; i++) {
      const value = rng.nextInt(6);
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(6);
      seen.add(value);
    }
    expect([...seen].sort()).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it('nextGaussian 20000 样本均值与方差达标', () => {
    const rng = createRng(2024);
    const samples = 20000;
    let sum = 0;
    let sumSq = 0;
    for (let i = 0; i < samples; i++) {
      const v = rng.nextGaussian();
      sum += v;
      sumSq += v * v;
    }
    const mean = sum / samples;
    const variance = sumSq / samples - mean * mean;
    expect(Math.abs(mean)).toBeLessThan(0.05);
    expect(Math.abs(variance - 1)).toBeLessThan(0.1);
  });

  it('shuffle 保持元素集合且同种子确定', () => {
    const input = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    const a = createRng(555).shuffle(input);
    const b = createRng(555).shuffle(input);
    expect(a).toEqual(b);
    expect([...a].sort((x, y) => x - y)).toEqual(input);
    expect(input).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });

  it('positionHash 与调用顺序无关', () => {
    const rng = createRng(314159);
    const first = rng.positionHash(10, 64, -20, 3);
    rng.nextUint32();
    rng.nextFloat();
    const second = rng.positionHash(10, 64, -20, 3);
    const other = createRng(314159).positionHash(10, 64, -20, 3);
    expect(first).toBe(second);
    expect(first).toBe(other);
    expect(first).not.toBe(rng.positionHash(10, 64, -21, 3));
  });

  it('序列哈希稳定（跨运行一致）', () => {
    const digestOf = (): string => {
      const rng = createRng(12345);
      const hasher = new StateHasher();
      for (let i = 0; i < 1000; i++) hasher.updateUint32(rng.nextUint32());
      return hasher.digest();
    };
    expect(digestOf()).toBe(digestOf());
    expect(digestOf()).toHaveLength(32);
  });
});
