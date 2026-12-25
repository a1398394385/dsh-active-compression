export const DEFAULT_PALETTE_THRESHOLD = 32;

const STORAGE_BIT_STEPS = [4, 5, 6, 8, 16] as const;

export function storageBitsForSize(size: number): number {
  const needed = Math.max(4, Math.ceil(Math.log2(Math.max(1, size))));
  for (const bits of STORAGE_BIT_STEPS) {
    if (bits >= needed) return bits;
  }
  return 16;
}

export type PaletteMode = "linear" | "hashmap" | "global";

export interface PaletteLike {
  readonly mode: PaletteMode;
  readonly isGlobal: boolean;
  readonly size: number;
  readonly bitsNeeded: number;
  idFor(value: number): number;
  valueFor(id: number): number;
  findId(value: number): number | undefined;
}

function assertValue(value: number): void {
  if (!Number.isInteger(value) || value < 0) {
    throw new RangeError(`调色板值必须为非负整数: ${value}`);
  }
}

function assertId(id: number, size: number): void {
  if (!Number.isInteger(id) || id < 0 || id >= size) {
    throw new RangeError(`调色板 id 越界: ${id}（容量 ${size}）`);
  }
}

export class LinearPalette implements PaletteLike {
  readonly mode = "linear" as const;
  readonly isGlobal = false;
  readonly values: number[] = [];

  constructor(initial?: readonly number[]) {
    if (initial) for (const v of initial) this.idFor(v);
  }

  get size(): number {
    return this.values.length;
  }

  get bitsNeeded(): number {
    return storageBitsForSize(this.size);
  }

  idFor(value: number): number {
    assertValue(value);
    const existing = this.values.indexOf(value);
    if (existing >= 0) return existing;
    this.values.push(value);
    return this.values.length - 1;
  }

  findId(value: number): number | undefined {
    assertValue(value);
    const existing = this.values.indexOf(value);
    return existing >= 0 ? existing : undefined;
  }

  valueFor(id: number): number {
    assertId(id, this.values.length);
    return this.values[id]!;
  }
}

export class HashMapPalette implements PaletteLike {
  readonly mode = "hashmap" as const;
  readonly isGlobal = false;
  readonly values: number[] = [];
  private readonly index = new Map<number, number>();

  constructor(initial?: readonly number[]) {
    if (initial) for (const v of initial) this.idFor(v);
  }

  get size(): number {
    return this.values.length;
  }

  get bitsNeeded(): number {
    return storageBitsForSize(this.size);
  }

  idFor(value: number): number {
    assertValue(value);
    const existing = this.index.get(value);
    if (existing !== undefined) return existing;
    const id = this.values.length;
    this.values.push(value);
    this.index.set(value, id);
    return id;
  }

  findId(value: number): number | undefined {
    assertValue(value);
    return this.index.get(value);
  }

  valueFor(id: number): number {
    assertId(id, this.values.length);
    return this.values[id]!;
  }
}

export class GlobalPalette implements PaletteLike {
  readonly mode = "global" as const;
  readonly isGlobal = true;
  private readonly seen = new Set<number>();
  private maxValue = -1;

  constructor(initial?: readonly number[]) {
    if (initial) for (const v of initial) this.idFor(v);
  }

  get size(): number {
    return this.seen.size;
  }

  get bitsNeeded(): number {
    return storageBitsForSize(Math.max(1, this.maxValue + 1));
  }

  idFor(value: number): number {
    assertValue(value);
    this.seen.add(value);
    if (value > this.maxValue) this.maxValue = value;
    return value;
  }

  findId(value: number): number | undefined {
    assertValue(value);
    return this.seen.has(value) ? value : undefined;
  }

  valueFor(id: number): number {
    assertValue(id);
    return id;
  }
}

export class Palette implements PaletteLike {
  readonly threshold: number;
  readonly linearLimit: number;
  private strategy: LinearPalette | HashMapPalette | GlobalPalette = new LinearPalette();
  private readonly uniqueValues = new Set<number>();

  constructor(threshold = DEFAULT_PALETTE_THRESHOLD) {
    if (!Number.isInteger(threshold) || threshold < 1) {
      throw new RangeError(`调色板阈值必须为正整数: ${threshold}`);
    }
    this.threshold = threshold;
    this.linearLimit = Math.max(1, Math.floor(threshold / 2));
  }

  get mode(): PaletteMode {
    return this.strategy.mode;
  }

  get isGlobal(): boolean {
    return this.strategy.isGlobal;
  }

  get size(): number {
    return this.strategy.size;
  }

  get bitsNeeded(): number {
    return this.strategy.bitsNeeded;
  }

  idFor(value: number): number {
    assertValue(value);
    if (this.strategy.isGlobal) {
      this.uniqueValues.add(value);
      return this.strategy.idFor(value);
    }
    if (!this.uniqueValues.has(value)) {
      const nextSize = this.uniqueValues.size + 1;
      if (nextSize > this.threshold) {
        this.strategy = new GlobalPalette([...this.uniqueValues, value]);
      } else if (nextSize > this.linearLimit && this.strategy.mode === "linear") {
        this.strategy = new HashMapPalette([...this.uniqueValues]);
      }
    }
    this.uniqueValues.add(value);
    return this.strategy.idFor(value);
  }

  findId(value: number): number | undefined {
    assertValue(value);
    return this.strategy.findId(value);
  }

  valueFor(id: number): number {
    return this.strategy.valueFor(id);
  }

  // 基数缩小时重建策略，实现 global → hashmap/linear 的自动降级。
  reset(values: readonly number[] = []): void {
    this.uniqueValues.clear();
    this.strategy = new LinearPalette();
    for (const value of values) this.idFor(value);
  }
}
