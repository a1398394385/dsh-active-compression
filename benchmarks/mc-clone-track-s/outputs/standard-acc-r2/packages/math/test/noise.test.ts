import { describe, expect, it } from 'vitest';
import { PerlinNoise, SimplexNoise, domainWarp2, fbm2 } from '../src/noise';
import { StateHasher } from '../src/hash';

describe('噪声', () => {
  it('Perlin 输出范围与确定性', () => {
    const noise = new PerlinNoise(1234);
    let min = Number.POSITIVE_INFINITY;
    let max = Number.NEGATIVE_INFINITY;
    for (let i = 0; i < 20000; i++) {
      const value = noise.noise2(i * 0.13, i * 0.07);
      if (value < min) min = value;
      if (value > max) max = value;
    }
    expect(min).toBeGreaterThanOrEqual(-1);
    expect(max).toBeLessThanOrEqual(1);
    expect(max - min).toBeGreaterThan(0.8);
  });

  it('Perlin 同种子可复现', () => {
    const a = new PerlinNoise(1234).noise2(1.5, 2.5);
    const b = new PerlinNoise(1234).noise2(1.5, 2.5);
    expect(a).toBe(b);
  });

  it('Perlin noise3 范围与确定性', () => {
    const a = new PerlinNoise(777);
    const b = new PerlinNoise(777);
    let min = Number.POSITIVE_INFINITY;
    let max = Number.NEGATIVE_INFINITY;
    for (let i = 0; i < 20000; i++) {
      const x = i * 0.011;
      const y = i * 0.017;
      const z = i * 0.013;
      const va = a.noise3(x, y, z);
      const vb = b.noise3(x, y, z);
      expect(va).toBe(vb);
      if (va < min) min = va;
      if (va > max) max = va;
    }
    expect(min).toBeGreaterThanOrEqual(-1);
    expect(max).toBeLessThanOrEqual(1);
    expect(max - min).toBeGreaterThan(0.8);
  });

  it('Simplex 3D 输出在范围内且非常量', () => {
    const noise = new SimplexNoise(2024);
    let min = Number.POSITIVE_INFINITY;
    let max = Number.NEGATIVE_INFINITY;
    for (let i = 0; i < 50000; i++) {
      const value = noise.noise3(i * 0.013, i * 0.017, i * 0.019);
      if (value < min) min = value;
      if (value > max) max = value;
    }
    expect(min).toBeGreaterThanOrEqual(-1.2);
    expect(max).toBeLessThanOrEqual(1.2);
    expect(max - min).toBeGreaterThan(1);
  });

  it('fbm 多八度输出范围收窄且平滑', () => {
    const noise = new PerlinNoise(42);
    let previous = fbm2(noise, 0.01, 0.37, 4);
    let maxDiff = 0;
    expect(Math.abs(previous)).toBeLessThanOrEqual(1);
    for (let x = 0.02; x < 5; x += 0.01) {
      const value = fbm2(noise, x, 0.37, 4);
      expect(Math.abs(value)).toBeLessThanOrEqual(1);
      const diff = Math.abs(value - previous);
      if (diff > maxDiff) maxDiff = diff;
      previous = value;
    }
    expect(maxDiff).toBeLessThan(0.2);
  });

  it('域扭曲改变坐标但保持确定性', () => {
    const first = domainWarp2(10, 20, 4);
    const second = domainWarp2(10, 20, 4);
    expect(first).toEqual(second);
    const displacement = Math.hypot(first.x - 10, first.y - 20);
    expect(displacement).toBeGreaterThan(0.1);
  });

  it('10 万采样哈希跨实例一致', () => {
    const hashInstance = (): string => {
      const noise = new SimplexNoise(99);
      const hasher = new StateHasher();
      for (let i = 0; i < 100000; i++) {
        hasher.updateFloat32(noise.noise2(i * 0.01, i * 0.013));
      }
      return hasher.digest();
    };
    const first = hashInstance();
    const second = hashInstance();
    expect(second).toBe(first);
    expect(first).toMatch(/^[0-9a-f]{16}$/);
  }, 30000);
});
