// 自包含确定性噪声库（无外部/计时/随机源依赖），支持 Node 与浏览器直接导入。
const GRAD2: ReadonlyArray<readonly [number, number]> = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [Math.SQRT1_2, Math.SQRT1_2],
  [-Math.SQRT1_2, Math.SQRT1_2],
  [Math.SQRT1_2, -Math.SQRT1_2],
  [-Math.SQRT1_2, -Math.SQRT1_2],
];

const GRAD3_EDGE: ReadonlyArray<readonly [number, number, number]> = [
  [1, 1, 0],
  [-1, 1, 0],
  [1, -1, 0],
  [-1, -1, 0],
  [1, 0, 1],
  [-1, 0, 1],
  [1, 0, -1],
  [-1, 0, -1],
  [0, 1, 1],
  [0, -1, 1],
  [0, 1, -1],
  [0, -1, -1],
];

function buildPermutation(seed: number): Uint8Array {
  let state = seed >>> 0;
  const next = (): number => {
    state = (state + 0x9e3779b9) >>> 0;
    let z = state;
    z = Math.imul(z ^ (z >>> 16), 0x85ebca6b) >>> 0;
    z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35) >>> 0;
    return (z ^ (z >>> 16)) >>> 0;
  };
  const base = new Uint8Array(256);
  for (let i = 0; i < 256; i++) base[i] = i;
  for (let i = 255; i > 0; i--) {
    const j = next() % (i + 1);
    const tmp = base[i]!;
    base[i] = base[j]!;
    base[j] = tmp;
  }
  const perm = new Uint8Array(512);
  for (let i = 0; i < 512; i++) perm[i] = base[i & 255]!;
  return perm;
}

