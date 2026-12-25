// 确定性随机源：splitmix64 播种 + xoshiro128** 输出 + 基于基础种子的 fork 派生。

import { StateHasher } from './hash';

const MASK64 = (1n << 64n) - 1n;
const GOLDEN64 = 0x9e3779b97f4a7c15n;
const TWO_POW_32 = 4294967296;

function normalizeSeed(seed: number | bigint): bigint {
  if (typeof seed === 'bigint') return BigInt.asUintN(64, seed);
  if (!Number.isFinite(seed)) return 0n;
  return BigInt.asUintN(64, BigInt(Math.trunc(seed)));
}

function stringToSeed(text: string): bigint {
  let h = 0xcbf29ce484222325n;
  for (let i = 0; i < text.length; i++) {
    const code = text.codePointAt(i) ?? 0;
    if (code > 0xffff) i++;
    h = ((h ^ BigInt(code)) * 0x100000001b3n) & MASK64;
  }
  return h;
}

function splitmix64Step(state: bigint): { state: bigint; value: bigint } {
  const nextState = (state + GOLDEN64) & MASK64;
  let z = nextState;
  z = ((z ^ (z >> 30n)) * 0xbf58476d1ce4e5b9n) & MASK64;
  z = ((z ^ (z >> 27n)) * 0x94d049bb133111ebn) & MASK64;
  z = z ^ (z >> 31n);
  return { state: nextState, value: z & MASK64 };
}

function splitmix64Finalize(input: bigint): bigint {
  let z = (input + GOLDEN64) & MASK64;
  z = ((z ^ (z >> 30n)) * 0xbf58476d1ce4e5b9n) & MASK64;
  z = ((z ^ (z >> 27n)) * 0x94d049bb133111ebn) & MASK64;
  return (z ^ (z >> 31n)) & MASK64;
}

function rotl32(value: number, shift: number): number {
  return ((value << shift) | (value >>> (32 - shift))) >>> 0;
}

export class SeededRng {
  private readonly baseSeed: bigint;
  private s0 = 0;
  private s1 = 0;
  private s2 = 0;
  private s3 = 0;
  private spareGaussian: number | null = null;

  constructor(seed: number | bigint = 0) {
    this.baseSeed = normalizeSeed(seed);
    let sm = this.baseSeed;
    const words: number[] = [];
    for (let i = 0; i < 4; i++) {
      const step = splitmix64Step(sm);
      sm = step.state;
      words.push(Number(step.value & 0xffffffffn) >>> 0);
    }
    this.s0 = words[0] ?? 0;
    this.s1 = words[1] ?? 0;
    this.s2 = words[2] ?? 0;
    this.s3 = words[3] ?? 0;
    if ((this.s0 | this.s1 | this.s2 | this.s3) === 0) this.s0 = 1;
  }

  get seed(): bigint {
    return this.baseSeed;
  }

  nextUint32(): number {
    const result = Math.imul(rotl32(Math.imul(this.s1, 5) >>> 0, 7), 9) >>> 0;
    const t = (this.s1 << 9) >>> 0;
    this.s2 = (this.s2 ^ this.s0) >>> 0;
    this.s3 = (this.s3 ^ this.s1) >>> 0;
    this.s1 = (this.s1 ^ this.s2) >>> 0;
    this.s0 = (this.s0 ^ this.s3) >>> 0;
    this.s2 = (this.s2 ^ t) >>> 0;
    this.s3 = rotl32(this.s3, 11);
    return result;
  }

  nextFloat(): number {
    return this.nextUint32() / TWO_POW_32;
  }

  nextInt(bound: number): number {
    if (!Number.isInteger(bound) || bound <= 0) throw new RangeError(`nextInt bound 必须是正整数: ${bound}`);
    return Math.floor(this.nextFloat() * bound);
  }

  nextGaussian(mean = 0, stddev = 1): number {
    if (this.spareGaussian !== null) {
      const spare = this.spareGaussian;
      this.spareGaussian = null;
      return mean + stddev * spare;
    }
    const u1 = (this.nextUint32() + 0.5) / TWO_POW_32;
    const u2 = this.nextUint32() / TWO_POW_32;
    const radius = Math.sqrt(-2 * Math.log(u1));
    const theta = 2 * Math.PI * u2;
    this.spareGaussian = radius * Math.sin(theta);
    return mean + stddev * radius * Math.cos(theta);
  }

  nextWeighted(weights: readonly number[]): number {
    if (weights.length === 0) throw new RangeError('nextWeighted 权重表不能为空');
    let total = 0;
    for (const weight of weights) {
      if (!Number.isFinite(weight) || weight < 0) throw new RangeError(`nextWeighted 权重非法: ${weight}`);
      total += weight;
    }
    if (total <= 0) throw new RangeError('nextWeighted 权重总和必须大于 0');
    let target = this.nextFloat() * total;
    for (let i = 0; i < weights.length; i++) {
      target -= weights[i] ?? 0;
      if (target < 0) return i;
    }
    return weights.length - 1;
  }

  shuffle<T>(items: readonly T[]): T[] {
    const out = [...items];
    for (let i = out.length - 1; i > 0; i--) {
      const j = this.nextInt(i + 1);
      const a = out[i] as T;
      const b = out[j] as T;
      out[i] = b;
      out[j] = a;
    }
    return out;
  }

  fork(salt: number | string): SeededRng {
    const saltSeed = typeof salt === 'number' ? normalizeSeed(salt) : stringToSeed(salt);
    const derived = splitmix64Finalize(this.baseSeed ^ ((saltSeed + GOLDEN64) & MASK64));
    return new SeededRng(derived);
  }

  positionHash(x: number, y: number, z: number, salt = 0): number {
    const hasher = new StateHasher();
    hasher.updateUint32(Number(this.baseSeed & 0xffffffffn));
    hasher.updateUint32(Number((this.baseSeed >> 32n) & 0xffffffffn));
    hasher.updateInt32(x);
    hasher.updateInt32(y);
    hasher.updateInt32(z);
    hasher.updateInt32(salt);
    return Number.parseInt(hasher.digest().slice(0, 8), 16) >>> 0;
  }
}

export function createRng(seed: number | bigint = 0): SeededRng {
  return new SeededRng(seed);
}
export class RandomSource {
  private readonly rng: SeededRng;

  private constructor(rng: SeededRng) {
    this.rng = rng;
  }

  static fromNumber(seed: number): RandomSource {
    return new RandomSource(new SeededRng(seed));
  }

  static fromSeed(seed: number | bigint): RandomSource {
    return new RandomSource(new SeededRng(seed));
  }

  nextUint32(): number { return this.rng.nextUint32(); }
  nextFloat(): number { return this.rng.nextFloat(); }
  nextInt(bound: number): number { return this.rng.nextInt(bound); }
  nextWeighted(weights: readonly number[]): number { return this.rng.nextWeighted(weights); }
  nextGaussian(mean = 0, stddev = 1): number { return this.rng.nextGaussian(mean, stddev); }
  fork(salt: number | string): RandomSource { return new RandomSource(this.rng.fork(salt)); }
}
