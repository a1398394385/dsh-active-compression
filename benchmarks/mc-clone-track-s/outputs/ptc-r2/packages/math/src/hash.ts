// 跨平台确定性 128 位流式状态哈希：仅用 Math.imul/位运算与 DataView 显式小端。

const H0_SEED = 0x9e3779b1;
const H1_SEED = 0x85ebca77;
const H2_SEED = 0xc2b2ae3d;
const H3_SEED = 0x27d4eb2f;

function rotl32(value: number, shift: number): number {
  return ((value << shift) | (value >>> (32 - shift))) >>> 0;
}

function mix32(input: number): number {
  let x = input >>> 0;
  x ^= x >>> 16;
  x = Math.imul(x, 0x85ebca6b) >>> 0;
  x ^= x >>> 13;
  x = Math.imul(x, 0xc2b2ae35) >>> 0;
  x ^= x >>> 16;
  return x >>> 0;
}

function hex8(value: number): string {
  return (value >>> 0).toString(16).padStart(8, '0');
}

function encodeUtf8(text: string): number[] {
  const bytes: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const code = text.codePointAt(i) ?? 0;
    if (code > 0xffff) i++;
    if (code < 0x80) bytes.push(code);
    else if (code < 0x800) bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    else if (code < 0x10000) bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    else bytes.push(0xf0 | (code >> 18), 0x80 | ((code >> 12) & 0x3f), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
  }
  return bytes;
}

export class StateHasher {
  private h0 = H0_SEED;
  private h1 = H1_SEED;
  private h2 = H2_SEED;
  private h3 = H3_SEED;
  private length = 0;

  reset(): this {
    this.h0 = H0_SEED;
    this.h1 = H1_SEED;
    this.h2 = H2_SEED;
    this.h3 = H3_SEED;
    this.length = 0;
    return this;
  }

  updateByte(byte: number): this {
    const b = byte & 0xff;
    this.h0 = (Math.imul(this.h0 ^ b, 0x01000193) + 0x9e3779b9) >>> 0;
    this.h1 = (Math.imul(rotl32(this.h1, 5) ^ (b + 0x7f), 0x85ebca6b) + 0x7f4a7c15) >>> 0;
    this.h2 = (Math.imul(rotl32(this.h2, 13) ^ (b * 0x1f), 0xc2b2ae35) + 0x165667b1) >>> 0;
    this.h3 = (Math.imul(rotl32(this.h3, 21) ^ (b + 0x3d), 0x27d4eb2f) + 0x1b873593) >>> 0;
    this.length++;
    return this;
  }

  updateBytes(bytes: ArrayLike<number>): this {
    for (let i = 0; i < bytes.length; i++) this.updateByte(bytes[i] ?? 0);
    return this;
  }

  updateString(text: string): this {
    const bytes = encodeUtf8(text);
    this.updateUint32(bytes.length);
    this.updateBytes(bytes);
    return this;
  }

  updateUint32(value: number): this {
    const view = new DataView(new ArrayBuffer(4));
    view.setUint32(0, value >>> 0, true);
    return this.updateBytes(new Uint8Array(view.buffer));
  }

  updateInt32(value: number): this {
    const view = new DataView(new ArrayBuffer(4));
    view.setInt32(0, value | 0, true);
    return this.updateBytes(new Uint8Array(view.buffer));
  }

  updateFloat32(value: number): this {
    const view = new DataView(new ArrayBuffer(4));
    view.setFloat32(0, value, true);
    return this.updateBytes(new Uint8Array(view.buffer));
  }

  digest(): string {
    const len = this.length;
    let a = mix32(this.h0 ^ Math.imul(len, 0x9e3779b1));
    let b = mix32(this.h1 ^ Math.imul(len, 0x85ebca6b) ^ a);
    let c = mix32(this.h2 ^ Math.imul(len, 0xc2b2ae35) ^ b);
    let d = mix32(this.h3 ^ Math.imul(len, 0x27d4eb2f) ^ c);
    a = mix32((a + d) >>> 0);
    b = mix32((b + a) >>> 0);
    c = mix32((c + b) >>> 0);
    d = mix32((d + c) >>> 0);
    return hex8(a) + hex8(b) + hex8(c) + hex8(d);
  }

  static hashBytes(bytes: ArrayLike<number>): string {
    return new StateHasher().updateBytes(bytes).digest();
  }

  static hashStrings(...parts: string[]): string {
    const hasher = new StateHasher();
    for (const part of parts) hasher.updateString(part);
    return hasher.digest();
  }
}

export function serializeIntsLE(values: readonly number[]): Uint8Array {
  const view = new DataView(new ArrayBuffer(values.length * 4));
  for (let i = 0; i < values.length; i++) view.setInt32(i * 4, values[i] ?? 0, true);
  return new Uint8Array(view.buffer);
}

export function hashIntsLE(values: readonly number[]): string {
  return StateHasher.hashBytes(serializeIntsLE(values));
}
