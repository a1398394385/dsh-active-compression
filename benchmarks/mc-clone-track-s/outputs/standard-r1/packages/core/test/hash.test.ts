import { describe, expect, it } from "vitest";
import { StateHasher, hashBytes, hashF32, hashStrings } from "@mc/math";

describe("state hasher", () => {
  it("同输入同摘要且 digest 长度 16", () => {
    const input = [1, 2, 3, 4, 250, 0, 128];
    const a = hashBytes(input);
    const b = new StateHasher().updateBytes(input).digest();
    expect(a).toBe(b);
    expect(a).toHaveLength(16);
    expect(a).toMatch(/^[0-9a-f]{16}$/);
  });

  it("单比特变化改变摘要", () => {
    const base = hashBytes([1, 2, 3, 4]);
    expect(hashBytes([1, 2, 3, 5])).not.toBe(base);
    expect(hashBytes([1, 2, 3])).not.toBe(base);
  });

  it("顺序敏感", () => {
    expect(hashStrings("ab", "c")).not.toBe(hashStrings("a", "bc"));
  });

  it("4096 字节数组稳定", () => {
    const bytes = new Uint8Array(4096);
    for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 31 + 7) & 0xff;
    const first = hashBytes(bytes);
    const second = hashBytes(bytes);
    expect(first).toBe(second);
    expect(first).toHaveLength(16);
  });

  it("f32(0) 与 f32(-0) 摘要不同", () => {
    expect(hashF32(0)).not.toBe(hashF32(-0));
    expect(hashF32(1.5)).toBe(hashF32(1.5));
    expect(hashF32(1.5)).not.toBe(hashF32(2.5));
  });
});

