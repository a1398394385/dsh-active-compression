import { describe, expect, it } from 'vitest';
import { StateHasher, f32, hashBytes, hashStrings } from '@mc/math';

describe('状态哈希工具', () => {
  it('同输入同摘要且 digest 长度 16', () => {
    const input = new Uint8Array([9, 8, 7, 6]);
    const a = hashBytes(input);
    const b = hashBytes(input);
    expect(a).toBe(b);
    expect(a).toHaveLength(16);
    expect(a).toMatch(/^[0-9a-f]{16}$/);
    const hasher = new StateHasher();
    hasher.update(input);
    expect(hasher.digest()).toBe(a);
    expect(hasher.digest()).toBe(a);
  });

  it('单比特变化改变摘要', () => {
    const base = hashBytes(new Uint8Array([1, 2, 3, 4]));
    expect(hashBytes(new Uint8Array([1, 2, 3, 5]))).not.toBe(base);
    expect(hashBytes(new Uint8Array([1, 2, 3]))).not.toBe(base);
  });

  it('顺序敏感', () => {
    expect(hashStrings('ab', 'c')).not.toBe(hashStrings('a', 'bc'));
  });

  it('4096 字节数组稳定', () => {
    const bytes = new Uint8Array(4096);
    for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 31) & 0xff;
    const first = hashBytes(bytes);
    const chunked = new StateHasher();
    for (let offset = 0; offset < bytes.length; offset += 256) {
      chunked.update(bytes.subarray(offset, offset + 256));
    }
    expect(chunked.digest()).toBe(first);
    expect(hashBytes(bytes)).toBe(first);
  });

  it('f32(0) 与 f32(-0) 摘要不同', () => {
    const zero = f32(0);
    const negZero = f32(-0);
    expect(zero).toHaveLength(16);
    expect(negZero).toHaveLength(16);
    expect(zero).not.toBe(negZero);
  });
});
