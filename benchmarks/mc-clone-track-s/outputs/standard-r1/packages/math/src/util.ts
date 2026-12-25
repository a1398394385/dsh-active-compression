export function floorDiv(a: number, b: number): number {
  return Math.floor(a / b);
}

export function floorMod(a: number, b: number): number {
  return a - Math.floor(a / b) * b;
}

const COORD_XZ_BITS = 20;
const COORD_Y_BITS = 12;
const XZ_RANGE = 1 << COORD_XZ_BITS;
const Y_RANGE = 1 << COORD_Y_BITS;
const XZ_HALF = XZ_RANGE >>> 1;
const Y_HALF = Y_RANGE >>> 1;

function signExtend(value: number, bits: number): number {
  const half = 1 << (bits - 1);
  const mod = 1 << bits;
  const masked = value & (mod - 1);
  return masked >= half ? masked - mod : masked;
}

// 52 位 packLong 只使用安全整数算术，避免位运算 32 位截断。
export function packLong(x: number, y: number, z: number): number {
  if (x < -XZ_HALF || x >= XZ_HALF) throw new RangeError(`x 超出 20 位有符号范围: ${x}`);
  if (z < -XZ_HALF || z >= XZ_HALF) throw new RangeError(`z 超出 20 位有符号范围: ${z}`);
  if (y < -Y_HALF || y >= Y_HALF) throw new RangeError(`y 超出 12 位有符号范围: ${y}`);
  const xb = x & (XZ_RANGE - 1);
  const zb = z & (XZ_RANGE - 1);
  const yb = y & (Y_RANGE - 1);
  return yb * (XZ_RANGE * XZ_RANGE) + zb * XZ_RANGE + xb;
}

export function unpackLong(key: number): { x: number; y: number; z: number } {
  if (!Number.isSafeInteger(key) || key < 0 || key >= 2 ** 52) {
    throw new RangeError(`非法 packLong 键: ${key}`);
  }
  const xb = key % XZ_RANGE;
  const rest = Math.floor(key / XZ_RANGE);
  const zb = rest % XZ_RANGE;
  const yb = Math.floor(rest / XZ_RANGE);
  return {
    x: signExtend(xb, COORD_XZ_BITS),
    y: signExtend(yb, COORD_Y_BITS),
    z: signExtend(zb, COORD_XZ_BITS),
  };
}

const XZ17_BITS = 17;
const XZ17_RANGE = 1 << XZ17_BITS;
const XZ17_HALF = XZ17_RANGE >>> 1;

export function packXZ(x: number, z: number): number {
  if (x < -XZ17_HALF || x >= XZ17_HALF) throw new RangeError(`packXZ x 越界: ${x}`);
  if (z < -XZ17_HALF || z >= XZ17_HALF) throw new RangeError(`packXZ z 越界: ${z}`);
  const xb = x & (XZ17_RANGE - 1);
  const zb = z & (XZ17_RANGE - 1);
  return xb * XZ17_RANGE + zb;
}

export function unpackXZ(key: number): { x: number; z: number } {
  const xb = Math.floor(key / XZ17_RANGE);
  const zb = key % XZ17_RANGE;
  return { x: signExtend(xb, XZ17_BITS), z: signExtend(zb, XZ17_BITS) };
}

export function morton2(x: number, z: number): number {
  let result = 0;
  for (let i = 0; i < 16; i++) {
    result |= ((x >>> i) & 1) << (2 * i);
    result |= ((z >>> i) & 1) << (2 * i + 1);
  }
  return result >>> 0;
}

export function nextPowerOfTwo(n: number): number {
  if (n <= 1) return 1;
  let v = n - 1;
  v |= v >>> 1;
  v |= v >>> 2;
  v |= v >>> 4;
  v |= v >>> 8;
  v |= v >>> 16;
  return (v + 1) >>> 0;
}

export function getBits(value: number, offset: number, count: number): number {
  const mask = count >= 32 ? 0xffffffff : (1 << count) - 1;
  return (value >>> offset) & mask;
}

export function setBits(value: number, offset: number, count: number, bits: number): number {
  const mask = (count >= 32 ? 0xffffffff : (1 << count) - 1) << offset;
  return ((value & ~mask) | ((bits << offset) & mask)) >>> 0;
}

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

