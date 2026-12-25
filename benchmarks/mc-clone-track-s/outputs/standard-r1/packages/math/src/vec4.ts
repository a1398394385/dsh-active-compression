export interface Vec4 {
  x: number;
  y: number;
  z: number;
  w: number;
}

export function vec4(x = 0, y = 0, z = 0, w = 0): Vec4 {
  return { x, y, z, w };
}

export function add(a: Vec4, b: Vec4): Vec4 {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z, w: a.w + b.w };
}

export function sub(a: Vec4, b: Vec4): Vec4 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z, w: a.w - b.w };
}

export function scale(a: Vec4, s: number): Vec4 {
  return { x: a.x * s, y: a.y * s, z: a.z * s, w: a.w * s };
}

export function negate(a: Vec4): Vec4 {
  return { x: -a.x, y: -a.y, z: -a.z, w: -a.w };
}

export function dot(a: Vec4, b: Vec4): number {
  return a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w;
}

export function length(a: Vec4): number {
  return Math.hypot(a.x, a.y, a.z, a.w);
}

export function normalize(a: Vec4): Vec4 {
  const len = length(a);
  if (len === 0) return { x: 0, y: 0, z: 0, w: 0 };
  return { x: a.x / len, y: a.y / len, z: a.z / len, w: a.w / len };
}

export function lerp(a: Vec4, b: Vec4, t: number): Vec4 {
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    z: a.z + (b.z - a.z) * t,
    w: a.w + (b.w - a.w) * t,
  };
}

export function equals(a: Vec4, b: Vec4, epsilon = 1e-9): boolean {
  return (
    Math.abs(a.x - b.x) <= epsilon &&
    Math.abs(a.y - b.y) <= epsilon &&
    Math.abs(a.z - b.z) <= epsilon &&
    Math.abs(a.w - b.w) <= epsilon
  );
}

