export class BitStorage {
  readonly bits: number;
  readonly capacity: number;
  readonly data: Uint32Array;
  private readonly valueMask: number;

  constructor(bits: number, capacity: number, data?: Uint32Array) {
    if (![1, 2, 3, 4, 5, 6, 8, 16].includes(bits)) {
      throw new RangeError(`不支持的位宽: ${bits}`);
    }
    if (!Number.isInteger(capacity) || capacity <= 0) {
      throw new RangeError(`非法容量: ${capacity}`);
    }
    const words = Math.ceil((capacity * bits) / 32);
    if (data) {
      if (data.length !== words) throw new RangeError(`数据长度不匹配: 期望 ${words} 个 32 位字，实际 ${data.length}`);
      this.data = data;
    } else {
      this.data = new Uint32Array(words);
    }
    this.bits = bits;
    this.capacity = capacity;
    this.valueMask = bits === 16 ? 0xffff : (1 << bits) - 1;
  }

  get byteSize(): number {
    return this.data.byteLength;
  }

  get mask(): number {
    return this.valueMask;
  }

  private checkIndex(index: number): void {
    if (!Number.isInteger(index) || index < 0 || index >= this.capacity) {
      throw new RangeError(`BitStorage 索引越界: ${index}`);
    }
  }

  private checkValue(value: number): void {
    if (!Number.isInteger(value) || value < 0 || value > this.valueMask) {
      throw new RangeError(`BitStorage 值超范围 [0, ${this.valueMask}]: ${value}`);
    }
  }

  get(index: number): number {
    this.checkIndex(index);
    const bitPos = index * this.bits;
    const wordIndex = Math.floor(bitPos / 32);
    const bitOffset = bitPos % 32;
    let value = this.data[wordIndex]! >>> bitOffset;
    if (bitOffset + this.bits > 32) {
      value |= this.data[wordIndex + 1]! << (32 - bitOffset);
    }
    return value & this.valueMask;
  }

  set(index: number, value: number): void {
    this.checkIndex(index);
    this.checkValue(value);
    const bitPos = index * this.bits;
    const wordIndex = Math.floor(bitPos / 32);
    const bitOffset = bitPos % 32;
    if (bitOffset + this.bits <= 32) {
      const shiftedMask = (this.valueMask << bitOffset) >>> 0;
      const shiftedValue = (value << bitOffset) >>> 0;
      this.data[wordIndex] = ((this.data[wordIndex]! & ~shiftedMask) | shiftedValue) >>> 0;
      return;
    }
    const lowBits = 32 - bitOffset;
    const lowMask = (1 << lowBits) - 1;
    const lowMaskShifted = (lowMask << bitOffset) >>> 0;
    const lowValue = value & lowMask;
    this.data[wordIndex] = ((this.data[wordIndex]! & ~lowMaskShifted) | (lowValue << bitOffset)) >>> 0;
    const highBits = this.bits - lowBits;
    const highMask = (1 << highBits) - 1;
    const highValue = value >>> lowBits;
    this.data[wordIndex + 1] = ((this.data[wordIndex + 1]! & ~highMask) | highValue) >>> 0;
  }
}

export type PaletteMode = 'linear' | 'hash' | 'global';

export const DEFAULT_PALETTE_THRESHOLD = 32;
export const DEFAULT_HASH_THRESHOLD = 512;

export interface PaletteOptions {
  linearThreshold?: number;
  hashThreshold?: number;
}

export class Palette {
  readonly threshold: number;
  readonly hashThreshold: number;
  private currentMode: PaletteMode;
  private entries: number[] = [];
  private readonly index = new Map<number, number>();
  private readonly known = new Set<number>();

  constructor(
    threshold: number = DEFAULT_PALETTE_THRESHOLD,
    mode: PaletteMode = 'linear',
    hashThreshold: number = DEFAULT_HASH_THRESHOLD,
  ) {
    this.threshold = threshold;
    this.hashThreshold = hashThreshold;
    this.currentMode = mode;
  }

  get isGlobal(): boolean {
    return this.currentMode === 'global';
  }

  get paletteMode(): PaletteMode {
    return this.currentMode;
  }

  get size(): number {
    return this.currentMode === 'global' ? this.known.size : this.entries.length;
  }

  get bitsNeeded(): number {
    if (this.currentMode === 'global') return 16;
    return Math.max(4, Math.ceil(Math.log2(Math.max(1, this.entries.length))));
  }

  get byteSize(): number {
    return 32 + (this.currentMode === 'global' ? this.known.size * 4 : this.entries.length * 4);
  }

  idFor(value: number): number {
    if (!Number.isInteger(value) || value < 0) throw new RangeError(`调色板值必须为非负整数: ${value}`);
    if (this.currentMode === 'global') {
      this.known.add(value);
      return value;
    }
    const existing = this.index.get(value);
    if (existing !== undefined) return existing;
    const limit = this.currentMode === 'hash' ? this.hashThreshold : this.threshold;
    if (this.entries.length >= limit) {
      this.upgradeToGlobal(value);
      return value;
    }
    const id = this.entries.length;
    this.entries.push(value);
    this.index.set(value, id);
    return id;
  }

  valueFor(id: number): number {
    if (!Number.isInteger(id) || id < 0) throw new RangeError(`非法调色板 id: ${id}`);
    if (this.currentMode === 'global') return id;
    const value = this.entries[id];
    if (value === undefined) throw new RangeError(`调色板 id 越界: ${id}`);
    return value;
  }

  values(): number[] {
    if (this.currentMode === 'global') return [...this.known].sort((a, b) => a - b);
    return [...this.entries];
  }

  private upgradeToGlobal(newValue?: number): void {
    for (const value of this.entries) this.known.add(value);
    if (newValue !== undefined) this.known.add(newValue);
    this.entries = [];
    this.index.clear();
    this.currentMode = 'global';
  }

  static fromValues(values: readonly number[], options: PaletteOptions = {}): Palette {
    const linearThreshold = options.linearThreshold ?? DEFAULT_PALETTE_THRESHOLD;
    const hashThreshold = options.hashThreshold ?? DEFAULT_HASH_THRESHOLD;
    const unique = [...new Set(values)];
    const mode: PaletteMode = unique.length <= linearThreshold ? 'linear' : unique.length <= hashThreshold ? 'hash' : 'global';
    const palette = new Palette(linearThreshold, mode, hashThreshold);
    for (const value of unique) palette.idFor(value);
    return palette;
  }
}
