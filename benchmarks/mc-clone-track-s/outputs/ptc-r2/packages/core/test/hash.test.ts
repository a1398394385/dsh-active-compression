import { describe, expect, it } from 'vitest';
import { StateHasher, hashIntsLE } from '@mc/math';

describe('core/hash', () => {
  it('同输入同摘要且 digest 长度 16（32 位十六进制）', () => {
    const a = new StateHasher().updateBytes([1, 2, 3, 4]).digest();
    const b = new StateHasher().updateBytes([1, 2, 3, 4]).digest();
    expect(a).toBe(b);
    expect(a).toHaveLength(32);
    expect(a).toMatch(/^[0-9a-f]{32}$/);
  });

  it('单比特变化改变摘要', () => {
    const base = new StateHasher().updateBytes([1, 2, 3, 4]).digest();
    const changed = new StateHasher().updateBytes([1, 2, 3, 5]).digest();
    const shorter = new StateHasher().updateBytes([1, 2, 3]).digest();
    expect(changed).not.toBe(base);
    expect(shorter).not.toBe(base);
  });

  it('顺序敏感', () => {
    const a = StateHasher.hashStrings('ab', 'c');
    const b = StateHasher.hashStrings('a', 'bc');
    expect(a).not.toBe(b);
  });

  it('4096 字节数组稳定', () => {
    const bytes = new Uint8Array(4096);
    for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 37) & 0xff;
    const first = StateHasher.hashBytes(bytes);
    const second = StateHasher.hashBytes(bytes);
    expect(first).toBe(second);
    expect(first).toHaveLength(32);
    expect(hashIntsLE([1, 2, 3])).toBe(new StateHasher().updateInt32(1).updateInt32(2).updateInt32(3).digest());
  });

  it('f32(0) 与 f32(-0) 摘要不同', () => {
    const positive = new StateHasher().updateFloat32(0).digest();
    const negative = new StateHasher().updateFloat32(-0).digest();
    expect(positive).not.toBe(negative);
  });
});
