import { describe, expect, it } from "vitest";
import { Rng, StateHasher, positionHash } from "@mc/math";

describe("seeded RNG", () => {
  it("同种子前 1000 个 nextUint32 逐项相等", () => {
    const a = new Rng(12345);
    const b = new Rng(12345);
    const seqA = Array.from({ length: 1000 }, () => a.nextUint32());
    const seqB = Array.from({ length: 1000 }, () => b.nextUint32());
    expect(seqA).toEqual(seqB);
  });

  it("不同种子 100 次采样相同值 <5", () => {
    const a = new Rng(1);
    const b = new Rng(2);
    let same = 0;
    for (let i = 0; i < 100; i++) {
      if (a.nextUint32() === b.nextUint32()) same++;
    }
    expect(same).toBeLessThan(5);
  });

  it("fork 派生两路互不影响（顺序无关）", () => {
    const rootA = new Rng(777);
    const forkA11 = rootA.fork(11);
    const forkA21 = rootA.fork(21);
    const seq11 = Array.from({ length: 20 }, () => forkA11.nextUint32());
    const seq21 = Array.from({ length: 20 }, () => forkA21.nextUint32());
    const rootB = new Rng(777);
    const derived21 = rootB.fork(21);
    const derived11 = rootB.fork(11);
    const seq22 = Array.from({ length: 20 }, () => derived21.nextUint32());
    const seq12 = Array.from({ length: 20 }, () => derived11.nextUint32());
    expect(seq11).toEqual(seq12);
    expect(seq21).toEqual(seq22);
    expect(seq11).not.toEqual(seq21);
    const forkA = rootA.fork(11);
    const forkB = rootA.fork(11);
    expect(Array.from({ length: 20 }, () => forkA.nextUint32())).toEqual(
      Array.from({ length: 20 }, () => forkB.nextUint32()),
    );
  });

  it("nextFloat 落在 [0,1) 且分布均匀（卡方）", () => {
    const rng = new Rng(2026);
    const buckets = new Array<number>(10).fill(0);
    const n = 100000;
    for (let i = 0; i < n; i++) {
      const v = rng.nextFloat();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
      buckets[Math.floor(v * 10)]!++;
    }
    const expected = n / 10;
    const chi2 = buckets.reduce((sum, count) => sum + ((count - expected) ** 2) / expected, 0);
    // 卡方临界值 27.88 对应 df=9、p=0.001 拒绝域。
    expect(chi2).toBeLessThan(27.88);
  });

  it("nextInt(6) 1000 次覆盖 0..5", () => {
    const rng = new Rng(99);
    const seen = new Set<number>();
    for (let i = 0; i < 1000; i++) {
      const v = rng.nextInt(6);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(6);
      seen.add(v);
    }
    expect([...seen].sort()).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it("nextGaussian 20000 样本均值与方差达标", () => {
    const rng = new Rng(31337);
    const n = 20000;
    let sum = 0;
    let sumSq = 0;
    for (let i = 0; i < n; i++) {
      const v = rng.nextGaussian();
      sum += v;
      sumSq += v * v;
    }
    const mean = sum / n;
    const variance = sumSq / n - mean * mean;
    expect(Math.abs(mean)).toBeLessThan(0.05);
    expect(Math.abs(variance - 1)).toBeLessThan(0.1);
  });

  it("shuffle 保持元素集合且同种子确定", () => {
    const items = [1, 2, 3, 4, 5, 6, 7, 8];
    const a = new Rng(3).shuffle(items);
    const b = new Rng(3).shuffle(items);
    expect(a).toEqual(b);
    expect([...a].sort((x, y) => x - y)).toEqual(items);
    const larger = Array.from({ length: 32 }, (_, i) => i);
    const c = new Rng(4242).shuffle(larger);
    expect([...c].sort((x, y) => x - y)).toEqual(larger);
  });

  it("positionHash 与调用顺序无关", () => {
    const rng = new Rng(555);
    const h1 = rng.positionHash(1, 2, 3);
    const hA = positionHash(555, -17, 64, 900);
    rng.nextUint32();
    rng.nextUint32();
    const hB = positionHash(555, -17, 64, 900);
    expect(h1).toBe(rng.positionHash(1, 2, 3));
    expect(hA).toBe(hB);
  });

  it("序列哈希稳定（跨运行一致）", () => {
    const rngA = new Rng(12345);
    const rngB = new Rng(12345);
    const ha = new StateHasher();
    const hb = new StateHasher();
    for (let i = 0; i < 1000; i++) ha.updateUint32(rngA.nextUint32());
    for (let i = 0; i < 1000; i++) hb.updateUint32(rngB.nextUint32());
    expect(ha.digest()).toBe(hb.digest());
    expect(ha.digest()).toHaveLength(16);
  });
});
