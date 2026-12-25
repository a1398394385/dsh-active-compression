import { Buffer } from 'node:buffer';
import { describe, expect, it } from 'vitest';
import { decodeNbt, decodeVarInt, encodeNbt, encodeVarInt, nbtByte, nbtByteArray, nbtCompound, nbtDouble, nbtEquals, nbtFloat, nbtInt, nbtIntArray, nbtList, nbtLong, nbtLongArray, nbtShort, nbtString, nbtToJson } from '@mc/core';

const sample = nbtCompound({
  name: nbtString('存档测试'),
  level: nbtInt(-42),
  ratio: nbtFloat(0.5),
  big: nbtLong(1234567890123),
  bytes: nbtByteArray([1, 2, 3, -4]),
  ints: nbtIntArray([10, -20, 30]),
  longs: nbtLongArray([1, 900719925474099]),
  list: nbtList('string', [nbtString('a'), nbtString('b')]),
  nested: nbtCompound({ short: nbtShort(300), byte: nbtByte(-7), double: nbtDouble(1.5), flag: nbtByte(1) }),
});

describe('core/nbt', () => {
  it('往返字节级相等', () => {
    const first = encodeNbt(sample);
    const decoded = decodeNbt(first);
    const second = encodeNbt(decoded);
    expect(Buffer.from(first).equals(Buffer.from(second))).toBe(true);
    expect(nbtEquals(sample, decoded)).toBe(true);
    const mutated = { ...sample, value: { ...sample.value, level: nbtInt(-43) } };
    expect(nbtEquals(sample, mutated)).toBe(false);
  });

  it('模糊测试不崩溃', () => {
    const bytes = encodeNbt(sample);
    let succeeded = 0;
    let threw = 0;
    for (let i = 0; i < 500; i++) {
      const mutatedBytes = new Uint8Array(bytes);
      const index = (i * 17 + 3) % mutatedBytes.length;
      mutatedBytes[index] = ((mutatedBytes[index] as number) ^ (1 << (i % 8))) & 0xff;
      try {
        decodeNbt(mutatedBytes);
        succeeded++;
      } catch {
        threw++;
      }
    }
    expect(succeeded + threw).toBe(500);
    expect(threw).toBeGreaterThan(0);
  }, 10000);

  it('空 compound 与空 list', () => {
    const empty = nbtCompound({ emptyCompound: nbtCompound({}), emptyList: nbtList('end', []) });
    const bytes = encodeNbt(empty);
    const decoded = decodeNbt(bytes);
    expect(nbtEquals(empty, decoded)).toBe(true);
    expect(Buffer.from(encodeNbt(decoded)).equals(Buffer.from(bytes))).toBe(true);
    const standaloneEmptyList = encodeNbt(nbtList('end', []));
    expect(nbtEquals(nbtList('end', []), decodeNbt(standaloneEmptyList))).toBe(true);
  });

  it('JSON 视图可用于日志', () => {
    const json = nbtToJson(sample) as Record<string, unknown>;
    expect(json.name).toBe('存档测试');
    expect(json.level).toBe(-42);
    expect(Array.isArray(json.ints)).toBe(true);
    expect(json.ints).toEqual([10, -20, 30]);
    expect(Array.isArray(json.list)).toBe(true);
  });

  it('变长整数编解码往返', () => {
    const values = [0, 1, 127, 128, 255, 16384, 2147483647, -1, -2147483648];
    for (const value of values) {
      const encoded = encodeVarInt(value);
      const decoded = decodeVarInt(encoded);
      expect(decoded.value).toBe(value);
      expect(decoded.next).toBe(encoded.length);
      expect(encoded.length).toBeLessThanOrEqual(5);
    }
    expect(encodeVarInt(0)).toHaveLength(1);
    expect(encodeVarInt(127)).toHaveLength(1);
    expect(encodeVarInt(128)).toHaveLength(2);
    expect(() => decodeVarInt(new Uint8Array([0x80]))).toThrow();
    expect(() => decodeVarInt(new Uint8Array([0x80, 0x80, 0x80, 0x80, 0x80, 0x01]))).toThrow();
  });
});
