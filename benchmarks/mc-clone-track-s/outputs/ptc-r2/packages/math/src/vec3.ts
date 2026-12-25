// 三维向量与 Minecraft 视角约定（yaw 0=+Z 南、顺时针增加；pitch 正=向下）。

export type Vec3 = [number, number, number];

export function vec3(x = 0, y = 0, z = 0): Vec3 {
  return [x, y, z];
}

export function add3(a: Vec3, b: Vec3): Vec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

export function sub3(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

export function scale3(a: Vec3, s: number): Vec3 {
  return [a[0] * s, a[1] * s, a[2] * s];
}

export function negate3(a: Vec3): Vec3 {
  return [-a[0], -a[1], -a[2]];
}

export function dot3(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

export function cross3(a: Vec3, b: Vec3): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

export function lengthSq3(a: Vec3): number {
  return a[0] * a[0] + a[1] * a[1] + a[2] * a[2];
}

export function length3(a: Vec3): number {
  return Math.hypot(a[0], a[1], a[2]);
}

export function distance3(a: Vec3, b: Vec3): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

export function normalize3(a: Vec3): Vec3 {
  const len = length3(a);
  return len > 0 ? [a[0] / len, a[1] / len, a[2] / len] : [0, 0, 1];
}

export function lerp3(a: Vec3, b: Vec3, t: number): Vec3 {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

export function directionFromYawPitch(yawDeg: number, pitchDeg: number): Vec3 {
  const yaw = (yawDeg * Math.PI) / 180;
  const pitch = (pitchDeg * Math.PI) / 180;
  const cosPitch = Math.cos(pitch);
  return [-Math.sin(yaw) * cosPitch, -Math.sin(pitch), Math.cos(yaw) * cosPitch];
}

export interface YawPitch { yaw: number; pitch: number; }

export function yawPitchFromDirection(dir: Vec3): YawPitch {
  const len = length3(dir) || 1;
  const x = dir[0] / len;
  const y = dir[1] / len;
  const z = dir[2] / len;
  const yawRad = Math.atan2(-x, z);
  const yaw = (((yawRad * 180) / Math.PI) % 360 + 360) % 360;
  const pitch = (-Math.asin(Math.min(1, Math.max(-1, y))) * 180) / Math.PI;
  return { yaw, pitch };
}