function fade(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function clampUnit(v: number): number {
  return v < -1 ? -1 : v > 1 ? 1 : v;
}

function grad2(hash: number, x: number, y: number): number {
  const g = GRAD2[hash & 7]!;
  return g[0] * x + g[1] * y;
}

function grad3(hash: number, x: number, y: number, z: number): number {
  const g = GRAD3_EDGE[hash % 12]!;
  return g[0] * x + g[1] * y + g[2] * z;
}

export class PerlinNoise {
  readonly seed: number;
  readonly perm: Uint8Array;

  constructor(seed = 0) {
    this.seed = seed >>> 0;
    this.perm = buildPermutation(this.seed);
  }

  noise2(x: number, y: number): number {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const xf = x - xi;
    const yf = y - yi;
    const X = xi & 255;
    const Y = yi & 255;
    const u = fade(xf);
    const v = fade(yf);
    const aa = this.perm[this.perm[X]! + Y]!;
    const ab = this.perm[this.perm[X]! + Y + 1]!;
    const ba = this.perm[this.perm[X + 1]! + Y]!;
    const bb = this.perm[this.perm[X + 1]! + Y + 1]!;
    const x1 = lerp(grad2(aa, xf, yf), grad2(ba, xf - 1, yf), u);
    const x2 = lerp(grad2(ab, xf, yf - 1), grad2(bb, xf - 1, yf - 1), u);
    return clampUnit(lerp(x1, x2, v) * Math.SQRT2);
  }

  noise3(x: number, y: number, z: number): number {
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
    const p = this.perm;
    const A = p[X]! + Y;
    const AA = p[A]! + Z;
    const AB = p[A + 1]! + Z;
    const B = p[X + 1]! + Y;
    const BA = p[B]! + Z;
    const BB = p[B + 1]! + Z;
    const x1 = lerp(grad3(p[AA]!, xf, yf, zf), grad3(p[BA]!, xf - 1, yf, zf), u);
    const x2 = lerp(grad3(p[AB]!, xf, yf - 1, zf), grad3(p[BB]!, xf - 1, yf - 1, zf), u);
    const y1 = lerp(x1, x2, v);
    const x3 = lerp(grad3(p[AA + 1]!, xf, yf, zf - 1), grad3(p[BA + 1]!, xf - 1, yf, zf - 1), u);
    const x4 = lerp(
      grad3(p[AB + 1]!, xf, yf - 1, zf - 1),
      grad3(p[BB + 1]!, xf - 1, yf - 1, zf - 1),
      u,
    );
    const y2 = lerp(x3, x4, v);
    return clampUnit(lerp(y1, y2, w) * 1.1547005383792515);
  }
}

const F2 = 0.3660254037844386;
const G2 = 0.21132486540518713;
const F3 = 1 / 3;
const G3 = 1 / 6;

function simplexGrad2(hash: number, x: number, y: number): number {
  const g = GRAD2[hash & 7]!;
  return g[0] * x + g[1] * y;
}

export class SimplexNoise {
  readonly seed: number;
  readonly perm: Uint8Array;

  constructor(seed = 0) {
    this.seed = seed >>> 0;
    this.perm = buildPermutation(this.seed);
  }

  noise2(x: number, y: number): number {
    const s = (x + y) * F2;
    const i = Math.floor(x + s);
    const j = Math.floor(y + s);
    const t = (i + j) * G2;
    const X0 = i - t;
    const Y0 = j - t;
    const x0 = x - X0;
    const y0 = y - Y0;
    let i1 = 0;
    let j1 = 1;
    if (x0 > y0) {
      i1 = 1;
      j1 = 0;
    }
    const x1 = x0 - i1 + G2;
    const y1 = y0 - j1 + G2;
    const x2 = x0 - 1 + 2 * G2;
    const y2 = y0 - 1 + 2 * G2;
    const ii = i & 255;
    const jj = j & 255;
    const p = this.perm;
    const gi0 = p[ii + p[jj]!]!;
    const gi1 = p[ii + i1 + p[jj + j1]!]!;
    const gi2 = p[ii + 1 + p[jj + 1]!]!;
    let n0 = 0;
    let n1 = 0;
    let n2 = 0;
    let t0 = 0.5 - x0 * x0 - y0 * y0;
    if (t0 > 0) {
      t0 *= t0;
      n0 = t0 * t0 * simplexGrad2(gi0, x0, y0);
    }
    let t1 = 0.5 - x1 * x1 - y1 * y1;
    if (t1 > 0) {
      t1 *= t1;
      n1 = t1 * t1 * simplexGrad2(gi1, x1, y1);
    }
    let t2 = 0.5 - x2 * x2 - y2 * y2;
    if (t2 > 0) {
      t2 *= t2;
      n2 = t2 * t2 * simplexGrad2(gi2, x2, y2);
    }
    return clampUnit(70 * (n0 + n1 + n2));
  }

  noise3(x: number, y: number, z: number): number {
    const s = (x + y + z) * F3;
    const i = Math.floor(x + s);
    const j = Math.floor(y + s);
    const k = Math.floor(z + s);
    const t = (i + j + k) * G3;
    const x0 = x - (i - t);
    const y0 = y - (j - t);
    const z0 = z - (k - t);
    let i1 = 0;
    let j1 = 0;
    let k1 = 0;
    let i2 = 0;
    let j2 = 0;
    let k2 = 0;
    if (x0 >= y0) {
      if (y0 >= z0) {
        i1 = 1;
        j1 = 0;
        k1 = 0;
        i2 = 1;
        j2 = 1;
        k2 = 0;
      } else if (x0 >= z0) {
        i1 = 1;
        j1 = 0;
        k1 = 0;
        i2 = 1;
        j2 = 0;
        k2 = 1;
      } else {
        i1 = 0;
        j1 = 0;
        k1 = 1;
        i2 = 1;
        j2 = 0;
        k2 = 1;
      }
    } else if (y0 < z0) {
      i1 = 0;
      j1 = 0;
      k1 = 1;
      i2 = 0;
      j2 = 1;
      k2 = 1;
    } else if (x0 < z0) {
      i1 = 0;
      j1 = 1;
      k1 = 0;
      i2 = 0;
      j2 = 1;
      k2 = 1;
    } else {
      i1 = 0;
      j1 = 1;
      k1 = 0;
      i2 = 1;
      j2 = 1;
      k2 = 0;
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
    const p = this.perm;
    const gi0 = p[ii + p[jj + p[kk]!]!]!;
    const gi1 = p[ii + i1 + p[jj + j1 + p[kk + k1]!]!]!;
    const gi2 = p[ii + i2 + p[jj + j2 + p[kk + k2]!]!]!;
    const gi3 = p[ii + 1 + p[jj + 1 + p[kk + 1]!]!]!;
    let n0 = 0;
    let n1 = 0;
    let n2 = 0;
    let n3 = 0;
    let t0 = 0.6 - x0 * x0 - y0 * y0 - z0 * z0;
    if (t0 > 0) {
      t0 *= t0;
      n0 = t0 * t0 * grad3(gi0, x0, y0, z0);
    }
    let t1 = 0.6 - x1 * x1 - y1 * y1 - z1 * z1;
    if (t1 > 0) {
      t1 *= t1;
      n1 = t1 * t1 * grad3(gi1, x1, y1, z1);
    }
    let t2 = 0.6 - x2 * x2 - y2 * y2 - z2 * z2;
    if (t2 > 0) {
      t2 *= t2;
      n2 = t2 * t2 * grad3(gi2, x2, y2, z2);
    }
    let t3 = 0.6 - x3 * x3 - y3 * y3 - z3 * z3;
    if (t3 > 0) {
      t3 *= t3;
      n3 = t3 * t3 * grad3(gi3, x3, y3, z3);
    }
    return clampUnit(32 * (n0 + n1 + n2 + n3));
  }
}

export function fbm2(
  noise: { noise2(x: number, y: number): number },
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
  for (let i = 0; i < octaves; i++) {
    sum += amplitude * noise.noise2(x * frequency, y * frequency);
    norm += amplitude;
    amplitude *= gain;
    frequency *= lacunarity;
  }
  return norm > 0 ? sum / norm : 0;
}

export function fbm3(
  noise: { noise3(x: number, y: number, z: number): number },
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
  for (let i = 0; i < octaves; i++) {
    sum += amplitude * noise.noise3(x * frequency, y * frequency, z * frequency);
    norm += amplitude;
    amplitude *= gain;
    frequency *= lacunarity;
  }
  return norm > 0 ? sum / norm : 0;
}

const WARP_A = new PerlinNoise(0x51a7);
const WARP_B = new PerlinNoise(0x7e11);

export function domainWarp2(
  x: number,
  y: number,
  strength = 1,
  seed = 0,
): { x: number; y: number } {
  const shift = seed * 17.13;
  const wx = WARP_A.noise2(x * 0.07 + shift + 5.3, y * 0.07 - 2.7 + shift * 0.3);
  const wy = WARP_B.noise2(x * 0.07 - 8.1 - shift * 0.2, y * 0.07 + 4.9 + shift * 0.5);
  return { x: x + wx * strength, y: y + wy * strength };
}

