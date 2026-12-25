// 调色板：线性/哈希/全局三种形态与按基数自动升级/降级策略。

export const DEFAULT_PALETTE_THRESHOLD = 32;
export const LINEAR_PALETTE_LIMIT = 16;
export const MAX_PALETTE_BITS = 16;
const PALETTE_BIT_STEPS = [4, 5, 6, 8, 16] as const;

export function paletteBitsForSize(size: number): number {
  let needed = 4;
  while ((1 << needed) < size && needed < MAX_PALETTE_BITS) needed++;
  for (const step of PALETTE_BIT_STEPS) {
    if (step >= needed) return step;
  }
  return MAX_PALETTE_BITS;
}

export interface PaletteLike {
  idFor(value: number): number;
  valueFor(id: number): number;
  readonly size: number;
  readonly bitsNeeded: number;
  readonly isGlobal: boolean;
}

export type PaletteMode = 'linear' | 'hashmap' | 'global';

export class LinearPalette implements PaletteLike {
  protected readonly values: number[] = [];
  protected readonly threshold: number;

  constructor(threshold = DEFAULT_PALETTE_THRESHOLD) {
    this.threshold = threshold;
  }

  get isGlobal(): boolean { return false; }
  get size(): number { return this.values.length; }
  get bitsNeeded(): number { return paletteBitsForSize(this.values.length); }

  idFor(value: number): number {
    const existing = this.values.indexOf(value);
    if (existing >= 0) return existing;
    if (this.values.length >= this.threshold) {
      throw new RangeError(`本地调色板超过阈值 ${this.threshold}，需要升级为全局或哈希调色板`);
    }
    this.values.push(value);
    return this.values.length - 1;
  }

  valueFor(id: number): number {
    const value = this.values[id];
    if (value === undefined) throw new RangeError(`调色板 id 越界: ${id}`);
    return value;
  }
}

export class HashMapPalette implements PaletteLike {
  private readonly valueToId = new Map<number, number>();
  private readonly idToValue: number[] = [];

  get isGlobal(): boolean { return false; }
  get size(): number { return this.idToValue.length; }
  get bitsNeeded(): number { return paletteBitsForSize(this.idToValue.length); }

  idFor(value: number): number {
    const existing = this.valueToId.get(value);
    if (existing !== undefined) return existing;
    const id = this.idToValue.length;
    this.idToValue.push(value);
    this.valueToId.set(value, id);
    return id;
  }

  valueFor(id: number): number {
    const value = this.idToValue[id];
    if (value === undefined) throw new RangeError(`调色板 id 越界: ${id}`);
    return value;
  }
}

export class GlobalPalette implements PaletteLike {
  get isGlobal(): boolean { return true; }
  get size(): number { return 65536; }
  get bitsNeeded(): number { return MAX_PALETTE_BITS; }

  private static check(value: number): number {
    if (!Number.isInteger(value) || value < 0 || value >= 65536) {
      throw new RangeError(`全局调色板取值越界: ${value}`);
    }
    return value;
  }

  idFor(value: number): number { return GlobalPalette.check(value); }
  valueFor(id: number): number { return GlobalPalette.check(id); }
}

export class Palette implements PaletteLike {
  readonly threshold: number;
  private readonly values: number[] = [];
  private map: Map<number, number> | null = null;
  private global = false;
  private modeValue: PaletteMode = 'linear';

  constructor(threshold = DEFAULT_PALETTE_THRESHOLD) {
    this.threshold = threshold;
  }

  get mode(): PaletteMode { return this.modeValue; }
  get isGlobal(): boolean { return this.global; }
  get size(): number { return this.global ? 65536 : this.values.length; }
  get bitsNeeded(): number { return this.global ? MAX_PALETTE_BITS : paletteBitsForSize(this.values.length); }

  idFor(value: number): number {
    if (this.global) {
      if (!Number.isInteger(value) || value < 0 || value >= 65536) throw new RangeError(`全局调色板取值越界: ${value}`);
      return value;
    }
    if (this.map) {
      const existing = this.map.get(value);
      if (existing !== undefined) return existing;
    } else {
      const existing = this.values.indexOf(value);
      if (existing >= 0) return existing;
    }
    if (this.values.length + 1 > this.threshold) {
      if (!Number.isInteger(value) || value < 0 || value >= 65536) {
        throw new RangeError(`全局调色板取值越界: ${value}`);
      }
      this.global = true;
      this.modeValue = 'global';
      return value;
    }
    const id = this.values.length;
    this.values.push(value);
    if (this.map) this.map.set(value, id);
    if (this.modeValue === 'linear' && this.values.length > LINEAR_PALETTE_LIMIT && this.values.length <= this.threshold) {
      this.modeValue = 'hashmap';
      this.map = new Map();
      for (let i = 0; i < this.values.length; i++) this.map.set(this.values[i]!, i);
    }
    return id;
  }

  valueFor(id: number): number {
    if (!Number.isInteger(id) || id < 0) throw new RangeError(`调色板 id 越界: ${id}`);
    if (this.global) {
      if (id < this.values.length) return this.values[id]!;
      if (id >= 65536) throw new RangeError(`全局调色板 id 越界: ${id}`);
      return id;
    }
    const value = this.values[id];
    if (value === undefined) throw new RangeError(`调色板 id 越界: ${id}`);
    return value;
  }

  reset(values: readonly number[] = []): PaletteMode {
    this.values.length = 0;
    this.map = null;
    this.global = false;
    this.modeValue = 'linear';
    for (const value of values) this.idFor(value);
    return this.modeValue;
  }

  compact(): PaletteMode {
    if (!this.global && this.modeValue === 'hashmap' && this.values.length <= LINEAR_PALETTE_LIMIT) {
      this.modeValue = 'linear';
      this.map = null;
    }
    return this.modeValue;
  }

  static fromValues(values: readonly number[], threshold = DEFAULT_PALETTE_THRESHOLD): Palette {
    const palette = new Palette(threshold);
    for (const value of values) palette.idFor(value);
    return palette;
  }

  static classify(cardinality: number, threshold = DEFAULT_PALETTE_THRESHOLD): PaletteMode {
    if (cardinality > threshold) return 'global';
    if (cardinality > LINEAR_PALETTE_LIMIT) return 'hashmap';
    return 'linear';
  }
}