import { describe, expect, it } from 'vitest';
import { PerlinNoise, SimplexNoise, StateHasher, domainWarp2, fbm2 } from '@mc/math';

describe('math/noise', () => {
  it('Perlin 输出范围与确定性', () => {
    const p = new PerlinNoise(1234);
    let min = Infinity;
    let max = -Infinity;
    for (let i = 0; i < 20000; i++) {
      const v = p.noise2(i * 0.13, i * 0.07);
      if (v < min) min = v;
      if (v > max) max = v;
    }
    expect(min).toBeGreaterThanOrEqual(-1);
    expect(max).toBeLessThanOrEqual(1);
    expect(max - min).toBeGreaterThan(0.8);
    expect(new PerlinNoise(1234).noise2(1.5, 2.5)).toBe(new PerlinNoise(1234).noise2(1.5, 2.5));
  });

  it('Perlin noise3 直接采样范围与同种子一致性', () => {
    const a = new PerlinNoise(77);
    const b = new PerlinNoise(77);
    let min = Infinity;
    let max = -Infinity;
    for (let i = 0; i < 20000; i++) {
      const x = i * 0.13; const y = i * 0.07; const z = i * 0.11;
      const v = a.noise3(x, y, z);
      expect(v).toBe(b.noise3(x, y, z));
      if (v < min) min = v;
      if (v > max) max = v;
    }
    expect(min).toBeGreaterThanOrEqual(-1);
    expect(max).toBeLessThanOrEqual(1);
    expect(max - min).toBeGreaterThan(0.8);
  });

  it('Simplex 3D 输出在范围内且非常量', () => {
    const s = new SimplexNoise(55);
    let min = Infinity;
    let max = -Infinity;
    for (let i = 0; i < 50000; i++) {
      const v = s.noise3(i * 0.037, i * 0.021, i * 0.053);
      if (v < min) min = v;
      if (v > max) max = v;
    }
    expect(min).toBeGreaterThanOrEqual(-1.2);
    expect(max).toBeLessThanOrEqual(1.2);
    expect(max - min).toBeGreaterThan(1);
    expect(new SimplexNoise(55).noise3(1.1, 2.2, 3.3)).toBe(new SimplexNoise(55).noise3(1.1, 2.2, 3.3));
  });

  it('fbm 多八度输出范围收窄且平滑', () => {
    for (const noise of [new PerlinNoise(7), new SimplexNoise(7)]) {
      let previous = fbm2(noise, 0.01, 0.5, 4);
      expect(Math.abs(previous)).toBeLessThanOrEqual(1);
      let maxDiff = 0;
      for (let x = 0.02; x < 5; x += 0.01) {
        const value = fbm2(noise, x, 0.5, 4);
        expect(Math.abs(value)).toBeLessThanOrEqual(1);
        const diff = Math.abs(value - previous);
        if (diff > maxDiff) maxDiff = diff;
        previous = value;
      }
      expect(maxDiff).toBeLessThan(0.2);
    }
  });

  it('域扭曲改变坐标但保持确定性', () => {
    const first = domainWarp2(10, 20, 4);
    const second = domainWarp2(10, 20, 4);
    expect(first).toEqual(second);
    expect(Math.hypot(first.x - 10, first.y - 20)).toBeGreaterThan(0.1);
  });

  it('10 万采样哈希跨实例一致', () => {
    const hashOf = (): string => {
      const noise = new SimplexNoise(99);
      const hasher = new StateHasher();
      for (let i = 0; i < 100000; i++) hasher.updateFloat32(noise.noise2(i * 0.01, i * 0.013));
      return hasher.digest();
    };
    const first = hashOf();
    const second = hashOf();
    expect(first).toBe(second);
    expect(first).toHaveLength(32);
  });
});
