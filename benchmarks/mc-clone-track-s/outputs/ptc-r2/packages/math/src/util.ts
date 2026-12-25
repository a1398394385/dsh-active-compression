// 数值与坐标打包工具：负数安全整除、52 位坐标键与位域编码。

const XZ_OFFSET = 524288;
const Y_OFFSET = 2048;
const XZ_RANGE = 1048576;
const Y_RANGE = 4096;
const LONG_Z_WEIGHT = 4294967296;

export function floorDiv(a: number, b: number): number {
  return Math.floor(a / b);
}

export function floorMod(a: number, b: number): number {
  return a - Math.floor(a / b) * b;
}

export interface LongCoord { x: number; y: number; z: number; }
export interface XZCoord { x: number; z: number; }

export function packLong(x: number, y: number, z: number): number {
  return (x + XZ_OFFSET) * LONG_Z_WEIGHT + (z + XZ_OFFSET) * Y_RANGE + (y + Y_OFFSET);
}

export function unpackLong(key: number): LongCoord {
  const xzPart = Math.floor(key / LONG_Z_WEIGHT);
  const rest = key - xzPart * LONG_Z_WEIGHT;
  const zPart = Math.floor(rest / Y_RANGE);
  const yPart = rest - zPart * Y_RANGE;
  return { x: xzPart - XZ_OFFSET, y: yPart - Y_OFFSET, z: zPart - XZ_OFFSET };
}

export function packXZ(x: number, z: number): number {
  return (x + XZ_OFFSET) * XZ_RANGE + (z + XZ_OFFSET);
}

export function unpackXZ(key: number): XZCoord {
  const xPart = Math.floor(key / XZ_RANGE);
  const zPart = key - xPart * XZ_RANGE;
  return { x: xPart - XZ_OFFSET, z: zPart - XZ_OFFSET };
}

export function morton2(x: number, y: number): number {
  let result = 0;
  let weight = 1;
  for (let bit = 0; bit < 16; bit++) {
    const mask = 1 << bit;
    if ((x & mask) !== 0) result += weight;
    if ((y & mask) !== 0) result += weight * 2;
    weight *= 4;
  }
  return result;
}

export function nextPowerOfTwo(value: number): number {
  if (value <= 1) return 1;
  let result = 1;
  while (result < value) result *= 2;
  return result;
}
