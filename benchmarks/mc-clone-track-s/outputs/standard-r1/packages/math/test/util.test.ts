import { describe, expect, it } from "vitest";
import {
  clamp,
  floorDiv,
  floorMod,
  getBits,
  lerp,
  morton2,
  nextPowerOfTwo,
  packLong,
  packXZ,
  setBits,
  unpackLong,
  unpackXZ,
} from "@mc/math";

describe("math util", () => {
  it("负数除法向下取整", () => {
    expect(floorDiv(-1, 16)).toBe(-1);
    expect(floorDiv(-16, 16)).toBe(-1);
    expect(floorDiv(-17, 16)).toBe(-2);
    expect(floorDiv(17, 16)).toBe(1);
    expect(floorDiv(0, 16)).toBe(0);
  });

  it("负数取模恒为非负", () => {
    expect(floorMod(-1, 16)).toBe(15);
    expect(floorMod(-16, 16)).toBe(0);
    expect(floorMod(-17, 16)).toBe(15);
    expect(floorMod(17, 16)).toBe(1);
    expect(floorMod(0, 16)).toBe(0);
  });

  it("floorDiv/floorMod 属性测试覆盖 232 组", () => {
    let cases = 0;
    for (let a = -200; a <= 200; a += 7) {
      for (const b of [2, 3, 16, 32]) {
        cases++;
        const q = floorDiv(a, b);
        const r = floorMod(a, b);
        expect(a).toBe(q * b + r);
        expect(r).toBeGreaterThanOrEqual(0);
        expect(r).toBeLessThan(b);
      }
    }
    expect(cases).toBe(232);
  });

  it("packLong 52 位坐标键往返精确且安全整数", () => {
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
      expect(unpackLong(key)).toEqual({ x, y, z });
    }
  });

  it("packXZ 往返支持 ±32768", () => {
    const samples: Array<[number, number]> = [
      [0, 0],
      [32768, -32768],
      [-32768, 32768],
      [12345, -12345],
      [-1, 1],
    ];
    for (const [x, z] of samples) {
      expect(unpackXZ(packXZ(x, z))).toEqual({ x, z });
    }
  });

  it("morton2 交错编码与 nextPowerOfTwo", () => {
    expect(morton2(3, 3)).toBe(15);
    expect(morton2(0, 0)).toBe(0);
    expect(morton2(1, 0)).toBe(1);
    expect(morton2(0, 1)).toBe(2);
    expect(nextPowerOfTwo(17)).toBe(32);
    expect(nextPowerOfTwo(16)).toBe(16);
    expect(nextPowerOfTwo(1)).toBe(1);
  });

  it("位域读写与 clamp/lerp", () => {
    const packed = setBits(0, 4, 5, 0b10110);
    expect(getBits(packed, 4, 5)).toBe(0b10110);
    expect(getBits(packed, 0, 4)).toBe(0);
    expect(clamp(12, 0, 10)).toBe(10);
    expect(clamp(-1, 0, 10)).toBe(0);
    expect(lerp(10, 20, 0.25)).toBe(12.5);
  });
});

