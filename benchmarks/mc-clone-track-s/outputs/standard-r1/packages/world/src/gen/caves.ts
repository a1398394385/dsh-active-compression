import { WORLD_MIN_Y } from "@mc/core";
import { PerlinNoise } from "@mc/math";

export const CAVE_CHEESE = 1;
export const CAVE_SPAGHETTI = 2;
export const CAVE_NOODLE = 4;

const CAVE_MIN_Y = WORLD_MIN_Y + 2;
const CAVE_MAX_Y = 78;

function mixSeed(seed: number, salt: number): number {
  return (Math.imul(seed >>> 0, 0x9e3779b1) ^ salt) >>> 0;
}

export class NoiseCaves {
  readonly seed: number;
  private readonly cheeseNoise: PerlinNoise;
  private readonly spaghettiA: PerlinNoise;
  private readonly spaghettiB: PerlinNoise;
  private readonly noodleA: PerlinNoise;
  private readonly noodleB: PerlinNoise;

  constructor(seed: number) {
    this.seed = seed >>> 0;
    this.cheeseNoise = new PerlinNoise(mixSeed(this.seed, 0x11));
    this.spaghettiA = new PerlinNoise(mixSeed(this.seed, 0x22));
    this.spaghettiB = new PerlinNoise(mixSeed(this.seed, 0x33));
    this.noodleA = new PerlinNoise(mixSeed(this.seed, 0x44));
    this.noodleB = new PerlinNoise(mixSeed(this.seed, 0x55));
  }

  caveTypes(x: number, y: number, z: number): number {
    if (y < CAVE_MIN_Y || y > CAVE_MAX_Y) return 0;
    let mask = 0;
    if (this.cheeseNoise.noise3(x * 0.022, y * 0.032, z * 0.022) > 0.55) {
      mask |= CAVE_CHEESE;
    }
    const spA = this.spaghettiA.noise3(x * 0.032, y * 0.05, z * 0.032);
    if (Math.abs(spA) < 0.085) {
      const spB = this.spaghettiB.noise3(x * 0.032 + 11.2, y * 0.05 - 4.1, z * 0.032 + 7.3);
      if (Math.abs(spB) < 0.085) mask |= CAVE_SPAGHETTI;
    }
    const noA = this.noodleA.noise3(x * 0.05 + 3.7, y * 0.075, z * 0.05 - 2.2);
    if (Math.abs(noA) < 0.06) {
      const noB = this.noodleB.noise3(x * 0.05 - 8.3, y * 0.075 + 5.1, z * 0.05 + 1.9);
      if (Math.abs(noB) < 0.06) mask |= CAVE_NOODLE;
    }
    return mask;
  }

  isCarved(x: number, y: number, z: number): boolean {
    return this.caveTypes(x, y, z) !== 0;
  }
}
