// 种子化噪声库：Perlin 2D/3D、Simplex 2D/3D、fBm 多八度与域扭曲（无外部依赖，确定性纯函数）。

const SQRT1_2 = Math.SQRT1_2;
const F2 = 0.5 * (Math.sqrt(3) - 1);
const G2 = (3 - Math.sqrt(3)) / 6;
const F3 = 1 / 3;
const G3 = 1 / 6;

const GRAD3: ReadonlyArray<readonly [number, number, number]> = [
  [1, 1, 0], [-1, 1, 0], [1, -1, 0], [-1, -1, 0],
  [1, 0, 1], [-1, 0, 1], [1, 0, -1], [-1, 0, -1],
  [0, 1, 1], [0, -1, 1], [0, 1, -1], [0, -1, -1],
];

function fade(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function createBasePermutation(seed: number): Uint8Array {
  let state = (seed >>> 0) || 1;
  const next = (): number => {
    state = (state + 0x9e3779b9) >>> 0;
    let z = state;
    z = Math.imul(z ^ (z >>> 16), 0x85ebca6b) >>> 0;
    z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35) >>> 0;
    return (z ^ (z >>> 16)) >>> 0;
  };
  const perm = new Uint8Array(256);
  for (let i = 0; i < 256; i++) perm[i] = i;
  for (let i = 255; i > 0; i--) {
    const j = next() % (i + 1);
    const tmp = perm[i]!;
    perm[i] = perm[j]!;
    perm[j] = tmp;
  }
  return perm;
}

function extendPermutation(seed: number): Uint8Array {
  const base = createBasePermutation(seed);
  const perm = new Uint8Array(512);
  for (let i = 0; i < 512; i++) perm[i] = base[i & 255]!;
  return perm;
}

function grad2Dot(hash: number, x: number, y: number): number {
  switch (hash & 7) {
    case 0: return (x + y) * SQRT1_2;
    case 1: return (-x + y) * SQRT1_2;
    case 2: return (x - y) * SQRT1_2;
    case 3: return (-x - y) * SQRT1_2;
    case 4: return x;
    case 5: return -x;
    case 6: return y;
    default: return -y;
  }
}

function grad3Dot(hash: number, x: number, y: number, z: number): number {
  const g = GRAD3[hash % 12]!;
  return (g[0] * x + g[1] * y + g[2] * z) * SQRT1_2;
}

export class PerlinNoise {
  private readonly perm: Uint8Array;

  constructor(seed = 0) {
    this.perm = extendPermutation(seed);
  }

  noise2(x: number, y: number): number {
    const p = this.perm;
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const xf = x - xi;
    const yf = y - yi;
    const X = xi & 255;
    const Y = yi & 255;
    const u = fade(xf);
    const v = fade(yf);
    const aa = p[p[X]! + Y]!;
    const ab = p[p[X]! + Y + 1]!;
    const ba = p[p[X + 1]! + Y]!;
    const bb = p[p[X + 1]! + Y + 1]!;
    const x1 = lerp(grad2Dot(aa, xf, yf), grad2Dot(ba, xf - 1, yf), u);
    const x2 = lerp(grad2Dot(ab, xf, yf - 1), grad2Dot(bb, xf - 1, yf - 1), u);
    return lerp(x1, x2, v);
  }

  noise3(x: number, y: number, z: number): number {
    const p = this.perm;
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const zi = Math.floor(z);
    const xf = x - xi;
    const yf = y - yi;
    const zf = z - zi;
    const X = xi & 255;
    const Y = yi & 255;
    const Z = zi & 255;
    const u = fade(xf);
    const v = fade(yf);
    const w = fade(zf);
    const A = p[X]! + Y;
    const AA = p[A]! + Z;
    const AB = p[A + 1]! + Z;
    const B = p[X + 1]! + Y;
    const BA = p[B]! + Z;
    const BB = p[B + 1]! + Z;
    const x1 = lerp(grad3Dot(p[AA]!, xf, yf, zf), grad3Dot(p[BA]!, xf - 1, yf, zf), u);
    const x2 = lerp(grad3Dot(p[AB]!, xf, yf - 1, zf), grad3Dot(p[BB]!, xf - 1, yf - 1, zf), u);
    const y1 = lerp(x1, x2, v);
    const x3 = lerp(grad3Dot(p[AA + 1]!, xf, yf, zf - 1), grad3Dot(p[BA + 1]!, xf - 1, yf, zf - 1), u);
    const x4 = lerp(grad3Dot(p[AB + 1]!, xf, yf - 1, zf - 1), grad3Dot(p[BB + 1]!, xf - 1, yf - 1, zf - 1), u);
    const y2 = lerp(x3, x4, v);
    return lerp(y1, y2, w);
  }
}

export class SimplexNoise {
  private readonly perm: Uint8Array;
  private readonly perm12: Uint8Array;

  constructor(seed = 0) {
    this.perm = extendPermutation(seed);
    const mod12 = new Uint8Array(512);
    for (let i = 0; i < 512; i++) mod12[i] = this.perm[i]! % 12;
    this.perm12 = mod12;
  }

