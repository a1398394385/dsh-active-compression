import { describe, expect, it } from "vitest";
import {
  PerlinNoise,
  SimplexNoise,
  StateHasher,
  domainWarp2,
  fbm2,
} from "@mc/math";

describe("noise", () => {
  it("Perlin 输出范围与确定性", () => {
    const perlin = new PerlinNoise(1234);
    let min = Infinity;
    let max = -Infinity;
    for (let i = 0; i < 20000; i++) {
      const v = perlin.noise2(i * 0.13, i * 0.07);
      if (v < min) min = v;
      if (v > max) max = v;
    }
    expect(min).toBeGreaterThanOrEqual(-1);
    expect(max).toBeLessThanOrEqual(1);
    expect(max - min).toBeGreaterThan(0.8);
    expect(new PerlinNoise(1234).noise2(1.5, 2.5)).toBe(
      new PerlinNoise(1234).noise2(1.5, 2.5),
    );
  });

  it("Perlin 3D 范围与同种子逐点一致", () => {
    const a = new PerlinNoise(4321);
    const b = new PerlinNoise(4321);
    let min = Infinity;
    let max = -Infinity;
    for (let i = 0; i < 20000; i++) {
      const x = i * 0.11;
      const y = i * 0.07;
      const z = i * 0.05;
      const va = a.noise3(x, y, z);
      const vb = b.noise3(x, y, z);
      expect(va).toBe(vb);
      if (va < min) min = va;
      if (va > max) max = va;
    }
    expect(min).toBeGreaterThanOrEqual(-1);
    expect(max).toBeLessThanOrEqual(1);
  });

  it("Simplex 3D 输出在范围内且非常量", () => {
    const simplex = new SimplexNoise(777);
    let min = Infinity;
    let max = -Infinity;
    for (let i = 0; i < 50000; i++) {
      const v = simplex.noise3(i * 0.013 + 0.17, i * 0.017 - 0.31, i * 0.011 + 0.53);
      if (v < min) min = v;
      if (v > max) max = v;
    }
    expect(min).toBeGreaterThanOrEqual(-1.2);
    expect(max).toBeLessThanOrEqual(1.2);
    expect(max - min).toBeGreaterThan(1);
  });

  it("fbm 多八度输出范围收窄且平滑", () => {
    for (const source of [new SimplexNoise(42), new PerlinNoise(42)]) {
      let previous: number | null = null;
      let maxStep = 0;
      for (let step = 1; step < 500; step++) {
        const x = step * 0.01;
        const value = fbm2(source, x, 1.7, 4);
        expect(Math.abs(value)).toBeLessThanOrEqual(1);
        if (previous !== null) {
          const diff = Math.abs(value - previous);
          if (diff > maxStep) maxStep = diff;
        }
        previous = value;
      }
      expect(maxStep).toBeLessThan(0.2);
    }
  });

  it("域扭曲改变坐标但保持确定性", () => {
    const a = domainWarp2(10, 20, 4);
    const b = domainWarp2(10, 20, 4);
    expect(a).toEqual(b);
    expect(Math.hypot(a.x - 10, a.y - 20)).toBeGreaterThan(0.1);
  });

  it("10 万采样哈希跨实例一致", () => {
    const a = new SimplexNoise(99);
    const b = new SimplexNoise(99);
    const ha = new StateHasher();
    const hb = new StateHasher();
    for (let i = 0; i < 100000; i++) {
      const x = i * 0.01;
      const y = i * 0.013;
      ha.updateFloat32(a.noise2(x, y));
      hb.updateFloat32(b.noise2(x, y));
    }
    expect(ha.digest()).toBe(hb.digest());
    expect(ha.digest()).toHaveLength(16);
  });
});

