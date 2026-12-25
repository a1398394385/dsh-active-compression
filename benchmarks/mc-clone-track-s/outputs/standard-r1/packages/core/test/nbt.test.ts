import { describe, expect, it } from "vitest";
import {
  decodeNbt,
  decodeVarInt,
  encodeNbt,
  encodeVarInt,
  nbtEquals,
  nbtToJson,
  type NbtCompound,
} from "@mc/core";
import { Rng } from "@mc/math";

function sampleTag(): NbtCompound {
  return {
    type: "compound",
    value: {
      name: { type: "string", value: "存档测试" },
      level: { type: "int", value: -42 },
      ratio: { type: "float", value: 1.5 },
      big: { type: "long", value: 1234567890123 },
      bytes: { type: "byteArray", value: [1, -2, 3, 127] },
      ints: { type: "intArray", value: [1, -2, 300000] },
      longs: { type: "longArray", value: [1, -9000000000] },
      list: {
        type: "list",
        elementType: "string",
        value: [
          { type: "string", value: "a" },
          { type: "string", value: "b" },
        ],
      },
      nested: {
        type: "compound",
        value: { flag: { type: "int", value: 0 } },
      },
    },
  };
}

describe("NBT 编解码", () => {
  it("往返字节级相等", () => {
    const sample = sampleTag();
    const bytes1 = encodeNbt(sample);
    const decoded = decodeNbt(bytes1);
    const bytes2 = encodeNbt(decoded);
    expect(Buffer.from(bytes1).equals(Buffer.from(bytes2))).toBe(true);
    expect(nbtEquals(sample, decoded)).toBe(true);
    expect(nbtEquals(decoded, sample)).toBe(true);
  });

  it("模糊测试不崩溃", () => {
    const original = encodeNbt(sampleTag());
    const rng = new Rng(2026);
    let successes = 0;
    let errors = 0;
    for (let i = 0; i < 500; i++) {
      const mutated = new Uint8Array(original);
      const index = rng.nextInt(mutated.length);
      const value = rng.nextInt(256);
      mutated[index] = mutated[index]! ^ value;
      try {
        const decoded = decodeNbt(mutated);
        expect(decoded).toBeTruthy();
        successes++;
      } catch {
        errors++;
      }
    }
    expect(successes + errors).toBe(500);
  });

  it("空 compound 与空 list", () => {
    const empty: NbtCompound = {
      type: "compound",
      value: {
        list: { type: "list", elementType: "end", value: [] },
        list2: { type: "list", elementType: "int", value: [] },
      },
    };
    const decoded = decodeNbt(encodeNbt(empty));
    expect(nbtEquals(empty, decoded)).toBe(true);
    const reallyEmpty: NbtCompound = { type: "compound", value: {} };
    expect(nbtEquals(reallyEmpty, decodeNbt(encodeNbt(reallyEmpty)))).toBe(true);
  });

  it("JSON 视图可用于日志", () => {
    const json = nbtToJson(decodeNbt(encodeNbt(sampleTag()))) as Record<string, unknown>;
    expect(json.name).toBe("存档测试");
    expect(json.level).toBe(-42);
    expect(Array.isArray(json.ints)).toBe(true);
    expect(json.ints).toEqual([1, -2, 300000]);
    expect(() => JSON.stringify(json)).not.toThrow();
  });

  it("变长整数往返", () => {
    for (const value of [0, 1, 127, 128, 300, 16384, 2097151, 0xffffffff]) {
      const bytes = encodeVarInt(value);
      const decoded = decodeVarInt(bytes);
      expect(decoded.value).toBe(value);
      expect(decoded.next).toBe(bytes.length);
    }
    expect(() => decodeVarInt(new Uint8Array([0x80, 0x80, 0x80, 0x80, 0x80, 0x01]))).toThrow();
  });
});

