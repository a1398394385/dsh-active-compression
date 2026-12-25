import { describe, expect, it } from 'vitest';
import { Rng } from '@mc/math';
import {
  decodeNbt,
  decodeVarint,
  encodeNbt,
  encodeVarint,
  nbtByteArray,
  nbtCompound,
  nbtEquals,
  nbtFloat,
  nbtInt,
  nbtIntArray,
  nbtList,
  nbtLong,
  nbtLongArray,
  nbtString,
  nbtToJson,
} from '../src/nbt';

function sampleNbt() {
  return nbtCompound({
    name: nbtString('存档测试'),
    level: nbtInt(-42),
    ratio: nbtFloat(1.5),
    seed: nbtLong(1234567890123),
    bytes: nbtByteArray([1, 2, 255]),
    ints: nbtIntArray([1, -2, 300]),
    longs: nbtLongArray([1, 9007199254740991]),
    list: nbtList('string', [nbtString('a'), nbtString('b')]),
  });
}

describe('NBT 编解码', () => {
  it('往返字节级相等', () => {
    const sample = sampleNbt();
    const bytes = encodeNbt(sample);
    const decoded = decodeNbt(bytes);
    expect(nbtEquals(sample, decoded)).toBe(true);
    const again = encodeNbt(decoded);
    expect(Buffer.from(again).equals(Buffer.from(bytes))).toBe(true);
    const json = nbtToJson(sample);
    expect(json).toMatchObject({ name: '存档测试', level: -42 });
    expect(Array.isArray((json as { ints: unknown }).ints)).toBe(true);
    expect((json as { ints: number[] }).ints).toEqual([1, -2, 300]);
  });

  it('模糊测试不崩溃', () => {
    const base = encodeNbt(sampleNbt());
    const rng = new Rng(424242);
    let returned = 0;
    let threw = 0;
    for (let i = 0; i < 500; i++) {
      const mutated = new Uint8Array(base);
      const position = rng.nextInt(mutated.length);
      mutated[position] = mutated[position]! ^ (1 + rng.nextInt(255));
      try {
        decodeNbt(mutated);
        returned++;
      } catch {
        threw++;
      }
    }
    expect(returned + threw).toBe(500);
  }, 15000);

  it('空 compound 与空 list', () => {
    const emptyCompound = nbtCompound({});
    expect(nbtEquals(emptyCompound, decodeNbt(encodeNbt(emptyCompound)))).toBe(true);
    const emptyList = nbtList('int', []);
    expect(nbtEquals(emptyList, decodeNbt(encodeNbt(emptyList)))).toBe(true);
  });

  it('JSON 视图可用于日志', () => {
    const json = nbtToJson(nbtCompound({ name: nbtString('日志'), level: nbtInt(-42), ints: nbtIntArray([7, 8]) }));
    expect(json).toEqual({ name: '日志', level: -42, ints: [7, 8] });
  });
});

describe('变长整数', () => {
  it('varint 编码解码往返与边界校验', () => {
    for (const value of [0, 1, 127, 128, 300, 16384, 0x7fffffff, 0xffffffff]) {
      const encoded = encodeVarint(value);
      const decoded = decodeVarint(encoded);
      expect(decoded.value).toBe(value);
      expect(decoded.length).toBe(encoded.length);
    }
    expect(() => decodeVarint(new Uint8Array([0x80]))).toThrow();
    expect(() => decodeVarint(new Uint8Array([0xff, 0xff, 0xff, 0xff, 0x1f]))).toThrow();
    expect(() => encodeVarint(-1)).toThrow();
  });
});
