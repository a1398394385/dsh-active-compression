// splitmix64 播种 + xoshiro128** 输出；fork(salt) 由根种子纯派生。
const MASK64 = 0xffffffffffffffffn;
const TWO32 = 4294967296;

function rotl(x: number, k: number): number {
  return ((x << k) | (x >>> (32 - k))) >>> 0;
}

function splitmix64Next(state: bigint): { state: bigint; value: bigint } {
  const nextState = (state + 0x9e3779b97f4a7c15n) & MASK64;
  let z = nextState;
  z = ((z ^ (z >> 30n)) * 0xbf58476d1ce4e5b9n) & MASK64;
  z = ((z ^ (z >> 27n)) * 0x94d049bb133111ebn) & MASK64;
  z = (z ^ (z >> 31n)) & MASK64;
  return { state: nextState, value: z };
}

function seedWords(seed: number): [number, number, number, number] {
  let s = BigInt(Math.trunc(seed) >>> 0) & MASK64;
  const words: number[] = [];
  for (let i = 0; i < 4; i++) {
    const r = splitmix64Next(s);
    s = r.state;
    words.push(Number(r.value & 0xffffffffn) >>> 0);
  }
  const result: [number, number, number, number] = [words[0]!, words[1]!, words[2]!, words[3]!];
  if ((result[0] | result[1] | result[2] | result[3]) === 0) result[0] = 1;
  return result;
}

function mixSeed(rootSeed: number, salt: number): number {
  let s = BigInt(rootSeed >>> 0) & MASK64;
  let z = ((s ^ (BigInt(salt >>> 0) * 0x9e3779b97f4a7c15n)) + 0x517cc1b727220a95n) & MASK64;
  z = ((z ^ (z >> 30n)) * 0xbf58476d1ce4e5b9n) & MASK64;
  z = ((z ^ (z >> 27n)) * 0x94d049bb133111ebn) & MASK64;
  z = (z ^ (z >> 31n)) & MASK64;
  return Number(z & 0xffffffffn) >>> 0;
}

export class Rng {
  readonly seed: number;
  private s0: number;
  private s1: number;
  private s2: number;
  private s3: number;
  private spare: number | null = null;

  constructor(seed: number | bigint) {
    const numeric = typeof seed === "bigint" ? Number(seed & 0xffffffffn) : seed;
    this.seed = Math.trunc(numeric) >>> 0;
    const [s0, s1, s2, s3] = seedWords(this.seed);
    this.s0 = s0;
    this.s1 = s1;
    this.s2 = s2;
    this.s3 = s3;
  }

  nextUint32(): number {
    const result = Math.imul(rotl(Math.imul(this.s1, 5) >>> 0, 7), 9) >>> 0;
    const t = (this.s1 << 9) >>> 0;
    this.s2 = (this.s2 ^ this.s0) >>> 0;
    this.s3 = (this.s3 ^ this.s1) >>> 0;
    this.s1 = (this.s1 ^ this.s2) >>> 0;
    this.s0 = (this.s0 ^ this.s3) >>> 0;
    this.s2 = (this.s2 ^ t) >>> 0;
    this.s3 = rotl(this.s3, 11);
    return result;
  }

  nextFloat(): number {
    return this.nextUint32() / TWO32;
  }

  nextInt(bound: number): number {
    if (!Number.isInteger(bound) || bound <= 0) throw new RangeError(`bound 必须为正整数: ${bound}`);
    const limit = Math.floor(TWO32 / bound) * bound;
    for (;;) {
      const r = this.nextUint32();
      if (r < limit) return r % bound;
    }
  }

  nextGaussian(): number {
    if (this.spare !== null) {
      const value = this.spare;
      this.spare = null;
      return value;
    }
    let u = 0;
    let v = 0;
    let s = 0;
    do {
      u = this.nextFloat() * 2 - 1;
      v = this.nextFloat() * 2 - 1;
      s = u * u + v * v;
    } while (s >= 1 || s === 0);
    const mul = Math.sqrt((-2 * Math.log(s)) / s);
    this.spare = v * mul;
    return u * mul;
  }

  fork(salt: number): Rng {
    return new Rng(mixSeed(this.seed, salt));
  }

  shuffle<T>(items: T[]): T[] {
    const result = items.slice();
    for (let i = result.length - 1; i > 0; i--) {
      const j = this.nextInt(i + 1);
      const tmp = result[i]!;
      result[i] = result[j]!;
      result[j] = tmp;
    }
    return result;
  }

  nextWeighted(weights: readonly number[]): number {
    if (weights.length === 0) throw new RangeError("weights 不能为空");
    let total = 0;
    for (const weight of weights) {
      if (!Number.isFinite(weight) || weight < 0) {
        throw new RangeError(`权重必须为非负有限数: ${weight}`);
      }
      total += weight;
    }
    if (total <= 0) throw new RangeError("权重总和必须大于 0");
    let roll = this.nextFloat() * total;
    for (let i = 0; i < weights.length; i++) {
      roll -= weights[i]!;
      if (roll < 0) return i;
    }
    return weights.length - 1;
  }

  positionHash(x: number, y: number, z: number): number {
    return positionHash(this.seed, x, y, z);
  }
}

export function createRng(seed: number): Rng {
  return new Rng(seed);
}

export function positionHash(seed: number, x: number, y: number, z: number): number {
  let h = Math.imul(seed >>> 0, 0x9e3779b1) >>> 0;
  h = Math.imul(h ^ (x >>> 0), 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ (y >>> 0), 0xc2b2ae35) >>> 0;
  h = Math.imul(h ^ (z >>> 0), 0x27d4eb2f) >>> 0;
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d) >>> 0;
  h ^= h >>> 12;
  return h >>> 0;
}
