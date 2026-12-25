// BitStorage：1/2/3/4/5/6/8/16 位打包数组，按 32 位字紧凑存取。

export const SUPPORTED_BIT_WIDTHS = [1, 2, 3, 4, 5, 6, 8, 16] as const;

export class BitStorage {
  readonly bits: number;
  readonly capacity: number;
  readonly data: Uint32Array;
  private readonly valuesPerWord: number;
  private readonly mask: number;

  constructor(bits: number, capacity: number) {
    if (!(SUPPORTED_BIT_WIDTHS as readonly number[]).includes(bits)) {
      throw new RangeError(`不支持的位宽: ${bits}`);
    }
    if (!Number.isInteger(capacity) || capacity <= 0) {
      throw new RangeError(`非法容量: ${capacity}`);
    }
    this.bits = bits;
    this.capacity = capacity;
    this.valuesPerWord = Math.floor(32 / bits);
    this.mask = bits === 16 ? 0xffff : (1 << bits) - 1;
    const wordCount = Math.ceil(capacity / this.valuesPerWord);
    this.data = new Uint32Array(wordCount);
  }

  get byteSize(): number {
    return this.data.byteLength;
  }

  get maxValue(): number {
    return this.mask;
  }

  private checkIndex(index: number): number {
    if (!Number.isInteger(index) || index < 0 || index >= this.capacity) {
      throw new RangeError(`BitStorage 下标越界: ${index} (容量 ${this.capacity})`);
    }
    return index;
  }

  get(index: number): number {
    const i = this.checkIndex(index);
    const wordIndex = Math.floor(i / this.valuesPerWord);
    const bitOffset = (i % this.valuesPerWord) * this.bits;
    return ((this.data[wordIndex]! ?? 0) >>> bitOffset) & this.mask;
  }

  set(index: number, value: number): void {
    const i = this.checkIndex(index);
    if (!Number.isInteger(value) || value < 0 || value > this.mask) {
      throw new RangeError(`BitStorage 值越界: ${value} (位宽 ${this.bits})`);
    }
    const wordIndex = Math.floor(i / this.valuesPerWord);
    const bitOffset = (i % this.valuesPerWord) * this.bits;
    const current = this.data[wordIndex]! ?? 0;
    const cleared = current & ~(this.mask << bitOffset);
    this.data[wordIndex] = (cleared | (value << bitOffset)) >>> 0;
  }
}
