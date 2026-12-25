import { Rng } from "./rng";

export class RandomSource {
  private readonly rng: Rng;

  constructor(seed = 0) {
    this.rng = new Rng(seed);
  }

  static fromNumber(seed: number): RandomSource {
    return new RandomSource(seed);
  }

  nextInt(bound: number): number {
    return this.rng.nextInt(bound);
  }

  nextFloat(): number {
    return this.rng.nextFloat();
  }

  nextGaussian(): number {
    return this.rng.nextGaussian();
  }

  fork(salt: number): RandomSource {
    return new RandomSource(this.rng.fork(salt).seed);
  }
}

