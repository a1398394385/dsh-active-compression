import { Rng } from './rng';

export interface Noise2D {
  noise2(x: number, y: number): number;
}

export interface Noise3D {
  noise3(x: number, y: number, z: number): number;
}

const GRAD2: readonly number[] = [1, 1, -1, 1, 1, -1, -1, -1, 1, 0, -1, 0, 0, 1, 0, -1];
const GRAD3: readonly number[] = [
  1, 1, 0, -1, 1, 0, 1, -1, 0, -1, -1, 0,
  1, 0, 1, -1, 0, 1, 1, 0, -1, -1, 0, -1,
  0, 1, 1, 0, -1, 1, 0, 1, -1, 0, -1, -1,
];

const F2 = 0.5 * (Math.sqrt(3) - 1);
const G2 = (3 - Math.sqrt(3)) / 6;
const F3 = 1 / 3;
const G3 = 1 / 6;

function fastFloor(x: number): number {
  const xi = x | 0;
  return x < xi ? xi - 1 : xi;
}

function fade(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function lerp(a: number, b: number, t: number): number {
  return a + t * (b - a);
}

function buildPerm(seed: number): Int32Array {
  const rng = new Rng(seed);
  const base = Array.from({ length: 256 }, (_, i) => i);
  rng.shuffle(base);
  const perm = new Int32Array(512);
  for (let i = 0; i < 512; i++) perm[i] = base[i & 255]!;
  return perm;
}

const PERLIN_2D_SCALE = 1;
const PERLIN_3D_SCALE = 1;
const SIMPLEX_2D_SCALE = 70;
const SIMPLEX_3D_SCALE = 32;

export class PerlinNoise implements Noise2D, Noise3D {
  readonly seed: number;
  private readonly perm: Int32Array;

  constructor(seed = 0) {
    this.seed = seed >>> 0;
    this.perm = buildPerm(this.seed);
  }

  noise2(x: number, y: number): number {
    const xi = fastFloor(x);
    const yi = fastFloor(y);
    const xf = x - xi;
    const yf = y - yi;
    const X = xi & 255;
    const Y = yi & 255;
    const u = fade(xf);
    const v = fade(yf);
    const p = this.perm;
    const aa = p[p[X]! + Y]!;
    const ab = p[p[X]! + Y + 1]!;
    const ba = p[p[X + 1]! + Y]!;
    const bb = p[p[X + 1]! + Y + 1]!;
    const g = (hash: number, dx: number, dy: number): number => {
      const gi = (hash & 7) * 2;
      return GRAD2[gi]! * dx + GRAD2[gi + 1]! * dy;
    };
    const x1 = lerp(g(aa, xf, yf), g(ba, xf - 1, yf), u);
    const x2 = lerp(g(ab, xf, yf - 1), g(bb, xf - 1, yf - 1), u);
    return lerp(x1, x2, v) * PERLIN_2D_SCALE;
  }

  noise3(x: number, y: number, z: number): number {
    const xi = fastFloor(x);
    const yi = fastFloor(y);
    const zi = fastFloor(z);
    const xf = x - xi;
    const yf = y - yi;
    const zf = z - zi;
    const X = xi & 255;
    const Y = yi & 255;
    const Z = zi & 255;
    const u = fade(xf);
    const v = fade(yf);
    const w = fade(zf);
    const p = this.perm;
    const A = p[X]! + Y;
    const AA = p[A]! + Z;
    const AB = p[A + 1]! + Z;
    const B = p[X + 1]! + Y;
    const BA = p[B]! + Z;
    const BB = p[B + 1]! + Z;
    const g = (hash: number, dx: number, dy: number, dz: number): number => {
      const gi = (hash % 12) * 3;
      return GRAD3[gi]! * dx + GRAD3[gi + 1]! * dy + GRAD3[gi + 2]! * dz;
    };
    const x1 = lerp(g(p[AA]!, xf, yf, zf), g(p[BA]!, xf - 1, yf, zf), u);
    const x2 = lerp(g(p[AB]!, xf, yf - 1, zf), g(p[BB]!, xf - 1, yf - 1, zf), u);
    const y1 = lerp(x1, x2, v);
    const x3 = lerp(g(p[AA + 1]!, xf, yf, zf - 1), g(p[BA + 1]!, xf - 1, yf, zf - 1), u);
    const x4 = lerp(g(p[AB + 1]!, xf, yf - 1, zf - 1), g(p[BB + 1]!, xf - 1, yf - 1, zf - 1), u);
    const y2 = lerp(x3, x4, v);
    return lerp(y1, y2, w) * PERLIN_3D_SCALE;
  }
}

export class SimplexNoise implements Noise2D, Noise3D {
  readonly seed: number;
  private readonly perm: Int32Array;
  private readonly permMod12: Int32Array;

  constructor(seed = 0) {
    this.seed = seed >>> 0;
    this.perm = buildPerm(this.seed);
    const mod12 = new Int32Array(512);
    for (let i = 0; i < 512; i++) mod12[i] = this.perm[i]! % 12;
    this.permMod12 = mod12;
  }

  noise2(x: number, y: number): number {
    const s = (x + y) * F2;
    const i = fastFloor(x + s);
    const j = fastFloor(y + s);
    const t = (i + j) * G2;
    const X0 = i - t;
    const Y0 = j - t;
    const x0 = x - X0;
    const y0 = y - Y0;
    let i1: number;
    let j1: number;
    if (x0 > y0) {
      i1 = 1;
      j1 = 0;
    } else {
      i1 = 0;
      j1 = 1;
    }
    const x1 = x0 - i1 + G2;
    const y1 = y0 - j1 + G2;
    const x2 = x0 - 1 + 2 * G2;
    const y2 = y0 - 1 + 2 * G2;
    const ii = i & 255;
    const jj = j & 255;
    const perm = this.perm;
    const mod = this.permMod12;
    const gi0 = mod[ii + perm[jj]!]!;
    const gi1 = mod[ii + i1 + perm[jj + j1]!]!;
    const gi2 = mod[ii + 1 + perm[jj + 1]!]!;
    let n0 = 0;
    let n1 = 0;
    let n2 = 0;
    let t0 = 0.5 - x0 * x0 - y0 * y0;
    if (t0 > 0) {
      t0 *= t0;
      n0 = t0 * t0 * (GRAD3[gi0 * 3]! * x0 + GRAD3[gi0 * 3 + 1]! * y0);
    }
    let t1 = 0.5 - x1 * x1 - y1 * y1;
    if (t1 > 0) {
      t1 *= t1;
      n1 = t1 * t1 * (GRAD3[gi1 * 3]! * x1 + GRAD3[gi1 * 3 + 1]! * y1);
    }
    let t2 = 0.5 - x2 * x2 - y2 * y2;
    if (t2 > 0) {
      t2 *= t2;
      n2 = t2 * t2 * (GRAD3[gi2 * 3]! * x2 + GRAD3[gi2 * 3 + 1]! * y2);
    }
    return SIMPLEX_2D_SCALE * (n0 + n1 + n2);
  }

  noise3(x: number, y: number, z: number): number {
    const s = (x + y + z) * F3;
    const i = fastFloor(x + s);
    const j = fastFloor(y + s);
    const k = fastFloor(z + s);
    const t = (i + j + k) * G3;
    const x0 = x - (i - t);
    const y0 = y - (j - t);
    const z0 = z - (k - t);
    let i1: number;
    let j1: number;
    let k1: number;
    let i2: number;
    let j2: number;
    let k2: number;
    if (x0 >= y0) {
      if (y0 >= z0) {
        i1 = 1; j1 = 0; k1 = 0; i2 = 1; j2 = 1; k2 = 0;
      } else if (x0 >= z0) {
        i1 = 1; j1 = 0; k1 = 0; i2 = 1; j2 = 0; k2 = 1;
      } else {
        i1 = 0; j1 = 0; k1 = 1; i2 = 1; j2 = 0; k2 = 1;
      }
    } else if (y0 < z0) {
      i1 = 0; j1 = 0; k1 = 1; i2 = 0; j2 = 1; k2 = 1;
    } else if (x0 < z0) {
      i1 = 0; j1 = 1; k1 = 0; i2 = 0; j2 = 1; k2 = 1;
    } else {
      i1 = 0; j1 = 1; k1 = 0; i2 = 1; j2 = 1; k2 = 0;
    }
    const x1 = x0 - i1 + G3;
    const y1 = y0 - j1 + G3;
    const z1 = z0 - k1 + G3;
    const x2 = x0 - i2 + 2 * G3;
    const y2 = y0 - j2 + 2 * G3;
    const z2 = z0 - k2 + 2 * G3;
    const x3 = x0 - 1 + 3 * G3;
    const y3 = y0 - 1 + 3 * G3;
    const z3 = z0 - 1 + 3 * G3;
    const ii = i & 255;
    const jj = j & 255;
    const kk = k & 255;
    const perm = this.perm;
    const mod = this.permMod12;
    const gi0 = mod[ii + perm[jj + perm[kk]!]!]!;
    const gi1 = mod[ii + i1 + perm[jj + j1 + perm[kk + k1]!]!]!;
    const gi2 = mod[ii + i2 + perm[jj + j2 + perm[kk + k2]!]!]!;
    const gi3 = mod[ii + 1 + perm[jj + 1 + perm[kk + 1]!]!]!;
    const corner = (gi: number, dx: number, dy: number, dz: number): number => {
      let tt = 0.6 - dx * dx - dy * dy - dz * dz;
      if (tt <= 0) return 0;
      tt *= tt;
      const base = gi * 3;
      return tt * tt * (GRAD3[base]! * dx + GRAD3[base + 1]! * dy + GRAD3[base + 2]! * dz);
    };
    const n = corner(gi0, x0, y0, z0) + corner(gi1, x1, y1, z1) + corner(gi2, x2, y2, z2) + corner(gi3, x3, y3, z3);
    return SIMPLEX_3D_SCALE * n;
  }
}

export function fbm2(
  noise: Noise2D,
  x: number,
  y: number,
  octaves = 4,
  lacunarity = 2,
  gain = 0.5,
): number {
  let amplitude = 1;
  let frequency = 1;
  let sum = 0;
  let norm = 0;
  for (let octave = 0; octave < octaves; octave++) {
    sum += amplitude * noise.noise2(x * frequency, y * frequency);
    norm += amplitude;
    amplitude *= gain;
    frequency *= lacunarity;
  }
  return sum / norm;
}

export function fbm3(
  noise: Noise3D,
  x: number,
  y: number,
  z: number,
  octaves = 4,
  lacunarity = 2,
  gain = 0.5,
): number {
  let amplitude = 1;
  let frequency = 1;
  let sum = 0;
  let norm = 0;
  for (let octave = 0; octave < octaves; octave++) {
    sum += amplitude * noise.noise3(x * frequency, y * frequency, z * frequency);
    norm += amplitude;
    amplitude *= gain;
    frequency *= lacunarity;
  }
  return sum / norm;
}

export function domainWarp2(x: number, y: number, seed = 0, strength = 0.8): { x: number; y: number } {
  const noise = new PerlinNoise(seed);
  const wx = noise.noise2(x + 17.3, y - 9.1);
  const wy = noise.noise2(x - 31.7, y + 23.9);
  return { x: x + wx * strength, y: y + wy * strength };
}
