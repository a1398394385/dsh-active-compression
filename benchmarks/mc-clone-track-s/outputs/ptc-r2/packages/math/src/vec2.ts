// 二维向量：纯函数运算与常用构造。

export type Vec2 = [number, number];

export function vec2(x = 0, y = 0): Vec2 {
  return [x, y];
}

export function add2(a: Vec2, b: Vec2): Vec2 {
  return [a[0] + b[0], a[1] + b[1]];
}

export function sub2(a: Vec2, b: Vec2): Vec2 {
  return [a[0] - b[0], a[1] - b[1]];
}

export function scale2(a: Vec2, s: number): Vec2 {
  return [a[0] * s, a[1] * s];
}

export function negate2(a: Vec2): Vec2 {
  return [-a[0], -a[1]];
}

export function dot2(a: Vec2, b: Vec2): number {
  return a[0] * b[0] + a[1] * b[1];
}

export function lengthSq2(a: Vec2): number {
  return a[0] * a[0] + a[1] * a[1];
}

export function length2(a: Vec2): number {
  return Math.hypot(a[0], a[1]);
}

export function distance2(a: Vec2, b: Vec2): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

export function normalize2(a: Vec2): Vec2 {
  const len = length2(a);
  return len > 0 ? [a[0] / len, a[1] / len] : [0, 0];
}

export function lerp2(a: Vec2, b: Vec2, t: number): Vec2 {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

export function rotate2(a: Vec2, rad: number): Vec2 {
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return [a[0] * c - a[1] * s, a[0] * s + a[1] * c];
}