  noise2(xin: number, yin: number): number {
    const p = this.perm;
    const s = (xin + yin) * F2;
    const i = Math.floor(xin + s);
    const j = Math.floor(yin + s);
    const t = (i + j) * G2;
    const x0 = xin - (i - t);
    const y0 = yin - (j - t);
    const i1 = x0 > y0 ? 1 : 0;
    const j1 = x0 > y0 ? 0 : 1;
    const x1 = x0 - i1 + G2;
    const y1 = y0 - j1 + G2;
    const x2 = x0 - 1 + 2 * G2;
    const y2 = y0 - 1 + 2 * G2;
    const ii = i & 255;
    const jj = j & 255;
    const gi0 = p[ii + p[jj]!]! & 7;
    const gi1 = p[ii + i1 + p[jj + j1]!]! & 7;
    const gi2 = p[ii + 1 + p[jj + 1]!]! & 7;
    let n0 = 0;
    let n1 = 0;
    let n2 = 0;
    let t0 = 0.5 - x0 * x0 - y0 * y0;
    if (t0 >= 0) { t0 *= t0; n0 = t0 * t0 * grad2Dot(gi0, x0, y0); }
    let t1 = 0.5 - x1 * x1 - y1 * y1;
    if (t1 >= 0) { t1 *= t1; n1 = t1 * t1 * grad2Dot(gi1, x1, y1); }
    let t2 = 0.5 - x2 * x2 - y2 * y2;
    if (t2 >= 0) { t2 *= t2; n2 = t2 * t2 * grad2Dot(gi2, x2, y2); }
    return 70 * (n0 + n1 + n2);
  }

  noise3(xin: number, yin: number, zin: number): number {
    const p = this.perm;
    const p12 = this.perm12;
    const s = (xin + yin + zin) * F3;
    const i = Math.floor(xin + s);
    const j = Math.floor(yin + s);
    const k = Math.floor(zin + s);
    const t = (i + j + k) * G3;
    const x0 = xin - (i - t);
    const y0 = yin - (j - t);
    const z0 = zin - (k - t);
    let i1 = 0; let j1 = 0; let k1 = 0;
    let i2 = 0; let j2 = 0; let k2 = 0;
    if (x0 >= y0) {
      if (y0 >= z0) { i1 = 1; i2 = 1; j2 = 1; }
      else if (x0 >= z0) { i1 = 1; i2 = 1; k2 = 1; }
      else { k1 = 1; i2 = 1; k2 = 1; }
    } else {
      if (y0 < z0) { k1 = 1; j2 = 1; k2 = 1; }
      else if (x0 < z0) { j1 = 1; j2 = 1; k2 = 1; }
      else { j1 = 1; i2 = 1; j2 = 1; }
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
    const gi0 = p12[ii + p[jj + p[kk]!]!]!;
    const gi1 = p12[ii + i1 + p[jj + j1 + p[kk + k1]!]!]!;
    const gi2 = p12[ii + i2 + p[jj + j2 + p[kk + k2]!]!]!;
    const gi3 = p12[ii + 1 + p[jj + 1 + p[kk + 1]!]!]!;
    let n0 = 0; let n1 = 0; let n2 = 0; let n3 = 0;
    let t0 = 0.6 - x0 * x0 - y0 * y0 - z0 * z0;
    if (t0 >= 0) { t0 *= t0; n0 = t0 * t0 * grad3Dot(gi0, x0, y0, z0); }
    let t1 = 0.6 - x1 * x1 - y1 * y1 - z1 * z1;
    if (t1 >= 0) { t1 *= t1; n1 = t1 * t1 * grad3Dot(gi1, x1, y1, z1); }
    let t2 = 0.6 - x2 * x2 - y2 * y2 - z2 * z2;
    if (t2 >= 0) { t2 *= t2; n2 = t2 * t2 * grad3Dot(gi2, x2, y2, z2); }
    let t3 = 0.6 - x3 * x3 - y3 * y3 - z3 * z3;
    if (t3 >= 0) { t3 *= t3; n3 = t3 * t3 * grad3Dot(gi3, x3, y3, z3); }
    return 32 * (n0 + n1 + n2 + n3);
  }
}

export interface Noise2D {
  noise2(x: number, y: number): number;
}

export interface Noise3D {
  noise3(x: number, y: number, z: number): number;
}

export function fbm2(noise: Noise2D, x: number, y: number, octaves = 4, persistence = 0.5, lacunarity = 2): number {
  let amplitude = 1;
  let frequency = 1;
  let sum = 0;
  let norm = 0;
  for (let octave = 0; octave < octaves; octave++) {
    sum += noise.noise2(x * frequency, y * frequency) * amplitude;
    norm += amplitude;
    amplitude *= persistence;
    frequency *= lacunarity;
  }
  return norm > 0 ? sum / norm : 0;
}

export function fbm3(noise: Noise3D, x: number, y: number, z: number, octaves = 4, persistence = 0.5, lacunarity = 2): number {
  let amplitude = 1;
  let frequency = 1;
  let sum = 0;
  let norm = 0;
  for (let octave = 0; octave < octaves; octave++) {
    sum += noise.noise3(x * frequency, y * frequency, z * frequency) * amplitude;
    norm += amplitude;
    amplitude *= persistence;
    frequency *= lacunarity;
  }
  return norm > 0 ? sum / norm : 0;
}

export interface WarpedPoint { x: number; y: number; }

export function domainWarp2(x: number, y: number, seed = 0): WarpedPoint {
  const noise = new PerlinNoise(seed);
  const dx = noise.noise2(x * 0.1 + 13.7, y * 0.1 + 7.3);
  const dy = noise.noise2(x * 0.1 + 41.2, y * 0.1 + 29.8);
  return { x: x + dx * 5, y: y + dy * 5 };
}
