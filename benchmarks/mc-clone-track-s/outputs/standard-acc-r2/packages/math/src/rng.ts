const MASK64 = (1n << 64n) - 1n;

function splitmix64Next(state: { value: bigint }): bigint {
  state.value = (state.value + 0x9e3779b97f4a7c15n) & MASK64;
  let z = state.value;
  z = ((z ^ (z >> 30n)) * 0xbf58476d1ce4e5b9n) & MASK64;
  z = ((z ^ (z >> 27n)) * 0x94d049bb133111ebn) & MASK64;
  return (z ^ (z >> 31n)) & MASK64;
}

function rotl32(value: number, bits: number): number {
  return ((value << bits) | (value >>> (32 - bits))) >>> 0;
}

function seedState(seed: number): [number, number, number, number] {
  const state = { value: BigInt(seed >>> 0) & MASK64 };
  const s0 = Number(splitmix64Next(state) & 0xffffffffn) >>> 0;
  const s1 = Number(splitmix64Next(state) & 0xffffffffn) >>> 0;
  const s2 = Number(splitmix64Next(state) & 0xffffffffn) >>> 0;
  const s3 = Number(splitmix64Next(state) & 0xffffffffn) >>> 0;
  return [s0, s1, s2, s3];
}

export class Rng {
  readonly seed: number;
  private s0: number;
  private s1: number;
  private s2: number;
  private s3: number;
  private spare: number | null = null;

  constructor(seed: number) {
    this.seed = seed >>> 0;
    const [a, b, c, d] = seedState(this.seed);
    this.s0 = a;
    this.s1 = b;
    this.s2 = c;
    this.s3 = d;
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
    return result >>> 0;
  }

  nextFloat(): number {
    return this.nextUint32() / 4294967296;
  }

  nextInt(maxExclusive: number): number {
    if (!Number.isInteger(maxExclusive) || maxExclusive <= 0) {
      throw new RangeError(`nextInt 需要正整数上界，实际: ${maxExclusive}`);
    }
    return Math.floor(this.nextFloat() * maxExclusive);
  }

  nextWeighted(weights: readonly number[]): number {
    if (weights.length === 0) throw new RangeError('nextWeighted 需要至少一个权重');
    let total = 0;
    for (const weight of weights) {
      if (!Number.isFinite(weight) || weight < 0) throw new RangeError(`非法权重: ${weight}`);
      total += weight;
    }
    if (total <= 0) throw new RangeError('nextWeighted 权重总和必须大于 0');
    let target = this.nextFloat() * total;
    for (let i = 0; i < weights.length; i++) {
      target -= weights[i]!;
      if (target < 0) return i;
    }
    return weights.length - 1;
  }

  nextGaussian(): number {
    if (this.spare !== null) {
      const value = this.spare;
      this.spare = null;
      return value;
    }
    let u1 = 0;
    while (u1 === 0) u1 = this.nextFloat();
    const u2 = this.nextFloat();
    const mag = Math.sqrt(-2 * Math.log(u1));
    this.spare = mag * Math.sin(2 * Math.PI * u2);
    return mag * Math.cos(2 * Math.PI * u2);
  }

  shuffle<T>(items: T[]): T[] {
    for (let i = items.length - 1; i > 0; i--) {
      const j = this.nextInt(i + 1);
      const tmp = items[i]!;
      items[i] = items[j]!;
      items[j] = tmp;
    }
    return items;
  }

  fork(salt: number): Rng {
    const mixed = ((BigInt(this.seed) & MASK64) ^ ((BigInt(salt >>> 0) * 0xbf58476d1ce4e5b9n) & MASK64)) & MASK64;
    const derived = Number(splitmix64Next({ value: mixed }) & 0xffffffffn) >>> 0;
    return new Rng(derived);
  }
}

export class RngStreams {
  private readonly rootSeed: number;
  private readonly streams = new Map<string, Rng>();

  constructor(seed: number) {
    this.rootSeed = seed >>> 0;
  }

  stream(name: string): Rng {
    const existing = this.streams.get(name);
    if (existing) return existing;
    let hash = 0x811c9dc5;
    for (let i = 0; i < name.length; i++) {
      hash = Math.imul(hash ^ name.charCodeAt(i), 0x01000193) >>> 0;
    }
    const rng = new Rng(this.rootSeed).fork(hash);
    this.streams.set(name, rng);
    return rng;
  }

  names(): string[] {
    return [...this.streams.keys()].sort();
  }
}

export function positionHash(x: number, y: number, z: number, seed = 0): number {
  let h = (seed ^ 0x9e3779b9) >>> 0;
  h = Math.imul(h ^ (x | 0), 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ (y | 0), 0xc2b2ae35) >>> 0;
  h = Math.imul(h ^ (z | 0), 0x27d4eb2f) >>> 0;
  h = (h ^ (h >>> 15)) >>> 0;
  h = Math.imul(h, 0x85ebca6b) >>> 0;
  h = (h ^ (h >>> 13)) >>> 0;
  return h >>> 0;
}
