export const SUPPORTED_BIT_WIDTHS = [1, 2, 3, 4, 5, 6, 8, 16] as const;

function isSupportedBits(bits: number): boolean {
  return (SUPPORTED_BIT_WIDTHS as readonly number[]).includes(bits);
}

export class BitStorage {
  readonly bits: number;
  readonly size: number;
  readonly data: Uint32Array;

  constructor(bits: number, size: number, data?: Uint32Array | readonly number[]) {
    if (!isSupportedBits(bits)) {
      throw new RangeError(`不支持的位宽: ${bits}（允许 ${SUPPORTED_BIT_WIDTHS.join("/")}）`);
    }
    if (!Number.isInteger(size) || size < 0) {
      throw new RangeError(`容量必须为非负整数: ${size}`);
    }
    this.bits = bits;
    this.size = size;
    const words = Math.ceil((bits * size) / 32);
    if (data !== undefined) {
      if (data.length !== words) {
        throw new RangeError(`data 长度不匹配: 期望 ${words}，实际 ${data.length}`);
      }
      this.data = new Uint32Array(words);
      this.data.set(data);
    } else {
      this.data = new Uint32Array(words);
    }
  }

  get byteSize(): number {
    return this.data.byteLength;
  }

  get wordCount(): number {
    return this.data.length;
  }

  private validateIndex(index: number): void {
    if (!Number.isInteger(index) || index < 0 || index >= this.size) {
      throw new RangeError(`索引越界: ${index}（容量 ${this.size}）`);
    }
  }

  private validateValue(value: number): void {
    const max = 1 << this.bits;
    if (!Number.isInteger(value) || value < 0 || value >= max) {
      throw new RangeError(`值越界: ${value}（${this.bits} 位范围 0..${max - 1}）`);
    }
  }

  get(index: number): number {
    this.validateIndex(index);
    const bitOffset = index * this.bits;
    const wordIndex = Math.floor(bitOffset / 32);
    const offset = bitOffset % 32;
    const mask = (1 << this.bits) - 1;
    if (offset + this.bits <= 32) {
      return (this.data[wordIndex]! >>> offset) & mask;
    }
    const lowBits = 32 - offset;
    const highBits = this.bits - lowBits;
    const low = this.data[wordIndex]! >>> offset;
    const high = this.data[wordIndex + 1]! & ((1 << highBits) - 1);
    return ((high << lowBits) | low) & mask;
  }

  set(index: number, value: number): void {
    this.validateIndex(index);
    this.validateValue(value);
    const bitOffset = index * this.bits;
    const wordIndex = Math.floor(bitOffset / 32);
    const offset = bitOffset % 32;
    const mask = (1 << this.bits) - 1;
    if (offset + this.bits <= 32) {
      const wordMask = mask << offset;
      this.data[wordIndex] =
        ((this.data[wordIndex]! & ~wordMask) | ((value << offset) & wordMask)) >>> 0;
      return;
    }
    const lowBits = 32 - offset;
    const highBits = this.bits - lowBits;
    const lowMask = (1 << lowBits) - 1;
    const highMask = (1 << highBits) - 1;
    const currentMask = lowMask << offset;
    this.data[wordIndex] =
      ((this.data[wordIndex]! & ~currentMask) | ((value & lowMask) << offset)) >>> 0;
    this.data[wordIndex + 1] =
      ((this.data[wordIndex + 1]! & ~highMask) | ((value >>> lowBits) & highMask)) >>> 0;
  }
}

