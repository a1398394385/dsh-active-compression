import { describe, expect, it } from 'vitest';
import { floorDiv, floorMod, morton2, nextPowerOfTwo, packLong, packXZ, unpackLong, unpackXZ } from '@mc/math';

describe('math/util', () => {
  it('负数除法向下取整', () => {
    expect(floorDiv(-1, 16)).toBe(-1);
    expect(floorDiv(-16, 16)).toBe(-1);
    expect(floorDiv(-17, 16)).toBe(-2);
    expect(floorDiv(17, 16)).toBe(1);
    expect(floorDiv(0, 16)).toBe(0);
  });

  it('负数取模恒为非负', () => {
    expect(floorMod(-1, 16)).toBe(15);
    expect(floorMod(-16, 16)).toBe(0);
    expect(floorMod(-17, 16)).toBe(15);
    expect(floorMod(17, 16)).toBe(1);
  });

  it('除法取模恒等式属性覆盖 232 组', () => {
    const divisors = [2, 3, 16, 32];
    let checked = 0;
    for (let a = -200; a <= 200; a += 7) {
      for (const b of divisors) {
        const q = floorDiv(a, b);
        const r = floorMod(a, b);
        expect(q * b + r).toBe(a);
        expect(r).toBeGreaterThanOrEqual(0);
        expect(r).toBeLessThan(b);
        checked++;
      }
    }
    expect(checked).toBe(232);
  });

  it('packLong 52 位键 6 组固定样本安全整数且往返', () => {
    const samples = [
      [0, 0, 0],
      [1, 64, -1],
      [-1, -64, 1],
      [524287, 2047, -524288],
      [-524288, -2048, 524287],
      [123456, 123, -424321],
    ];
    for (const [x, y, z] of samples) {
      const key = packLong(x as number, y as number, z as number);
      expect(Number.isSafeInteger(key)).toBe(true);
      expect(unpackLong(key)).toEqual({ x, y, z });
    }
  });

  it('packXZ 支持 ±32768 往返', () => {
    expect(unpackXZ(packXZ(32768, -32768))).toEqual({ x: 32768, z: -32768 });
    expect(unpackXZ(packXZ(-32768, 32768))).toEqual({ x: -32768, z: 32768 });
  });

  it('morton2 交织编码', () => {
    expect(morton2(3, 3)).toBe(15);
  });

  it('nextPowerOfTwo 向上取 2 的幂', () => {
    expect(nextPowerOfTwo(17)).toBe(32);
    expect(nextPowerOfTwo(1)).toBe(1);
  });
});
