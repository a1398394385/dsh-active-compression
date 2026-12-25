// 四维向量：纯函数运算与常用构造。

export type Vec4 = [number, number, number, number];

export function vec4(x = 0, y = 0, z = 0, w = 0): Vec4 {
  return [x, y, z, w];
}

export function add4(a: Vec4, b: Vec4): Vec4 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2], a[3] + b[3]];
}

export function sub4(a: Vec4, b: Vec4): Vec4 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2], a[3] - b[3]];
}

export function scale4(a: Vec4, s: number): Vec4 {
  return [a[0] * s, a[1] * s, a[2] * s, a[3] * s];
}

export function negate4(a: Vec4): Vec4 {
  return [-a[0], -a[1], -a[2], -a[3]];
}

export function dot4(a: Vec4, b: Vec4): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
}

export function length4(a: Vec4): number {
  return Math.hypot(a[0], a[1], a[2], a[3]);
}

export function normalize4(a: Vec4): Vec4 {
  const len = length4(a);
  return len > 0 ? [a[0] / len, a[1] / len, a[2] / len, a[3] / len] : [0, 0, 0, 0];
}

export function lerp4(a: Vec4, b: Vec4, t: number): Vec4 {
  return [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
    a[3] + (b[3] - a[3]) * t,
  ];
}
