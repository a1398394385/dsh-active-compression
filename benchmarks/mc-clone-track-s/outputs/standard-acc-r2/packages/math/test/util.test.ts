import { describe, expect, it } from 'vitest';
import { floorDiv, floorMod, morton2, nextPowerOfTwo, packLong, packXZ, unpackLong, unpackXZ } from '../src/util';

describe('math util', () => {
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

  it('属性测试覆盖 58×4=232 组', () => {
    let count = 0;
    for (let a = -200; a <= 200; a += 7) {
      for (const b of [2, 3, 16, 32]) {
        const q = floorDiv(a, b);
        const r = floorMod(a, b);
        expect(a).toBe(q * b + r);
        expect(r).toBeGreaterThanOrEqual(0);
        expect(r).toBeLessThan(b);
        count++;
      }
    }
    expect(count).toBe(232);
  });

  it('packLong 52 位坐标键可安全还原', () => {
    const samples: Array<[number, number, number]> = [
      [0, 0, 0],
      [1, 64, -1],
      [-1, -64, 1],
      [524287, 2047, -524288],
      [-524288, -2048, 524287],
      [123456, 123, -424321],
    ];
    for (const [x, y, z] of samples) {
      const key = packLong(x, y, z);
      expect(Number.isSafeInteger(key)).toBe(true);
      expect(unpackLong(key)).toEqual([x, y, z]);
    }
  });

  it('packXZ 支持 ±32768 往返', () => {
    for (const [x, z] of [
      [32768, -32768],
      [-32768, 32768],
      [0, 0],
      [-12345, 23456],
    ] as Array<[number, number]>) {
      const key = packXZ(x, z);
      expect(Number.isSafeInteger(key)).toBe(true);
      expect(unpackXZ(key)).toEqual([x, z]);
    }
  });

  it('morton2 交错位编码', () => {
    expect(morton2(3, 3)).toBe(15);
    expect(morton2(0, 0)).toBe(0);
    expect(morton2(1, 2)).toBe(9);
  });

  it('nextPowerOfTwo 向上取 2 的幂', () => {
    expect(nextPowerOfTwo(17)).toBe(32);
    expect(nextPowerOfTwo(1)).toBe(1);
    expect(nextPowerOfTwo(32)).toBe(32);
    expect(nextPowerOfTwo(33)).toBe(64);
  });
});
