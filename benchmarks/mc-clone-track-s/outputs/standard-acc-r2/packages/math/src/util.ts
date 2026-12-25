export function floorDiv(a: number, b: number): number {
  return Math.floor(a / b);
}

export function floorMod(a: number, b: number): number {
  return a - Math.floor(a / b) * b;
}

const MASK20 = 0xfffff;
const MASK12 = 0xfff;
const POW2_32 = 4294967296;
const POW2_20 = 1048576;

function signExtend20(value: number): number {
  return value >= 0x80000 ? value - POW2_20 : value;
}

function signExtend12(value: number): number {
  return value >= 0x800 ? value - 4096 : value;
}

export function packLong(x: number, y: number, z: number): number {
  const ux = x & MASK20;
  const uy = y & MASK12;
  const uz = z & MASK20;
  return ux * POW2_32 + (((uy << 20) | uz) >>> 0);
}

export function unpackLong(key: number): [number, number, number] {
  const hi = Math.floor(key / POW2_32);
  const lo = key - hi * POW2_32;
  const x = signExtend20(hi);
  const y = signExtend12((lo >>> 20) & MASK12);
  const z = signExtend20(lo & MASK20);
  return [x, y, z];
}

export function packXZ(x: number, z: number): number {
  return (x & MASK20) * POW2_20 + (z & MASK20);
}

export function unpackXZ(key: number): [number, number] {
  const hi = Math.floor(key / POW2_20);
  const lo = key - hi * POW2_20;
  return [signExtend20(hi), signExtend20(lo)];
}

export function morton2(x: number, y: number): number {
  let result = 0;
  for (let i = 0; i < 16; i++) {
    result |= ((x >>> i) & 1) << (2 * i);
    result |= ((y >>> i) & 1) << (2 * i + 1);
  }
  return result >>> 0;
}

export function nextPowerOfTwo(value: number): number {
  if (value <= 1) return 1;
  let result = 1;
  while (result < value) result *= 2;
  return result;
}
