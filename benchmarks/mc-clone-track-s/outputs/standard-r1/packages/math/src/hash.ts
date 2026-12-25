// 流式 64 位状态哈希（16 位十六进制）：仅 Math.imul/位运算 + DataView 显式小端。
const FNV_OFFSET_A = 0x811c9dc5;
const FNV_PRIME_A = 0x01000193;
const FNV_OFFSET_B = 0xdeadbeef;
const FNV_PRIME_B = 0x85ebca6b;

function fmix32(h: number): number {
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

function hex8(v: number): string {
  return (v >>> 0).toString(16).padStart(8, "0");
}

export class StateHasher {
  private a = FNV_OFFSET_A;
  private b = FNV_OFFSET_B;
  private length = 0;
  private view = new DataView(new ArrayBuffer(8));

  updateByte(byte: number): this {
    const b8 = byte & 0xff;
    this.a = Math.imul(this.a ^ b8, FNV_PRIME_A) >>> 0;
    this.b = Math.imul((this.b + b8 + 1) ^ (b8 << 13), FNV_PRIME_B) >>> 0;
    this.length++;
    return this;
  }

  updateBytes(bytes: ArrayLike<number>): this {
    for (let i = 0; i < bytes.length; i++) {
      const v = bytes[i];
      this.updateByte(v ?? 0);
    }
    return this;
  }

  updateUint32(v: number): this {
    this.view.setUint32(0, v >>> 0, true);
    this.updateByte(this.view.getUint8(0));
    this.updateByte(this.view.getUint8(1));
    this.updateByte(this.view.getUint8(2));
    this.updateByte(this.view.getUint8(3));
    return this;
  }

  updateFloat32(v: number): this {
    this.view.setFloat32(0, v, true);
    this.updateByte(this.view.getUint8(0));
    this.updateByte(this.view.getUint8(1));
    this.updateByte(this.view.getUint8(2));
    this.updateByte(this.view.getUint8(3));
    return this;
  }

  updateString(s: string): this {
    const bytes = new TextEncoder().encode(s);
    return this.updateBytes(bytes);
  }

  digest(): string {
    const left = fmix32(this.a ^ Math.imul(this.length, 0x9e3779b1));
    const right = fmix32(this.b ^ Math.imul(left ^ this.length, 0xc2b2ae35));
    return hex8(left) + hex8(right);
  }
}

export function hashBytes(bytes: ArrayLike<number>): string {
  return new StateHasher().updateBytes(bytes).digest();
}

export function hashStrings(...parts: string[]): string {
  const h = new StateHasher();
  for (const part of parts) {
    h.updateUint32(part.length);
    h.updateString(part);
  }
  return h.digest();
}

export function hashF32(v: number): string {
  return new StateHasher().updateFloat32(v).digest();
}

export function hashUint32(...values: number[]): string {
  const h = new StateHasher();
  for (const v of values) h.updateUint32(v);
  return h.digest();
}

